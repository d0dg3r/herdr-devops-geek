// Pure state, sorting, and formatting logic for hw-sidebar (no gpui-* or herdr imports).

import { buildFolderSections, parseSpaceFolders } from "./folders.js";

export const SIDEBAR_ID = "sidebar";
export const MARGIN_ID = "sheet-left-margin";
export const QUEUE_NODE_ID = "queue";
export const DEFAULT_SIDEBAR_WIDTH = 288;
export const EXPANDED_MIN = 160;

export function expanded(width) {
  return typeof width === "number" && width >= EXPANDED_MIN;
}

export function railWidth(platform) {
  return platform === "macos" ? 76 : 44;
}

export function sidebarMode(layoutOptions) {
  return layoutOptions?.sidebar_button === "hide" ? "hide" : "rail";
}

export function sidebarWidthKey(layoutName) {
  return JSON.stringify(["sidebar.width", layoutName]);
}

export function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  const nested = [];
  if (Array.isArray(node.children)) nested.push(...node.children);
  if (Array.isArray(node.floating)) nested.push(...node.floating);
  for (const child of nested) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * Returns true unless the `prompt_queue` layout option is explicitly set to `false`.
 */
export function isPromptQueueEnabled(options) {
  return options?.prompt_queue !== false;
}

/**
 * Fallback command for toggling the floating `queue` drawer when `options.prompt_queue`
 * does not use a layout `set` patch (AGENTS.md does not guarantee floating IDs as `set` targets).
 */
export function queueVisibilityCommand(layoutTree, enabled) {
  const node = findNode(layoutTree, QUEUE_NODE_ID);
  if (!node) return null;
  const isHidden = Boolean(node.hidden);
  if (!enabled && !isHidden) {
    return { name: "layout.hide", args: { id: QUEUE_NODE_ID } };
  }
  if (enabled && isHidden) {
    return { name: "layout.show", args: { id: QUEUE_NODE_ID } };
  }
  return null;
}

export function planRememberWidth(root, sidebar, { currentLayout, getShared }) {
  if (!sidebar || (!sidebar.hidden && expanded(sidebar.size?.px))) return null;
  const key = sidebarWidthKey(currentLayout);
  if (expanded(getShared?.(key))) return null;
  const source = root?.cloned_from?.name;
  const inherited = [
    sidebar.size?.px,
    source ? getShared?.(sidebarWidthKey(source)) : null,
    getShared?.("sidebar.width"),
  ].find(expanded);
  if (inherited === undefined) return null;
  return { key, value: inherited };
}

export function planToggleSidebar(root, { layoutOptions, currentLayout, getShared, platform }) {
  const sidebar = findNode(root, SIDEBAR_ID);
  if (!sidebar) return [];
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  const actions = [];
  if (sidebar.hidden || !expanded(width)) {
    const rememberedPlan = planRememberWidth(root, sidebar, { currentLayout, getShared });
    if (rememberedPlan) {
      actions.push({ type: "setShared", key: rememberedPlan.key, value: rememberedPlan.value });
    }
    const remembered = rememberedPlan?.value ?? getShared?.(sidebarWidthKey(currentLayout));
    const target = expanded(width)
      ? width
      : expanded(remembered)
        ? remembered
        : DEFAULT_SIDEBAR_WIDTH;
    actions.push({ type: "run", name: "layout.resize", args: { id: SIDEBAR_ID, px: target } });
    if (sidebar.hidden) {
      actions.push({ type: "run", name: "layout.show", args: { id: SIDEBAR_ID } });
      actions.push({ type: "run", name: "layout.hide", args: { id: MARGIN_ID } });
    }
    return actions;
  }
  actions.push({ type: "setShared", key: sidebarWidthKey(currentLayout), value: width });
  if (sidebarMode(layoutOptions) === "hide") {
    actions.push({ type: "run", name: "layout.hide", args: { id: SIDEBAR_ID } });
    actions.push({ type: "run", name: "layout.show", args: { id: MARGIN_ID } });
  } else {
    actions.push({ type: "run", name: "layout.resize", args: { id: SIDEBAR_ID, px: railWidth(platform) } });
  }
  return actions;
}

export function normalizeMachine(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : null;
}

export function machineKey(machine) {
  return normalizeMachine(machine) ?? "local";
}

export function filterCoreMachines(coreMachines) {
  return (Array.isArray(coreMachines) ? coreMachines : []).filter(
    (m) => m && typeof m.name === "string" && m.name.length > 0 && !m.temporary,
  );
}

export function toggleMachineFold(foldedMachines, key) {
  const next = new Set(foldedMachines ?? []);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return [...next];
}

