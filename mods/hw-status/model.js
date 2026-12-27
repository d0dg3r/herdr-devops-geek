// Pure logic for hw-status (no gpui-* or herdr imports).
// Note: herdr-app sandboxes each mod directory, so cross-mod imports like
// `../hw-panel-bar/model.js` are rejected by `herdr-app check`. Keep these
// panel constants/helpers aligned with `mods/hw-panel-bar/model.js` (verified
// by `tests/hw-status.test.mjs`).

export const PANEL_NODE_ID = "panel";
export const PANEL_STACK_ID = "panel-body";
export const MACHINE_COLORS_KEY = "hw.machineColors";
export const FORGE_UNREAD_KEY = "hw.forge.unread";
export const QUOTA_SUMMARY_KEY = "hw.quota.summary";
export const SESSIONS_RESTORABLE_KEY = "hw.sessions.restorableCount";

export function normalizeUnreadCount(raw) {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

export function normalizeRestorableCount(raw) {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

export function isQuotaIndicatorEnabled(options) {
  return options?.quota_indicator !== false;
}

export function resolveQuotaChip(summary, options) {
  if (!isQuotaIndicatorEnabled(options)) return null;
  const chip = summary?.chip;
  if (!chip || typeof chip.text !== "string" || !chip.text) {
    return {
      text: "Quotas",
      severity: "ok",
      stale: false,
      placeholder: true,
    };
  }
  return {
    text: chip.text,
    severity: chip.severity || "ok",
    stale: Boolean(chip.stale),
    placeholder: false,
  };
}

/**
 * Curated machine color palette (kept identical to hw-sidebar/machines.js).
 */
export const MACHINE_PALETTE = [
  { id: "blue", label: "Blue", hex: "#3b82f6" },
  { id: "teal", label: "Teal", hex: "#0d9488" },
  { id: "violet", label: "Violet", hex: "#8b5cf6" },
  { id: "copper", label: "Copper", hex: "#d97706" },
  { id: "rose", label: "Berry", hex: "#db2777" },
  { id: "sky", label: "Sky", hex: "#0284c7" },
  { id: "indigo", label: "Indigo", hex: "#6366f1" },
  { id: "slate", label: "Slate", hex: "#64748b" },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const MACHINE_PALETTE_BY_ID = new Map(MACHINE_PALETTE.map((entry) => [entry.id, entry.hex]));

export function normalizeMachineKey(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : "local";
}

export function isMachineColorsEnabled(options) {
  return options?.machine_colors !== false;
}

function hashMachineKey(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function defaultMachineColor(machine) {
  const key = normalizeMachineKey(machine);
  if (key === "local") return MACHINE_PALETTE[0].hex;
  const idx = 1 + (hashMachineKey(key) % Math.max(1, MACHINE_PALETTE.length - 1));
  return MACHINE_PALETTE[idx].hex;
}

export function resolveMachineColor(
  machine,
  customColors = {},
  { enabled = true, themeColors = {} } = {},
) {
  if (!enabled) return null;
  const key = normalizeMachineKey(machine);
  const raw =
    customColors && typeof customColors === "object" && !Array.isArray(customColors)
      ? customColors[key]
      : null;
  if (typeof raw === "string" && raw.length > 0) {
    if (HEX_COLOR.test(raw)) return raw;
    if (MACHINE_PALETTE_BY_ID.has(raw)) return MACHINE_PALETTE_BY_ID.get(raw);
    const fromTheme = themeColors?.[raw];
    if (typeof fromTheme === "string" && HEX_COLOR.test(fromTheme)) return fromTheme;
  }
  return defaultMachineColor(key);
}

/**
 * Canonical seven Side Panel tools (kept identical to hw-panel-bar/model.js).
 */
export const STATUS_PANEL_ITEMS = [
  { id: "files", label: "Files", icon: "mods/files/file.svg" },
  { id: "changes", label: "Changes", icon: "mods/changes/changes.svg" },
  { id: "search", label: "Search", icon: "mods/workspace-chrome/search.svg" },
  { id: "viewer", label: "Viewer", icon: "mods/workspace-chrome/files.svg" },
  { id: "forge", label: "Forge", icon: "mods/workspace-chrome/git-compare.svg" },
  { id: "show", label: "Show", icon: "mods/workspace-chrome/layers.svg", hub: true },
  { id: "review", label: "Review", icon: "mods/workspace-chrome/file-text.svg", hub: true },
];

/**
 * Finds a layout node by `id` across `children` and `floating` arrays.
 */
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
 * Returns the active stack child ID of `panel-body`, or null when `panel` is hidden/missing.
 */
export function getActivePanel(tree) {
  const panel = findNode(tree, PANEL_NODE_ID);
  if (!panel || panel.hidden) return null;
  const body = findNode(tree, PANEL_STACK_ID);
  return typeof body?.active === "string" ? body.active : null;
}

/**
 * Enriches panel entries with `available` based on whether their node exists in `panel-body`.
 */
export function resolvePanelItems(tree, items = STATUS_PANEL_ITEMS) {
  const body = findNode(tree, PANEL_STACK_ID);
  const childIds = new Set(
    Array.isArray(body?.children) ? body.children.map((child) => child?.id).filter(Boolean) : [],
  );
  return items.map((item) => ({
    ...item,
    hub: Boolean(item.hub),
    available: childIds.has(item.id),
  }));
}

function panelToggleCommands(id, activePanel) {
  if (id === activePanel) {
    return [{ name: "layout.hide", args: { id: PANEL_NODE_ID } }];
  }
  return [
    { name: "layout.select", args: { stack: PANEL_STACK_ID, child: id } },
    { name: "layout.show", args: { id: PANEL_NODE_ID } },
  ];
}

/**
 * Resolves the active machine, space name, and git branch shown on the left of the Status Bar.
 */
export function resolveStatusContext({ spaces, panes, focused } = {}) {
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

  const remoteName =
    typeof activeSpace?.machine === "string" && activeSpace.machine.length > 0
      ? activeSpace.machine
      : null;

  const rawBranch = focusedPane ? focusedPane.branch : activeSpace?.branch;
  const branch = typeof rawBranch === "string" && rawBranch.length > 0 ? rawBranch : null;
  const spaceName =
    typeof activeSpace?.name === "string" && activeSpace.name.length > 0 ? activeSpace.name : null;

  return {
    machineLabel: remoteName ?? "local",
    isRemote: Boolean(remoteName),
    spaceName,
    branch,
  };
}

/**
 * Aggregates agent counts for the Status Bar.
 * `total` is the number of agents waiting for attention (`blocked + done`).
 */
export function aggregateAttention(agents) {
  let blocked = 0;
  let done = 0;
  let working = 0;
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (agent?.status === "blocked") blocked += 1;
    else if (agent?.status === "done") done += 1;
    else if (agent?.status === "working") working += 1;
  }
  return {
    blocked,
    done,
    working,
    total: blocked + done,
  };
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Returns the next waiting agent address in deterministic cyclic order:
 * all `blocked` agents first, then all `done` agents, sorted by address.
 * Returns null when no agent is waiting.
 */
export function pickNextAttentionAgent(agents, currentAddress) {
  const waiting = (Array.isArray(agents) ? agents : [])
    .filter(
      (agent) =>
        typeof agent?.address === "string" &&
        agent.address.length > 0 &&
        (agent.status === "blocked" || agent.status === "done"),
    )
    .sort((a, b) => {
      const rankA = a.status === "blocked" ? 0 : 1;
      const rankB = b.status === "blocked" ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      return compareStrings(a.address, b.address);
    });

  if (waiting.length === 0) return null;
  const currentIndex = waiting.findIndex((agent) => agent.address === currentAddress);
  const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % waiting.length : 0;
  return waiting[nextIndex].address;
}

/**
 * Computes synchronized Side Panel toggle commands for the Status Bar.
 */
export function statusPanelToggleCommands(layoutTree, panelId) {
  const active = getActivePanel(layoutTree);
  return panelToggleCommands(panelId, active);
}
