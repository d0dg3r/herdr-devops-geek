// Pure name filter for the Spaces list in hw-sidebar (no gpui-* or herdr imports).

import { relativeParentDir } from "./discovery.js";

function baseName(path) {
  const clean = String(path ?? "").replace(/\/+$/, "");
  const slash = clean.lastIndexOf("/");
  return slash >= 0 ? clean.slice(slash + 1) : clean;
}

/** Lower-cased, whitespace-separated search tokens; empty when the query is blank. */
export function parseNameFilter(query) {
  return String(query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/** True when every token occurs in at least one of the given names. */
export function matchesNameFilter(tokens, ...names) {
  if (!Array.isArray(tokens) || tokens.length === 0) return true;
  const haystack = names
    .filter((name) => typeof name === "string" && name.length > 0)
    .join("\n")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function spaceMatches(tokens, space, rootPath = null) {
  return matchesNameFilter(
    tokens,
    space?.name,
    baseName(space?.folder),
    rootPath ? relativeParentDir(rootPath, space?.folder ?? "") : null,
  );
}

function repoMatches(tokens, repo, rootPath = null) {
  return matchesNameFilter(
    tokens,
    repo?.name,
    rootPath ? relativeParentDir(rootPath, repo?.path ?? "") : null,
  );
}

/**
 * Narrows the machine view's folder sections to matching spaces and Discovered Repos.
 * A folder whose own name matches keeps all of its content; every kept folder is unfolded.
 */
export function filterFolderSections(sections, query) {
  const tokens = parseNameFilter(query);
  if (tokens.length === 0) return sections;
  const entries = [];
  for (const entry of sections?.entries ?? []) {
    if (entry.kind !== "folder") {
      if (spaceMatches(tokens, entry.space)) entries.push(entry);
      continue;
    }
    const { folder } = entry;
    if (matchesNameFilter(tokens, folder.name)) {
      entries.push({ ...entry, folder: { ...folder, folded: false } });
      continue;
    }
    const rootPath = folder.discoveryRoot?.path ?? null;
    const folderSpaces = (folder.spaces ?? []).filter((space) => spaceMatches(tokens, space, rootPath));
    const discoveredRepos = (folder.discoveredRepos ?? []).filter((repo) => repoMatches(tokens, repo, rootPath));
    if (folderSpaces.length === 0 && discoveredRepos.length === 0) continue;
    entries.push({
      ...entry,
      folder: {
        ...folder,
        folded: false,
        spaces: folderSpaces,
        spaceCount: folderSpaces.length,
        discoveredRepos,
        discoveredCount: discoveredRepos.length,
      },
    });
  }
  return { ...sections, entries };
}

/**
 * Narrows the unified repo view to matching repos, folders and other spaces.
 * A folder or subfolder whose own name matches keeps all of its repos.
 */
export function filterUnifiedView(view, query) {
  const tokens = parseNameFilter(query);
  if (tokens.length === 0) return view;
  const folders = [];
  for (const fg of view?.folders ?? []) {
    if (matchesNameFilter(tokens, fg.name)) {
      folders.push(fg);
      continue;
    }
    const directRepos = (fg.directRepos ?? fg.repos ?? []).filter((repo) => repoMatches(tokens, repo));
    const subfolders = [];
    for (const sub of fg.subfolders ?? []) {
      const repos = matchesNameFilter(tokens, sub.name)
        ? sub.repos
        : (sub.repos ?? []).filter((repo) => repoMatches(tokens, repo));
      if (repos.length > 0) subfolders.push({ ...sub, repos });
    }
    const repos = [...directRepos, ...subfolders.flatMap((sub) => sub.repos)];
    if (repos.length > 0) folders.push({ ...fg, repos, directRepos, subfolders });
  }
  return {
    ...view,
    folders,
    ungroupedRepos: (view?.ungroupedRepos ?? []).filter((repo) => repoMatches(tokens, repo)),
    otherSpaces: (view?.otherSpaces ?? []).filter((other) => spaceMatches(tokens, other.space)),
  };
}
