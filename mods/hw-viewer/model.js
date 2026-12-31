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

const PATH_CHAR = /[A-Za-z0-9._~+@%/-]/;
const TRAIL_PUNCT = /[:.,;]+$/;

function cleanTerminalLine(line) {
  return String(line ?? "")
    .replace(/[\u2500-\u257F]/g, " ")
    .replace(/^\s+|\s+$/g, "");
}

function stripTrailPunct(value) {
  return String(value ?? "").replace(TRAIL_PUNCT, "");
}

function looksLikePathToken(token) {
  if (!token) return false;
  return token.includes("/") || token.endsWith("-") || token.startsWith(".") || token.startsWith("~");
}

function pathChars(line, fromEnd) {
  const cleaned = fromEnd
    ? stripTrailPunct(cleanTerminalLine(line))
    : cleanTerminalLine(line).replace(/^[:.,;]+/, "");
  if (fromEnd) {
    let end = cleaned.length;
    while (end > 0 && PATH_CHAR.test(cleaned[end - 1])) end -= 1;
    return cleaned.slice(end);
  }
  let end = 0;
  while (end < cleaned.length && PATH_CHAR.test(cleaned[end])) end += 1;
  return stripTrailPunct(cleaned.slice(0, end));
}

function trailingPathToken(line) {
  const token = pathChars(line, true);
  return looksLikePathToken(token) ? token : "";
}

/** Fortsetzung einer umbrochenen Pfadzeile, auch wenn nur der Dateiname folgt. */
function leadingPathContinuation(line, previous) {
  const token = pathChars(line, false);
  if (!token || !previous) return "";
  if (looksLikePathToken(token)) return token;
  if ((previous.endsWith("-") || previous.endsWith("/")) && (token.includes(".") || token.includes("-"))) {
    return token;
  }
  return "";
}

function expandPathFragment(line, fragment) {
  const cleaned = cleanTerminalLine(line);
  const idx = cleaned.indexOf(fragment);
  if (idx < 0) return fragment;
  let start = idx;
  let end = idx + fragment.length;
  while (start > 0 && PATH_CHAR.test(cleaned[start - 1])) start -= 1;
  while (end < cleaned.length && PATH_CHAR.test(cleaned[end])) end += 1;
  const token = stripTrailPunct(cleaned.slice(start, end));
  return token || fragment;
}

function fragmentAtLineStart(line, fragment) {
  const cleaned = cleanTerminalLine(line);
  const idx = cleaned.indexOf(fragment);
  if (idx < 0) return false;
  return cleaned.slice(0, idx).trim() === "";
}

function fragmentAtLineEnd(line, fragment) {
  const cleaned = stripTrailPunct(cleanTerminalLine(line));
  return cleaned.endsWith(fragment);
}

/**
 * Setzt einen per Zeilenumbruch geteilten Dateipfad aus dem Terminaltext wieder zusammen.
 * Liefert längere Treffer zuerst; der geklickte Rohtext bleibt immer enthalten.
 */
export function reconstructWrappedFilePaths(terminalText, raw) {
  const fragment = stripTrailPunct(String(raw ?? "").trim());
  if (!fragment || /[\u0000-\u001f]/.test(fragment)) return [];
  const lines = String(terminalText ?? "").split(/\r?\n/);
  const found = [];
  const add = (path) => {
    const clean = stripTrailPunct(String(path ?? "").trim());
    if (clean && !found.includes(clean)) found.push(clean);
  };

  for (let i = 0; i < lines.length; i += 1) {
    if (!cleanTerminalLine(lines[i]).includes(fragment)) continue;
    let path = expandPathFragment(lines[i], fragment);
    let head = path;
    let tail = path;
    let start = i;
    let end = i;
    for (let n = 0; n < 8; n += 1) {
      if (start === 0 || !fragmentAtLineStart(lines[start], head)) break;
      const prev = trailingPathToken(lines[start - 1]);
      if (!prev) break;
      path = `${prev}${path}`;
      head = prev;
      start -= 1;
    }
    for (let n = 0; n < 8; n += 1) {
      if (end >= lines.length - 1 || !fragmentAtLineEnd(lines[end], tail)) break;
      const next = leadingPathContinuation(lines[end + 1], tail);
      if (!next) break;
      path = `${path}${next}`;
      tail = next;
      end += 1;
    }
    add(path);
  }

  add(fragment);
  return found.sort((a, b) => b.length - a.length || a.localeCompare(b));
}

