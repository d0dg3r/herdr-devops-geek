import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PANEL_ITEMS,
  getActivePanel as panelBarGetActivePanel,
  panelToggleCommands as panelBarToggleCommands,
} from "../mods/hw-panel-bar/model.js";
import {
  STATUS_PANEL_ITEMS,
  aggregateAttention,
  getActivePanel,
  pickNextAttentionAgent,
  resolveQuotaChip,
  resolveStatusContext,
  statusPanelToggleCommands,
} from "../mods/hw-status/model.js";

describe("hw-status panel items", () => {
  it("matches all seven side panel tools from hw-panel-bar", () => {
    assert.deepEqual(STATUS_PANEL_ITEMS, PANEL_ITEMS);
  });
});

describe("hw-status resolveStatusContext", () => {
  it("returns local machine, active space name, and focused pane branch", () => {
    const ctx = resolveStatusContext({
      spaces: [
        { id: "sp-1", name: "herdr-window", machine: null, branch: "main", active: true },
        { id: "sp-2", name: "infra", machine: "remote-a", branch: "dev", active: false },
      ],
      panes: [
        { pane: "p-1", focused: true, branch: "ticket/07-status-queue" },
        { pane: "p-2", focused: false, branch: "other" },
      ],
      focused: { space: "sp-1", pane: "p-1" },
    });

    assert.deepEqual(ctx, {
      machineLabel: "local",
      isRemote: false,
      spaceName: "herdr-window",
      branch: "ticket/07-status-queue",
    });
  });

  it("reports remote machine label and falls back to active flags when focused is missing", () => {
    const ctx = resolveStatusContext({
      spaces: [
        { id: "sp-1", name: "local-app", machine: null, branch: "main", active: false },
        { id: "sp-2", name: "remote-api", machine: "remote-b", branch: "feat/remote", active: true },
      ],
      panes: [{ pane: "p-9", focused: true, branch: null }],
      focused: null,
    });

    assert.deepEqual(ctx, {
      machineLabel: "remote-b",
      isRemote: true,
      spaceName: "remote-api",
      branch: null,
    });
  });

  it("falls back to space branch when no focused pane exists and handles empty inputs", () => {
    assert.deepEqual(
      resolveStatusContext({
        spaces: [{ id: "sp-1", name: "docs", machine: "remote-a", branch: "docs/update", active: true }],
        panes: [],
        focused: null,
      }),
      {
        machineLabel: "remote-a",
        isRemote: true,
        spaceName: "docs",
        branch: "docs/update",
      },
    );

    assert.deepEqual(resolveStatusContext({}), {
      machineLabel: "local",
      isRemote: false,
      spaceName: null,
      branch: null,
    });
    assert.deepEqual(resolveStatusContext(), {
      machineLabel: "local",
      isRemote: false,
      spaceName: null,
      branch: null,
    });
  });
});

describe("hw-status aggregateAttention", () => {
  it("counts blocked, done, and working agents with attention total = blocked + done", () => {
    const counts = aggregateAttention([
      { address: "t1", status: "blocked" },
      { address: "t2", status: "done" },
      { address: "t3", status: "working" },
      { address: "t4", status: "blocked" },
      { address: "t5", status: "idle" },
      { address: "t6", status: "working" },
    ]);

    assert.deepEqual(counts, {
      blocked: 2,
      done: 1,
      working: 2,
      total: 3,
    });
  });

  it("handles missing, null, or empty agent lists defensively", () => {
    const zero = { blocked: 0, done: 0, working: 0, total: 0 };
    assert.deepEqual(aggregateAttention(undefined), zero);
    assert.deepEqual(aggregateAttention(null), zero);
    assert.deepEqual(aggregateAttention([]), zero);
  });
});

describe("hw-status pickNextAttentionAgent", () => {
  it("returns null when no agent is blocked or done", () => {
    assert.equal(pickNextAttentionAgent([], null), null);
    assert.equal(pickNextAttentionAgent(undefined, "t1"), null);
    assert.equal(
      pickNextAttentionAgent(
        [
          { address: "t1", status: "working" },
          { address: "t2", status: "idle" },
        ],
        "t1",
      ),
      null,
    );
  });

  it("cycles deterministically with all blocked agents before done agents and wraps around", () => {
    const list = [
      { address: "t9", status: "done" },
      { address: "t2", status: "working" },
      { address: "t4", status: "blocked" },
      { address: "t1", status: "done" },
      { address: "t3", status: "blocked" },
      { address: "t5", status: "idle" },
    ];

    // Sorted waiting order: blocked ["t3", "t4"], then done ["t1", "t9"]
    assert.equal(pickNextAttentionAgent(list, null), "t3");
    assert.equal(pickNextAttentionAgent(list, "t2"), "t3");
    assert.equal(pickNextAttentionAgent(list, "t3"), "t4");
    assert.equal(pickNextAttentionAgent(list, "t4"), "t1");
    assert.equal(pickNextAttentionAgent(list, "t1"), "t9");
    assert.equal(pickNextAttentionAgent(list, "t9"), "t3");
  });
});

