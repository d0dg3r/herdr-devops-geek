// Pure Unified Cross-Machine Repo View logic for hw-sidebar (no gpui-* or herdr imports).

import { canonicalRepoKey, normalizePath } from "./discovery.js";
import { normalizeMachineKey, resolveMachineColor } from "./machines.js";
import { buildAgentMeta, parseAktivOrder, resolveEntryCwd, urgency } from "./model.js";

export const SIDEBAR_VIEW_KEY = "hw.sidebarView";
export const MANUAL_REMOTE_CACHE_KEY = "hw-sidebar.remoteCache.v1";
export const UNIFIED_EXPANDED_FOLDERS_KEY = "hw-sidebar.unifiedExpandedFolders.v1";

const STATUS_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const BARE_HOME_RE = /^\/(?:home|Users)\/[^/]+$/;

export function shouldShowTreePills(repo) {
  const pills = Array.isArray(repo?.pills) ? repo.pills : [];
  if (pills.length > 1) return true;
  return pills.some((pill) => pill?.machineKey && pill.machineKey !== "local");
}

function statusRank(status) {
  return STATUS_RANK[status] ?? 0;
}

function normalizeMachine(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : null;
}

/**
 * Normalizes SCP-like SSH, ssh://, http://, and https:// Git remote URLs into
 * a canonical lowercase `<host>/<path>` key without credentials, default ports,
 * leading/trailing slashes, or `.git` suffix.
 */
export function normalizeGitRemoteUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let host = "";
  let port = "";
  let repoPath = "";

  // Standard URL form: scheme://[user@]host[:port]/path
  const schemeMatch = trimmed.match(/^([a-z][a-z0-9+.-]*):\/\/(?:[^@/]+@)?([^/:?#]+)(?::(\d+))?\/([^?#]*)/i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    host = schemeMatch[2].toLowerCase();
    port = schemeMatch[3] ?? "";
    repoPath = schemeMatch[4] ?? "";
    if (
      (scheme === "https" && port === "443") ||
      (scheme === "http" && port === "80") ||
      (scheme === "ssh" && port === "22")
    ) {
      port = "";
    }
  } else {
    // SCP-like SSH form: [user@]host:owner/repo.git (no "/" before ":")
    const scpMatch = trimmed.match(/^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/);
    if (!scpMatch) return null;
    host = scpMatch[1].toLowerCase();
    repoPath = scpMatch[2] ?? "";
  }

  repoPath = repoPath
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.git$/i, "")
    .toLowerCase();

  if (!host || !repoPath) return null;
  const authority = port ? `${host}:${port}` : host;
  return `${authority}/${repoPath}`;
}

function basename(input) {
  const clean = normalizePath(input);
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function repoDisplayName(canonicalKey, fallbackName) {
  if (canonicalKey && canonicalKey.includes("/")) {
    const tail = canonicalKey.split("/").pop();
    if (tail) return tail;
  }
  return fallbackName || "repo";
}

function isNonGitHomePath(folderPath, homeDir = null) {
  const clean = normalizePath(folderPath);
  if (!clean || clean === "~" || clean === "/") return true;
  const cleanHome = normalizePath(homeDir);
  if (cleanHome && clean === cleanHome) return true;
  return BARE_HOME_RE.test(clean);
}

function extractSubfolderName(repoPath, rootPath) {
  const normRepo = normalizePath(repoPath);
  const normRoot = normalizePath(rootPath);
  if (!normRepo || !normRoot) return null;
  if (!normRepo.startsWith(`${normRoot}/`)) return null;
  const rel = normRepo.slice(normRoot.length + 1);
  const slashIdx = rel.indexOf("/");
  if (slashIdx <= 0) return null;
  return rel.slice(0, slashIdx) || null;
}

function resolveFolderMetaForSpace(space, liveFolder, spaceFolders, discoveryConfig) {
  const rootByFolder = new Map(
    (discoveryConfig?.roots ?? []).map((r) => [r.folderId, r]),
  );
  const normSpace = normalizePath(liveFolder ?? space?.folder);
  for (const entry of spaceFolders?.root ?? []) {
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.spaces)) continue;
    if (entry.spaces.includes(space.id) && normalizeMachine(entry.on) === normalizeMachine(space.machine)) {
      const root = rootByFolder.get(entry.id) ?? null;
      return {
        folderName: entry.name,
        subfolderName: root ? extractSubfolderName(normSpace, root.path) : null,
      };
    }
  }
  for (const entry of spaceFolders?.root ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const root = rootByFolder.get(entry.id);
    if (!root) continue;
    if (normalizeMachine(root.machine) !== normalizeMachine(space.machine)) continue;
    const normRoot = normalizePath(root.path);
    if (normSpace && (normSpace === normRoot || normSpace.startsWith(`${normRoot}/`))) {
      return {
        folderName: entry.name,
        subfolderName: extractSubfolderName(normSpace, root.path),
      };
    }
  }
  return { folderName: null, subfolderName: null };
}

