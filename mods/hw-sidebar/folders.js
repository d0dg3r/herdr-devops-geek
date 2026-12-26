// Pure space.folders parsing, grouping, and CRUD logic (no gpui-* or herdr imports).

const STATUS_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = cloneValue(v);
    }
    return out;
  }
  return value;
}

function normalizeMachine(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : null;
}

function cleanFolderName(name) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
}

function cloneFolderEntry(entry) {
  const out = cloneValue(entry);
  const spaces = [];
  const seen = new Set();
  for (const id of Array.isArray(entry.spaces) ? entry.spaces : []) {
    if (typeof id === "string" && id.length > 0 && !seen.has(id)) {
      seen.add(id);
      spaces.push(id);
    }
  }
  out.id = entry.id;
  out.name = cleanFolderName(entry.name) || "Folder";
  out.folded = Boolean(entry.folded);
  out.on = "on" in entry ? normalizeMachine(entry.on) : null;
  out.spaces = spaces;
  return out;
}

export function parseSpaceFolders(raw) {
  if (!isPlainObject(raw)) {
    return { root: [], projects: {} };
  }

  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "root" || k === "projects") continue;
    out[k] = cloneValue(v);
  }

  const root = [];
  const seenFolderIds = new Set();
  for (const entry of Array.isArray(raw.root) ? raw.root : []) {
    if (typeof entry === "string" && entry.length > 0) {
      root.push(entry);
    } else if (isPlainObject(entry) && typeof entry.id === "string" && entry.id.length > 0 && !seenFolderIds.has(entry.id)) {
      seenFolderIds.add(entry.id);
      root.push(cloneFolderEntry(entry));
    }
  }

  out.root = root;
  out.projects = isPlainObject(raw.projects) ? cloneValue(raw.projects) : {};
  return out;
}

export function serializeSpaceFolders(state) {
  return parseSpaceFolders(state);
}

function statusRank(status) {
  return STATUS_RANK[status] ?? 0;
}

function aggregateFolderStatus(folderSpaces, agentsList) {
  const agentsBySpace = new Map();
  for (const agent of Array.isArray(agentsList) ? agentsList : []) {
    if (!agent?.space) continue;
    const prev = agentsBySpace.get(agent.space);
    if (statusRank(agent.status) > statusRank(prev)) {
      agentsBySpace.set(agent.space, agent.status);
    }
  }

  let best = null;
  for (const space of folderSpaces) {
    const status = agentsBySpace.has(space.id) ? agentsBySpace.get(space.id) : space?.status;
    if (statusRank(status) > statusRank(best)) {
      best = status;
    }
  }

  return best;
}

export function buildFolderSections(state, spacesList = [], agentsList = [], options = {}) {
  const parsed = parseSpaceFolders(state);
  const spaces = Array.isArray(spacesList) ? spacesList : [];
  const spaceById = new Map();
  const machineSet = new Set();

  for (const space of spaces) {
    if (!space?.id) continue;
    spaceById.set(space.id, space);
    machineSet.add(normalizeMachine(space.machine));
  }

  const hasExplicitMachine = Object.hasOwn(options ?? {}, "machine");
  const targetMachine = hasExplicitMachine
    ? normalizeMachine(options.machine)
    : machineSet.size === 1
      ? [...machineSet][0]
      : undefined;

  const placedIds = new Set();
  const folders = [];
  const ungrouped = [];
  const entries = [];

  for (const entry of parsed.root) {
    if (typeof entry === "string") {
      const space = spaceById.get(entry);
      if (space && !placedIds.has(space.id)) {
        placedIds.add(space.id);
        ungrouped.push(space);
        entries.push({ kind: "space", space });
      }
      continue;
    }

    const folderMachine = normalizeMachine(entry.on);
    if (targetMachine !== undefined && folderMachine !== targetMachine) {
      continue;
    }

    const folderSpaces = [];
    for (const spaceId of entry.spaces) {
      const space = spaceById.get(spaceId);
      if (!space || placedIds.has(space.id)) continue;
      if (targetMachine === undefined && normalizeMachine(space.machine) !== folderMachine) {
        continue;
      }
      placedIds.add(space.id);
      folderSpaces.push(space);
    }

    const folder = {
      id: entry.id,
      name: entry.name,
      folded: Boolean(entry.folded),
      on: folderMachine,
      spaces: folderSpaces,
      spaceIds: [...entry.spaces],
      spaceCount: folderSpaces.length,
      status: aggregateFolderStatus(folderSpaces, agentsList),
    };
    folders.push(folder);
    entries.push({ kind: "folder", folder });
  }

  for (const space of spaces) {
    if (!space?.id || placedIds.has(space.id)) continue;
    placedIds.add(space.id);
    ungrouped.push(space);
    entries.push({ kind: "space", space });
  }

  return { folders, ungrouped, entries };
}