function makeLayout({ panelHidden = false, activePanel = "files", queueHidden } = {}) {
  const queueNode = {
    id: "queue",
    content: { mod: "cockpit", props: { app: "queue" } },
    edge: "right",
    align: "center",
    peek: 44,
  };
  if (queueHidden !== undefined) queueNode.hidden = queueHidden;

  return {
    id: "root",
    type: "row",
    floating: [queueNode],
    children: [
      {
        id: "panel",
        type: "column",
        hidden: panelHidden,
        children: [
          {
            id: "panel-body",
            type: "stack",
            active: activePanel,
            children: [
              { id: "files", type: "block" },
              { id: "changes", type: "block" },
              { id: "search", type: "block" },
              { id: "viewer", type: "block" },
              { id: "forge", type: "block" },
              { id: "show", type: "block" },
              { id: "review", type: "block" },
            ],
          },
        ],
      },
    ],
  };
}

describe("hw-status statusPanelToggleCommands", () => {
  it("selects and shows the panel when switching from a closed or different panel", () => {
    assert.deepEqual(
      statusPanelToggleCommands(makeLayout({ panelHidden: true, activePanel: "search" }), "search"),
      [
        { name: "layout.select", args: { stack: "panel-body", child: "search" } },
        { name: "layout.show", args: { id: "panel" } },
      ],
    );
    assert.deepEqual(
      statusPanelToggleCommands(makeLayout({ panelHidden: false, activePanel: "files" }), "review"),
      [
        { name: "layout.select", args: { stack: "panel-body", child: "review" } },
        { name: "layout.show", args: { id: "panel" } },
      ],
    );
  });

  it("hides the panel when toggling the currently visible active panel", () => {
    assert.deepEqual(
      statusPanelToggleCommands(makeLayout({ panelHidden: false, activePanel: "show" }), "show"),
      [{ name: "layout.hide", args: { id: "panel" } }],
    );
  });

  it("matches hw-panel-bar getActivePanel and panelToggleCommands across shared fixtures", () => {
    const floatingPanelTree = {
      id: "root",
      floating: [
        {
          id: "panel",
          hidden: false,
          children: [
            {
              id: "panel-body",
              type: "stack",
              active: "review",
              children: PANEL_ITEMS.map((item) => ({ id: item.id, type: "block" })),
            },
          ],
        },
      ],
      children: [],
    };
    const fixtures = [
      makeLayout({ panelHidden: false, activePanel: "files" }),
      makeLayout({ panelHidden: false, activePanel: "show" }),
      makeLayout({ panelHidden: true, activePanel: "search" }),
      floatingPanelTree,
      { id: "root", children: [] },
      null,
    ];

    for (const tree of fixtures) {
      const statusActive = getActivePanel(tree);
      const barActive = panelBarGetActivePanel(tree);
      assert.equal(statusActive, barActive);
      for (const item of PANEL_ITEMS) {
        assert.deepEqual(
          statusPanelToggleCommands(tree, item.id),
          panelBarToggleCommands(item.id, barActive),
        );
      }
    }
  });
});

describe("hw-status resolveQuotaChip", () => {
  it("returns a fallback Quotas chip when indicator is enabled and no collector data is present", () => {
    const expected = { text: "Quotas", severity: "ok", stale: false, placeholder: true };
    assert.deepEqual(resolveQuotaChip(null, {}), expected);
    assert.deepEqual(resolveQuotaChip({}, { quota_indicator: true }), expected);
    assert.deepEqual(resolveQuotaChip({ chip: { text: "" } }, undefined), expected);
  });

  it("passes through live quota chip data when summary.chip.text is present", () => {
    assert.deepEqual(
      resolveQuotaChip(
        { chip: { text: "Claude 82%", severity: "warning", stale: true } },
        {},
      ),
      { text: "Claude 82%", severity: "warning", stale: true, placeholder: false },
    );
    assert.deepEqual(
      resolveQuotaChip({ chip: { text: "Claude 12%" } }, { quota_indicator: true }),
      { text: "Claude 12%", severity: "ok", stale: false, placeholder: false },
    );
  });

  it("returns null when quota_indicator is explicitly false even with live data", () => {
    assert.equal(
      resolveQuotaChip(
        { chip: { text: "Claude 95%", severity: "critical", stale: false } },
        { quota_indicator: false },
      ),
      null,
    );
    assert.equal(resolveQuotaChip(null, { quota_indicator: false }), null);
  });
});
