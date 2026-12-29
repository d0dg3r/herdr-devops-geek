import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PANEL_ITEMS,
  PANEL_IDS,
  STOCK_PANEL_IDS,
  mergeWorkspacePanels,
  cleanupWorkspacePanels,
  getActivePanel,
  hasPanelChild,
  resolvePanelItems,
  panelToggleCommands,
  parseTogglePanelCommand,
  waitingPrompts,
} from "../mods/hw-panel-bar/model.js";

const OWN = ["hw-files", "hw-changes", "search", "viewer", "forge", "usage", "prompt-queue", "show", "review"];

describe("hw-panel-bar workspace.panels registration", () => {
  it("defines active side panel entries including viewer, forge, and hub views", () => {
    assert.deepEqual(PANEL_IDS, OWN);
    assert.deepEqual(
      PANEL_ITEMS.filter((item) => item.hub).map((item) => item.id),
      ["show", "review"],
    );
  });

  it("never reuses the names sheet-tabs draws its own buttons for", () => {
    assert.deepEqual(STOCK_PANEL_IDS, ["files", "changes"]);
    for (const id of STOCK_PANEL_IDS) assert.equal(PANEL_IDS.includes(id), false);
  });

  it("merges own panel IDs, drops the stock names and keeps foreign entries", () => {
    const result = mergeWorkspacePanels(["files", "custom-tool", "changes", "custom-tool"]);
    assert.deepEqual(result.next, ["custom-tool", ...OWN]);
    assert.deepEqual(result.added, OWN);
    assert.equal(result.changed, true);

    const idempotent = mergeWorkspacePanels(result.next);
    assert.deepEqual(idempotent.next, result.next);
    assert.deepEqual(idempotent.added, []);
    assert.equal(idempotent.changed, false);
  });

  it("registers only own panels when workspace.panels is unset", () => {
    for (const unset of [undefined, null, false]) {
      const result = mergeWorkspacePanels(unset);
      assert.deepEqual(result.next, OWN);
      assert.equal(result.changed, true);
    }
  });

  it("claims the list again when a closing copy restored the stock names", () => {
    const first = mergeWorkspacePanels(["files", "changes"]);
    const released = cleanupWorkspacePanels(first.next, first.added);
    assert.deepEqual(mergeWorkspacePanels(released.next).next, OWN);
  });

  it("restores the stock names for other layouts on cleanup and keeps foreign entries", () => {
    const merged = mergeWorkspacePanels(["files", "changes", "foreign-panel"]);
    const live = [...merged.next, "later-panel"];
    const cleaned = cleanupWorkspacePanels(live, merged.added);
    assert.deepEqual(cleaned.next, ["files", "changes", "foreign-panel", "later-panel"]);
    assert.equal(cleaned.changed, true);

    // Nach einem harten Ende stehen unsere IDs schon in der Liste, `added` ist dann leer.
    assert.deepEqual(cleanupWorkspacePanels(["hw-files", "hw-changes", "search"], []).next, [
      "files",
      "changes",
      "search",
    ]);

    const noop = cleanupWorkspacePanels(["files", "changes"], []);
    assert.deepEqual(noop.next, ["files", "changes"]);
    assert.equal(noop.changed, false);
    assert.deepEqual(cleanupWorkspacePanels(undefined), { next: null, changed: false });
  });
});

function makeTree({ hidden = false, active = "hw-files", childIds = OWN } = {}) {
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
    const partialTree = makeTree({ childIds: ["hw-files", "hw-changes"] });
    assert.equal(hasPanelChild(partialTree, "hw-files"), true);
    assert.equal(hasPanelChild(partialTree, "show"), false);
    assert.equal(hasPanelChild(partialTree, "review"), false);

    assert.deepEqual(
      resolvePanelItems(partialTree).map((item) => ({
        id: item.id,
        hub: Boolean(item.hub),
        available: item.available,
      })),
      [
        { id: "hw-files", hub: false, available: true },
        { id: "hw-changes", hub: false, available: true },
        { id: "search", hub: false, available: false },
        { id: "viewer", hub: false, available: false },
        { id: "forge", hub: false, available: false },
        { id: "usage", hub: false, available: false },
        { id: "prompt-queue", hub: false, available: false },
        { id: "show", hub: true, available: false },
        { id: "review", hub: true, available: false },
      ],
    );
  });
});

describe("hw-panel-bar command generation", () => {
  it("opens the prompt queue by its short name and counts waiting prompts", () => {
    assert.equal(parseTogglePanelCommand("toggle:queue"), "prompt-queue");
    assert.equal(waitingPrompts([{}, {}]), 2);
    assert.equal(waitingPrompts(undefined), 0);
  });

  it("selects and shows the side panel when clicking an inactive or closed tool", () => {
    assert.deepEqual(panelToggleCommands("hw-changes", null), [
      { name: "layout.select", args: { stack: "panel-body", child: "hw-changes" } },
      { name: "layout.show", args: { id: "panel" } },
    ]);
    assert.deepEqual(panelToggleCommands("show", "hw-files"), [
      { name: "layout.select", args: { stack: "panel-body", child: "show" } },
      { name: "layout.show", args: { id: "panel" } },
    ]);
  });

  it("hides the side panel when clicking the already active tool", () => {
    assert.deepEqual(panelToggleCommands("show", "show"), [
      { name: "layout.hide", args: { id: "panel" } },
    ]);
  });

  it("parses valid toggle:<name> commands and rejects unknown or malformed ones", () => {
    // Die Tastenbelegung (`toggle:files`) bleibt stabil, obwohl die Knoten anders heißen.
    assert.equal(parseTogglePanelCommand("toggle:files"), "hw-files");
    assert.equal(parseTogglePanelCommand("toggle:changes"), "hw-changes");
    for (const id of ["search", "viewer", "forge", "usage", "show", "review"]) {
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
