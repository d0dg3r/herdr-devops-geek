// Pure logic for hw-panel-bar (no gpui-* or herdr imports).

export const PANEL_NODE_ID = "panel";
export const PANEL_STACK_ID = "panel-body";
export const BASE_PANEL_IDS = ["files", "changes"];

/**
 * Active Side Panel entries rendered by the Panel Switcher.
 */
export const PANEL_ITEMS = [
  { id: "files", label: "Files", icon: "mods/files/file.svg" },
  { id: "changes", label: "Changes", icon: "mods/changes/changes.svg" },
  { id: "search", label: "Search", icon: "mods/workspace-chrome/search.svg" },
  { id: "viewer", label: "Viewer", icon: "mods/workspace-chrome/files.svg" },
  { id: "forge", label: "Forge", icon: "mods/workspace-chrome/git-compare.svg" },
  { id: "show", label: "Show", icon: "mods/workspace-chrome/layers.svg", hub: true },
  { id: "review", label: "Review", icon: "mods/workspace-chrome/file-text.svg", hub: true },
];

export const PANEL_IDS = PANEL_ITEMS.map((item) => item.id);

function uniqueStrings(list) {
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    if (typeof entry !== "string" || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
  }
  return out;
}

/**
 * Merges `wantIds` into `shared("workspace.panels")` without dropping foreign entries
 * or introducing duplicates. Tracks only the IDs newly added by this caller.
 */
export function mergeWorkspacePanels(current, wantIds = PANEL_IDS) {
  const isArray = Array.isArray(current);
  const base = isArray ? uniqueStrings(current) : [...BASE_PANEL_IDS];
  const baseSet = new Set(base);
  const added = [];
  const next = [...base];

  for (const id of uniqueStrings(wantIds)) {
    if (!baseSet.has(id)) {
      baseSet.add(id);
      added.push(id);
      next.push(id);
    }
  }

  const changed =
    !isArray ||
    next.length !== current.length ||
    next.some((id, index) => id !== current[index]);

  return { next, added, changed };
}

/**
 * Removes only the panel IDs that were previously added by this instance,
 * preserving all foreign and pre-existing entries in order.
 */
export function cleanupWorkspacePanels(current, addedIds = []) {
  if (!Array.isArray(current)) return { next: null, changed: false };
  const remove = new Set(addedIds);
  if (remove.size === 0) return { next: [...current], changed: false };

  const next = current.filter((id) => !remove.has(id));
  return { next, changed: next.length !== current.length };
}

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
 * Returns true if `id` exists as a direct child node in the `panel-body` stack.
 */
export function hasPanelChild(tree, id) {
  const body = findNode(tree, PANEL_STACK_ID);
  if (!body || !Array.isArray(body.children)) return false;
  return body.children.some((child) => child?.id === id);
}

/**
 * Enriches panel entries with `available` based on whether their node exists in `panel-body`.
 */
export function resolvePanelItems(tree, items = PANEL_ITEMS) {
  return items.map((item) => ({
    ...item,
    hub: Boolean(item.hub),
    available: hasPanelChild(tree, item.id),
  }));
}

/**
 * Returns the Herdr commands to toggle a Side Panel tool.
 * Clicking the active tool hides the Side Panel; otherwise selects and shows it.
 */
export function panelToggleCommands(id, activePanel) {
  if (id === activePanel) {
    return [{ name: "layout.hide", args: { id: PANEL_NODE_ID } }];
  }
  return [
    { name: "layout.select", args: { stack: PANEL_STACK_ID, child: id } },
    { name: "layout.show", args: { id: PANEL_NODE_ID } },
  ];
}

/**
 * Parses a `toggle:<panelId>` mod command and returns the matching panel ID, or null.
 */
export function parseTogglePanelCommand(cmd) {
  if (typeof cmd !== "string" || !cmd.startsWith("toggle:")) return null;
  const panelId = cmd.slice("toggle:".length);
  return PANEL_IDS.includes(panelId) ? panelId : null;
}

/**
 * Returns the Herdr command to hide the Side Panel.
 */
export function panelCloseCommands() {
  return [{ name: "layout.hide", args: { id: PANEL_NODE_ID } }];
}
