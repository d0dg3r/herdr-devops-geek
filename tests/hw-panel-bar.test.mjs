import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PANEL_ITEMS,
  PANEL_IDS,
  mergeWorkspacePanels,
  cleanupWorkspacePanels,
  getActivePanel,
  hasPanelChild,
  resolvePanelItems,
  panelToggleCommands,
  parseTogglePanelCommand,
  panelCloseCommands,
} from "../mods/hw-panel-bar/model.js";

describe("hw-panel-bar workspace.panels registration", () => {
  it("defines active side panel entries including viewer, forge, and hub views", () => {
    assert.deepEqual(PANEL_IDS, ["files", "changes", "search", "viewer", "forge", "show", "review"]);
    assert.deepEqual(
      PANEL_ITEMS.map((item) => ({ id: item.id, hub: Boolean(item.hub) })),
      [
        { id: "files", hub: false },
        { id: "changes", hub: false },
        { id: "search", hub: false },
        { id: "viewer", hub: false },
        { id: "forge", hub: false },
        { id: "show", hub: true },
        { id: "review", hub: true },
      ],
    );
  });

  it("merges own panel IDs without losing foreign entries or creating duplicates", () => {
    const result = mergeWorkspacePanels(["files", "custom-tool", "changes", "custom-tool"], PANEL_IDS);
    assert.deepEqual(result.next, ["files", "custom-tool", "changes", "search", "viewer", "forge", "show", "review"]);
    assert.deepEqual(result.added, ["search", "viewer", "forge", "show", "review"]);
    assert.equal(result.changed, true);

    const idempotent = mergeWorkspacePanels(result.next, PANEL_IDS);
    assert.deepEqual(idempotent.next, ["files", "custom-tool", "changes", "search", "viewer", "forge", "show", "review"]);
    assert.deepEqual(idempotent.added, []);
    assert.equal(idempotent.changed, false);
  });

  it("falls back to shipped base panels when workspace.panels is unset", () => {
    const result = mergeWorkspacePanels(undefined, PANEL_IDS);
    assert.deepEqual(result.next, ["files", "changes", "search", "viewer", "forge", "show", "review"]);
    assert.deepEqual(result.added, ["search", "viewer", "forge", "show", "review"]);
    assert.equal(result.changed, true);
  });

  it("removes only self-added IDs on cleanup while preserving foreign entries", () => {
    const merged = mergeWorkspacePanels(["files", "changes", "foreign-panel"], PANEL_IDS);
    // Another mod added another panel after init
    const live = [...merged.next, "later-panel"];

    const cleaned = cleanupWorkspacePanels(live, merged.added);
    assert.deepEqual(cleaned.next, ["files", "changes", "foreign-panel", "later-panel"]);
    assert.equal(cleaned.changed, true);

    const noop = cleanupWorkspacePanels(["files", "changes"], []);
    assert.deepEqual(noop.next, ["files", "changes"]);
    assert.equal(noop.changed, false);
  });
});

function makeTree({ hidden = false, active = "files", childIds = ["files", "changes", "search", "viewer", "forge", "show", "review"] } = {}) {
  return {
    id: "root",
    type: "row",
    children: [
      {
        id: "panel",
        type: "column",
        hidden,
        children: [
          {
            id: "panel-body",
            type: "stack",
            active,
            children: childIds.map((id) => ({ id, type: "block" })),
          },
        ],
      },
    ],
  };
}

describe("hw-panel-bar layout inspection", () => {
  it("resolves the active panel only when panel is visible", () => {
    assert.equal(getActivePanel(makeTree({ hidden: false, active: "show" })), "show");
    assert.equal(getActivePanel(makeTree({ hidden: true, active: "show" })), null);
    assert.equal(getActivePanel({ id: "root", children: [] }), null);
    assert.equal(getActivePanel(null), null);
  });

  it("checks whether show and review exist inside panel-body and marks availability", () => {
    const partialTree = makeTree({ childIds: ["files", "changes"] });
    assert.equal(hasPanelChild(partialTree, "files"), true);
    assert.equal(hasPanelChild(partialTree, "show"), false);
    assert.equal(hasPanelChild(partialTree, "review"), false);

    assert.deepEqual(
      resolvePanelItems(partialTree).map((item) => ({
        id: item.id,
        hub: Boolean(item.hub),
        available: item.available,
      })),
      [
        { id: "files", hub: false, available: true },
        { id: "changes", hub: false, available: true },
        { id: "search", hub: false, available: false },
        { id: "viewer", hub: false, available: false },
        { id: "forge", hub: false, available: false },
        { id: "show", hub: true, available: false },
        { id: "review", hub: true, available: false },
      ],
    );
  });
});

describe("hw-panel-bar command generation", () => {
  it("selects and shows the side panel when clicking an inactive or closed tool", () => {
    assert.deepEqual(panelToggleCommands("changes", null), [
      { name: "layout.select", args: { stack: "panel-body", child: "changes" } },
      { name: "layout.show", args: { id: "panel" } },
    ]);
    assert.deepEqual(panelToggleCommands("show", "files"), [
      { name: "layout.select", args: { stack: "panel-body", child: "show" } },
      { name: "layout.show", args: { id: "panel" } },
    ]);
  });

  it("hides the side panel when clicking the already active tool or close button", () => {
    assert.deepEqual(panelToggleCommands("show", "show"), [
      { name: "layout.hide", args: { id: "panel" } },
    ]);
    assert.deepEqual(panelCloseCommands(), [
      { name: "layout.hide", args: { id: "panel" } },
    ]);
  });

  it("parses valid toggle:<panelId> commands and rejects unknown or malformed ones", () => {
    for (const id of PANEL_IDS) {
      assert.equal(parseTogglePanelCommand(`toggle:${id}`), id);
    }
    assert.equal(parseTogglePanelCommand("toggle:unknown"), null);
    assert.equal(parseTogglePanelCommand("toggle:"), null);
    assert.equal(parseTogglePanelCommand("select:files"), null);
    assert.equal(parseTogglePanelCommand("files"), null);
    assert.equal(parseTogglePanelCommand(null), null);
    assert.equal(parseTogglePanelCommand(undefined), null);
  });
});