export function groupSpacesByMachine(
  spacesList,
  { coreMachines = [], foldedMachines = [], machineStates = [] } = {},
) {
  const rawCore = Array.isArray(coreMachines) ? coreMachines : [];
  const tempNames = new Set(rawCore.filter((m) => m?.temporary && m?.name).map((m) => m.name));
  const core = filterCoreMachines(rawCore);
  const coreByName = new Map(core.map((m) => [m.name, m]));
  const stateByName = new Map(
    (Array.isArray(machineStates) ? machineStates : [])
      .filter((m) => m?.name)
      .map((m) => [m.name, m.layout]),
  );
  const folded = new Set(foldedMachines ?? []);

  const visibleSpaces = (Array.isArray(spacesList) ? spacesList : []).filter((s) => {
    const m = normalizeMachine(s?.machine);
    return !m || !tempNames.has(m);
  });

  const remoteNames = new Set();
  for (const s of visibleSpaces) {
    const m = normalizeMachine(s?.machine);
    if (m) remoteNames.add(m);
  }
  for (const m of core) {
    if (!tempNames.has(m.name)) remoteNames.add(m.name);
  }

  const orderedMachines = [null, ...[...remoteNames].sort()];
  return orderedMachines.map((name) => {
    const key = machineKey(name);
    const info = name ? coreByName.get(name) : null;
    const isLocal = name === null;
    const state = isLocal ? "connected" : (info?.state ?? "asleep");
    const connected = isLocal || state === "connected";
    const layoutState = stateByName.get(name) ?? null;
    return {
      key,
      name,
      label: isLocal ? "This computer" : name,
      isLocal,
      state,
      connected,
      layoutState,
      folded: folded.has(key),
      spaces: visibleSpaces.filter((s) => normalizeMachine(s?.machine) === name),
    };
  });
}

export function buildMachineMenuItems({
  spaces = [],
  coreMachines = [],
  machines = [],
  activeMachine = null,
} = {}) {
  const rawCore = Array.isArray(coreMachines) ? coreMachines : [];
  const tempNames = new Set(rawCore.filter((m) => m?.temporary && m?.name).map((m) => m.name));
  const core = filterCoreMachines(rawCore);
  const active = normalizeMachine(activeMachine);
  const remoteNames = new Set();

  for (const m of core) remoteNames.add(m.name);
  for (const m of Array.isArray(machines) ? machines : []) {
    if (m?.name && !tempNames.has(m.name)) remoteNames.add(m.name);
  }
  for (const s of Array.isArray(spaces) ? spaces : []) {
    const name = normalizeMachine(s?.machine);
    if (name && !tempNames.has(name)) remoteNames.add(name);
  }

  const ordered = [null, ...[...remoteNames].sort()];
  return ordered.map((name) => {
    const isLocal = name === null;
    const machineArg = isLocal ? "" : name;
    return {
      key: machineKey(name),
      name,
      label: isLocal ? "This computer" : name,
      isLocal,
      machine: machineArg,
      active: name === active,
      command: "space.new",
      args: { machine: machineArg },
    };
  });
}

export const PALETTE = [
  ["ansi6", "Cyan"],
  ["ansi3", "Yellow"],
  ["ansi4", "Blue"],
  ["ansi5", "Magenta"],
  ["ansi2", "Green"],
  ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];

// Strong hues keep white letters legible on both light and dark themes.
const STRONG_COLORS = {
  ansi6: "#1b8a7e",
  ansi3: "#c8653a",
  ansi4: "#3f74d9",
  ansi5: "#7461e0",
  ansi2: "#2f8f55",
  ansi1: "#c24f84",
};
const STRONG_SET = new Set(Object.values(STRONG_COLORS));
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const EMOJI_RE = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

export function leadingEmoji(name) {
  return EMOJI_RE.exec(String(name ?? ""))?.[0] ?? null;
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function resolveColorHex(themeColors, color, strongForLetter) {
  const token = color ?? DEFAULT_COLOR;
  if (strongForLetter && STRONG_COLORS[token]) return STRONG_COLORS[token];
  if (typeof token === "string" && HEX_COLOR.test(token)) return token;
  const fromTheme = themeColors?.[token] ?? themeColors?.[DEFAULT_COLOR];
  if (typeof fromTheme === "string" && HEX_COLOR.test(fromTheme)) return fromTheme;
  return STRONG_COLORS[token] ?? STRONG_COLORS[DEFAULT_COLOR];
}

export function spaceMark(space, { mode = "letter", color, themeColors = {} } = {}) {
  const rawName = String(space?.name ?? "");
  const emoji = leadingEmoji(rawName);
  const label = emoji ? rawName.slice(emoji.length).trimStart() : rawName;
  const useLetter = mode !== "color";
  const fill = resolveColorHex(themeColors, color, useLetter);

  if (emoji) {
    return { kind: "emoji", text: emoji, label, fill, fg: "#ffffff" };
  }
  if (!useLetter) {
    return { kind: "color", text: "", label, fill, fg: "#ffffff" };
  }
  const first = [...rawName][0];
  const text = first ? first.toUpperCase() : "?";
  const fg = HEX_COLOR.test(fill) && !STRONG_SET.has(fill) && luminance(fill) > 0.18
    ? "#1b1b1b"
    : "#ffffff";
  return { kind: "letter", text, label, fill, fg };
}

const BARE_HOME_RE = /^\/(?:home|Users)\/[^/]+$/;

function normalizeFolderString(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/\/+$/, "");
  return stripped.length > 0 ? stripped : "/";
}