export function terminalLinesFromRows(rows) {
  if (!Array.isArray(rows)) return [];
  const lines = [];
  let wrap = false;
  for (const row of rows) {
    const text = Array.isArray(row?.cells) ? row.cells.map((cell) => String(cell?.text ?? "")).join("") : "";
    if (wrap && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
    wrap = Boolean(row?.wrapped);
  }
  return lines;
}

/**
 * Mögliche Zielpfade eines Remote-Dateilinks, in Prüfreihenfolge.
 * Umbrochene Pfade aus dem Terminaltext kommen zuerst, danach der Rohtext
 * und die Variante ohne Zeilenangabe. Pfade mit `~/` löst erst die Remote-Shell auf.
 */
export function remoteFileCandidates(click, terminalText = "") {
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

  const raws = reconstructWrappedFilePaths(terminalText, raw);
  if (raws.length === 0) raws.push(raw);
  for (const item of raws) {
    const suffix = LINE_SUFFIX.exec(item);
    if (suffix && suffix.index > 0) {
      add(item, null);
      add(item.slice(0, suffix.index), line ?? (Number(suffix[1] ?? suffix[2]) || null));
    } else {
      add(item, line);
    }
  }
  return found;
}

/**
 * Prüft Kandidaten auf der Remote-Maschine.
 * Fehlt ein relativer Pfad im Terminal-Ordner, sucht die Probe in den
 * Git-Worktrees desselben Repos. Bei mehreren Treffern gewinnt der Worktree,
 * dessen Ordnername einen Ordnerteil des Pfads trägt, sonst der Worktree,
 * dessen Ordner, Branch oder Commit im Terminaltext vorkommt. Gleiche Inhalte
 * dürfen sonst den zuletzt gefundenen Treffer nehmen.
 */
export function buildRemoteFileProbe(candidates, cwd = "", hint = "") {
  const script = [
    'cwd=$1',
    'hint=$2',
    "shift 2",
    "i=0",
    'for p in "$@"; do',
    '  case "$p" in',
    '    "~") p="$HOME" ;;',
    '    "~/"*) p="$HOME/${p#??}" ;;',
    "  esac",
    '  if [ -f "$p" ]; then printf "%s\\n%s" "$i" "$p"; exit 0; fi',
    '  case "$p" in',
    '    "$cwd"/*)',
    '      rel=${p#"$cwd"/}',
    "      n=0",
    '      found=""',
    "      mentioned=0",
    '      pick=""',
    "      named=0",
    '      namedpick=""',
    '      sum=""',
    "      same=1",
    '      if [ -n "$cwd" ] && command -v git >/dev/null 2>&1; then',
    '        wts=$(git -C "$cwd" worktree list --porcelain 2>/dev/null | sed -n "s/^worktree //p")',
    '        while IFS= read -r wt; do',
    '          [ -n "$wt" ] || continue',
    '          hit="$wt/$rel"',
    '          [ -f "$hit" ] || continue',
    "          n=$((n + 1))",
    '          found="$hit"',
    '          this=$(cksum "$hit" 2>/dev/null | awk "{print \\$1\\" \\"\\$2}")',
    '          if [ -z "$sum" ]; then sum=$this; elif [ "$this" != "$sum" ]; then same=0; fi',
    '          base=${wt##*/}',
    '          branch=$(git -C "$wt" rev-parse --abbrev-ref HEAD 2>/dev/null || true)',
    '          sha=$(git -C "$wt" rev-parse --short HEAD 2>/dev/null || true)',
    '          mark=0',
    '          case "$hint" in *"$wt"*|*"$base"*) mark=1 ;; esac',
    '          [ -n "$branch" ] && [ "$branch" != HEAD ] && case "$hint" in *"$branch"*) mark=1 ;; esac',
    '          [ -n "$sha" ] && case "$hint" in *"$sha"*) mark=1 ;; esac',
    '          if [ "$mark" -eq 1 ]; then mentioned=$((mentioned + 1)); pick="$hit"; fi',
    "          seg=0",
    '          oldifs=$IFS',
    "          IFS=/",
    '          for part in $rel; do',
    '            case "$part" in',
    '              *-*) case "$base" in *"$part"*) seg=1 ;; esac ;;',
    "            esac",
    "          done",
    "          IFS=$oldifs",
    '          if [ "$seg" -eq 1 ]; then named=$((named + 1)); namedpick="$hit"; fi',
    '        done <<EOF',
    "$wts",
    "EOF",
    "      fi",
    '      if [ "$n" -eq 1 ]; then printf "%s\\n%s" "$i" "$found"; exit 0; fi',
    '      if [ "$named" -eq 1 ]; then printf "%s\\n%s" "$i" "$namedpick"; exit 0; fi',
    '      if [ "$mentioned" -eq 1 ]; then printf "%s\\n%s" "$i" "$pick"; exit 0; fi',
    '      if [ "$n" -gt 1 ] && [ "$same" -eq 1 ]; then printf "%s\\n%s" "$i" "$found"; exit 0; fi',
    "      ;;",
    "  esac",
    "  i=$((i + 1))",
    "done",
    "exit 1",
  ].join("\n");
  return {
    command: "sh",
    args: ["-c", script, "sh", String(cwd ?? ""), String(hint ?? ""), ...candidates.map((c) => c.path)],
  };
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
