// Pure tab state machine and link-routing logic for hw-viewer (no gpui-* or herdr imports).

export const MAX_TABS = 12;
export const VIEWER_OPEN_KEY = "hw.viewer.open";
export const VIEWER_LINK_MODE_KEY = "hw.viewer.linkMode";
export const LINK_MODES = ["ask", "internal", "external"];
export const LINK_MODE_LABELS = {
  ask: "Links: Ask",
  internal: "Links: Internal",
  external: "Links: External",
};

export function parseLinkMode(raw) {
  return LINK_MODES.includes(raw) ? raw : "ask";
}

export function cycleLinkMode(raw) {
  const current = parseLinkMode(raw);
  const idx = LINK_MODES.indexOf(current);
  return LINK_MODES[(idx + 1) % LINK_MODES.length];
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"]);
const PDF_EXTS = new Set(["pdf"]);
const MARKDOWN_EXTS = new Set(["md", "mdx", "markdown"]);
const BINARY_EXTS = new Set([
  "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar",
  "bin", "exe", "dll", "so", "dylib", "wasm", "o", "a",
  "mp3", "mp4", "mkv", "mov", "wav", "flac", "ogg", "webm",
  "ttf", "otf", "woff", "woff2", "sqlite", "db", "parquet",
]);

export function classifyViewerKind(target) {
  if (/^https?:\/\//i.test(String(target ?? ""))) return "browser";
  const base = String(target ?? "").split(/[\\/]/).pop() ?? "";
  const idx = base.lastIndexOf(".");
  const ext = idx > 0 && idx < base.length - 1 ? base.slice(idx + 1).toLowerCase() : "";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (PDF_EXTS.has(ext)) return "pdf";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (BINARY_EXTS.has(ext)) return "binary";
  return "code";
}

export function tabKey({ kind, machine = null, target, incognito = false }) {
  const m = typeof machine === "string" && machine.length > 0 ? machine : "local";
  const prefix = kind === "browser" && incognito ? "browser-incognito" : kind;
  return `${prefix}::${m}::${target}`;
}

export function tabTitle(target, kind) {
  const raw = String(target ?? "");
  if (kind === "browser") {
    try {
      const host = raw.replace(/^https?:\/\//i, "").split("/")[0];
      return host || raw;
    } catch {
      return raw;
    }
  }
  const clean = raw.replace(/\/+$/, "");
  const parts = clean.split("/");
  return parts[parts.length - 1] || clean || "Tab";
}

export function createInitialViewerState() {
  return { tabs: [], activeId: null };
}

/**
 * Opens or focuses a tab in the hw-viewer tab state machine:
 * - Deduplicates by (kind, machine, target).
 * - Promotes preview tab to keep tab when `keep: true`.
 * - Single preview tab is replaced when opening a new preview tab.
 * - Caps total tabs at MAX_TABS (evicting oldest non-active tab).
 */
export function openViewerTab(
  state,
  { kind, target, machine = null, keep = false, line = null, title, incognito = false } = {},
  { maxTabs = MAX_TABS } = {},
) {
  const safeTarget = String(target ?? "").trim();
  if (!safeTarget) return state ?? createInitialViewerState();
  const resolvedKind = kind || classifyViewerKind(safeTarget);
  const normMachine = typeof machine === "string" && machine.length > 0 ? machine : null;
  const isIncognito = resolvedKind === "browser" && Boolean(incognito);
  const id = tabKey({ kind: resolvedKind, machine: normMachine, target: safeTarget, incognito: isIncognito });
  const tabs = Array.isArray(state?.tabs) ? state.tabs.map((t) => ({ ...t })) : [];

  const existingIdx = tabs.findIndex((t) => t.id === id);
  if (existingIdx >= 0) {
    const existing = tabs[existingIdx];
    existing.keep = existing.keep || Boolean(keep);
    if (Number.isInteger(line) && line > 0) existing.line = line;
    if (title) existing.title = title;
    return { tabs, activeId: existing.id };
  }

  const newTab = {
    id,
    kind: resolvedKind,
    target: safeTarget,
    machine: normMachine,
    incognito: isIncognito,
    title: title || tabTitle(safeTarget, resolvedKind),
    keep: Boolean(keep),
    line: Number.isInteger(line) && line > 0 ? line : null,
    pdfPage: 1,
    pdfPages: null,
    pdfMode: "render", // "render" | "text"
    markdownRaw: false,
    zoom: 1,
  };

  if (!newTab.keep) {
    const previewIdx = tabs.findIndex((t) => !t.keep);
    if (previewIdx >= 0) {
      tabs.splice(previewIdx, 1, newTab);
      return { tabs, activeId: newTab.id };
    }
  }

  tabs.push(newTab);
  while (tabs.length > maxTabs) {
    const evictIdx = tabs.findIndex((t) => !t.keep && t.id !== newTab.id);
    if (evictIdx >= 0) {
      tabs.splice(evictIdx, 1);
    } else {
      const oldestIdx = tabs.findIndex((t) => t.id !== newTab.id);
      if (oldestIdx >= 0) tabs.splice(oldestIdx, 1);
      else break;
    }
  }
  return { tabs, activeId: newTab.id };
}

export function closeViewerTab(state, tabId) {
  const tabs = Array.isArray(state?.tabs) ? state.tabs.filter((t) => t.id !== tabId) : [];
  if (tabs.length === 0) return { tabs: [], activeId: null };
  if (state?.activeId !== tabId) return { tabs, activeId: state.activeId };
  const oldIdx = state.tabs.findIndex((t) => t.id === tabId);
  const nextIdx = Math.min(Math.max(0, oldIdx), tabs.length - 1);
  return { tabs, activeId: tabs[nextIdx].id };
}

export function promoteViewerTab(state, tabId) {
  const tabs = (state?.tabs ?? []).map((t) => (t.id === tabId ? { ...t, keep: true } : t));
  return { tabs, activeId: state?.activeId ?? null };
}

export function updateViewerTab(state, tabId, patch) {
  const tabs = (state?.tabs ?? []).map((t) => (t.id === tabId ? { ...t, ...patch } : t));
  return { tabs, activeId: state?.activeId ?? null };
}

export function stepPdfPage(tab, delta) {
  const total = Number.isInteger(tab?.pdfPages) && tab.pdfPages > 0 ? tab.pdfPages : null;
  const current = Number.isInteger(tab?.pdfPage) && tab.pdfPage > 0 ? tab.pdfPage : 1;
  const next = current + delta;
  if (next < 1) return 1;
  if (total !== null && next > total) return total;
  return next;
}

export function parseLinkClickToRequest(click) {
  if (!click || !click.link) return null;
  const urlCandidate = click.link.url || click.link.raw || "";
  if (click.link.kind === "url" && /^https?:\/\//i.test(urlCandidate)) {
    return {
      kind: "browser",
      target: urlCandidate,
      machine: null,
      keep: true,
      line: null,
    };
  }
  if (click.link.kind === "file" && click.link.path) {
    return {
      kind: classifyViewerKind(click.link.path),
      target: click.link.path,
      machine: click.source?.machine ?? null,
      keep: false,
      line: Number.isInteger(click.link.line) && click.link.line > 0 ? click.link.line : null,
    };
  }
  return null;
}

// Herdr liefert für Dateilinks in Remote-Terminals immer path: null.
export function isUnresolvedRemoteFile(click) {
  return click?.link?.kind === "file" && !click.link.path && Boolean(click.source?.machine);
}

const LINE_SUFFIX = /(?::(\d+)(?::\d+|-\d+)?:?|#L(\d+)(?:-L?\d+)?)$/;

function normalizeRemotePath(input) {
  const home = input === "~" || input.startsWith("~/");
  const parts = [];
  for (const part of (home ? input.slice(1) : input).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
      else if (home) parts.push("..");
      continue;
    }
    parts.push(part);
  }
  if (home) return parts.length > 0 ? `~/${parts.join("/")}` : "~";
  return `/${parts.join("/")}`;
}

function absoluteRemotePath(raw, cwd) {
  if (raw.startsWith("/") || raw === "~" || raw.startsWith("~/")) return normalizeRemotePath(raw);
  if (typeof cwd !== "string" || !cwd.startsWith("/")) return null;
  return normalizeRemotePath(`${cwd}/${raw}`);
}

function parseFileUri(raw) {
  const rest = raw.replace(/^file:/i, "");
  const withoutHost = rest.startsWith("//") ? rest.slice(2).replace(/^[^/]*/, "") : rest;
  const [beforeHash, fragment = ""] = withoutHost.split("#");
  const encoded = beforeHash.split("?")[0];
  let decoded = encoded;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {}
  const anchor = /^L(\d+)/.exec(fragment);
  return { path: decoded, line: anchor ? Number(anchor[1]) : null };
}

/**
 * Mögliche Zielpfade eines Remote-Dateilinks, in Prüfreihenfolge.
 * Der wörtliche Dateiname kommt zuerst, danach die Variante ohne Zeilenangabe.
 * Pfade mit `~/` löst erst die Remote-Shell auf.
 */
export function remoteFileCandidates(click) {
  if (!isUnresolvedRemoteFile(click)) return [];
  const raw = String(click.link.raw ?? "").trim();
  if (!raw || /[\u0000-\u001f]/.test(raw)) return [];
  const cwd = click.source.cwd;
  const line = Number.isInteger(click.link.line) && click.link.line > 0 ? click.link.line : null;
  const found = [];
  const add = (path, at) => {
    const resolved = path ? absoluteRemotePath(path, cwd) : null;
    if (resolved && !found.some((c) => c.path === resolved)) found.push({ path: resolved, line: at });
  };

  if (/^file:/i.test(raw)) {
    const uri = parseFileUri(raw);
    if (uri.path.startsWith("/")) add(uri.path, line ?? uri.line);
    return found;
  }

  const suffix = LINE_SUFFIX.exec(raw);
  if (suffix && suffix.index > 0) {
    add(raw, null);
    add(raw.slice(0, suffix.index), line ?? (Number(suffix[1] ?? suffix[2]) || null));
  } else {
    add(raw, line);
  }
  return found;
}

/** Gibt den Index des ersten vorhandenen regulären Kandidaten und dessen absoluten Pfad aus. */
export function buildRemoteFileProbe(candidates) {
  const script = [
    "i=0",
    'for p in "$@"; do',
    '  case "$p" in',
    '    "~") p="$HOME" ;;',
    '    "~/"*) p="$HOME/${p#??}" ;;',
    "  esac",
    '  if [ -f "$p" ]; then printf "%s\\n%s" "$i" "$p"; exit 0; fi',
    "  i=$((i + 1))",
    "done",
    "exit 1",
  ].join("\n");
  return { command: "sh", args: ["-c", script, "sh", ...candidates.map((c) => c.path)] };
}

export function resolveRemoteFileClick(click, candidates, stdout) {
  const out = String(stdout ?? "");
  const cut = out.indexOf("\n");
  if (cut < 0) return null;
  const candidate = candidates[Number(out.slice(0, cut))];
  const path = out.slice(cut + 1);
  if (!candidate || !path.startsWith("/")) return null;
  return {
    ...click,
    link: { ...click.link, path: normalizeRemotePath(path), line: candidate.line ?? undefined },
  };
}

export function resolveLinkAction(click, linkMode) {
  const req = parseLinkClickToRequest(click);
  if (!req) return { action: "pass" };
  if (req.kind !== "browser") return { action: "internal", req };
  const mode = parseLinkMode(linkMode);
  if (mode === "external") return { action: "pass" };
  if (mode === "internal") return { action: "internal", req };
  return { action: "ask", url: req.target };
}

export function formatLineSlice(text, targetLine, maxChars = 400000) {
  const raw = String(text ?? "");
  const sliced = raw.length > maxChars ? raw.slice(0, maxChars) : raw;
  const truncated = raw.length > maxChars;
  return {
    text: sliced,
    truncated,
    highlightLine: Number.isInteger(targetLine) && targetLine > 0 ? targetLine : null,
  };
}
