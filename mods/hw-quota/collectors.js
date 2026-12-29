// Pure parsers and commands for agent usage (no gpui-* or herdr imports).
// Jeder Wert kommt aus dem offiziellen Befehl des Agenten; Anmeldedaten liest nur er selbst.

const HOUR_MS = 60 * 60 * 1000;
export const FIVE_HOURS_MS = 5 * HOUR_MS;
export const SEVEN_DAYS_MS = 7 * 24 * HOUR_MS;
const THIRTY_DAYS_MS = 30 * 24 * HOUR_MS;

/** Exit-Code der Shell für „Programm nicht gefunden“. */
export const MISSING_CODE = 127;

const CLAUDE_REQUEST =
  '{"type":"control_request","request_id":"usage","request":{"subtype":"get_usage","skip_behaviors":true}}';

/**
 * Feste Reihenfolge der Karten. `apps` sind die Namen, unter denen Herdr den Agenten im
 * Terminal meldet.
 */
export const PROVIDERS = [
  {
    id: "claude",
    name: "Claude",
    apps: ["claude-code", "claude"],
    program: "claude",
    // Nur eine Steueranfrage, keine Nachricht: verbraucht nichts vom Limit. Ohne den
    // API-Key antwortet Claude Code für das Abo.
    call: `printf '%s\\n' '${CLAUDE_REQUEST}' | env -u ANTHROPIC_API_KEY claude -p --safe-mode --no-session-persistence --input-format stream-json --output-format stream-json --verbose`,
    parse: parseClaudeUsage,
  },
  { id: "grok", name: "Grok", apps: ["grok"], program: "grok", call: "grok usage --json </dev/null", parse: parseGrokUsage },
  {
    id: "agy",
    name: "Antigravity",
    apps: ["agy", "antigravity"],
    program: "agy",
    call: "agy usage --json </dev/null",
    parse: parseAgyUsage,
  },
  {
    id: "opencode",
    name: "OpenCode",
    apps: ["opencode"],
    program: "opencode",
    // Ohne --standalone startet der Aufruf einen Dienst, der danach weiterläuft.
    call: "opencode stats --json --standalone </dev/null",
    parse: parseOpenCodeStats,
  },
];

/** Shell-Skript für einen Agenten, lokal und auf anderen Rechnern gleich. */
export function usageScript(provider) {
  return [
    'PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"',
    `command -v ${provider.program} >/dev/null 2>&1 || exit ${MISSING_CODE}`,
    'cd "$HOME" || exit 1',
    provider.call,
  ].join("\n");
}

function toMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Zahl oder null; `Number(null)` wäre 0 und damit ein erfundener Wert. */
function toNumber(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function makeWindow({ id, label, group = null, usedPercent, resetsAt, windowMs }) {
  const pct = toNumber(usedPercent);
  if (pct === null) return null;
  return {
    id,
    label,
    group,
    usedPercent: Math.max(0, Math.min(100, pct)),
    resetsAtMs: toMs(resetsAt),
    windowMs,
  };
}

function planName(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const name = value.trim().slice(0, 24);
  return name[0].toUpperCase() + name.slice(1);
}

function reading(fields) {
  return { plan: null, windows: [], spentUsd: null, spentSinceMs: null, reason: null, signedOut: false, ...fields };
}

const NO_LIMITS = "No limits reported";
const SIGNED_OUT = "Not signed in";

/** Antwort von Claude Code auf `get_usage`; davor und danach stehen andere Ereigniszeilen. */
export function parseClaudeUsage(stdout) {
  let body = null;
  for (const line of String(stdout ?? "").split("\n")) {
    if (!line.includes('"control_response"')) continue;
    try {
      const msg = JSON.parse(line);
      if (msg?.type === "control_response" && msg.response?.subtype === "success") body = msg.response.response;
    } catch {}
  }
  if (!body) return null;
  if (!body.rate_limits) {
    return body.subscription_type
      ? reading({ plan: planName(body.subscription_type), reason: NO_LIMITS })
      : reading({ reason: "Not signed in to a Claude plan", signedOut: true });
  }
  const limits = body.rate_limits;
  const main = (entry, id, label, windowMs) =>
    makeWindow({
      id,
      label,
      usedPercent: entry?.utilization_precise ?? entry?.utilization,
      resetsAt: entry?.resets_at,
      windowMs,
    });
  const windows = [
    main(limits.five_hour, "five_hour", "5 h", FIVE_HOURS_MS),
    main(limits.seven_day, "seven_day", "Week", SEVEN_DAYS_MS),
  ];
  // Limits einzelner Modelle nur, wenn sie angebrochen sind.
  for (const entry of Array.isArray(limits.limits) ? limits.limits : []) {
    const model = entry?.kind === "weekly_scoped" ? entry.scope?.model?.display_name : null;
    if (typeof model !== "string" || !model) continue;
    const win = makeWindow({
      id: `model:${model}`,
      label: model,
      usedPercent: entry.percent_precise ?? entry.percent,
      resetsAt: entry.resets_at,
      windowMs: SEVEN_DAYS_MS,
    });
    if (win && win.usedPercent > 0) windows.push(win);
  }
  const known = windows.filter(Boolean);
  return reading({
    plan: planName(body.subscription_type),
    windows: known,
    reason: known.length === 0 ? NO_LIMITS : null,
  });
}

const GROK_PERIODS = {
  weekly: ["Week", SEVEN_DAYS_MS],
  monthly: ["Month", THIRTY_DAYS_MS],
};

/** `grok usage --json` */
export function parseGrokUsage(stdout) {
  const raw = parseJson(stdout);
  if (!raw) return null;
  const [label, windowMs] = GROK_PERIODS[raw.period] ?? ["Limit", null];
  const win = makeWindow({
    id: String(raw.period || "limit"),
    label,
    usedPercent: raw.usedPercent,
    resetsAt: raw.resetsAt,
    windowMs,
  });
  if (!win && raw.status !== "ok") return null;
  return reading({ plan: planName(raw.plan), windows: win ? [win] : [], reason: win ? null : NO_LIMITS });
}

/** `agy usage --json`: je Modellgruppe ein 5-Stunden- und ein Wochenlimit. */
export function parseAgyUsage(stdout) {
  const groups = parseJson(stdout)?.command?.data?.groups;
  if (!Array.isArray(groups)) return null;
  const windows = [];
  for (const group of groups) {
    const name = String(group?.name ?? "Models").replace(/\s+models$/i, "").replace(/\s+and\s+/i, "/");
    const own = [];
    for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
      const remaining = toNumber(bucket?.remaining_fraction);
      if (remaining === null) continue;
      const weekly = bucket.window === "weekly";
      own.push(
        makeWindow({
          id: String(bucket.id ?? `${name}:${bucket.window}`),
          label: weekly ? "Week" : bucket.window === "5h" ? "5 h" : String(bucket.window ?? "Limit"),
          group: name,
          usedPercent: (1 - remaining) * 100,
          resetsAt: bucket.reset_time,
          windowMs: weekly ? SEVEN_DAYS_MS : bucket.window === "5h" ? FIVE_HOURS_MS : null,
        }),
      );
    }
    windows.push(...own.sort((a, b) => (a.windowMs ?? Infinity) - (b.windowMs ?? Infinity)));
  }
  return reading({ windows, reason: windows.length === 0 ? NO_LIMITS : null });
}