export function formatHomePath(fullPath, homeDir = null) {
  const clean = normalizeFolderString(fullPath);
  if (!clean) return "";
  if (clean === "~" || clean.startsWith("~/")) return clean;
  const cleanHome = normalizeFolderString(homeDir);
  if (cleanHome && cleanHome !== "/") {
    if (clean === cleanHome) return "~";
    if (clean.startsWith(`${cleanHome}/`)) return `~${clean.slice(cleanHome.length)}`;
  }
  const match = /^\/(?:home|Users)\/[^/]+(?=\/|$)/.exec(clean);
  if (match) {
    return `~${clean.slice(match[0].length)}`;
  }
  return clean;
}

export function canonicalSpaceFolderKey(space, { homeDir = null } = {}) {
  const normalized = normalizeFolderString(space?.folder);
  if (!normalized || normalized === "/" || normalized === "~") return null;
  const cleanHome = normalizeFolderString(homeDir);
  if (cleanHome && normalized === cleanHome) return null;
  if (BARE_HOME_RE.test(normalized)) return null;
  return `${machineKey(space.machine)}::${normalized}`;
}

export function assignSpaceColors(spacesList, existingColors = {}, { homeDir = null } = {}) {
  const colors = { ...(existingColors && typeof existingColors === "object" ? existingColors : {}) };
  let changed = false;
  const counts = new Map(PALETTE.map(([token]) => [token, 0]));
  for (const color of Object.values(colors)) {
    if (counts.has(color)) counts.set(color, counts.get(color) + 1);
  }
  const list = Array.isArray(spacesList) ? spacesList : [];
  const colorByFolderKey = new Map();
  for (const space of list) {
    if (!space?.id || space.name === "~" || !colors[space.id]) continue;
    const folderKey = canonicalSpaceFolderKey(space, { homeDir });
    if (folderKey && !colorByFolderKey.has(folderKey)) {
      colorByFolderKey.set(folderKey, colors[space.id]);
    }
  }
  for (const space of list) {
    if (!space?.id || space.name === "~") continue;
    const folderKey = canonicalSpaceFolderKey(space, { homeDir });
    if (folderKey && colorByFolderKey.has(folderKey)) {
      const sharedColor = colorByFolderKey.get(folderKey);
      if (colors[space.id] !== sharedColor) {
        const previous = colors[space.id];
        if (counts.has(previous)) counts.set(previous, Math.max(0, counts.get(previous) - 1));
        colors[space.id] = sharedColor;
        if (counts.has(sharedColor)) counts.set(sharedColor, counts.get(sharedColor) + 1);
        changed = true;
      }
      continue;
    }
    if (!colors[space.id]) {
      let best = DEFAULT_COLOR;
      for (const [token, count] of counts) {
        if (count < counts.get(best)) best = token;
      }
      colors[space.id] = best;
      counts.set(best, counts.get(best) + 1);
      changed = true;
    }
    if (folderKey && colors[space.id]) {
      colorByFolderKey.set(folderKey, colors[space.id]);
    }
  }
  return { colors, changed };
}

export const AKTIV_ORDER_KEY = "hw.sidebar.aktivOrder";
export const AKTIV_SORT_MODES = ["manual", "name", "status"];
export const AKTIV_SORT_LABELS = { manual: "Manual", name: "A–Z", status: "Status" };

