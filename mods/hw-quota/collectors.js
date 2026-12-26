// Pure, ToS-safe official quota/usage parsers (no gpui-* or herdr imports, zero OAuth/cookie scraping).

import { computePaceProjection } from "./model.js";

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_DROPIN_FILES = 32;
export const MAX_DROPIN_BYTES = 8 * 1024;

function parseResetMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Parses Claude Code statusline cache JSON (`~/.claude/statusline/.usage-cache.json`).
 * NEVER touches `~/.claude/.credentials.json` or consumer OAuth endpoints.
 */
export function parseClaudeStatuslineCache(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") {
    return { provider: "claude", shortLabel: "claude", state: "unreported", source: "statusline", windows: [], usedPercent: null };
  }
  const limits = raw.rate_limits ?? raw.rateLimits ?? {};
  const windows = [];
  for (const [key, label, windowMs] of [
    ["five_hour", "5h", FIVE_HOURS_MS],
    ["seven_day", "7d", SEVEN_DAYS_MS],
  ]) {
    const entry = limits[key];
    if (!entry || typeof entry !== "object") continue;
    const pct = Number(entry.used_percentage ?? entry.utilization ?? entry.usedPercent);
    if (!Number.isFinite(pct)) continue;
    const normalizedPct = pct <= 1 && entry.fraction ? pct * 100 : pct;
    const resetsAtMs = parseResetMs(entry.resets_at ?? entry.resetsAt);
    windows.push({
      id: key,
      label,
      usedPercent: Math.max(0, Math.min(100, normalizedPct)),
      resetsAtMs,
      projectedPercent: computePaceProjection({ usedPercent: normalizedPct, resetsAtMs, windowMs, now }),
    });
  }
  const primary = windows.find((w) => w.id === "seven_day") ?? windows[0] ?? null;
  const cost = Number(raw.cost?.total_cost_usd ?? raw.totalCostUSD);
  return {
    provider: "claude",
    shortLabel: "claude",
    state: primary ? "fresh" : "unreported",
    source: "statusline",
    measuredAt: parseResetMs(raw.updated_at ?? raw.at) ?? now,
    windows,
    usedPercent: primary?.usedPercent ?? null,
    projectedPercent: primary?.projectedPercent ?? null,
    spentUsd: Number.isFinite(cost) ? cost : null,
    estimated: false,
  };
}

/**
 * Parses `agy usage --json` output (`command.data.groups[].buckets[]`).
 */
export function parseAgyUsageJson(raw, now = Date.now()) {
  const groups = raw?.command?.data?.groups ?? raw?.groups ?? [];
  if (!Array.isArray(groups) || groups.length === 0) {
    return { provider: "agy", shortLabel: "agy", state: "unreported", source: "cli", windows: [], usedPercent: null };
  }
  const windows = [];
  for (const group of groups) {
    const gName = String(group?.id ?? group?.name ?? "default");
    for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
      const remaining = Number(bucket?.remaining_fraction ?? bucket?.remainingFraction);
      if (!Number.isFinite(remaining)) continue;
      const usedPercent = Math.max(0, Math.min(100, (1 - remaining) * 100));
      const isWeekly = String(bucket?.window ?? "").includes("week") || String(bucket?.window ?? "") === "7d";
      const resetsAtMs = parseResetMs(bucket?.reset_time ?? bucket?.resetTime);
      windows.push({
        id: `${gName}:${bucket?.window ?? "bucket"}`,
        label: `${gName} ${isWeekly ? "7d" : "5h"}`,
        usedPercent,
        resetsAtMs,
        projectedPercent: computePaceProjection({
          usedPercent,
          resetsAtMs,
          windowMs: isWeekly ? SEVEN_DAYS_MS : FIVE_HOURS_MS,
          now,
        }),
      });
    }
  }
  const highest = [...windows].sort((a, b) => b.usedPercent - a.usedPercent)[0] ?? null;
  return {
    provider: "agy",
    shortLabel: "agy",
    state: highest ? "fresh" : "unreported",
    source: "cli",
    measuredAt: now,
    windows,
    usedPercent: highest?.usedPercent ?? null,
    projectedPercent: highest?.projectedPercent ?? null,
    remainingUsd: null,
    estimated: false,
  };
}

