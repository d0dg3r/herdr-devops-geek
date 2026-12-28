import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AKTIV_ORDER_KEY,
  AKTIV_SORT_LABELS,
  AKTIV_SORT_MODES,
  DEFAULT_COLOR,
  DEFAULT_SIDEBAR_WIDTH,
  EXPANDED_MIN,
  MARGIN_ID,
  SIDEBAR_ID,
  assignSpaceColors,
  attentionCounts,
  buildActiveCockpitEntries,
  buildAgentListView,
  buildAgentMeta,
  buildHelperTree,
  buildMachineMenuItems,
  buildSpaceAgentsMap,
  canonicalSpaceFolderKey,
  computeAgentOrder,
  consolidateSpacesByFolder,
  cycleAktivSortMode,
  expanded,
  filterCoreMachines,
  findAgentlessSpaces,
  findNode,
  agentOwnTitle,
  agentTitle,
  formatAge,
  middleTruncate,
  nameCharBudget,
  namedTabLabel,
  formatHomePath,
  formatShortcut,
  groupSpacesByMachine,
  hasCustomAktivOrder,
  isPromptQueueEnabled,
  leadingEmoji,
  moveAktivSpace,
  parseAktivOrder,
  planRememberWidth,
  planToggleSidebar,
  queueVisibilityCommand,
  railWidth,
  reorderAktivSpace,
  resetAktivOrder,
  resolveHelpersFolded,
  sidebarMode,
  sidebarWidthKey,
  spaceMark,
  toggleAktivPin,
  toggleMachineFold,
} from "../mods/hw-sidebar/model.js";

describe("hw-sidebar width and toggle contract", () => {
  it("matches sheet-tabs thresholds and persistence keys with the 288 px default width", () => {
    assert.equal(SIDEBAR_ID, "sidebar");
    assert.equal(MARGIN_ID, "sheet-left-margin");
    assert.equal(DEFAULT_SIDEBAR_WIDTH, 288);
    assert.equal(EXPANDED_MIN, 160);

    assert.equal(expanded(160), true);
    assert.equal(expanded(288), true);
    assert.equal(expanded(159), false);
    assert.equal(expanded(44), false);
    assert.equal(expanded(undefined), false);

    assert.equal(railWidth("linux"), 44);
    assert.equal(railWidth("windows"), 44);
    assert.equal(railWidth("macos"), 76);

    assert.equal(sidebarMode({ sidebar_button: "hide" }), "hide");
    assert.equal(sidebarMode({ sidebar_button: "rail" }), "rail");
    assert.equal(sidebarMode({}), "rail");

    assert.equal(
      sidebarWidthKey("herdr-window"),
      JSON.stringify(["sidebar.width", "herdr-window"]),
    );
  });

  it("finds sidebar nodes and plans remembering width when collapsed or hidden", () => {
    const root = {
      id: "root",
      cloned_from: { name: "main" },
      children: [
        { id: "sidebar", size: { px: 44 }, hidden: false },
        { id: "work", children: [{ id: "sheet-left-margin", hidden: true }] },
      ],
    };

    const sidebar = findNode(root, SIDEBAR_ID);
    assert.equal(sidebar?.id, "sidebar");
    assert.equal(findNode(root, "missing"), null);

    const store = {
      [sidebarWidthKey("main")]: 312,
    };
    const remembered = planRememberWidth(root, sidebar, {
      currentLayout: "herdr-window",
      getShared: (k) => store[k],
    });
    assert.deepEqual(remembered, {
      key: sidebarWidthKey("herdr-window"),
      value: 312,
    });

    // Already expanded & visible: nothing to remember.
    assert.equal(
      planRememberWidth(root, { id: "sidebar", size: { px: 280 }, hidden: false }, {
        currentLayout: "herdr-window",
        getShared: (k) => store[k],
      }),
      null,
    );
  });

  it("plans rail fold, hide, and expand toggle actions", () => {
    const expandedRoot = {
      id: "root",
      children: [
        { id: "sidebar", size: { px: 300 }, hidden: false },
        { id: "sheet-left-margin", hidden: true },
      ],
    };

    // Fold to rail on Linux
    assert.deepEqual(
      planToggleSidebar(expandedRoot, {
        layoutOptions: { sidebar_button: "rail" },
        currentLayout: "herdr-window",
        getShared: () => undefined,
        platform: "linux",
      }),
      [
        { type: "setShared", key: sidebarWidthKey("herdr-window"), value: 300 },
        { type: "run", name: "layout.resize", args: { id: "sidebar", px: 44 } },
      ],
    );

    // Hide mode hides sidebar and shows left margin
    assert.deepEqual(
      planToggleSidebar(expandedRoot, {
        layoutOptions: { sidebar_button: "hide" },
        currentLayout: "herdr-window",
        getShared: () => undefined,
        platform: "linux",
      }),
      [
        { type: "setShared", key: sidebarWidthKey("herdr-window"), value: 300 },
        { type: "run", name: "layout.hide", args: { id: "sidebar" } },
        { type: "run", name: "layout.show", args: { id: "sheet-left-margin" } },
      ],
    );

    // Expand from hidden restores remembered width and hides left margin
    const hiddenRoot = {
      id: "root",
      children: [
        { id: "sidebar", size: { px: 44 }, hidden: true },
        { id: "sheet-left-margin", hidden: false },
      ],
    };
    const key = sidebarWidthKey("herdr-window");
    assert.deepEqual(
      planToggleSidebar(hiddenRoot, {
        layoutOptions: { sidebar_button: "hide" },
        currentLayout: "herdr-window",
        getShared: (k) => (k === key ? 320 : undefined),
        platform: "linux",
      }),
      [
        { type: "run", name: "layout.resize", args: { id: "sidebar", px: 320 } },
        { type: "run", name: "layout.show", args: { id: "sidebar" } },
        { type: "run", name: "layout.hide", args: { id: "sheet-left-margin" } },
      ],
    );

    // Expand from rail falls back to DEFAULT_SIDEBAR_WIDTH when nothing remembered
    const railRoot = {
      id: "root",
      children: [{ id: "sidebar", size: { px: 44 }, hidden: false }],
    };
    assert.deepEqual(
      planToggleSidebar(railRoot, {
        layoutOptions: { sidebar_button: "rail" },
        currentLayout: "herdr-window",
        getShared: () => undefined,
        platform: "linux",
      }),
      [
        { type: "run", name: "layout.resize", args: { id: "sidebar", px: 288 } },
      ],
    );
  });
});

