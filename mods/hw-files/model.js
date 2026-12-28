// Pure logic for hw-files (no gpui-* or herdr imports).

export const VIEWER_OPEN_KEY = "hw.viewer.open";
export const MAX_LIST_ENTRIES = 500;

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"]);
const PDF_EXTS = new Set(["pdf"]);
const MARKDOWN_EXTS = new Set(["md", "mdx", "markdown"]);
const BINARY_EXTS = new Set([
  "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar",
  "bin", "exe", "dll", "so", "dylib", "wasm", "o", "a",
  "mp3", "mp4", "mkv", "mov", "wav", "flac", "ogg", "webm",
  "ttf", "otf", "woff", "woff2", "sqlite", "db", "parquet",
]);

function normalizePath(input) {
  if (typeof input !== "string") return "";
  // Beim Auflisten von "/" entsteht "//name".
  const trimmed = input.trim().replace(/\/{2,}/g, "/");
  const clean = trimmed.replace(/\/+$/, "");
  return clean || (trimmed.startsWith("/") ? "/" : "");
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

export function fileExtension(filePath) {
  const clean = String(filePath ?? "").split(/[\\/]/).pop() ?? "";
  const idx = clean.lastIndexOf(".");
  if (idx <= 0 || idx === clean.length - 1) return "";
  return clean.slice(idx + 1).toLowerCase();
}

export function classifyFileKind(filePath) {
  const ext = fileExtension(filePath);
  if (IMAGE_EXTS.has(ext)) return "image";
  if (PDF_EXTS.has(ext)) return "pdf";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (BINARY_EXTS.has(ext)) return "binary";
  return "code";
}

export function resolveBrowseTarget({ spaces = [], panes = [], focused = null } = {}) {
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
  const cwd = normalizePath(focusedPane?.cwd || focused?.cwd || activeSpace?.folder || "");
  if (!cwd) return null;
  const machine =
    typeof activeSpace?.machine === "string" && activeSpace.machine.length > 0
      ? activeSpace.machine
      : null;
  return { cwd, machine };
}

export function buildListDirCommand(dirPath, { maxEntries = MAX_LIST_ENTRIES } = {}) {
  const clean = normalizePath(dirPath);
  const quoted = shellQuote(clean);
  const cap = Math.max(10, Math.min(2000, Math.floor(maxEntries)));
  const script = [
    `DIR=${quoted}`,
    'if [ ! -d "$DIR" ]; then exit 2; fi',
    'count=0',
    'for entry in "$DIR"/* "$DIR"/.*; do',
    '  [ -e "$entry" ] || continue',
    '  base=${entry##*/}',
    '  case "$base" in .|..|node_modules|.git) continue ;; esac',
    '  if [ -d "$entry" ]; then kind="dir"; else kind="file"; fi',
    '  printf "%s\\t%s\\t%s\\n" "$kind" "$base" "$entry"',
    '  count=$((count + 1))',
    `  if [ "$count" -ge ${cap} ]; then printf "__TRUNCATED__\\n"; break; fi`,
    'done',
  ].join("\n");
  return { command: "sh", args: ["-c", script] };
}

export function parseListDirOutput(stdout) {
  const entries = [];
  let truncated = false;
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    if (!rawLine) continue;
    if (rawLine === "__TRUNCATED__") {
      truncated = true;
      continue;
    }
    const [kind, name, fullPath] = rawLine.split("\t");
    if (!name || !fullPath) continue;
    const isDir = kind === "dir";
    entries.push({
      kind: isDir ? "dir" : "file",
      name,
      path: normalizePath(fullPath),
      fileKind: isDir ? null : classifyFileKind(name),
    });
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return { entries, truncated };
}

export function filterEntries(entries, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return Array.isArray(entries) ? entries : [];
  return (Array.isArray(entries) ? entries : []).filter((entry) =>
    String(entry?.name ?? "").toLowerCase().includes(q),
  );
}

export function parentDirectory(dirPath) {
  const clean = normalizePath(dirPath);
  if (!clean || clean === "/") return null;
  const idx = clean.lastIndexOf("/");
  if (idx < 0) return null;
  return idx === 0 ? "/" : clean.slice(0, idx);
}

export function openInViewerPayload({ path, machine = null, keep = false, line = null, nonce = Date.now() } = {}) {
  const cleanPath = normalizePath(path);
  return {
    kind: classifyFileKind(cleanPath),
    target: cleanPath,
    machine: typeof machine === "string" && machine.length > 0 ? machine : null,
    keep: Boolean(keep),
    line: Number.isInteger(line) && line > 0 ? line : null,
    nonce,
  };
}