function dedupeIds(list) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (typeof item !== "string" || item.length === 0 || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function parseAktivOrder(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const mode = AKTIV_SORT_MODES.includes(src.mode) ? src.mode : "manual";
  return {
    mode,
    pinned: dedupeIds(src.pinned),
    order: dedupeIds(src.order),
  };
}

export function cycleAktivSortMode(raw) {
  const current = parseAktivOrder(raw);
  const idx = AKTIV_SORT_MODES.indexOf(current.mode);
  return { ...current, mode: AKTIV_SORT_MODES[(idx + 1) % AKTIV_SORT_MODES.length] };
}

export function toggleAktivPin(raw, spaceId) {
  const current = parseAktivOrder(raw);
  if (typeof spaceId !== "string" || spaceId.length === 0) return current;
  const pinned = current.pinned.includes(spaceId)
    ? current.pinned.filter((id) => id !== spaceId)
    : [...current.pinned, spaceId];
  return { ...current, pinned };
}

/**
 * Neue Reihenfolge der sichtbaren Karten speichern. Ohne `allIds` rücken unsichtbare IDs ans Ende.
 * Mit `allIds` (Rechner-Tab aktiv) behalten Karten anderer Rechner ihren Platz.
 */
function mergeAktivGroup(stored, nextGroup, allIds) {
  if (!Array.isArray(allIds)) {
    return [...nextGroup, ...stored.filter((id) => !nextGroup.includes(id))];
  }
  const moved = new Set(nextGroup);
  const queue = [...nextGroup];
  return dedupeIds([...stored, ...allIds, ...nextGroup]).map((id) => (moved.has(id) ? queue.shift() : id));
}

export function moveAktivSpace(raw, visibleIds, spaceId, direction, allIds = null) {
  const current = parseAktivOrder(raw);
  if (typeof spaceId !== "string" || spaceId.length === 0) return current;
  if (direction !== "up" && direction !== "down" && direction !== "top" && direction !== "bottom") {
    return current;
  }
  const visible = dedupeIds(visibleIds);
  const isPinned = current.pinned.includes(spaceId);
  const groupVisible = visible.filter((id) => current.pinned.includes(id) === isPinned);
  const idx = groupVisible.indexOf(spaceId);
  if (idx < 0) return current;
  let targetIdx;
  if (direction === "top") targetIdx = 0;
  else if (direction === "bottom") targetIdx = groupVisible.length - 1;
  else targetIdx = direction === "up" ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= groupVisible.length || targetIdx === idx) return current;
  const nextGroup = [...groupVisible];
  const [moved] = nextGroup.splice(idx, 1);
  nextGroup.splice(targetIdx, 0, moved);
  if (isPinned) {
    return { ...current, pinned: mergeAktivGroup(current.pinned, nextGroup, allIds && []) };
  }
  return { ...current, mode: "manual", order: mergeAktivGroup(current.order, nextGroup, allIds) };
}

export function reorderAktivSpace(raw, visibleIds, fromId, targetId, allIds = null) {
  const current = parseAktivOrder(raw);
  if (typeof fromId !== "string" || !fromId || typeof targetId !== "string" || !targetId) {
    return current;
  }
  if (fromId === targetId) return current;
  const fromPinned = current.pinned.includes(fromId);
  const targetPinned = current.pinned.includes(targetId);
  if (fromPinned !== targetPinned) return current;
  const visible = dedupeIds(visibleIds);
  const groupVisible = visible.filter((id) => current.pinned.includes(id) === fromPinned);
  const fromIdx = groupVisible.indexOf(fromId);
  const toIdx = groupVisible.indexOf(targetId);
  if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return current;
  const nextGroup = [...groupVisible];
  const [moved] = nextGroup.splice(fromIdx, 1);
  nextGroup.splice(toIdx, 0, moved);
  if (fromPinned) {
    return { ...current, pinned: mergeAktivGroup(current.pinned, nextGroup, allIds && []) };
  }
  return { ...current, mode: "manual", order: mergeAktivGroup(current.order, nextGroup, allIds) };
}

export function resetAktivOrder() {
  return { mode: "manual", pinned: [], order: [] };
}

export function hasCustomAktivOrder(raw) {
  const current = parseAktivOrder(raw);
  return current.mode !== "manual" || current.pinned.length > 0 || current.order.length > 0;
}

