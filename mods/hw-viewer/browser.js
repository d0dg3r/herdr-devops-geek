// Pure embedded-browser protocol, URL validation, input mapping, and lifecycle logic for hw-viewer.

export const BROWSER_STATES = new Set([
  "idle",
  "starting",
  "ready",
  "paused",
  "error",
  "unavailable",
]);

export function normalizeBrowserUrl(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^(localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/.*)?$/i.test(raw)) {
    return `http://${raw}`;
  }
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/.*)?$/i.test(raw)) {
    return `https://${raw}`;
  }
  return null;
}

export function isAllowedBrowserUrl(url) {
  return /^https?:\/\//i.test(String(url ?? "").trim());
}

/** The address for the system browser, without the one-time tokens of a Cloudflare check. */
export function externalBrowserUrl(url) {
  const raw = String(url ?? "");
  const [, base, query, hash] = /^([^?#]*)(?:\?([^#]*))?(#.*)?$/s.exec(raw);
  if (query === undefined) return raw;
  const kept = query.split("&").filter((part) => !part.startsWith("__cf_chl_"));
  return `${base}${kept.length > 0 ? `?${kept.join("&")}` : ""}${hash ?? ""}`;
}

export function serializeSidecarCommand(cmd) {
  if (!cmd || typeof cmd !== "object" || typeof cmd.type !== "string") {
    throw new Error("Invalid sidecar command");
  }
  return `${JSON.stringify(cmd)}\n`;
}

export function parseSidecarEvent(line) {
  const raw = String(line ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function mapPointerToViewport({ x, y, zoom = 1, viewportWidth = 800, viewportHeight = 600 } = {}) {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const maxW = Math.max(1, Math.round(viewportWidth));
  const maxH = Math.max(1, Math.round(viewportHeight));
  const mappedX = Math.max(0, Math.min(maxW, Math.round((Number(x) || 0) / safeZoom)));
  const mappedY = Math.max(0, Math.min(maxH, Math.round((Number(y) || 0) / safeZoom)));
  return { x: mappedX, y: mappedY };
}

export function transitionBrowserState(current, event) {
  const state = BROWSER_STATES.has(current) ? current : "idle";
  switch (event?.type) {
    case "start":
      return "starting";
    case "ready":
      return "ready";
    case "pause":
      return state === "ready" || state === "starting" ? "paused" : state;
    case "resume":
      return state === "paused" ? "ready" : state;
    case "unavailable":
      return "unavailable";
    case "error":
      return "error";
    case "stop":
      return "idle";
    default:
      return state;
  }
}

export function shouldPauseBrowser({ windowVisible = true, tabActive = false, panelVisible = true } = {}) {
  return windowVisible === false || !tabActive || !panelVisible;
}

export function browserFrameRelPath(tabHash) {
  const safe = String(tabHash ?? "tab").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "tab";
  return `data/hw-viewer/browser-${safe}.png`;
}

export function mapElementPointer({
  localPosition,
  bounds,
  viewportWidth = 900,
  viewportHeight = 640,
} = {}) {
  const maxW = Math.max(1, Math.round(viewportWidth));
  const maxH = Math.max(1, Math.round(viewportHeight));
  const lx = Number(localPosition?.x) || 0;
  const ly = Number(localPosition?.y) || 0;
  const bw = Number(bounds?.width) || 0;
  const bh = Number(bounds?.height) || 0;
  const rawX = bw > 0 ? (lx / bw) * maxW : lx;
  const rawY = bh > 0 ? (ly / bh) * maxH : ly;
  return {
    x: Math.max(0, Math.min(maxW, Math.round(rawX))),
    y: Math.max(0, Math.min(maxH, Math.round(rawY))),
  };
}

const SPECIAL_KEY_MAP = {
  enter: "Enter",
  return: "Enter",
  backspace: "Backspace",
  tab: "Tab",
  escape: "Escape",
  esc: "Escape",
  delete: "Delete",
  up: "ArrowUp",
  arrowup: "ArrowUp",
  down: "ArrowDown",
  arrowdown: "ArrowDown",
  left: "ArrowLeft",
  arrowleft: "ArrowLeft",
  right: "ArrowRight",
  arrowright: "ArrowRight",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  space: " ",
};

const BARE_MODIFIER_KEYS = new Set([
  "shift",
  "control",
  "ctrl",
  "alt",
  "option",
  "platform",
  "meta",
  "super",
  "cmd",
  "win",
]);

export function mapKeyEventToSidecarCommand(event) {
  if (!event || typeof event !== "object") return null;
  const rawKey = String(event.key ?? "").toLowerCase();
  if (!rawKey || BARE_MODIFIER_KEYS.has(rawKey)) return null;
  const mods = event.modifiers ?? {};
  const hasCtrlOrMeta = Boolean(mods.control || mods.platform);

  if (Object.hasOwn(SPECIAL_KEY_MAP, rawKey)) {
    const mapped = SPECIAL_KEY_MAP[rawKey];
    const text = mapped === " " ? " " : mapped === "Enter" ? "\r" : undefined;
    return { type: "key", key: mapped, text, modifiers: mods };
  }

  const keyChar = typeof event.key_char === "string" && event.key_char.length > 0 ? event.key_char : null;
  if (keyChar && !hasCtrlOrMeta) {
    return { type: "key", key: keyChar, text: keyChar, modifiers: mods };
  }

  if (rawKey.length === 1 && !hasCtrlOrMeta) {
    return { type: "key", key: rawKey, text: rawKey, modifiers: mods };
  }

  return null;
}