/**
 * Parses `grok usage --json` output safely across v1/v2 schemas.
 */
export function parseGrokUsageJson(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") {
    return { provider: "grok", shortLabel: "grok", state: "unreported", source: "cli", windows: [], usedPercent: null };
  }
  const pct = Number(raw.usedPercent ?? raw.used_percent ?? raw.percent);
  if (!Number.isFinite(pct)) {
    return { provider: "grok", shortLabel: "grok", state: "unreported", source: "cli", windows: [], usedPercent: null };
  }
  const resetsAtMs = parseResetMs(raw.resetsAt ?? raw.resets_at);
  const windowMs = raw.period === "weekly" ? SEVEN_DAYS_MS : FIVE_HOURS_MS;
  const win = {
    id: raw.period || "plan",
    label: raw.period === "weekly" ? "7d" : "plan",
    usedPercent: Math.max(0, Math.min(100, pct)),
    resetsAtMs,
    projectedPercent: computePaceProjection({ usedPercent: pct, resetsAtMs, windowMs, now }),
  };
  return {
    provider: "grok",
    shortLabel: "grok",
    state: "fresh",
    source: "cli",
    measuredAt: now,
    windows: [win],
    usedPercent: win.usedPercent,
    projectedPercent: win.projectedPercent,
    estimated: false,
  };
}

/**
 * Parses `opencode stats --json` (usage-only local spend/token history; no plan cap).
 */
export function parseOpenCodeStatsJson(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object") {
    return { provider: "opencode", shortLabel: "oc", state: "unreported", source: "local_stats", windows: [], usedPercent: null };
  }
  const cost = Number(raw.totalCost ?? raw.cost ?? raw.total_cost_usd);
  return {
    provider: "opencode",
    shortLabel: "oc",
    state: Number.isFinite(cost) ? "fresh" : "unreported",
    source: "local_stats",
    measuredAt: now,
    windows: [],
    usedPercent: null,
    spentUsd: Number.isFinite(cost) ? cost : null,
    remainingUsd: null,
    estimated: false,
  };
}

/**
 * Cursor Individual has no safe official quota API (cookie scraping is forbidden).
 * Only Team Admin API readings may populate values.
 */
export function cursorIndividualUnreported() {
  return {
    provider: "cursor",
    shortLabel: "cursor",
    state: "unreported",
    source: "none",
    measuredAt: null,
    windows: [],
    usedPercent: null,
    remainingUsd: null,
    estimated: false,
    note: "Kein offizieller Individual-Quota-Endpunkt (Cookie-Scraping deaktiviert).",
  };
}

/**
 * Parses drop-in quota files (`~/.local/state/herdr-usage/quotas/*.json`, schema `v: 1`).
 */
export function parseDropInQuota(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || raw.v !== 1 || !raw.provider) return null;
  const pct = Number(raw.usedPercent ?? raw.used_percent);
  const remainingUsd = Number(raw.remainingUsd ?? raw.remaining_usd);
  const hasPct = Number.isFinite(pct);
  const hasUsd = Number.isFinite(remainingUsd);
  if (!hasPct && !hasUsd) return null;
  return {
    provider: String(raw.provider).toLowerCase(),
    shortLabel: String(raw.shortLabel || raw.provider).toLowerCase().slice(0, 8),
    state: "fresh",
    source: "dropin",
    measuredAt: parseResetMs(raw.measuredAt ?? raw.at) ?? now,
    windows: hasPct
      ? [
          {
            id: "dropin",
            label: String(raw.window || "limit"),
            usedPercent: Math.max(0, Math.min(100, pct)),
            resetsAtMs: parseResetMs(raw.resetsAt ?? raw.resets_at),
            projectedPercent: null,
          },
        ]
      : [],
    usedPercent: hasPct ? Math.max(0, Math.min(100, pct)) : null,
    remainingUsd: hasUsd ? remainingUsd : null,
    estimated: Boolean(raw.estimated),
  };
}