export function consolidateSpacesByFolder(spacesList, agentsBySpace = null, { changed = {}, homeDir = null, folderOf = (space) => space.folder, stableAgents = false } = {}) {
  const groups = [];
  const groupIndexByKey = new Map();
  for (const space of Array.isArray(spacesList) ? spacesList : []) {
    if (!space?.id) continue;
    const key = canonicalSpaceFolderKey({ ...space, folder: folderOf(space) }, { homeDir }) ?? `id::${space.id}`;
    if (groupIndexByKey.has(key)) {
      groups[groupIndexByKey.get(key)].push(space);
    } else {
      groupIndexByKey.set(key, groups.length);
      groups.push([space]);
    }
  }

  return groups.map((group) => {
    let primary = group.find((s) => Boolean(s.active)) ?? null;
    if (!primary) {
      primary = group.reduce(
        (best, candidate) => (urgency(candidate.status) > urgency(best.status) ? candidate : best),
        group[0],
      );
    }
    let topStatus = primary.status ?? null;
    let topRank = urgency(topStatus);
    for (const s of group) {
      const rank = urgency(s.status);
      if (rank > topRank) {
        topRank = rank;
        topStatus = s.status;
      }
    }
    const mergedSpace = {
      ...primary,
      active: group.some((s) => Boolean(s.active)),
      status: topStatus,
    };

    const combinedAgents = [];
    if (agentsBySpace) {
      const seenAddresses = new Set();
      for (const s of group) {
        for (const entry of agentsBySpace.get(s.id) ?? []) {
          const address = entry?.agent?.address;
          if (!address || seenAddresses.has(address)) continue;
          seenAddresses.add(address);
          combinedAgents.push(entry);
        }
      }
      combinedAgents.sort((a, b) => (stableAgents ? compareAgentsStable(a, b) : compareAgents(a, b, changed)));
    }

    return {
      space: mergedSpace,
      mergedSpaceIds: group.map((s) => s.id),
      mergedCount: group.length,
      agents: combinedAgents,
    };
  });
}

export const STATUS_RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

export function urgency(status) {
  return STATUS_RANK[status] ?? 0;
}

export function buildHelperTree(parentAddress, terminalsList, listedAgentMap = new Map()) {
  const families = new Map();
  for (const terminal of Array.isArray(terminalsList) ? terminalsList : []) {
    if (!terminal?.parent || terminal.state !== "live") continue;
    if (!families.has(terminal.parent)) families.set(terminal.parent, []);
    families.get(terminal.parent).push(terminal);
  }

  const walk = (parent, lead = []) => {
    const members = families.get(parent) ?? [];
    return members.flatMap((terminal, index) => {
      const last = index === members.length - 1;
      const status = listedAgentMap.get(terminal.address)
        ?? (terminal.status === "error" ? "blocked" : terminal.status === "done" ? "idle" : terminal.status ?? "idle");
      return [
        { terminal, status, lines: [...lead, last ? "└" : "├"] },
        ...walk(terminal.address, [...lead, last ? "" : "│"]),
      ];
    });
  };

  return walk(parentAddress);
}

export function resolveHelpersFolded(helpers, { defaultMode = "show", override } = {}) {
  const forced = (Array.isArray(helpers) ? helpers : []).some((h) => h?.status === "blocked");
  const defaultFolded = defaultMode === "folded";
  const wantsFolded = override !== undefined ? Boolean(override) : defaultFolded;
  return { folded: wantsFolded && !forced, forced };
}

function effectiveAgentStatus(agent, helpers) {
  return [
    agent?.status,
    ...(helpers ?? []).map((h) => (h.status === "done" ? "idle" : h.status)),
  ].reduce((top, next) => (urgency(next) > urgency(top) ? next : top), null);
}

function compareAgentsStable(a, b) {
  const pinDiff = Number(Boolean(b.agent.pinned)) - Number(Boolean(a.agent.pinned));
  if (pinDiff !== 0) return pinDiff;
  const tabA = Number.isFinite(a.agent.tab_index) ? a.agent.tab_index : Number.MAX_SAFE_INTEGER;
  const tabB = Number.isFinite(b.agent.tab_index) ? b.agent.tab_index : Number.MAX_SAFE_INTEGER;
  if (tabA !== tabB) return tabA - tabB;
  return String(a.agent.address ?? "").localeCompare(String(b.agent.address ?? ""));
}

function compareAgents(a, b, changedMap) {
  const pinDiff = Number(Boolean(b.agent.pinned)) - Number(Boolean(a.agent.pinned));
  if (pinDiff !== 0) return pinDiff;
  const urgencyDiff = urgency(b.state) - urgency(a.state);
  if (urgencyDiff !== 0) return urgencyDiff;
  const atDiff = (changedMap?.[b.agent.address]?.at ?? 0) - (changedMap?.[a.agent.address]?.at ?? 0);
  if (atDiff !== 0) return atDiff;
  const seqDiff = (b.agent.seq ?? 0) - (a.agent.seq ?? 0);
  if (seqDiff !== 0) return seqDiff;
  return String(a.agent.address ?? "").localeCompare(String(b.agent.address ?? ""));
}