function generateFolderId(root) {
  const existing = new Set(
    root.filter((e) => isPlainObject(e) && typeof e.id === "string").map((e) => e.id),
  );
  let candidate;
  do {
    candidate = `fd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  } while (existing.has(candidate));
  return candidate;
}

export function toggleFolderFold(state, folderId) {
  const next = parseSpaceFolders(state);
  let found = false;
  next.root = next.root.map((entry) => {
    if (isPlainObject(entry) && entry.id === folderId) {
      found = true;
      return { ...entry, folded: !entry.folded };
    }
    return entry;
  });
  return found ? next : parseSpaceFolders(state);
}

export function createFolder(state, name, { on = null, id } = {}) {
  const next = parseSpaceFolders(state);
  const cleaned = cleanFolderName(name);
  if (!cleaned) return next;
  const existingIds = new Set(
    next.root.filter((e) => isPlainObject(e) && typeof e.id === "string").map((e) => e.id),
  );
  const folderId = typeof id === "string" && id.length > 0 && !existingIds.has(id)
    ? id
    : generateFolderId(next.root);
  next.root.push({
    id: folderId,
    name: cleaned,
    folded: false,
    on: normalizeMachine(on),
    spaces: [],
  });
  return next;
}

export function renameFolder(state, folderId, newName) {
  const next = parseSpaceFolders(state);
  const cleaned = cleanFolderName(newName);
  if (!cleaned) return next;
  next.root = next.root.map((entry) => {
    if (isPlainObject(entry) && entry.id === folderId) {
      return { ...entry, name: cleaned };
    }
    return entry;
  });
  return next;
}

export function deleteFolder(state, folderId) {
  const next = parseSpaceFolders(state);
  const existingLoose = new Set(next.root.filter((e) => typeof e === "string"));
  const rebuilt = [];
  for (const entry of next.root) {
    if (isPlainObject(entry) && entry.id === folderId) {
      for (const spaceId of entry.spaces) {
        if (!existingLoose.has(spaceId)) {
          existingLoose.add(spaceId);
          rebuilt.push(spaceId);
        }
      }
      continue;
    }
    rebuilt.push(entry);
  }
  next.root = rebuilt;
  return next;
}

export function assignSpaceToFolder(state, spaceId, folderId) {
  const next = parseSpaceFolders(state);
  if (typeof spaceId !== "string" || spaceId.length === 0) return next;
  const hasTarget = next.root.some((entry) => isPlainObject(entry) && entry.id === folderId);
  if (!hasTarget) return next;

  const rebuilt = [];
  for (const entry of next.root) {
    if (typeof entry === "string") {
      if (entry !== spaceId) rebuilt.push(entry);
      continue;
    }
    const filteredSpaces = entry.spaces.filter((id) => id !== spaceId);
    if (entry.id === folderId) {
      rebuilt.push({ ...entry, spaces: [...filteredSpaces, spaceId] });
    } else {
      rebuilt.push({ ...entry, spaces: filteredSpaces });
    }
  }
  next.root = rebuilt;
  return next;
}

export function removeSpaceFromFolder(state, spaceId) {
  const next = parseSpaceFolders(state);
  if (typeof spaceId !== "string" || spaceId.length === 0) return next;

  let removedFromAny = false;
  let alreadyLoose = false;
  const rebuilt = [];
  for (const entry of next.root) {
    if (typeof entry === "string") {
      if (entry === spaceId) alreadyLoose = true;
      rebuilt.push(entry);
      continue;
    }
    if (entry.spaces.includes(spaceId)) {
      removedFromAny = true;
      rebuilt.push({ ...entry, spaces: entry.spaces.filter((id) => id !== spaceId) });
    } else {
      rebuilt.push(entry);
    }
  }

  if (removedFromAny && !alreadyLoose) {
    rebuilt.push(spaceId);
  }
  next.root = rebuilt;
  return next;
}

export function clearManualFolders(state, { on, keepFolderIds = [] } = {}) {
  const next = parseSpaceFolders(state);
  const hasMachine = on !== undefined;
  const targetMachine = hasMachine ? normalizeMachine(on) : null;
  const keepSet = new Set(Array.isArray(keepFolderIds) ? keepFolderIds : []);
  const existingLoose = new Set(next.root.filter((e) => typeof e === "string"));
  const rebuilt = [];

  for (const entry of next.root) {
    if (typeof entry === "string") {
      rebuilt.push(entry);
      continue;
    }
    const shouldKeep =
      keepSet.has(entry.id) || (hasMachine && normalizeMachine(entry.on) !== targetMachine);
    if (shouldKeep) {
      rebuilt.push(entry);
      continue;
    }
    for (const spaceId of entry.spaces) {
      if (!existingLoose.has(spaceId)) {
        existingLoose.add(spaceId);
        rebuilt.push(spaceId);
      }
    }
  }

  return parseSpaceFolders({ ...next, root: rebuilt });
}
