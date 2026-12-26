// Pure quota/budget status model, thresholds, hysteresis, and chip selector for hw-quota.

export const QUOTA_CONFIG_KEY = "hw.quota";
export const QUOTA_SUMMARY_KEY = "hw.quota.summary";

export const OFFLINE_POLL_MS = 60 * 1000;
export const ONLINE_POLL_MS = 5 * 60 * 1000;
export const STALE_SHOW_TIME_MS = 30 * 60 * 1000;
export const STALE_DIM_MS = 6 * 60 * 60 * 1000;
export const WARNING_PERCENT = 75;
export const CRITICAL_PERCENT = 90;
export const RESET_DROP_POINTS = 3;
export const RESET_CONFIRM_MS = 10 * 60 * 1000;

export const PROVIDER_IDS = ["claude", "agy", "grok", "opencode", "cursor"];

export const VALID_STATES = new Set([
  "fresh",
  "stale",
  "awaiting_reset",
  "unavailable",
  "unreported",
  "signed_out",
]);

export function parseQuotaConfig(raw) {
  const online = raw?.online && typeof raw.online === "object" ? raw.online : {};
  const out = { online: {} };
  for (const id of PROVIDER_IDS) {
    out.online[id] = Boolean(online[id]);
  }
  return out;
}

export function toggleProviderOnline(config, providerId) {
  const next = parseQuotaConfig(config);
  if (!PROVIDER_IDS.includes(providerId)) return next;
  next.online[providerId] = !next.online[providerId];
  return next;
}

export function classifyReadingState(reading, now = Date.now()) {
  if (!reading) return "unreported";
  if (reading.state && VALID_STATES.has(reading.state) && reading.state !== "fresh") {
    return reading.state;
  }
  if (reading.usedPercent === null || reading.usedPercent === undefined) {
    if (reading.remainingUsd !== null && reading.remainingUsd !== undefined) {
      return reading.measuredAt && now - reading.measuredAt >= STALE_DIM_MS ? "stale" : "fresh";
    }
    if (reading.spentUsd !== null && reading.spentUsd !== undefined) {
      return reading.measuredAt && now - reading.measuredAt >= STALE_DIM_MS ? "stale" : "fresh";
    }
    return "unreported";
  }
  if (reading.measuredAt && now - reading.measuredAt >= STALE_DIM_MS) return "stale";
  return "fresh";
}

export function shouldShowTimestamp(measuredAt, now = Date.now()) {
  if (!Number.isFinite(measuredAt)) return false;
  return now - measuredAt >= STALE_SHOW_TIME_MS;
}

export function severityForWindow(win) {
  if (!win || !Number.isFinite(win.usedPercent)) return "none";
  if (win.usedPercent >= CRITICAL_PERCENT) return "critical";
  if (win.usedPercent >= WARNING_PERCENT) return "warning";
  if (Number.isFinite(win.projectedPercent) && win.projectedPercent > 100) return "warning";
  return "ok";
}

export function computePaceProjection({ usedPercent, resetsAtMs, windowMs, now = Date.now() }) {
  if (!Number.isFinite(usedPercent) || !Number.isFinite(resetsAtMs) || !Number.isFinite(windowMs) || windowMs <= 0) {
    return null;
  }
  const remainingMs = Math.max(0, resetsAtMs - now);
  const elapsedMs = Math.max(windowMs - remainingMs, windowMs * 0.05);
  const projected = (usedPercent / elapsedMs) * windowMs;
  return Math.round(projected);
}

/**
 * Applies reset hysteresis: a drop of >= 3 percentage points is kept pending
 * until confirmed by a second reading >= 10 min later.
 */
export function applyResetHysteresis(previous, nextReading, now = Date.now()) {
  if (!previous || !Number.isFinite(previous.usedPercent) || !Number.isFinite(nextReading?.usedPercent)) {
    return nextReading;
  }
  const drop = previous.usedPercent - nextReading.usedPercent;
  if (drop < RESET_DROP_POINTS) {
    return { ...nextReading, pendingReset: null };
  }
  const pending = previous.pendingReset;
  if (pending && now - pending.at >= RESET_CONFIRM_MS) {
    return { ...nextReading, pendingReset: null };
  }
  return {
    ...previous,
    pendingReset: pending ?? { at: now, candidatePercent: nextReading.usedPercent },
  };
}

export function formatMoney(amount, { estimated = false } = {}) {
  if (!Number.isFinite(amount)) return "—";
  const prefix = estimated ? "~$" : "$";
  return `${prefix}${amount.toFixed(2)}`;
}

export function formatWindowSummary(win) {
  if (!win || !Number.isFinite(win.usedPercent)) return "not reported";
  return `${Math.round(win.usedPercent)}%`;
}

export function selectStatusBarChip(providers, focusedProviderId = null) {
  const list = (Array.isArray(providers) ? providers : []).filter(
    (p) => p && Number.isFinite(p.usedPercent) && p.state !== "unreported",
  );
  if (list.length === 0) return null;

  const focused = focusedProviderId ? list.find((p) => p.provider === focusedProviderId) : null;
  const criticalOrWarn = [...list].sort((a, b) => (b.usedPercent ?? 0) - (a.usedPercent ?? 0))[0];
  const chosen =
    criticalOrWarn && (criticalOrWarn.usedPercent ?? 0) >= WARNING_PERCENT
      ? criticalOrWarn
      : focused ?? criticalOrWarn;

  return {
    provider: chosen.provider,
    label: chosen.shortLabel || chosen.provider,
    percent: Math.round(chosen.usedPercent),
    severity: severityForWindow(chosen),
    stale: chosen.state === "stale",
    text: `${chosen.shortLabel || chosen.provider} ${Math.round(chosen.usedPercent)}%`,
  };
}
