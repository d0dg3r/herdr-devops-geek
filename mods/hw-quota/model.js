// Pure usage model for hw-quota: settings, merging, thresholds, forecast, and wording.

export const QUOTA_CONFIG_KEY = "hw.quota";
export const QUOTA_SUMMARY_KEY = "hw.quota.summary";
export const SUMMARY_VERSION = 2;

export const POLL_MS = 5 * 60 * 1000;
export const TICK_MS = 60 * 1000;
export const BUSY_MAX_MS = 90 * 1000;
export const SHOW_AGE_MS = 15 * 60 * 1000;
export const STALE_MS = 6 * 60 * 60 * 1000;
export const WARNING_PERCENT = 75;
export const CRITICAL_PERCENT = 90;
/** Vorher schwankt die Schätzung zu stark. */
export const FORECAST_MIN_ELAPSED = 0.1;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** IDs der abgeschalteten Agenten; alles andere ist an. */
export function hiddenAgents(config) {
  return Array.isArray(config?.off) ? config.off.filter((id) => typeof id === "string") : [];
}

export function toggleAgent(config, id) {
  const off = hiddenAgents(config);
  return { off: off.includes(id) ? off.filter((other) => other !== id) : [...off, id] };
}

/** Letzter veröffentlichter Stand, auch nach einem Neustart; ältere Formate zählen nicht. */
export function readSummary(raw) {
  if (raw?.v !== SUMMARY_VERSION || !Array.isArray(raw.providers)) return { at: null, busyAt: null, providers: [] };
  return {
    at: Number.isFinite(raw.at) ? raw.at : null,
    busyAt: Number.isFinite(raw.busyAt) ? raw.busyAt : null,
    providers: raw.providers.filter((p) => p && typeof p.id === "string" && Array.isArray(p.windows)),
  };
}

export function isBusy(summary, now) {
  return summary.busyAt !== null && now - summary.busyAt < BUSY_MAX_MS;
}

export function isPollDue(summary, now) {
  return !isBusy(summary, now) && (summary.at === null || now - summary.at >= POLL_MS || summary.at > now);
}

/**
 * Verbindet das Ergebnis einer Abfrage mit dem vorigen Stand. Scheitert sie, bleibt der
 * letzte Wert mit seiner Uhrzeit stehen; ist der Agent nirgends installiert, entfällt die Karte
 * (`null`).
 */
export function mergeOutcome(provider, previous, outcome, now) {
  const base = { id: provider.id, name: provider.name, apps: provider.apps };
  if (outcome.kind === "missing") {
    return outcome.unreachable && previous ? { ...previous, ...base, reason: "Machine not connected" } : null;
  }
  if (outcome.kind === "ok") {
    const { signedOut: _signedOut, ...reading } = outcome.reading;
    return { ...reading, ...base, measuredAt: now };
  }
  const kept = previous && hasValue(previous) ? previous : { plan: null, windows: [], spentUsd: null, measuredAt: null };
  return { ...kept, ...base, reason: outcome.reason };
}

export function hasValue(provider) {
  return provider.windows.length > 0 || Number.isFinite(provider.spentUsd) || Number.isFinite(provider.remainingUsd);
}

export function isStale(provider, now) {
  return Number.isFinite(provider.measuredAt) && now - provider.measuredAt >= STALE_MS;
}

/** Nach dem Zurücksetzen sagt der alte Prozentwert nichts mehr. */
export function isExpired(win, now) {
  return Number.isFinite(win.resetsAtMs) && win.resetsAtMs <= now;
}

export function severityOf(percent) {
  if (!Number.isFinite(percent)) return "none";
  if (percent >= CRITICAL_PERCENT) return "critical";
  return percent >= WARNING_PERCENT ? "warning" : "ok";
}

/** Zeitpunkt, zu dem das Limit beim bisherigen Tempo leer ist, falls das vor dem Zurücksetzen liegt. */
export function emptyAt(win, measuredAt) {
  const { usedPercent, resetsAtMs, windowMs } = win;
  if (![usedPercent, resetsAtMs, windowMs, measuredAt].every(Number.isFinite)) return null;
  if (usedPercent <= 0 || usedPercent >= 100) return null;
  const start = resetsAtMs - windowMs;
  const elapsed = measuredAt - start;
  if (elapsed < windowMs * FORECAST_MIN_ELAPSED || measuredAt >= resetsAtMs) return null;
  const at = start + (elapsed / usedPercent) * 100;
  return at < resetsAtMs ? at : null;
}

const two = (n) => String(n).padStart(2, "0");

export function formatClock(ms) {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function formatDate(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** „Mon 01:00“; ab sechs Tagen Abstand das Datum, sonst wäre der Wochentag zweideutig. */
export function formatMoment(ms, now) {
  if (Math.abs(ms - now) >= 6 * DAY_MS) return `${formatDate(ms)}, ${formatClock(ms)}`;
  return `${DAYS[new Date(ms).getDay()]} ${formatClock(ms)}`;
}

export function formatReset(win, now) {
  if (!Number.isFinite(win.resetsAtMs)) return null;
  const left = win.resetsAtMs - now;
  if (left <= 0) return `reset was due ${formatMoment(win.resetsAtMs, now)}`;
  if (left >= DAY_MS) return `resets ${formatMoment(win.resetsAtMs, now)}`;
  const minutes = Math.max(1, Math.round(left / 60000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `resets in ${[h ? `${h} h` : null, m ? `${m} min` : null].filter(Boolean).join(" ")}`;
}

/** Ganze Prozent; angebrochene Limits zeigen nie „0 %“, volle erst bei 100. */
export function formatPercent(percent) {
  if (percent > 0 && percent < 1) return "<1 %";
  return `${percent < 100 ? Math.min(99, Math.round(percent)) : 100} %`;
}

export function formatMoney(amount, { estimated = false } = {}) {
  return Number.isFinite(amount) ? `${estimated ? "~" : ""}$${amount.toFixed(2)}` : "—";
}

/** Uhrzeit des Werts, sobald er nicht mehr aus der letzten Abfrage stammt. */
export function formatAge(provider, now) {
  if (!Number.isFinite(provider.measuredAt)) return null;
  if (!provider.reason && now - provider.measuredAt < SHOW_AGE_MS) return null;
  const { measuredAt } = provider;
  return `as of ${now - measuredAt < DAY_MS / 2 ? formatClock(measuredAt) : formatMoment(measuredAt, now)}`;
}

/** Fenster nach Modellgruppe, in der Reihenfolge des Agenten. */
export function groupWindows(windows) {
  const groups = [];
  for (const win of windows) {
    const last = groups[groups.length - 1];
    if (last && last.name === win.group) last.windows.push(win);
    else groups.push({ name: win.group, windows: [win] });
  }
  return groups;
}