/** `opencode stats --json`: nur Kosten, OpenCode selbst kennt kein Limit. */
export function parseOpenCodeStats(stdout) {
  const raw = parseJson(stdout);
  const cost = toNumber(raw?.cost);
  if (cost === null) return null;
  return reading({ spentUsd: cost, spentSinceMs: toMs(raw.range?.from) });
}

/** Eigene Werte aus `~/.local/state/herdr-usage/quotas/*.json` (Schema `v: 1`). */
export function parseDropIn(text, now = Date.now()) {
  const raw = parseJson(text);
  if (raw?.v !== 1 || typeof raw.provider !== "string" || !raw.provider) return null;
  const id = raw.provider.toLowerCase().slice(0, 24);
  if (PROVIDERS.some((p) => p.id === id)) return null;
  const win = makeWindow({
    id: "dropin",
    label: String(raw.window || "Limit").slice(0, 12),
    usedPercent: raw.usedPercent ?? raw.used_percent,
    resetsAt: raw.resetsAt ?? raw.resets_at,
    windowMs: null,
  });
  const remainingUsd = toNumber(raw.remainingUsd ?? raw.remaining_usd);
  if (!win && remainingUsd === null) return null;
  return {
    ...reading({ windows: win ? [win] : [] }),
    id,
    name: planName(raw.shortLabel || raw.provider),
    apps: [id],
    remainingUsd,
    estimated: Boolean(raw.estimated),
    measuredAt: toMs(raw.measuredAt ?? raw.at) ?? now,
  };
}

function parseJson(text) {
  try {
    const value = JSON.parse(String(text ?? "").trim());
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Deutet das Ergebnis eines Aufrufs. `kind`: "ok" mit `reading`, "missing" (Programm
 * nicht installiert), "signed_out" oder "failed". Ausgaben der Programme werden nie
 * weitergereicht, sie können Kontodaten enthalten.
 */
export function readResult(provider, result) {
  if (result?.code === MISSING_CODE) return { kind: "missing" };
  const parsed = provider.parse(result?.stdout);
  if (parsed) return { kind: parsed.signedOut ? "signed_out" : "ok", reason: parsed.reason, reading: parsed };
  const output = `${result?.stdout ?? ""}\n${result?.stderr ?? ""}`;
  if (/not (logged|signed) in|(log|sign) ?in (to|first|required)|please (log|sign) ?in|unauthenticated|unauthorized/i.test(output)) {
    return { kind: "signed_out", reason: SIGNED_OUT };
  }
  return { kind: "failed", reason: "Could not read usage" };
}
