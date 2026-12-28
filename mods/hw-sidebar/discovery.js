// Pure Git repository auto-discovery logic for hw-sidebar (no gpui-* or herdr imports).

export const DISCOVERY_KEY = "hw.discovery";
export const DISCOVERY_CACHE_KEY = "hw-sidebar.discoveryCache.v1";
export const FOLDED_SUBFOLDERS_KEY = "hw-sidebar.foldedSubfolders.v1";
export const DEFAULT_MAX_DEPTH = 10;
export const SKIP_DIRS = new Set(["node_modules", "target", "dist", ".venv", ".git", "build", "vendor", ".cache"]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeMachine(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : null;
}

export function normalizePath(input) {
  if (typeof input !== "string") return "";
  const trimmed = input.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/\/+$/, "");
  return stripped.length > 0 ? stripped : "/";
}

export function canonicalRepoKey(machine, folderPath) {
  return `${normalizeMachine(machine) ?? "local"}::${normalizePath(folderPath)}`;
}

function clampDepth(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_MAX_DEPTH;
  return Math.max(1, Math.min(20, Math.floor(num)));
}

function uniqueStrings(list) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    const clean = normalizePath(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function parseDiscoveryConfig(raw) {
  if (!isPlainObject(raw)) return { roots: [] };
  const roots = [];
  const seenIds = new Set();
  for (const entry of Array.isArray(raw.roots) ? raw.roots : []) {
    if (!isPlainObject(entry)) continue;
    const path = normalizePath(entry.path);
    const folderId = typeof entry.folderId === "string" ? entry.folderId.trim() : "";
    if (!path || !folderId) continue;
    const id =
      typeof entry.id === "string" && entry.id.trim().length > 0
        ? entry.id.trim()
        : `dr:${normalizeMachine(entry.machine) ?? "local"}:${folderId}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    roots.push({
      id,
      folderId,
      path,
      machine: normalizeMachine(entry.machine),
      maxDepth: clampDepth(entry.maxDepth),
      includeWorktrees: entry.includeWorktrees !== false,
      ignored: uniqueStrings(entry.ignored),
    });
  }
  return { roots };
}

export function serializeDiscoveryConfig(config) {
  return parseDiscoveryConfig(config);
}

export function bindFolderToDiscoveryRoot(
  config,
  { folderId, path, machine = null, maxDepth = DEFAULT_MAX_DEPTH, includeWorktrees = true, id } = {},
) {
  const next = parseDiscoveryConfig(config);
  const cleanPath = normalizePath(path);
  const cleanFolderId = typeof folderId === "string" ? folderId.trim() : "";
  if (!cleanPath || !cleanFolderId) return next;
  const cleanMachine = normalizeMachine(machine);
  const rootId =
    typeof id === "string" && id.trim().length > 0
      ? id.trim()
      : `dr:${cleanMachine ?? "local"}:${cleanFolderId}`;

  const existing = next.roots.find((r) => r.folderId === cleanFolderId);
  if (existing) {
    next.roots = next.roots.map((r) =>
      r.folderId === cleanFolderId
        ? {
            ...r,
            path: cleanPath,
            machine: cleanMachine,
            maxDepth: clampDepth(maxDepth),
            includeWorktrees: includeWorktrees !== false,
          }
        : r,
    );
    return next;
  }

  next.roots.push({
    id: rootId,
    folderId: cleanFolderId,
    path: cleanPath,
    machine: cleanMachine,
    maxDepth: clampDepth(maxDepth),
    includeWorktrees: includeWorktrees !== false,
    ignored: [],
  });
  return next;
}

/**
 * Non-destructive unlink: removes only the Discovery Root binding.
 * Open spaces in `space.folders` remain completely untouched.
 */
export function unlinkDiscoveryRoot(config, folderId) {
  const next = parseDiscoveryConfig(config);
  next.roots = next.roots.filter((r) => r.folderId !== folderId);
  return next;
}

export function ignoreDiscoveredRepo(config, folderId, repoPath) {
  const next = parseDiscoveryConfig(config);
  const clean = normalizePath(repoPath);
  if (!clean) return next;
  next.roots = next.roots.map((r) => {
    if (r.folderId !== folderId) return r;
    if (r.ignored.includes(clean)) return r;
    return { ...r, ignored: [...r.ignored, clean] };
  });
  return next;
}

export function unhideDiscoveredRepo(config, folderId, repoPath) {
  const next = parseDiscoveryConfig(config);
  const clean = normalizePath(repoPath);
  next.roots = next.roots.map((r) => {
    if (r.folderId !== folderId) return r;
    return { ...r, ignored: r.ignored.filter((p) => p !== clean) };
  });
  return next;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

/**
 * Builds a POSIX `sh -c` command that discovers Git repositories and worktrees
 * up to `maxDepth` below `path`, skipping build/dependency folders and never
 * descending into submodules once a `.git` directory is found.
 * Output format (tab-separated): `<repoPath>\t<worktree|repo>\t<remoteUrl>`
 */
export function buildDiscoveryScanCommand({
  path: rootPath,
  maxDepth = DEFAULT_MAX_DEPTH,
  includeWorktrees = true,
} = {}) {
  const cleanRoot = normalizePath(rootPath);
  const depth = clampDepth(maxDepth);
  const wantWt = includeWorktrees !== false ? "1" : "0";
  const script = [
    `ROOT=${shellQuote(cleanRoot)}`,
    `MAX_DEPTH=${depth}`,
    `INCLUDE_WT=${wantWt}`,
    'if [ ! -d "$ROOT" ]; then exit 2; fi',
    "scan_dir() {",
    '  local dir="$1" depth="$2" child base remote first',
    '  if [ -d "$dir/.git" ] && [ ! -L "$dir/.git" ]; then',
    '    remote=$(git -C "$dir" remote get-url origin 2>/dev/null || true)',
    '    if [ -z "$remote" ]; then',
    '      first=$(git -C "$dir" remote 2>/dev/null | head -n 1 || true)',
    '      if [ -n "$first" ]; then remote=$(git -C "$dir" remote get-url "$first" 2>/dev/null || true); fi',
    "    fi",
    '    printf "%s\\trepo\\t%s\\n" "$dir" "$remote"',
    "    return",
    "  fi",
    '  if [ -f "$dir/.git" ] && [ ! -L "$dir/.git" ] && grep -q "^gitdir:" "$dir/.git" 2>/dev/null; then',
    '    if [ "$INCLUDE_WT" = "1" ]; then',
    '      remote=$(git -C "$dir" remote get-url origin 2>/dev/null || true)',
    '      if [ -z "$remote" ]; then',
    '        first=$(git -C "$dir" remote 2>/dev/null | head -n 1 || true)',
    '        if [ -n "$first" ]; then remote=$(git -C "$dir" remote get-url "$first" 2>/dev/null || true); fi',
    "      fi",
    '      printf "%s\\tworktree\\t%s\\n" "$dir" "$remote"',
    "    fi",
    "    return",
    "  fi",
    '  if [ "$depth" -ge "$MAX_DEPTH" ]; then return; fi',
    '  for child in "$dir"/*; do',
    '    [ -L "$child" ] && continue',
    '    [ -d "$child" ] || continue',
    '    base=${child##*/}',
    '    case "$base" in node_modules|target|dist|.venv|.git|build|vendor|.cache) continue ;; esac',
    '    scan_dir "$child" "$((depth + 1))"',
    "  done",
    "}",
    'scan_dir "$ROOT" 0',
  ].join("\n");
  return { command: "sh", args: ["-c", script] };
}

function basename(repoPath) {
  const clean = normalizePath(repoPath);
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export function parseDiscoveryScanOutput(stdout, { machine = null, rootPath = "" } = {}) {
  const cleanMachine = normalizeMachine(machine);
  const cleanRoot = normalizePath(rootPath);
  const seen = new Set();
  const repos = [];

  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    if (!rawLine) continue;
    const parts = rawLine.split("\t");
    const repoPath = normalizePath(parts[0] ?? "");
    if (!repoPath || seen.has(repoPath)) continue;
    seen.add(repoPath);
    const kind = parts[1] === "worktree" ? "worktree" : "repo";
    const remoteUrl = (parts[2] ?? "").trim() || null;
    repos.push({
      path: repoPath,
      name: basename(repoPath) || repoPath,
      machine: cleanMachine,
      rootPath: cleanRoot,
      remoteUrl,
      isWorktree: kind === "worktree",
    });
  }

  return repos.sort((a, b) => a.name.localeCompare(b.name));
}

export function buildValidateDirCommand(dirPath) {
  const clean = normalizePath(dirPath);
  return { command: "sh", args: ["-c", `test -d ${shellQuote(clean)}`] };
}

export function buildListDirsCommand(dirPath = "") {
  const raw = String(dirPath ?? "").trim();
  let targetExpr;
  if (!raw || raw === "~") {
    targetExpr = '"$HOME"';
  } else if (raw.startsWith("~/")) {
    targetExpr = `"$HOME"/${shellQuote(raw.slice(2))}`;
  } else {
    targetExpr = shellQuote(normalizePath(raw));
  }
  const script = [
    `target=${targetExpr}`,
    'cd "$target" 2>/dev/null || exit 1',
    'cwd=$(pwd -P)',
    'printf "PWD\\t%s\\n" "$cwd"',
    'for d in "$cwd"/*; do',
    '  [ -L "$d" ] && continue',
    '  [ -d "$d" ] || continue',
    '  printf "DIR\\t%s\\t%s\\n" "${d##*/}" "$d"',
    "done",
  ].join("\n");
  return { command: "sh", args: ["-c", script] };
}

export function parseListDirsOutput(stdout) {
  let cwd = null;
  const dirs = [];
  const seen = new Set();
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    if (!rawLine) continue;
    const parts = rawLine.split("\t");
    if (parts[0] === "PWD" && parts[1]) {
      cwd = normalizePath(parts[1]);
    } else if (parts[0] === "DIR" && parts[1] && parts[2]) {
      const dirPath = normalizePath(parts[2]);
      if (!dirPath || seen.has(dirPath)) continue;
      seen.add(dirPath);
      dirs.push({ name: parts[1], path: dirPath });
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name));
  return { cwd, dirs };
}

export function parentDirPath(dirPath) {
  const clean = normalizePath(dirPath);
  if (!clean || clean === "/") return null;
  const idx = clean.lastIndexOf("/");
  if (idx < 0) return null;
  return idx === 0 ? "/" : clean.slice(0, idx);
}

export function folderBaseName(dirPath) {
  return basename(dirPath) || "Discovery";
}

export function relativeParentDir(rootPath, itemPath) {
  const cleanRoot = normalizePath(rootPath);
  const cleanItem = normalizePath(itemPath);
  if (!cleanRoot || !cleanItem) return "";
  const prefix = cleanRoot === "/" ? "/" : `${cleanRoot}/`;
  if (!cleanItem.startsWith(prefix)) return "";
  const rel = cleanItem.slice(prefix.length);
  const lastSlash = rel.lastIndexOf("/");
  return lastSlash > 0 ? rel.slice(0, lastSlash) : "";
}

export function toggleSubfolderFold(foldedList, key) {
  const next = new Set(Array.isArray(foldedList) ? foldedList : []);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return [...next];
}

const repoParentDirCache = new WeakMap();

/** `relativeParentDir`, remembered per repo object. */
function repoParentDir(rootPath, repo) {
  const cached = repo && repoParentDirCache.get(repo);
  if (cached?.rootPath === rootPath) return cached.dir;
  const dir = relativeParentDir(rootPath, repo?.path ?? "");
  if (repo) repoParentDirCache.set(repo, { rootPath, dir });
  return dir;
}

const SUBFOLDER_STATUS_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

export function groupDiscoverySubfolders({
  folderId,
  rootPath,
  consolidatedSpaces = [],
  discoveredRepos = [],
  foldedSubfolders = [],
} = {}) {
  const foldedSet = new Set(Array.isArray(foldedSubfolders) ? foldedSubfolders : []);
  const directSpaces = [];
  const directRepos = [];
  const byDir = new Map();

  const ensureDir = (relDir) => {
    if (!byDir.has(relDir)) byDir.set(relDir, { spaces: [], repos: [] });
    return byDir.get(relDir);
  };

  for (const item of Array.isArray(consolidatedSpaces) ? consolidatedSpaces : []) {
    const relDir = relativeParentDir(rootPath, item?.space?.folder ?? "");
    if (!relDir) directSpaces.push(item);
    else ensureDir(relDir).spaces.push(item);
  }

  for (const repo of Array.isArray(discoveredRepos) ? discoveredRepos : []) {
    const relDir = repoParentDir(rootPath, repo);
    if (!relDir) directRepos.push(repo);
    else ensureDir(relDir).repos.push(repo);
  }

  const subfolders = [...byDir.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: "base" }))
    .map(([relDir, bucket]) => {
      const key = `${folderId}::${relDir}`;
      let status = null;
      let bestRank = 0;
      for (const item of bucket.spaces) {
        const s = item?.space?.status ?? null;
        const rank = SUBFOLDER_STATUS_RANK[s] ?? 0;
        if (rank > bestRank) {
          bestRank = rank;
          status = s;
        }
      }
      return {
        key,
        relDir,
        label: relDir,
        folded: foldedSet.has(key),
        spaces: bucket.spaces,
        repos: bucket.repos,
        totalCount: bucket.spaces.length + bucket.repos.length,
        status,
      };
    });

  return { directSpaces, directRepos, subfolders };
}

// A rescan replaces the scan array, so what is derived from one stays valid as long as it exists.
const scannedReposCache = new WeakMap();

/** Keys and row data of a Discovery Root's scan, in scan order and as `byName`. Shared: never mutate. */
function scannedRepos(repos, root) {
  if (!Array.isArray(repos)) return Object.assign([], { byName: [] });
  const signature = JSON.stringify([root.folderId, root.machine]);
  const cached = scannedReposCache.get(repos);
  if (cached?.signature === signature) return cached.entries;
  const entries = repos.map((repo) => {
    const normPath = normalizePath(repo.path);
    return {
      normPath,
      canonKey: canonicalRepoKey(root.machine, normPath),
      repo: { ...repo, path: normPath, machine: root.machine, folderId: root.folderId },
    };
  });
  entries.byName = [...entries].sort((a, b) => a.repo.name.localeCompare(b.repo.name));
  scannedReposCache.set(repos, { signature, entries });
  return entries;
}

/**
 * Merges cached Discovered Repos into existing folder sections:
 * - Open spaces match by canonical (machine, folder) without duplicates.
 * - Explicit manual assignment of an open space to another Space Folder wins.
 * - Within an auto-fed Space Folder, active spaces appear above closed Discovered Repos (alphabetical).
 * - Ignored Discovered Repos are hidden.
 * - Non-destructive: never closes or removes open spaces.
 */
export function mergeDiscoveredIntoFolders({
  folderSections,
  discoveryConfig,
  scanCache = {},
  spaces = [],
  narrow = false,
} = {}) {
  const config = parseDiscoveryConfig(discoveryConfig);
  const rootByFolder = new Map(config.roots.map((r) => [r.folderId, r]));
  const spacesByCanonical = new Map();
  const manuallyAssignedSpaceIds = new Set();

  for (const entry of folderSections?.entries ?? []) {
    if (entry.kind !== "folder") continue;
    for (const space of entry.folder.spaces ?? []) {
      manuallyAssignedSpaceIds.add(space.id);
    }
  }

  for (const space of Array.isArray(spaces) ? spaces : []) {
    if (!space?.id || !space?.folder) continue;
    const key = canonicalRepoKey(space.machine, space.folder);
    if (!spacesByCanonical.has(key)) spacesByCanonical.set(key, []);
    spacesByCanonical.get(key).push(space);
  }

  const matchedElsewhere = new Set();
  for (const entry of folderSections?.entries ?? []) {
    if (entry.kind !== "folder") continue;
    const root = rootByFolder.get(entry.folder.id);
    if (!root) continue;
    const currentIds = new Set((entry.folder.spaces ?? []).map((s) => s.id));
    for (const { canonKey } of scannedRepos(scanCache?.[root.folderId], root)) {
      const matchingSpaces = spacesByCanonical.get(canonKey) ?? [];
      for (const matched of matchingSpaces) {
        if (manuallyAssignedSpaceIds.has(matched.id) && !currentIds.has(matched.id)) {
          matchedElsewhere.add(`${entry.folder.id}::${matched.id}`);
        }
      }
    }
  }

  const claimedOpenSpaceIds = new Set();
  const nextEntries = (folderSections?.entries ?? []).map((entry) => {
    if (entry.kind !== "folder") return entry;
    const root = rootByFolder.get(entry.folder.id);
    if (!root) return entry;

    const ignoredSet = new Set(root.ignored ?? []);
    const activeSpaces = [...(entry.folder.spaces ?? [])];
    const activeCanonical = new Set(
      activeSpaces.map((s) => canonicalRepoKey(s.machine, s.folder)),
    );
    const activeIds = new Set(activeSpaces.map((s) => s.id));
    const scanned = scannedRepos(scanCache?.[root.folderId], root);
    for (const { canonKey, normPath } of scanned) {
      const matchingSpaces = spacesByCanonical.get(canonKey);
      if (!matchingSpaces || ignoredSet.has(normPath)) continue;
      for (const openSpace of matchingSpaces) {
        if (matchedElsewhere.has(`${entry.folder.id}::${openSpace.id}`)) continue;
        if (!activeIds.has(openSpace.id)) {
          activeIds.add(openSpace.id);
          claimedOpenSpaceIds.add(openSpace.id);
          activeSpaces.push(openSpace);
        }
      }
      activeCanonical.add(canonKey);
    }
    const discovered = narrow
      ? []
      : scanned.byName
          .filter(({ canonKey, normPath }) => !activeCanonical.has(canonKey) && !ignoredSet.has(normPath))
          .map(({ repo }) => repo);

    return {
      kind: "folder",
      folder: {
        ...entry.folder,
        spaces: activeSpaces,
        spaceCount: activeSpaces.length,
        discoveredCount: narrow ? 0 : discovered.length,
        discoveredRepos: narrow ? [] : discovered,
        discoveryRoot: root,
      },
    };
  });

  // Remove auto-claimed open spaces from loose root entries to avoid duplicates.
  const deduped = nextEntries.filter(
    (entry) => !(entry.kind === "space" && claimedOpenSpaceIds.has(entry.space.id)),
  );

  return {
    ...folderSections,
    entries: deduped,
  };
}