function compareAgentsStable(a, b) {
  const pinDiff = Number(Boolean(b.agent?.pinned)) - Number(Boolean(a.agent?.pinned));
  if (pinDiff !== 0) return pinDiff;
  const tabA = Number.isFinite(a.agent?.tab_index) ? a.agent.tab_index : Number.MAX_SAFE_INTEGER;
  const tabB = Number.isFinite(b.agent?.tab_index) ? b.agent.tab_index : Number.MAX_SAFE_INTEGER;
  if (tabA !== tabB) return tabA - tabB;
  return String(a.agent?.address ?? "").localeCompare(String(b.agent?.address ?? ""));
}

function resolveFolderNameById(folderId, spaceFolders) {
  for (const entry of spaceFolders?.root ?? []) {
    if (entry && typeof entry === "object" && entry.id === folderId) {
      return entry.name;
    }
  }
  return null;
}

// Scan results only change on a rescan, which replaces the array. Deriving their keys on every
// render would cost most of the 50 ms after which Herdr aborts a render ("interrupted").
const scanIndexCache = new WeakMap();
const scanEntryCache = new WeakMap();
// The sidebar and the agent order may ask for different colors, so more than one variant is kept.
const SCAN_VARIANTS = 4;
// Finished repos without an open Space, by their first scan item, and what their rows show.
const closedRepoCache = new WeakMap();
const repoPrintCache = new WeakMap();

function scanIndex(repos) {
  let index = scanIndexCache.get(repos);
  if (!index) {
    index = new Map(repos.map((repo) => [canonicalRepoKey(repo.machine, repo.path), repo]));
    scanIndexCache.set(repos, index);
  }
  return index;
}

/** Closed-repo entries of one Discovery Root. The result is shared: never mutate it. */
function scanEntries(repos, root, machineColor) {
  const signature = JSON.stringify([root.folderId, root.machine, root.path, root.ignored ?? [], machineColor]);
  let variants = scanEntryCache.get(repos);
  if (!variants) scanEntryCache.set(repos, (variants = new Map()));
  if (variants.has(signature)) return variants.get(signature);
  const ignoredSet = new Set(root.ignored ?? []);
  const machineKey = normalizeMachineKey(root.machine);
  const entries = [];
  for (const repo of repos) {
    const normPath = normalizePath(repo.path);
    if (ignoredSet.has(normPath)) continue;
    const remoteKey = normalizeGitRemoteUrl(repo.remoteUrl);
    entries.push({
      canonPathKey: canonicalRepoKey(root.machine, normPath),
      groupKey: remoteKey ? `remote:${remoteKey}` : `name:${repo.name.toLowerCase()}`,
      displayName: repoDisplayName(remoteKey, repo.name),
      subfolderName: extractSubfolderName(normPath, root.path),
      remoteKey,
      item: {
        kind: "discovered",
        repo: { ...repo, path: normPath, machine: root.machine, folderId: root.folderId },
        machine: root.machine,
        machineKey,
        machineColor,
        isWorktree: Boolean(repo.isWorktree),
        label: repo.isWorktree ? repo.name : null,
        status: null,
        active: false,
        lastAt: 0,
      },
    });
  }
  if (variants.size >= SCAN_VARIANTS) variants.clear();
  variants.set(signature, entries);
  return entries;
}

