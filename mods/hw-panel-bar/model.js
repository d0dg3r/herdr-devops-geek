// Pure logic for hw-panel-bar (no gpui-* or herdr imports).

export const PANEL_NODE_ID = "panel";
export const PANEL_STACK_ID = "panel-body";

/**
 * Panel-Namen, für die Shipped `sheet-tabs` eigene Knöpfe zeichnet, sobald sie in
 * `workspace.panels` stehen. Unsere Knoten heißen deshalb `hw-files`/`hw-changes`:
 * so bleibt der Panel Switcher das einzige Menü, und `sheet-tabs` merkt sich das
 * offene Panel pro Space trotzdem (ADR-0005).
 */
export const STOCK_PANEL_IDS = ["files", "changes"];

/**
 * Side-Panel-Werkzeuge des Panel Switchers. `id` ist die Node-ID im Stack, `name`
 * (falls abweichend) der stabile Name in `toggle:<name>`-Tastenbefehlen.
 */
export const PANEL_ITEMS = [
  { id: "hw-files", name: "files", label: "Files", icon: "mods/files/file.svg" },
  { id: "hw-changes", name: "changes", label: "Changes", icon: "mods/changes/changes.svg" },
  { id: "search", label: "Search", icon: "mods/workspace-chrome/search.svg" },
  { id: "viewer", label: "Viewer", icon: "mods/hw-panel-bar/icons/eye.svg" },
  { id: "forge", label: "Forge", icon: "mods/workspace-chrome/git-compare.svg" },
  { id: "usage", label: "Usage", icon: "mods/hw-panel-bar/icons/gauge.svg" },
  { id: "prompt-queue", name: "queue", label: "Queue", icon: "mods/hw-panel-bar/icons/list-plus.svg" },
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
 * Trägt `wantIds` in `shared("workspace.panels")` ein und nimmt die Shipped-Namen heraus,
 * damit `sheet-tabs` keine zweiten Knöpfe zeichnet. Fremde Einträge bleiben erhalten;
 * `added` nennt nur die neu eingetragenen IDs.
 */
export function mergeWorkspacePanels(current, wantIds = PANEL_IDS) {
  const isArray = Array.isArray(current);
  const next = isArray ? uniqueStrings(current).filter((id) => !STOCK_PANEL_IDS.includes(id)) : [];
  const added = uniqueStrings(wantIds).filter((id) => !next.includes(id));
  next.push(...added);

  const changed =
    !isArray ||
    next.length !== current.length ||
    next.some((id, index) => id !== current[index]);

  return { next, added, changed };
}

/**
 * Gibt `workspace.panels` für andere Layouts frei: entfernt die von dieser Instanz
 * eingetragenen IDs samt `hw-*`-Knoten und stellt die Shipped-Namen wieder her, sonst
 * fehlten in `main` die Knöpfe Files und Changes.
 */
export function cleanupWorkspacePanels(current, addedIds = []) {
  if (!Array.isArray(current)) return { next: null, changed: false };
  const remove = new Set([...addedIds, ...PANEL_IDS.filter((id) => id.startsWith("hw-"))]);
  const kept = current.filter((id) => !remove.has(id));
  const next = [...STOCK_PANEL_IDS.filter((id) => !kept.includes(id)), ...kept];
  const changed = next.length !== current.length || next.some((id, index) => id !== current[index]);
  return { next, changed };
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
 * Parses a `toggle:<name>` mod command and returns the matching panel node ID, or null.
 */
export function parseTogglePanelCommand(cmd) {
  if (typeof cmd !== "string" || !cmd.startsWith("toggle:")) return null;
  const name = cmd.slice("toggle:".length);
  return PANEL_ITEMS.find((item) => (item.name ?? item.id) === name)?.id ?? null;
}

/**
 * Wie viele Prompts in `shared("hw.queue")` warten; der Knopf zeigt dafür einen Punkt.
 */
export function waitingPrompts(raw) {
  return Array.isArray(raw) ? raw.length : 0;
}