describe("hw-sidebar multi-machine grouping", () => {
  it("excludes temporary machines and groups local first, then remotes alphabetically", () => {
    const core = [
      { name: "remote-b", state: "connected", temporary: false },
      { name: "ephemeral-ci", state: "connected", temporary: true },
      { name: "remote-a", state: "asleep" },
    ];
    assert.deepEqual(
      filterCoreMachines(core).map((m) => m.name),
      ["remote-b", "remote-a"],
    );

    const spaces = [
      { id: "s-remote-b", name: "gpu", machine: "remote-b" },
      { id: "s-local-1", name: "infra", machine: null },
      { id: "s-local-2", name: "notes", machine: "" },
      { id: "s-temp", name: "scratch", machine: "ephemeral-ci" },
      { id: "s-mac", name: "ios", machine: "remote-a" },
    ];

    const groups = groupSpacesByMachine(spaces, {
      coreMachines: core,
      foldedMachines: ["remote-a"],
    });

    assert.deepEqual(
      groups.map((g) => ({
        key: g.key,
        label: g.label,
        isLocal: g.isLocal,
        connected: g.connected,
        folded: g.folded,
        spaceIds: g.spaces.map((s) => s.id),
      })),
      [
        {
          key: "local",
          label: "This computer",
          isLocal: true,
          connected: true,
          folded: false,
          spaceIds: ["s-local-1", "s-local-2"],
        },
        {
          key: "remote-a",
          label: "remote-a",
          isLocal: false,
          connected: false,
          folded: true,
          spaceIds: ["s-mac"],
        },
        {
          key: "remote-b",
          label: "remote-b",
          isLocal: false,
          connected: true,
          folded: false,
          spaceIds: ["s-remote-b"],
        },
      ],
    );
  });

  it("toggles machine fold state immutably and builds footer space.new menu items", () => {
    const foldedOnce = toggleMachineFold([], "remote-a");
    assert.deepEqual(foldedOnce, ["remote-a"]);
    const foldedTwice = toggleMachineFold(foldedOnce, "local");
    assert.deepEqual(foldedTwice, ["remote-a", "local"]);
    const unfolded = toggleMachineFold(foldedTwice, "remote-a");
    assert.deepEqual(unfolded, ["local"]);

    const items = buildMachineMenuItems({
      spaces: [
        { id: "s1", name: "local", machine: null, active: true },
        { id: "s2", name: "gpu", machine: "remote-b", active: false },
      ],
      coreMachines: [
        { name: "remote-b", state: "connected" },
        { name: "remote-a", state: "connected" },
        { name: "tmp-box", state: "connected", temporary: true },
      ],
      activeMachine: null,
    });

    assert.deepEqual(
      items.map((item) => ({
        label: item.label,
        machine: item.machine,
        active: item.active,
        command: item.command,
        args: item.args,
      })),
      [
        { label: "This computer", machine: "", active: true, command: "space.new", args: { machine: "" } },
        { label: "remote-a", machine: "remote-a", active: false, command: "space.new", args: { machine: "remote-a" } },
        { label: "remote-b", machine: "remote-b", active: false, command: "space.new", args: { machine: "remote-b" } },
      ],
    );
  });
});