function buildAgentEntries(agentsList, terminalsList, { helperMode = "show", helperFolds = {}, changed = {} } = {}) {
  const list = Array.isArray(agentsList) ? agentsList : [];
  const listedMap = new Map(list.map((a) => [a.address, a.status]));
  const helpersByAgent = new Map(
    list.map((a) => [a.address, buildHelperTree(a.address, terminalsList, listedMap)]),
  );
  const nestedAddresses = new Set(
    [...helpersByAgent.values()].flatMap((kids) => kids.map((k) => k.terminal.address)),
  );

  return list
    .filter((a) => a.pinned || !nestedAddresses.has(a.address))
    .map((agent) => {
      const helpers = helpersByAgent.get(agent.address) ?? [];
      const { folded, forced } = resolveHelpersFolded(helpers, {
        defaultMode: helperMode,
        override: Object.hasOwn(helperFolds ?? {}, agent.address) ? helperFolds[agent.address] : undefined,
      });
      return {
        agent,
        state: effectiveAgentStatus(agent, helpers),
        helpers,
        folded,
        forced,
        ageAt: changed?.[agent.address]?.at ?? null,
      };
    });
}

export function buildAgentListView({
  agents = [],
  terminals = [],
  helperMode = "show",
  helperFolds = {},
  changed = {},
} = {}) {
  const entries = buildAgentEntries(agents, terminals, { helperMode, helperFolds, changed });
  return [...entries].sort((a, b) => compareAgents(a, b, changed));
}

export function buildSpaceAgentsMap({
  agents = [],
  terminals = [],
  helperMode = "show",
  helperFolds = {},
  changed = {},
} = {}) {
  const entries = buildAgentEntries(agents, terminals, { helperMode, helperFolds, changed });
  const bySpace = new Map();
  for (const entry of entries) {
    const spaceId = entry.agent.space;
    if (!bySpace.has(spaceId)) bySpace.set(spaceId, []);
    bySpace.get(spaceId).push(entry);
  }
  for (const list of bySpace.values()) {
    list.sort((a, b) => compareAgents(a, b, changed));
  }
  return bySpace;
}

export function buildAgentMeta(agent, { terminal = null, pane = null, now = Date.now(), ageAt = null, homeDir = null } = {}) {
  const cwd = formatHomePath(pane?.cwd || terminal?.cwd || "", homeDir);
  const since = agent?.since ?? ageAt ?? null;
  const age = since !== null && Number.isFinite(since) ? formatAge(Math.max(0, now - since)) : null;
  const report = terminal?.report && typeof terminal.report === "object" ? terminal.report : null;
  const model = report?.model || report?.model_name || null;
  const effort = report?.effort || report?.thinking || null;
  const rawPct = report?.context_percent ?? report?.context_pct ?? report?.context;
  const contextPct =
    rawPct !== undefined && rawPct !== null && Number.isFinite(Number(rawPct))
      ? Math.max(0, Math.min(100, Math.round(Number(rawPct))))
      : null;
  const cacheExpired = Boolean(
    report?.cache_expired ||
      (typeof report?.cache_expires_at === "number" && report.cache_expires_at <= now),
  );

  if (model || contextPct !== null) {
    const cwdShort = cwd === "~" ? "~" : cwd ? cwd.split("/").pop() || "~" : "~";
    return { kind: "report", cwdShort, model, effort, contextPct, age, cacheExpired };
  }
  return { kind: "path", text: cwd || agent?.space_name || "", age };
}

/**
 * Ordner, in dem die Agents einer Space-Karte wirklich arbeiten.
 * `space.folder` ist nur der Ordner, mit dem der Space angelegt wurde, und kann ein anderes Repo sein.
 */
export function resolveEntryCwd(entry, panes = []) {
  const space = entry?.space;
  const paneList = Array.isArray(panes) ? panes : [];
  const cwds = (entry?.agents ?? [])
    .filter(({ agent }) => agent?.space === space?.id)
    .map(({ agent }) => paneList.find((p) => p?.terminal === agent.address))
    .filter((p) => p?.cwd);
  const pane = cwds.find((p) => p.focused) ?? cwds[0];
  return pane?.cwd ?? space?.folder ?? null;
}