/** The repo finished in an earlier render, if it is closed and made of the same scan items. */
function cachedClosedRepo(entry) {
  const repo = closedRepoCache.get(entry.items[0]);
  const same =
    repo &&
    repo.name === entry.name &&
    repo.folderName === entry.folderName &&
    repo.subfolderName === entry.subfolderName &&
    repo.items.length === entry.items.length &&
    repo.items.every((item, i) => item === entry.items[i]);
  return same ? repo : null;
}

/**
 * Builds the Unified Cross-Machine Repo View without modifying `space.folders`.
 * - Groups open Spaces + cached Discovered Repos by normalized Git remote URL.
 * - Falls back to Git repo folder name only when a Git repo has no remote URL.
 * - Keeps non-Git spaces separate under `otherSpaces`.
 * - Bundles multiple worktrees under the same Unified Repo with branch/worktree label.
 * - Optically merges identically-named Space Folders / Discovery Roots across machines.
 * - `openOnly` leaves out repos without an open Space; enough for `computeUnifiedAgentOrder`.
 */
export function buildUnifiedRepoView({
  spaces = [],
  agents = [],
  terminals = [],
  panes = [],
  discoveryCache = {},
  manualRemoteCache = {},
  discoveryConfig = { roots: [] },
  spaceFolders = { root: [], projects: {} },
  machineColors = {},
  colorsEnabled = true,
  themeColors = {},
  changed = {},
  homeDir = null,
  now = Date.now(),
  aktivOrder = null,
  openOnly = false,
} = {}) {
  const spaceIndex = new Map();
  (Array.isArray(spaces) ? spaces : []).forEach((s, idx) => {
    if (s?.id && !spaceIndex.has(s.id)) spaceIndex.set(s.id, idx);
  });

  const termByAddr = new Map();
  for (const term of Array.isArray(terminals) ? terminals : []) {
    if (term?.address) termByAddr.set(term.address, term);
  }
  const paneByTerm = new Map();
  for (const pane of Array.isArray(panes) ? panes : []) {
    if (pane?.terminal) paneByTerm.set(pane.terminal, pane);
  }

  // Later Discovery Roots win when two of them contain the same path.
  const scanIndexes = Object.values(discoveryCache ?? {})
    .filter(Array.isArray)
    .map(scanIndex)
    .reverse();
  const discoveredAt = (key) => scanIndexes.find((index) => index.has(key))?.get(key) ?? null;
  const remoteAt = (key) =>
    manualRemoteCache?.[key]?.remoteUrl ||
    scanIndexes.find((index) => index.get(key)?.remoteUrl)?.get(key).remoteUrl ||
    null;

  const agentsBySpace = new Map();
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (!agent?.space) continue;
    if (!agentsBySpace.has(agent.space)) agentsBySpace.set(agent.space, []);
    agentsBySpace.get(agent.space).push(agent);
  }

  const unifiedMap = new Map();
  const otherSpaces = [];
  const openSpaceCanonKeys = new Set();

  const ensureRepoEntry = ({ groupKey, displayName, folderName, subfolderName, remoteKey }) => {
    if (!unifiedMap.has(groupKey)) {
      unifiedMap.set(groupKey, {
        key: groupKey,
        name: displayName,
        remoteKey: remoteKey ?? null,
        folderName: folderName || null,
        folderGroupKey: folderName ? folderName.toLowerCase() : null,
        subfolderName: subfolderName || null,
        status: null,
        items: [], // open spaces & lazy discovered repos
        pills: [], // machine pills (local, remote-a, ...)
        agents: [], // combined agents across machines
      });
    }
    const existing = unifiedMap.get(groupKey);
    if (!existing.folderName && folderName) {
      existing.folderName = folderName;
      existing.folderGroupKey = folderName.toLowerCase();
    }
    if (!existing.subfolderName && subfolderName) {
      existing.subfolderName = subfolderName;
    }
    return existing;
  };

  for (const space of Array.isArray(spaces) ? spaces : []) {
    if (!space?.id) continue;
    const machine = normalizeMachine(space.machine);
    const spaceAgents = agentsBySpace.get(space.id) ?? [];
    const liveFolder =
      resolveEntryCwd(
        { space, agents: spaceAgents.map((agent) => ({ agent })) },
        panes,
      ) ?? space.folder;
    const normFolder = normalizePath(liveFolder);
    const canonPathKey = canonicalRepoKey(machine, normFolder);
    openSpaceCanonKeys.add(canonPathKey);

    const discMeta = discoveredAt(canonPathKey);
    const manualMeta = manualRemoteCache?.[canonPathKey] ?? null;
    const rawRemote = remoteAt(canonPathKey);
    const remoteKey = normalizeGitRemoteUrl(rawRemote);
    const isGit = Boolean(remoteKey || discMeta || manualMeta?.isGit || space.branch);

    if (!isGit || isNonGitHomePath(normFolder, homeDir)) {
      otherSpaces.push({
        space,
        cwd: normFolder || space.folder || null,
        machine,
        machineKey: normalizeMachineKey(machine),
        machineColor: resolveMachineColor(machine, machineColors, {
          enabled: colorsEnabled,
          themeColors,
        }),
        agents: spaceAgents,
      });
      continue;
    }

    const { folderName, subfolderName } = resolveFolderMetaForSpace(
      space,
      normFolder,
      spaceFolders,
      discoveryConfig,
    );
    const fallbackName = discMeta?.name || basename(normFolder) || space.name;
    const groupKey = remoteKey ? `remote:${remoteKey}` : `name:${fallbackName.toLowerCase()}`;
    const entry = ensureRepoEntry({
      groupKey,
      displayName: repoDisplayName(remoteKey, fallbackName),
      folderName,
      subfolderName,
      remoteKey,
    });

    const spaceStatus = spaceAgents.reduce(
      (best, a) => (statusRank(a.status) > statusRank(best) ? a.status : best),
      space.status ?? null,
    );

    entry.items.push({
      kind: "space",
      space,
      cwd: normFolder || space.folder || null,
      machine,
      machineKey: normalizeMachineKey(machine),
      machineColor: resolveMachineColor(machine, machineColors, {
        enabled: colorsEnabled,
        themeColors,
      }),
      isWorktree: Boolean(discMeta?.isWorktree),
      label: space.branch || (discMeta?.isWorktree ? discMeta.name : null),
      status: spaceStatus,
      active: Boolean(space.active),
      lastAt: spaceAgents.reduce((mx, a) => Math.max(mx, changed?.[a.address]?.at ?? 0), 0),
    });

    for (const agent of spaceAgents) {
      entry.agents.push({
        agent,
        machine,
        machineKey: normalizeMachineKey(machine),
        machineColor: resolveMachineColor(machine, machineColors, {
          enabled: colorsEnabled,
          themeColors,
        }),
      });
    }
    if (statusRank(spaceStatus) > statusRank(entry.status)) {
      entry.status = spaceStatus;
    }
  }

  // Merge closed Discovered Repos (skip ignored repos via discoveryConfig)
  const rootByFolder = new Map((discoveryConfig?.roots ?? []).map((r) => [r.folderId, r]));
  for (const [folderId, repos] of Object.entries(discoveryCache ?? {})) {
    const root = rootByFolder.get(folderId);
    if (!root) continue;
    if (!Array.isArray(repos)) continue;
    const folderName = resolveFolderNameById(folderId, spaceFolders);
    const machineColor = resolveMachineColor(root.machine, machineColors, {
      enabled: colorsEnabled,
      themeColors,
    });
    for (const scanned of scanEntries(repos, root, machineColor)) {
      if (openSpaceCanonKeys.has(scanned.canonPathKey)) continue;
      if (openOnly && !unifiedMap.has(scanned.groupKey)) continue;
      ensureRepoEntry({ ...scanned, folderName }).items.push(scanned.item);
    }
  }

  // Build pills & sort items/agents per Unified Repo
  const repos = [...unifiedMap.values()].map((entry) => {
    const cached = cachedClosedRepo(entry);
    if (cached) return cached;
    const pillMap = new Map();
    for (const item of entry.items) {
      const existing = pillMap.get(item.machineKey);
      const isOpen = item.kind === "space";
      if (!existing) {
        pillMap.set(item.machineKey, {
          machine: item.machine,
          machineKey: item.machineKey,
          color: item.machineColor,
          isOpen,
          active: item.active,
          status: item.status,
          targetSpaceId: isOpen ? item.space.id : null,
          targetFolder: isOpen ? (item.cwd || item.space.folder) : item.repo.path,
          count: 1,
        });
      } else {
        existing.count += 1;
        if (isOpen && !existing.isOpen) {
          existing.isOpen = true;
          existing.targetSpaceId = item.space.id;
          existing.targetFolder = item.cwd || item.space.folder;
        }
        if (item.active) existing.active = true;
        if (statusRank(item.status) > statusRank(existing.status)) existing.status = item.status;
      }
    }

    const pills = [...pillMap.values()].sort((a, b) => {
      if (a.machineKey === "local") return -1;
      if (b.machineKey === "local") return 1;
      return a.machineKey.localeCompare(b.machineKey);
    });

    const sortedAgents = [...entry.agents].sort((a, b) => {
      const rDiff = statusRank(b.agent.status) - statusRank(a.agent.status);
      if (rDiff !== 0) return rDiff;
      const tDiff = (changed?.[b.agent.address]?.at ?? 0) - (changed?.[a.agent.address]?.at ?? 0);
      if (tDiff !== 0) return tDiff;
      return String(a.agent.address).localeCompare(String(b.agent.address));
    });

    const repo = {
      ...entry,
      pills,
      agents: sortedAgents,
      hasOpenSpace: entry.items.some((item) => item.kind === "space"),
      hasWorktrees: entry.items.some((item) => item.isWorktree),
    };
    // Shared between renders from here on: never mutate it.
    if (!repo.hasOpenSpace) closedRepoCache.set(entry.items[0], repo);
    return repo;
  });

  // Group into optically merged folders (case-insensitive folder name)
  const folderGroupsMap = new Map();
  const ungroupedRepos = [];
  for (const repo of repos) {
    if (repo.folderGroupKey) {
      if (!folderGroupsMap.has(repo.folderGroupKey)) {
        folderGroupsMap.set(repo.folderGroupKey, {
          key: repo.folderGroupKey,
          name: repo.folderName,
          repos: [],
          status: null,
        });
      }
      const fg = folderGroupsMap.get(repo.folderGroupKey);
      fg.repos.push(repo);
      if (statusRank(repo.status) > statusRank(fg.status)) fg.status = repo.status;
    } else {
      ungroupedRepos.push(repo);
    }
  }

  const sortRepos = (list) =>
    [...list].sort((a, b) => {
      const openDiff = Number(b.hasOpenSpace) - Number(a.hasOpenSpace);
      if (openDiff !== 0) return openDiff;
      const stDiff = statusRank(b.status) - statusRank(a.status);
      if (stDiff !== 0) return stDiff;
      return a.name.localeCompare(b.name);
    });

  const folders = [...folderGroupsMap.values()]
    .map((fg) => {
      const sortedAll = sortRepos(fg.repos);
      const directRepos = [];
      const subMap = new Map();
      for (const repo of sortedAll) {
        if (!repo.subfolderName) {
          directRepos.push(repo);
          continue;
        }
        const subKey = repo.subfolderName.toLowerCase();
        if (!subMap.has(subKey)) {
          subMap.set(subKey, {
            key: `${fg.key}::${subKey}`,
            name: repo.subfolderName,
            repos: [],
            status: null,
          });
        }
        const sub = subMap.get(subKey);
        sub.repos.push(repo);
        if (statusRank(repo.status) > statusRank(sub.status)) sub.status = repo.status;
      }
      const subfolders = [...subMap.values()]
        .sort((a, b) => a.name.localeCompare(b.name));
      return { ...fg, repos: sortedAll, directRepos, subfolders };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // Build Unified AKTIV cockpit entries (repos with running agents + non-git spaces with running agents)
  const orderState = parseAktivOrder(aktivOrder);
  const pinPos = new Map(orderState.pinned.map((id, i) => [id, i]));
  const manualPos = new Map(orderState.order.map((id, i) => [id, i]));
  const sortMeta = new Map();
  const activeEntries = [];

  const pushAktivEntry = ({ space, mergedSpaceIds, cwd, machineKey, machineLabel, machineColor, machinePills, rawAgents }) => {
    const seenAddr = new Set();
    const enrichedAgents = [];
    for (const item of rawAgents) {
      const agent = item.agent;
      if (!agent?.address || seenAddr.has(agent.address)) continue;
      seenAddr.add(agent.address);
      const ageAt = changed?.[agent.address]?.at ?? null;
      enrichedAgents.push({
        agent,
        machineKey: item.machineKey ?? machineKey,
        machineColor: item.machineColor ?? machineColor,
        ageAt,
        meta: buildAgentMeta(agent, {
          terminal: termByAddr.get(agent.address) ?? null,
          pane: paneByTerm.get(agent.address) ?? null,
          now,
          ageAt,
          homeDir,
        }),
      });
    }
    enrichedAgents.sort(compareAgentsStable);

    const openingIndex = Math.min(
      ...mergedSpaceIds.map((id) => spaceIndex.get(id) ?? Number.MAX_SAFE_INTEGER),
    );
    const pinIndices = mergedSpaceIds.filter((id) => pinPos.has(id)).map((id) => pinPos.get(id));
    const pinned = pinIndices.length > 0;
    const pinIndex = pinned ? Math.min(...pinIndices) : Number.MAX_SAFE_INTEGER;
    const manualIndices = mergedSpaceIds
      .filter((id) => manualPos.has(id))
      .map((id) => manualPos.get(id));
    const manualIndex = manualIndices.length > 0 ? Math.min(...manualIndices) : Number.MAX_SAFE_INTEGER;

    const entry = {
      space,
      mergedSpaceIds,
      mergedCount: mergedSpaceIds.length,
      agents: enrichedAgents,
      cwd,
      machineKey,
      machineLabel,
      machineColor,
      machinePills,
      pinned,
    };
    sortMeta.set(entry, { openingIndex, pinIndex, manualIndex });
    activeEntries.push(entry);
  };

  for (const repo of repos) {
    if (!repo.agents?.length) continue;
    const openItems = repo.items.filter((item) => item.kind === "space");
    if (openItems.length === 0) continue;
    const primary =
      openItems.find((i) => i.active) ??
      openItems.reduce(
        (best, cand) => (urgency(cand.status) > urgency(best.status) ? cand : best),
        openItems[0],
      );
    const mergedSpaceIds = openItems.map((i) => i.space.id);
    const mColor =
      primary.machineColor ??
      resolveMachineColor(primary.machine, machineColors, { enabled: colorsEnabled, themeColors });
    pushAktivEntry({
      space: {
        ...primary.space,
        name: repo.name,
        active: openItems.some((i) => i.active),
        status: repo.status,
      },
      mergedSpaceIds,
      cwd: primary.cwd || primary.space.folder || null,
      machineKey: primary.machineKey,
      machineLabel: primary.machineKey === "local" ? "This computer" : primary.machineKey,
      machineColor: mColor,
      machinePills: repo.pills,
      rawAgents: repo.agents,
    });
  }

  for (const other of otherSpaces) {
    if (!other.agents?.length) continue;
    const spaceStatus = other.agents.reduce(
      (best, a) => (statusRank(a.status) > statusRank(best) ? a.status : best),
      other.space.status ?? null,
    );
    pushAktivEntry({
      space: { ...other.space, status: spaceStatus },
      mergedSpaceIds: [other.space.id],
      cwd: other.cwd || other.space.folder || null,
      machineKey: other.machineKey,
      machineLabel: other.machineKey === "local" ? "This computer" : other.machineKey,
      machineColor: other.machineColor,
      machinePills: null,
      rawAgents: other.agents.map((agent) => ({
        agent,
        machineKey: other.machineKey,
        machineColor: other.machineColor,
      })),
    });
  }

  activeEntries.sort((a, b) => {
    const pinDiff = Number(b.pinned) - Number(a.pinned);
    if (pinDiff !== 0) return pinDiff;
    const ma = sortMeta.get(a);
    const mb = sortMeta.get(b);
    if (a.pinned && b.pinned) {
      if (ma.pinIndex !== mb.pinIndex) return ma.pinIndex - mb.pinIndex;
      return ma.openingIndex - mb.openingIndex;
    }
    if (orderState.mode === "name") {
      const nameDiff = String(a.space.name ?? "").localeCompare(String(b.space.name ?? ""));
      if (nameDiff !== 0) return nameDiff;
      return ma.openingIndex - mb.openingIndex;
    }
    if (orderState.mode === "status") {
      const uDiff = urgency(b.space.status) - urgency(a.space.status);
      if (uDiff !== 0) return uDiff;
      return ma.openingIndex - mb.openingIndex;
    }
    if (ma.manualIndex !== mb.manualIndex) return ma.manualIndex - mb.manualIndex;
    return ma.openingIndex - mb.openingIndex;
  });

  return {
    activeEntries,
    folders,
    ungroupedRepos: sortRepos(ungroupedRepos),
    otherSpaces,
  };
}

/**
 * Selects the click target when clicking a Unified Repo title:
 * prefers most urgent open Space, then active/most recently active open Space,
 * falling back to lazy-opening the first discovered repo.
 */
export function resolveUnifiedRepoClick(repo) {
  const openItems = (repo?.items ?? []).filter((item) => item.kind === "space");
  if (openItems.length > 0) {
    const sorted = [...openItems].sort((a, b) => {
      const stDiff = statusRank(b.status) - statusRank(a.status);
      if (stDiff !== 0) return stDiff;
      const actDiff = Number(Boolean(b.active)) - Number(Boolean(a.active));
      if (actDiff !== 0) return actDiff;
      return (b.lastAt ?? 0) - (a.lastAt ?? 0);
    });
    return { command: "space.select", args: { id: sorted[0].space.id } };
  }
  const firstDisc = (repo?.items ?? []).find((item) => item.kind === "discovered");
  if (firstDisc) {
    return {
      command: "space.new",
      args: { folder: firstDisc.repo.path, machine: firstDisc.machine ?? "" },
    };
  }
  return null;
}

export function resolveMachinePillClick(pill) {
  if (!pill) return null;
  if (pill.isOpen && pill.targetSpaceId) {
    return { command: "space.select", args: { id: pill.targetSpaceId } };
  }
  return {
    command: "space.new",
    args: { folder: pill.targetFolder, machine: pill.machine ?? "" },
  };
}

/** Names everything a tree row shows and what its clicks run. Closed repos keep their print. */
export function unifiedRepoPrint(repo) {
  let print = repoPrintCache.get(repo);
  if (print === undefined) {
    print = JSON.stringify([
      repo.key, repo.name, repo.path, repo.hasWorktrees, repo.hasOpenSpace, repo.status,
      repo.agents?.length > 0, resolveUnifiedRepoClick(repo),
      shouldShowTreePills(repo)
        ? (repo.pills ?? []).map((pill) => [pill.machineKey, pill.isOpen, pill.color, resolveMachinePillClick(pill)])
        : null,
    ]);
    repoPrintCache.set(repo, print);
  }
  return print;
}

export function computeUnifiedAgentOrder(view) {
  const order = [];
  for (const fg of view?.folders ?? []) {
    for (const repo of fg.repos ?? []) {
      for (const entry of repo.agents ?? []) {
        order.push(entry.agent.address);
      }
    }
  }
  for (const repo of view?.ungroupedRepos ?? []) {
    for (const entry of repo.agents ?? []) {
      order.push(entry.agent.address);
    }
  }
  for (const other of view?.otherSpaces ?? []) {
    for (const agent of other.agents ?? []) {
      order.push(agent.address);
    }
  }
  return order;
}

export function buildManualRemoteLookupCommand(folderPath) {
  const clean = normalizePath(folderPath);
  const quoted = `'${clean.replace(/'/g, "'\\''")}'`;
  return {
    command: "sh",
    args: [
      "-c",
      `if git -C ${quoted} rev-parse --is-inside-work-tree >/dev/null 2>&1; then ` +
        `r=$(git -C ${quoted} remote get-url origin 2>/dev/null || true); ` +
        `if [ -z "$r" ]; then f=$(git -C ${quoted} remote 2>/dev/null | head -n 1 || true); ` +
        `[ -n "$f" ] && r=$(git -C ${quoted} remote get-url "$f" 2>/dev/null || true); fi; ` +
        `printf "git\\t%s\\n" "$r"; else printf "nongit\\t\\n"; fi`,
    ],
  };
}