describe("hw-sidebar space marks and colors", () => {
  const themeColors = {
    ansi6: "#2aa198",
    ansi3: "#b58900",
    ansi4: "#268bd2",
    ansi5: "#6c71c4",
    ansi2: "#859900",
    ansi1: "#dc322f",
  };

  it("extracts leading emoji and renders letter vs color marks with concrete hex colors", () => {
    assert.equal(leadingEmoji("infra"), null);
    assert.equal(leadingEmoji("🚀 deploy"), "🚀");
    assert.equal(leadingEmoji("🖥️ servers"), "🖥️");

    const letter = spaceMark(
      { id: "s1", name: "infra" },
      { mode: "letter", color: "ansi4", themeColors },
    );
    assert.equal(letter.kind, "letter");
    assert.equal(letter.text, "I");
    assert.equal(letter.label, "infra");
    assert.match(letter.fill, /^#[0-9a-f]{6}$/i);
    assert.match(letter.fg, /^#[0-9a-f]{6}$/i);

    const emojiLetter = spaceMark(
      { id: "s2", name: "🚀 deploy" },
      { mode: "letter", color: "ansi2", themeColors },
    );
    assert.equal(emojiLetter.kind, "emoji");
    assert.equal(emojiLetter.text, "🚀");
    assert.equal(emojiLetter.label, "deploy");

    const dot = spaceMark(
      { id: "s3", name: "api" },
      { mode: "color", color: "ansi1", themeColors },
    );
    assert.equal(dot.kind, "color");
    assert.equal(dot.fill, "#dc322f");
    assert.equal(dot.label, "api");

    const emojiDot = spaceMark(
      { id: "s4", name: "🔥 prod" },
      { mode: "color", color: "ansi3", themeColors },
    );
    assert.equal(emojiDot.kind, "emoji");
    assert.equal(emojiDot.text, "🔥");
    assert.equal(emojiDot.label, "prod");

    const customLight = spaceMark(
      { id: "s5", name: "bright" },
      { mode: "letter", color: "#ffee88", themeColors },
    );
    assert.equal(customLight.fill, "#ffee88");
    assert.equal(customLight.fg, "#1b1b1b");

    const fallback = spaceMark(
      { id: "s6", name: "" },
      { color: DEFAULT_COLOR, themeColors },
    );
    assert.equal(fallback.kind, "letter");
    assert.equal(fallback.text, "?");
  });

  it("assigns balanced space colors without overwriting existing ones", () => {
    const spaces = [
      { id: "s1", name: "one" },
      { id: "s2", name: "two" },
      { id: "home", name: "~" },
    ];
    const result = assignSpaceColors(spaces, { s1: "ansi4" });
    assert.equal(result.changed, true);
    assert.equal(result.colors.s1, "ansi4");
    assert.ok(result.colors.s2);
    assert.notEqual(result.colors.s2, "ansi4");
    assert.equal(result.colors.home, undefined);

    const stable = assignSpaceColors(spaces, result.colors);
    assert.equal(stable.changed, false);
  });

  it("unifies space colors for same canonical folder on the same machine even when pre-existing colors differ", () => {
    const spaces = [
      { id: "tw-1", name: "shop-app", folder: "/home/alice/dev/shop-app/", machine: null },
      { id: "tw-2", name: "shop-app", folder: "/home/alice/dev/shop-app", machine: null },
      { id: "tw-mac", name: "shop-app", folder: "/home/alice/dev/shop-app", machine: "remote-a" },
      { id: "no-dir-1", name: "scratch", folder: "", machine: null },
      { id: "no-dir-2", name: "scratch", folder: "", machine: null },
    ];
    assert.equal(canonicalSpaceFolderKey(spaces[0]), "local::/home/alice/dev/shop-app");
    assert.equal(canonicalSpaceFolderKey(spaces[1]), "local::/home/alice/dev/shop-app");
    assert.equal(canonicalSpaceFolderKey(spaces[2]), "remote-a::/home/alice/dev/shop-app");
    assert.equal(canonicalSpaceFolderKey(spaces[3]), null);

    // Pre-existing mismatched colors on the same machine+folder must unify to the first space's color.
    const unified = assignSpaceColors(spaces, { "tw-1": "ansi5", "tw-2": "ansi3" });
    assert.equal(unified.changed, true);
    assert.equal(unified.colors["tw-1"], "ansi5");
    assert.equal(unified.colors["tw-2"], "ansi5");
    // Same folder on a different machine gets its own balanced color.
    assert.ok(unified.colors["tw-mac"]);
    assert.notEqual(unified.colors["tw-mac"], "ansi5");
    // Second run is stable.
    assert.equal(assignSpaceColors(spaces, unified.colors).changed, false);
  });

  it("consolidates same-folder spaces on the same machine with combined sorted agents and keeps distinct machines or empty folders separate", () => {
    const spaces = [
      { id: "tw-1", name: "shop-app", folder: "/home/alice/dev/shop-app", machine: null, active: false, status: "working" },
      { id: "other", name: "herdr-window", folder: "/home/alice/dev/herdr-window", machine: null, active: false, status: "idle" },
      { id: "tw-2", name: "shop-app", folder: "/home/alice/dev/shop-app/", machine: null, active: true, status: "blocked" },
      { id: "tw-mac", name: "shop-app", folder: "/home/alice/dev/shop-app", machine: "remote-a", active: false, status: "idle" },
      { id: "empty-1", name: "tmp", folder: "", machine: null, active: false, status: "idle" },
      { id: "empty-2", name: "tmp", folder: "", machine: null, active: false, status: "idle" },
    ];
    const agents = [
      { address: "a-1", space: "tw-1", status: "working", seq: 2, pinned: false },
      { address: "a-2", space: "tw-1", status: "idle", seq: 1, pinned: false },
      { address: "a-3", space: "tw-2", status: "blocked", seq: 3, pinned: false },
      { address: "a-other", space: "other", status: "idle", seq: 4, pinned: false },
    ];
    const bySpace = buildSpaceAgentsMap({ agents, terminals: [] });
    const consolidated = consolidateSpacesByFolder(spaces, bySpace);

    assert.equal(consolidated.length, 5);
    assert.equal(consolidated[0].space.id, "tw-2");
    assert.equal(consolidated[0].space.active, true);
    assert.equal(consolidated[0].space.status, "blocked");
    assert.equal(consolidated[0].mergedCount, 2);
    assert.deepEqual(consolidated[0].mergedSpaceIds, ["tw-1", "tw-2"]);
    assert.deepEqual(
      consolidated[0].agents.map((e) => e.agent.address),
      ["a-3", "a-1", "a-2"],
    );
    assert.equal(consolidated[1].space.id, "other");
    assert.equal(consolidated[1].mergedCount, 1);
    assert.equal(consolidated[2].space.id, "tw-mac");
    assert.equal(consolidated[3].space.id, "empty-1");
    assert.equal(consolidated[4].space.id, "empty-2");

    // Navigation order in spaces mode follows consolidated grouping (a-3, a-1, a-2 then a-other).
    const order = computeAgentOrder({
      mode: "spaces",
      spaces,
      agents,
      terminals: [],
      spaceFolders: { root: ["tw-1", "other", "tw-2", "empty-1", "empty-2"], projects: {} },
    });
    assert.deepEqual(order, ["a-3", "a-1", "a-2", "a-other"]);
  });

  it("never merges unrelated spaces with empty, ~, /, or bare home folders", () => {
    assert.equal(canonicalSpaceFolderKey({ folder: "", machine: null }), null);
    assert.equal(canonicalSpaceFolderKey({ folder: "~", machine: null }), null);
    assert.equal(canonicalSpaceFolderKey({ folder: "/", machine: null }), null);
    assert.equal(canonicalSpaceFolderKey({ folder: "/home/alice", machine: null }), null);
    assert.equal(canonicalSpaceFolderKey({ folder: "/home/alice/", machine: null }), null);
    assert.equal(canonicalSpaceFolderKey({ folder: "/Users/alice", machine: "remote-a" }), null);
    assert.equal(canonicalSpaceFolderKey({ folder: "/custom/home", machine: null }, { homeDir: "/custom/home" }), null);
    assert.equal(
      canonicalSpaceFolderKey({ folder: "/home/alice/Development/herdr-window", machine: null }),
      "local::/home/alice/Development/herdr-window",
    );

    const spaces = [
      { id: "s1", name: "herdr-window", folder: "/home/alice", machine: null, status: "working" },
      { id: "s2", name: "other-home", folder: "/home/alice/", machine: null, status: "idle" },
    ];
    const consolidated = consolidateSpacesByFolder(spaces, null, { homeDir: "/home/alice" });
    assert.equal(consolidated.length, 2);
  });

  it("formats home paths, builds agent metadata lines, and builds sorted AKTIV cockpit entries", () => {
    assert.equal(formatHomePath("/home/alice/Development/app", "/home/alice"), "~/Development/app");
    assert.equal(formatHomePath("/home/alice", "/home/alice"), "~");
    assert.equal(formatHomePath("/Users/alice/work", null), "~/work");
    assert.equal(formatHomePath("/opt/repo", "/home/alice"), "/opt/repo");

    const pathMeta = buildAgentMeta(
      { address: "a1", space_name: "herdr-window", since: 1000 },
      { pane: { cwd: "/home/alice/Development/herdr-window" }, now: 1000 + 5 * 60000, homeDir: "/home/alice" },
    );
    assert.deepEqual(pathMeta, {
      kind: "path",
      text: "~/Development/herdr-window",
      age: "5m",
    });

    const reportMeta = buildAgentMeta(
      { address: "a2", space_name: "GitSyncMarks", since: 1000 },
      {
        terminal: {
          cwd: "/home/alice",
          report: { model: "Opus 4.6", effort: "med", context_percent: 25.4, cache_expired: true },
        },
        now: 1000 + 9 * 3600000,
        homeDir: "/home/alice",
      },
    );
    assert.deepEqual(reportMeta, {
      kind: "report",
      cwdShort: "~",
      model: "Opus 4.6",
      effort: "med",
      contextPct: 25,
      age: "9h",
      cacheExpired: true,
    });

    const spaces = [
      { id: "s-idle", name: "quiet-repo", folder: "/home/alice/dev/quiet", machine: null, status: "idle", active: false },
      { id: "s-work", name: "herdr-window", folder: "/home/alice/dev/hw", machine: null, status: "working", active: true },
      { id: "s-blk", name: "ios-app", folder: "/Users/alice/ios", machine: "remote-a", status: "blocked", active: false },
    ];
    const agents = [
      { address: "t-work", space: "s-work", status: "working", seq: 1 },
      { address: "t-blk", space: "s-blk", status: "blocked", seq: 2 },
    ];
    const bySpace = buildSpaceAgentsMap({ agents, terminals: [] });
    const entries = buildActiveCockpitEntries({
      spaces,
      agentsBySpace: bySpace,
      terminals: [],
      panes: [{ terminal: "t-work", cwd: "/home/alice/dev/hw" }],
      homeDir: "/home/alice",
      getMachineColor: (m) => (m === "remote-a" ? "#8b5cf6" : "#3b82f6"),
      aktivOrder: { mode: "status" },
    });
    assert.deepEqual(
      entries.map((e) => ({ id: e.space.id, machineKey: e.machineKey, machineColor: e.machineColor })),
      [
        { id: "s-blk", machineKey: "remote-a", machineColor: "#8b5cf6" },
        { id: "s-work", machineKey: "local", machineColor: "#3b82f6" },
      ],
    );
    assert.equal(entries[1].agents[0].meta.text, "~/dev/hw");
  });
});

describe("hw-sidebar agents, helper folding, and deterministic order", () => {
  const sampleSpaces = [
    { id: "s-remote-b", name: "gpu", machine: "remote-b" },
    { id: "s-local", name: "infra", machine: null },
    { id: "s-mac", name: "ios", machine: "remote-a" },
  ];

  const sampleAgents = [
    { address: "t-idle", space: "s-local", space_name: "infra", tab_name: "docs", status: "idle", seq: 1, pinned: false },
    { address: "t-done", space: "s-remote-b", space_name: "gpu", tab_name: "train", status: "done", seq: 2, pinned: false },
    { address: "t-work", space: "s-local", space_name: "infra", tab_name: "api", status: "working", seq: 3, pinned: false },
    { address: "t-block", space: "s-mac", space_name: "ios", tab_name: "build", status: "blocked", seq: 4, pinned: false },
  ];

  it("folds helpers using layout default and per-agent overrides, keeping blocked helpers always visible", () => {
    const terminals = [
      { address: "t-work", state: "live", status: "working" },
      { address: "h-1", parent: "t-work", state: "live", status: "working", name: "runner" },
      { address: "h-2", parent: "t-work", state: "live", status: "error", name: "lint" },
      { address: "h-dead", parent: "t-work", state: "exited", status: "error", name: "old" },
      { address: "h-child", parent: "h-1", state: "live", status: "done", name: "sub" },
    ];
    const listed = new Map(sampleAgents.map((a) => [a.address, a.status]));
    const tree = buildHelperTree("t-work", terminals, listed);

    assert.deepEqual(
      tree.map((node) => ({
        address: node.terminal.address,
        status: node.status,
        lines: node.lines,
      })),
      [
        { address: "h-1", status: "working", lines: ["├"] },
        { address: "h-child", status: "idle", lines: ["│", "└"] },
        { address: "h-2", status: "blocked", lines: ["└"] },
      ],
    );

    // Blocked helper forces visible even when default and override say folded.
    assert.deepEqual(
      resolveHelpersFolded(tree, { defaultMode: "folded", override: true }),
      { folded: false, forced: true },
    );

    // Without blocked helpers, override wins over layout default.
    const cleanHelpers = [{ terminal: { address: "h-1" }, status: "working", lines: ["└"] }];
    assert.deepEqual(
      resolveHelpersFolded(cleanHelpers, { defaultMode: "show", override: true }),
      { folded: true, forced: false },
    );
    assert.deepEqual(
      resolveHelpersFolded(cleanHelpers, { defaultMode: "folded", override: false }),
      { folded: false, forced: false },
    );
    assert.deepEqual(
      resolveHelpersFolded(cleanHelpers, { defaultMode: "folded", override: undefined }),
      { folded: true, forced: false },
    );
  });

  it("computes deterministic agent order in list mode (blocked > done > working > idle) and spaces mode", () => {
    const changed = {
      "t-block": { s: "blocked", at: 100 },
      "t-done": { s: "idle", at: 200 },
      "t-work": { s: "working", at: 300 },
      "t-idle": { s: "idle", at: 400 },
    };

    const listOrder = computeAgentOrder({
      mode: "list",
      spaces: sampleSpaces,
      agents: sampleAgents,
      terminals: [],
      changed,
    });
    assert.deepEqual(listOrder, ["t-block", "t-done", "t-work", "t-idle"]);

    const spacesOrder = computeAgentOrder({
      mode: "spaces",
      spaces: sampleSpaces,
      agents: sampleAgents,
      terminals: [],
      changed,
    });
    // local (t-work, t-idle) -> remote-a (t-block) -> remote-b (t-done)
    assert.deepEqual(spacesOrder, ["t-work", "t-idle", "t-block", "t-done"]);

    // Folded machine skips its agents in visible navigation order.
    const foldedSpacesOrder = computeAgentOrder({
      mode: "spaces",
      spaces: sampleSpaces,
      agents: sampleAgents,
      terminals: [],
      changed,
      foldedMachines: ["remote-a"],
    });
    assert.deepEqual(foldedSpacesOrder, ["t-work", "t-idle", "t-done"]);

    // Pinned agent moves ahead in list mode.
    const withPin = sampleAgents.map((a) => (a.address === "t-idle" ? { ...a, pinned: true } : a));
    const listView = buildAgentListView({
      agents: withPin,
      terminals: [],
      helperMode: "show",
      helperFolds: {},
      changed,
    });
    assert.deepEqual(
      listView.map((entry) => entry.agent.address),
      ["t-idle", "t-block", "t-done", "t-work"],
    );
  });

  it("summarizes attention counts, ages, and shortcut hints", () => {
    assert.deepEqual(attentionCounts(sampleAgents), {
      total: 4,
      blocked: 1,
      done: 1,
      working: 1,
      idle: 1,
    });
    assert.equal(formatAge(12000), "<1m");
    assert.equal(formatAge(5 * 60000), "5m");
    assert.equal(formatAge(3 * 3600000), "3h");
    assert.equal(formatAge(2 * 86400000), "2d");
    assert.equal(formatShortcut("ctrl-shift-p", false), "Ctrl ⇧ P");
    assert.equal(formatShortcut("cmd-k", true), "⌘K");
  });
});

describe("hw-sidebar prompt queue sync helpers", () => {
  function makeQueueLayout(queueHidden) {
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
      children: [{ id: "sidebar", size: { px: 288 } }],
    };
  }

  it("finds floating nodes via findNode", () => {
    const tree = makeQueueLayout(false);
    assert.equal(findNode(tree, "queue")?.id, "queue");
    assert.equal(findNode(tree, "sidebar")?.id, "sidebar");
    assert.equal(findNode(null, "queue"), null);
  });

  it("defaults prompt_queue to enabled unless explicitly false", () => {
    assert.equal(isPromptQueueEnabled(undefined), true);
    assert.equal(isPromptQueueEnabled(null), true);
    assert.equal(isPromptQueueEnabled({}), true);
    assert.equal(isPromptQueueEnabled({ prompt_queue: true }), true);
    assert.equal(isPromptQueueEnabled({ prompt_queue: false }), false);
  });

  it("returns layout.hide/layout.show only when floating queue node visibility disagrees", () => {
    assert.deepEqual(queueVisibilityCommand(makeQueueLayout(), false), {
      name: "layout.hide",
      args: { id: "queue" },
    });
    assert.equal(queueVisibilityCommand(makeQueueLayout(true), false), null);
    assert.deepEqual(queueVisibilityCommand(makeQueueLayout(true), true), {
      name: "layout.show",
      args: { id: "queue" },
    });
    assert.equal(queueVisibilityCommand(makeQueueLayout(false), true), null);
    assert.equal(queueVisibilityCommand({ id: "root", children: [] }, false), null);
  });
});

describe("hw-sidebar findAgentlessSpaces", () => {
  it("selects only spaces without any listed agent or status and respects optional machine filter", () => {
    const spaces = [
      { id: "sp-idle-shell", name: "tf-proxmox-books", machine: null, status: null },
      { id: "sp-with-idle-agent", name: "herdr-window", machine: null, status: null },
      { id: "sp-with-status", name: "rust-movie-maker", machine: null, status: "working" },
      { id: "sp-local-empty-2", name: "Home", machine: null, status: null },
      { id: "sp-mac-empty", name: "ios-notes", machine: "remote-a", status: null },
      { id: "sp-mac-agent", name: "ios-app", machine: "remote-a", status: "idle" },
    ];
    const agents = [
      { address: "t-1", space: "sp-with-idle-agent", status: "idle" },
      { address: "t-2", space: "sp-mac-agent", status: "working" },
    ];

    // Local only
    assert.deepEqual(
      findAgentlessSpaces(spaces, agents, { machine: null }).map((s) => s.id),
      ["sp-idle-shell", "sp-local-empty-2"],
    );
    // Remote machine only
    assert.deepEqual(
      findAgentlessSpaces(spaces, agents, { machine: "remote-a" }).map((s) => s.id),
      ["sp-mac-empty"],
    );
    // All machines
    assert.deepEqual(
      findAgentlessSpaces(spaces, agents).map((s) => s.id),
      ["sp-idle-shell", "sp-local-empty-2", "sp-mac-empty"],
    );
  });
});

describe("hw-sidebar AKTIV stable ordering, pinning, and manual reorder", () => {
  it("parses, cycles, pins, moves, detects customization, and resets aktivOrder", () => {
    assert.equal(AKTIV_ORDER_KEY, "hw.sidebar.aktivOrder");
    assert.deepEqual(AKTIV_SORT_MODES, ["manual", "name", "status"]);
    assert.deepEqual(AKTIV_SORT_LABELS, { manual: "Manual", name: "A–Z", status: "Status" });

    assert.deepEqual(parseAktivOrder(null), { mode: "manual", pinned: [], order: [] });
    assert.deepEqual(
      parseAktivOrder({ mode: "bogus", pinned: ["a", "", "a", 123, "b"], order: ["c", "c", "d"] }),
      { mode: "manual", pinned: ["a", "b"], order: ["c", "d"] },
    );
    assert.equal(hasCustomAktivOrder(null), false);

    const nameMode = cycleAktivSortMode(null);
    assert.equal(nameMode.mode, "name");
    assert.equal(hasCustomAktivOrder(nameMode), true);
    const statusMode = cycleAktivSortMode(nameMode);
    assert.equal(statusMode.mode, "status");
    const backToManual = cycleAktivSortMode(statusMode);
    assert.equal(backToManual.mode, "manual");

    const pinned = toggleAktivPin(statusMode, "s2");
    assert.deepEqual(pinned, { mode: "status", pinned: ["s2"], order: [] });
    const pinnedTwo = toggleAktivPin(pinned, "s3");
    assert.deepEqual(pinnedTwo.pinned, ["s2", "s3"]);

    // Move pinned card up within pinned group, keeping hidden pinned IDs appended.
    const pinnedWithHidden = { ...pinnedTwo, pinned: ["s2", "s3", "s-hidden"] };
    const movedPinned = moveAktivSpace(pinnedWithHidden, ["s2", "s3", "s1"], "s3", "up");
    assert.deepEqual(movedPinned.pinned, ["s3", "s2", "s-hidden"]);
    assert.equal(movedPinned.mode, "status");

    // Moving unpinned card switches mode to manual and keeps hidden order IDs appended.
    const withHiddenOrder = { mode: "name", pinned: ["s2"], order: ["s-old"] };
    const movedUnpinned = moveAktivSpace(withHiddenOrder, ["s2", "s1", "s3", "s4"], "s3", "up");
    assert.equal(movedUnpinned.mode, "manual");
    assert.deepEqual(movedUnpinned.order, ["s3", "s1", "s4", "s-old"]);

    // Boundary and unknown moves are no-ops.
    assert.deepEqual(moveAktivSpace(movedUnpinned, ["s2", "s3", "s1", "s4"], "s3", "up"), movedUnpinned);
    assert.deepEqual(moveAktivSpace(movedUnpinned, ["s2", "s3", "s1", "s4"], "s4", "down"), movedUnpinned);
    assert.deepEqual(moveAktivSpace(movedUnpinned, ["s2", "s3", "s1", "s4"], "unknown", "up"), movedUnpinned);

    // Move top / bottom within unpinned group and pinned group.
    const movedToBottom = moveAktivSpace(movedUnpinned, ["s2", "s3", "s1", "s4"], "s3", "bottom");
    assert.deepEqual(movedToBottom.order, ["s1", "s4", "s3", "s-old"]);
    const movedToTop = moveAktivSpace(movedToBottom, ["s2", "s1", "s4", "s3"], "s3", "top");
    assert.deepEqual(movedToTop.order, ["s3", "s1", "s4", "s-old"]);
    assert.deepEqual(moveAktivSpace(movedToTop, ["s2", "s3", "s1", "s4"], "s3", "top"), movedToTop);
    assert.deepEqual(moveAktivSpace(movedToBottom, ["s2", "s1", "s4", "s3"], "s3", "bottom"), movedToBottom);

    const threePinned = { mode: "status", pinned: ["p1", "p2", "p3", "p-hidden"], order: [] };
    assert.deepEqual(
      moveAktivSpace(threePinned, ["p1", "p2", "p3", "u1"], "p3", "top").pinned,
      ["p3", "p1", "p2", "p-hidden"],
    );
    assert.deepEqual(
      moveAktivSpace(threePinned, ["p1", "p2", "p3", "u1"], "p1", "bottom").pinned,
      ["p2", "p3", "p1", "p-hidden"],
    );

    // Drag & drop reorder within unpinned group (switches mode to manual, keeps hidden IDs).
    const beforeDrag = { mode: "name", pinned: ["p1", "p2"], order: ["u-hidden"] };
    const draggedDown = reorderAktivSpace(beforeDrag, ["p1", "p2", "u1", "u2", "u3", "u4"], "u1", "u3");
    assert.equal(draggedDown.mode, "manual");
    assert.deepEqual(draggedDown.order, ["u2", "u3", "u1", "u4", "u-hidden"]);
    const draggedUp = reorderAktivSpace(draggedDown, ["p1", "p2", "u2", "u3", "u1", "u4"], "u4", "u2");
    assert.deepEqual(draggedUp.order, ["u4", "u2", "u3", "u1", "u-hidden"]);

    // Drag & drop within pinned group stays in pinned list and preserves mode.
    const draggedPinned = reorderAktivSpace(threePinned, ["p1", "p2", "p3", "u1"], "p1", "p3");
    assert.equal(draggedPinned.mode, "status");
    assert.deepEqual(draggedPinned.pinned, ["p2", "p3", "p1", "p-hidden"]);

    // Cross-group drag & drop (pinned <-> unpinned) or same-ID is a no-op.
    assert.deepEqual(reorderAktivSpace(beforeDrag, ["p1", "p2", "u1", "u2"], "p1", "u1"), beforeDrag);
    assert.deepEqual(reorderAktivSpace(beforeDrag, ["p1", "p2", "u1", "u2"], "u1", "p2"), beforeDrag);
    assert.deepEqual(reorderAktivSpace(beforeDrag, ["p1", "p2", "u1", "u2"], "u1", "u1"), beforeDrag);

    const unpinned = toggleAktivPin(movedUnpinned, "s2");
    assert.deepEqual(unpinned.pinned, []);

    assert.deepEqual(resetAktivOrder(), { mode: "manual", pinned: [], order: [] });
    assert.equal(hasCustomAktivOrder(resetAktivOrder()), false);
  });

  it("keeps manual opening order stable across active and status changes", () => {
    const baseSpaces = [
      { id: "s1", name: "zeta", folder: "/dev/zeta", machine: null, status: "idle", active: false },
      { id: "s2", name: "alpha", folder: "/dev/alpha", machine: null, status: "working", active: true },
      { id: "s3", name: "beta", folder: "/dev/beta", machine: "remote-a", status: "blocked", active: false },
    ];
    const changedSpaces = [
      { id: "s1", name: "zeta", folder: "/dev/zeta", machine: null, status: "blocked", active: true },
      { id: "s2", name: "alpha", folder: "/dev/alpha", machine: null, status: "idle", active: false },
      { id: "s3", name: "beta", folder: "/dev/beta", machine: "remote-a", status: "done", active: false },
    ];
    const bySpace = buildSpaceAgentsMap({
      agents: [
        { address: "t1", space: "s1", status: "idle" },
        { address: "t2", space: "s2", status: "working" },
        { address: "t3", space: "s3", status: "blocked" },
      ],
      terminals: [],
    });

    const first = buildActiveCockpitEntries({ spaces: baseSpaces, agentsBySpace: bySpace });
    const second = buildActiveCockpitEntries({ spaces: changedSpaces, agentsBySpace: bySpace });
    assert.deepEqual(first.map((e) => e.space.id), ["s1", "s2", "s3"]);
    assert.deepEqual(second.map((e) => e.space.id), ["s1", "s2", "s3"]);

    // Name mode sorts alphabetically by space.name.
    const byName = buildActiveCockpitEntries({
      spaces: baseSpaces,
      agentsBySpace: bySpace,
      aktivOrder: { mode: "name" },
    });
    assert.deepEqual(byName.map((e) => e.space.id), ["s2", "s3", "s1"]);

    // Status mode sorts by urgency desc and tie-breaks by opening order (not space.active).
    const tieSpaces = [
      { id: "s1", name: "zeta", folder: "/dev/zeta", machine: null, status: "working", active: false },
      { id: "s2", name: "alpha", folder: "/dev/alpha", machine: null, status: "working", active: true },
      { id: "s3", name: "beta", folder: "/dev/beta", machine: "remote-a", status: "blocked", active: false },
    ];
    const byStatus = buildActiveCockpitEntries({
      spaces: tieSpaces,
      agentsBySpace: bySpace,
      aktivOrder: { mode: "status" },
    });
    assert.deepEqual(byStatus.map((e) => e.space.id), ["s3", "s1", "s2"]);

    // Pinned cards stay at the top in all modes and expose pinned flag.
    const pinnedInName = buildActiveCockpitEntries({
      spaces: baseSpaces,
      agentsBySpace: bySpace,
      aktivOrder: { mode: "name", pinned: ["s1"] },
    });
    assert.deepEqual(
      pinnedInName.map((e) => ({ id: e.space.id, pinned: e.pinned })),
      [
        { id: "s1", pinned: true },
        { id: "s2", pinned: false },
        { id: "s3", pinned: false },
      ],
    );
  });

  it("keeps agents inside AKTIV cards in stable tab_index order with pinned agents first", () => {
    const spaces = [
      { id: "s1", name: "repo", folder: "/dev/repo", machine: null, status: "blocked", active: true },
    ];
    const agents = [
      { address: "a-tab2-blocked", space: "s1", status: "blocked", tab_index: 2, seq: 99, pinned: false },
      { address: "a-tab0-idle", space: "s1", status: "idle", tab_index: 0, seq: 1, pinned: false },
      { address: "a-tab1-working", space: "s1", status: "working", tab_index: 1, seq: 50, pinned: false },
      { address: "a-tab3-pinned", space: "s1", status: "idle", tab_index: 3, seq: 2, pinned: true },
    ];
    const bySpace = buildSpaceAgentsMap({
      agents,
      terminals: [],
      changed: { "a-tab2-blocked": { at: 99999 } },
    });
    const entries = buildActiveCockpitEntries({
      spaces,
      agentsBySpace: bySpace,
      changed: { "a-tab2-blocked": { at: 99999 } },
    });
    assert.deepEqual(
      entries[0].agents.map((e) => e.agent.address),
      ["a-tab3-pinned", "a-tab0-idle", "a-tab1-working", "a-tab2-blocked"],
    );
  });
});

describe("hw-sidebar agent titles", () => {
  const grok = { name: "Grok" };

  it("treats a tab named after its position as unnamed", () => {
    assert.equal(namedTabLabel({ tab_name: "2", tab_index: 2 }), null);
    assert.equal(namedTabLabel({ tab_name: "review", tab_index: 2 }), "review");
    assert.equal(namedTabLabel({ tab_name: "  ", tab_index: 1 }), null);
  });

  it("shows the agent program instead of a bare tab number", () => {
    assert.equal(agentTitle({ tab_name: "1", tab_index: 1, program: grok, title: "grok" }), "Grok");
    assert.equal(agentOwnTitle({ tab_name: "1", tab_index: 1, program: grok, title: "grok" }), null);
  });

  it("shows the live title of an unnamed tab instead of the program", () => {
    const claude = { key: "claude", name: "Claude Code" };
    const unnamed = { tab_name: "3", tab_index: 3, program: claude, address: "t4k" };
    assert.equal(agentTitle({ ...unnamed, title: "✳ Exceptions im Log" }), "Exceptions im Log");
    assert.equal(agentTitle({ ...unnamed, title: "[web] login" }), "[web] login");
    assert.equal(agentTitle({ ...unnamed, title: "Fix login - claude" }), "Fix login");
    assert.equal(agentTitle({ ...unnamed, tab_name: "Claude Code", title: "Fix login" }), "Fix login");
    assert.equal(agentTitle({ ...unnamed, tab_name: "TV App", title: "Fix login" }), "TV App");
    for (const title of ["", "✳ Claude Code", "claude", "t4k", "~/dev/app", "/srv", "joe@base"]) {
      assert.equal(agentTitle({ ...unnamed, title }), "Claude Code", title);
    }
  });

  it("keeps given pane and tab names", () => {
    assert.equal(agentTitle({ tab_name: "review", tab_index: 1, program: grok }), "review");
    assert.equal(
      agentTitle({ pane_name: "api", tab_name: "review", tab_index: 1, program: grok }),
      "api",
    );
  });

  it("falls back to title and address", () => {
    assert.equal(agentTitle({ tab_name: "3", tab_index: 3, title: "shell" }), "shell");
    assert.equal(agentTitle({ address: "t1f" }), "t1f");
  });
});

describe("hw-sidebar middle truncation", () => {
  it("leaves names that fit untouched", () => {
    assert.equal(middleTruncate("herdr", 10), "herdr");
  });

  it("keeps start and end of long names", () => {
    const out = middleTruncate("herdr-devops-geek-ui-polish", 12);
    assert.equal(Array.from(out).length, 12);
    assert.ok(out.startsWith("herdr-"));
    assert.ok(out.endsWith("olish"));
    assert.ok(out.includes("…"));
  });

  it("ignores budgets too small to be useful", () => {
    assert.equal(middleTruncate("herdr-devops-geek", 3), "herdr-devops-geek");
  });

  it("derives a character budget from pixels", () => {
    assert.equal(nameCharBudget(0), 0);
    assert.equal(nameCharBudget(20), 8);
    assert.equal(nameCharBudget(144), 20);
  });
});