export function buildActiveCockpitEntries({
  spaces = [],
  coreMachines = [],
  agentsBySpace = new Map(),
  terminals = [],
  panes = [],
  changed = {},
  homeDir = null,
  now = Date.now(),
  getMachineColor = () => null,
  aktivOrder = null,
} = {}) {
  const spaceIndex = new Map();
  (Array.isArray(spaces) ? spaces : []).forEach((space, idx) => {
    if (space?.id && !spaceIndex.has(space.id)) spaceIndex.set(space.id, idx);
  });

  const termByAddr = new Map();
  for (const term of Array.isArray(terminals) ? terminals : []) {
    if (term?.address) termByAddr.set(term.address, term);
  }
  const paneByTerm = new Map();
  for (const pane of Array.isArray(panes) ? panes : []) {
    if (pane?.terminal) paneByTerm.set(pane.terminal, pane);
  }

  const orderState = parseAktivOrder(aktivOrder);
  const pinPos = new Map(orderState.pinned.map((id, i) => [id, i]));
  const manualPos = new Map(orderState.order.map((id, i) => [id, i]));
  const sortMeta = new Map();

  const groups = groupSpacesByMachine(spaces, { coreMachines });
  const active = [];

  for (const group of groups) {
    // Nach dem echten Arbeitsordner gruppieren. Spaces ohne Agent bleiben draußen: Ihr Ordner kann veraltet sein.
    const cwdBySpace = new Map();
    for (const space of group.spaces) {
      const spaceAgents = agentsBySpace.get(space.id) ?? [];
      if (spaceAgents.length) cwdBySpace.set(space.id, resolveEntryCwd({ space, agents: spaceAgents }, panes));
    }
    const consolidated = consolidateSpacesByFolder(
      group.spaces.filter((space) => cwdBySpace.has(space.id)),
      agentsBySpace,
      { changed, homeDir, folderOf: (space) => cwdBySpace.get(space.id), stableAgents: true },
    );
    const mColor = getMachineColor(group.name);
    for (const item of consolidated) {
      const enrichedAgents = item.agents.map((entry) => ({
        ...entry,
        meta: buildAgentMeta(entry.agent, {
          terminal: termByAddr.get(entry.agent.address) ?? null,
          pane: paneByTerm.get(entry.agent.address) ?? null,
          now,
          ageAt: entry.ageAt,
          homeDir,
        }),
      }));
      const openingIndex = Math.min(
        ...item.mergedSpaceIds.map((id) => spaceIndex.get(id) ?? Number.MAX_SAFE_INTEGER),
      );
      const pinIndices = item.mergedSpaceIds.filter((id) => pinPos.has(id)).map((id) => pinPos.get(id));
      const pinned = pinIndices.length > 0;
      const pinIndex = pinned ? Math.min(...pinIndices) : Number.MAX_SAFE_INTEGER;
      const manualIndices = item.mergedSpaceIds
        .filter((id) => manualPos.has(id))
        .map((id) => manualPos.get(id));
      const manualIndex = manualIndices.length > 0 ? Math.min(...manualIndices) : Number.MAX_SAFE_INTEGER;
      const entry = {
        ...item,
        agents: enrichedAgents,
        cwd: cwdBySpace.get(item.space.id),
        machineKey: group.key,
        machineLabel: group.label,
        machineColor: mColor,
        pinned,
      };
      sortMeta.set(entry, { openingIndex, pinIndex, manualIndex });
      active.push(entry);
    }
  }

  return active.sort((a, b) => {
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
}

export function computeAgentOrder({
  mode = "spaces",
  spaces = [],
  agents = [],
  terminals = [],
  coreMachines = [],
  helperMode = "show",
  helperFolds = {},
  changed = {},
  foldedMachines = [],
  spaceFolders = null,
  homeDir = null,
} = {}) {
  if (mode === "list") {
    return buildAgentListView({ agents, terminals, helperMode, helperFolds, changed })
      .map((entry) => entry.agent.address);
  }

  const groups = groupSpacesByMachine(spaces, { coreMachines, foldedMachines });
  const bySpace = buildSpaceAgentsMap({ agents, terminals, helperMode, helperFolds, changed });
  const parsedFolders = spaceFolders ? parseSpaceFolders(spaceFolders) : null;
  const order = [];
  for (const group of groups) {
    if (group.folded) continue;
    if (parsedFolders) {
      const sections = buildFolderSections(parsedFolders, group.spaces, agents, {
        machine: group.name,
      });
      const looseSpaces = sections.entries
        .filter((entry) => entry.kind === "space")
        .map((entry) => entry.space);
      const consolidatedLoose = consolidateSpacesByFolder(looseSpaces, bySpace, { changed, homeDir });
      const looseGroupBySpaceId = new Map();
      for (const item of consolidatedLoose) {
        for (const id of item.mergedSpaceIds) {
          looseGroupBySpaceId.set(id, item);
        }
      }
      const emittedLooseKeys = new Set();

      for (const entry of sections.entries) {
        if (entry.kind === "folder") {
          if (entry.folder.folded) continue;
          const consolidatedFolder = consolidateSpacesByFolder(entry.folder.spaces, bySpace, { changed, homeDir });
          for (const item of consolidatedFolder) {
            for (const agentEntry of item.agents) {
              order.push(agentEntry.agent.address);
            }
          }
        } else {
          const item = looseGroupBySpaceId.get(entry.space.id);
          if (!item || emittedLooseKeys.has(item.space.id)) continue;
          emittedLooseKeys.add(item.space.id);
          for (const agentEntry of item.agents) {
            order.push(agentEntry.agent.address);
          }
        }
      }
      continue;
    }
    const consolidatedSpaces = consolidateSpacesByFolder(group.spaces, bySpace, { changed, homeDir });
    for (const item of consolidatedSpaces) {
      for (const agentEntry of item.agents) {
        order.push(agentEntry.agent.address);
      }
    }
  }
  return order;
}

export function attentionCounts(agentsList) {
  const counts = { total: 0, blocked: 0, done: 0, working: 0, idle: 0 };
  for (const agent of Array.isArray(agentsList) ? agentsList : []) {
    counts.total += 1;
    if (Object.hasOwn(counts, agent?.status)) counts[agent.status] += 1;
  }
  return counts;
}

export function findAgentlessSpaces(spacesList, agentsList, { machine } = {}) {
  const agentSpaceIds = new Set();
  for (const agent of Array.isArray(agentsList) ? agentsList : []) {
    if (typeof agent?.space === "string" && agent.space.length > 0) {
      agentSpaceIds.add(agent.space);
    }
  }
  const hasMachineFilter = machine !== undefined;
  const targetMachine = hasMachineFilter ? normalizeMachine(machine) : null;
  return (Array.isArray(spacesList) ? spacesList : []).filter((space) => {
    if (!space?.id) return false;
    if (hasMachineFilter && normalizeMachine(space.machine) !== targetMachine) return false;
    if (agentSpaceIds.has(space.id)) return false;
    if (space.status) return false;
    return true;
  });
}

export function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "<1m";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * The tab's name when someone named it; null for an unnamed tab, whose name is just its position.
 */
export function namedTabLabel(agent) {
  const name = typeof agent?.tab_name === "string" ? agent.tab_name.trim() : "";
  if (!name || name === String(agent?.tab_index)) return null;
  return name;
}

// What agents put before their title: status glyphs, spinners and Codex's "[ ! ]" mark.
// Same pattern as Herdr's own agents list, so brackets, quotes and emoji titles stay.
const TITLE_MARK =
  /^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u;

/**
 * The title the agent set for its terminal, as the tab strip shows it; null when it says no more
 * than the icon does (program name, address, a path or user@host).
 */
export function liveAgentTitle(agent) {
  const raw = typeof agent?.title === "string" ? agent.title.trim() : "";
  let live = raw.replace(TITLE_MARK, "").trim();
  // Grok ends its titles with its own name ("Fix login - grok"); the row's icon already says so.
  const suffix = ` - ${agent?.program?.key ?? ""}`;
  if (suffix.length > 3 && live.toLowerCase().endsWith(suffix)) live = live.slice(0, -suffix.length).trim();
  if (!live || live === agent.address || live.includes("@")) return null;
  if (/^(?:[~/]|[A-Za-z]:\\)/.test(raw.replace(/^[^\p{L}\p{N}~/]+/u, ""))) return null;
  const lower = live.toLowerCase();
  if (lower === agent.program?.name?.toLowerCase() || lower === agent.program?.key?.toLowerCase()) return null;
  return live;
}

/**
 * What tells this agent apart: a given pane or tab name, else its live title; null when there is none.
 * A tab Herdr named after the program counts as unnamed.
 */
export function agentOwnTitle(agent) {
  const tabName = namedTabLabel(agent);
  return agent?.pane_name || (tabName !== agent?.program?.name && tabName) || liveAgentTitle(agent) || null;
}

/**
 * Title for an agent row: its own title, else the agent program ("Grok"), never a bare tab number.
 */
export function agentTitle(agent) {
  return agentOwnTitle(agent) || agent?.program?.name || agent?.title || agent?.address || "";
}

/**
 * Shortens long names in the middle so start and end stay readable ("herdr-dev…-polish").
 */
export function middleTruncate(value, max) {
  const str = typeof value === "string" ? value : String(value ?? "");
  const chars = Array.from(str);
  if (!Number.isFinite(max) || max < 5 || chars.length <= max) return str;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  return `${chars.slice(0, head).join("")}…${chars.slice(chars.length - tail).join("")}`;
}

/** Rough body-text glyph width in px (13px UI font); a budget, not a measurement. */
const BODY_CHAR_PX = 7.2;

/**
 * How many body-text characters fit into `px`; gpui's own `truncate()` still clips what is left.
 */
export function nameCharBudget(px) {
  if (!Number.isFinite(px) || px <= 0) return 0;
  return Math.max(8, Math.floor(px / BODY_CHAR_PX));
}

export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([
    ...Object.entries(labels),
    ["escape", "Esc"],
    ["pageup", "Page Up"],
    ["pagedown", "Page Down"],
  ]);
  const lowerAscii = (text) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map((stroke) => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find((mod) => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter((mod) => held.has(mod)).map((mod) => labels[mod]), label]
      .join(mac ? "" : " ");
  }).join(", ");
}
