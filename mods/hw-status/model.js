// Pure logic for hw-status (no gpui-* or herdr imports).

export const MACHINE_COLORS_KEY = "hw.machineColors";
export const FORGE_UNREAD_KEY = "hw.forge.unread";
export const FORGE_SUMMARY_KEY = "hw.forge.summary";
export const QUOTA_SUMMARY_KEY = "hw.quota.summary";
export const SESSIONS_RESTORABLE_KEY = "hw.sessions.restorableCount";

export function normalizeUnreadCount(raw) {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

/** „50+“, wenn der Forge nur die erste Seite geliefert hat. */
export function formatUnread(count, summary) {
  return summary?.capped ? `${count}+` : String(count);
}

export function normalizeRestorableCount(raw) {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

export function isQuotaIndicatorEnabled(options) {
  return options?.quota_indicator !== false;
}

const USAGE_WARNING_PERCENT = 75;
const USAGE_CRITICAL_PERCENT = 90;
const USAGE_STALE_MS = 6 * 60 * 60 * 1000;

/** Höchstes laufendes Limit eines Agenten; zurückgesetzte Zeiträume zählen nicht mehr. */
function highestUsage(provider, now) {
  const windows = Array.isArray(provider?.windows) ? provider.windows : [];
  const values = windows
    .filter((w) => Number.isFinite(w?.usedPercent) && !(Number.isFinite(w.resetsAtMs) && w.resetsAtMs <= now))
    .map((w) => w.usedPercent);
  return values.length > 0 ? Math.max(...values) : null;
}

/**
 * Ein Agent für die Status Bar: ab 75 % der kritischste, sonst der im fokussierten
 * Terminal, sonst der mit dem höchsten Wert.
 */
export function resolveQuotaChip(summary, options, { activeApp = null, now = Date.now() } = {}) {
  if (!isQuotaIndicatorEnabled(options)) return null;
  const list = (Array.isArray(summary?.providers) ? summary.providers : [])
    .map((provider) => ({ provider, percent: highestUsage(provider, now) }))
    .filter((entry) => entry.percent !== null)
    .sort((a, b) => b.percent - a.percent);
  if (list.length === 0) return { text: "Usage", severity: "ok", stale: false, placeholder: true };

  const active = activeApp ? list.find((entry) => entry.provider.apps?.includes(activeApp)) : null;
  const { provider, percent } = list[0].percent >= USAGE_WARNING_PERCENT ? list[0] : (active ?? list[0]);
  const shown = percent > 0 && percent < 1 ? "<1" : percent < 100 ? Math.min(99, Math.round(percent)) : 100;
  return {
    text: `${provider.name} ${shown} %`,
    severity: percent >= USAGE_CRITICAL_PERCENT ? "critical" : percent >= USAGE_WARNING_PERCENT ? "warning" : "ok",
    stale: Number.isFinite(provider.measuredAt) && now - provider.measuredAt >= USAGE_STALE_MS,
    placeholder: false,
  };
}

/**
 * Curated machine color palette (kept identical to hw-sidebar/machines.js).
 */
export const MACHINE_PALETTE = [
  { id: "blue", label: "Blue", hex: "#3b82f6" },
  { id: "teal", label: "Teal", hex: "#0d9488" },
  { id: "violet", label: "Violet", hex: "#8b5cf6" },
  { id: "copper", label: "Copper", hex: "#d97706" },
  { id: "rose", label: "Berry", hex: "#db2777" },
  { id: "sky", label: "Sky", hex: "#0284c7" },
  { id: "indigo", label: "Indigo", hex: "#6366f1" },
  { id: "slate", label: "Slate", hex: "#64748b" },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const MACHINE_PALETTE_BY_ID = new Map(MACHINE_PALETTE.map((entry) => [entry.id, entry.hex]));

export function normalizeMachineKey(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : "local";
}

export function isMachineColorsEnabled(options) {
  return options?.machine_colors !== false;
}

function hashMachineKey(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function defaultMachineColor(machine) {
  const key = normalizeMachineKey(machine);
  if (key === "local") return MACHINE_PALETTE[0].hex;
  const idx = 1 + (hashMachineKey(key) % Math.max(1, MACHINE_PALETTE.length - 1));
  return MACHINE_PALETTE[idx].hex;
}

export function resolveMachineColor(
  machine,
  customColors = {},
  { enabled = true, themeColors = {} } = {},
) {
  if (!enabled) return null;
  const key = normalizeMachineKey(machine);
  const raw =
    customColors && typeof customColors === "object" && !Array.isArray(customColors)
      ? customColors[key]
      : null;
  if (typeof raw === "string" && raw.length > 0) {
    if (HEX_COLOR.test(raw)) return raw;
    if (MACHINE_PALETTE_BY_ID.has(raw)) return MACHINE_PALETTE_BY_ID.get(raw);
    const fromTheme = themeColors?.[raw];
    if (typeof fromTheme === "string" && HEX_COLOR.test(fromTheme)) return fromTheme;
  }
  return defaultMachineColor(key);
}

/**
 * Resolves the active machine, space name, and git branch shown on the left of the Status Bar.
 */
export function resolveStatusContext({ spaces, panes, focused } = {}) {
  const spaceList = Array.isArray(spaces) ? spaces : [];
  const paneList = Array.isArray(panes) ? panes : [];

  const activeSpace =
    (focused?.space ? spaceList.find((s) => s?.id === focused.space) : null) ??
    spaceList.find((s) => s?.active) ??
    null;

  const focusedPane =
    (focused?.pane ? paneList.find((p) => p?.pane === focused.pane) : null) ??
    paneList.find((p) => p?.focused) ??
    null;

  const remoteName =
    typeof activeSpace?.machine === "string" && activeSpace.machine.length > 0
      ? activeSpace.machine
      : null;

  const rawBranch = focusedPane ? focusedPane.branch : activeSpace?.branch;
  const branch = typeof rawBranch === "string" && rawBranch.length > 0 ? rawBranch : null;
  const spaceName =
    typeof activeSpace?.name === "string" && activeSpace.name.length > 0 ? activeSpace.name : null;

  return {
    machineLabel: remoteName ?? "local",
    isRemote: Boolean(remoteName),
    spaceName,
    branch,
  };
}

/**
 * Aggregates agent counts for the Status Bar.
 * `total` is the number of agents waiting for attention (`blocked + done`).
 */
export function aggregateAttention(agents) {
  let blocked = 0;
  let done = 0;
  let working = 0;
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (agent?.status === "blocked") blocked += 1;
    else if (agent?.status === "done") done += 1;
    else if (agent?.status === "working") working += 1;
  }
  return {
    blocked,
    done,
    working,
    total: blocked + done,
  };
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Returns the next waiting agent address in deterministic cyclic order:
 * all `blocked` agents first, then all `done` agents, sorted by address.
 * Returns null when no agent is waiting.
 */
export function pickNextAttentionAgent(agents, currentAddress) {
  const waiting = (Array.isArray(agents) ? agents : [])
    .filter(
      (agent) =>
        typeof agent?.address === "string" &&
        agent.address.length > 0 &&
        (agent.status === "blocked" || agent.status === "done"),
    )
    .sort((a, b) => {
      const rankA = a.status === "blocked" ? 0 : 1;
      const rankB = b.status === "blocked" ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      return compareStrings(a.address, b.address);
    });

  if (waiting.length === 0) return null;
  const currentIndex = waiting.findIndex((agent) => agent.address === currentAddress);
  const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % waiting.length : 0;
  return waiting[nextIndex].address;
}
