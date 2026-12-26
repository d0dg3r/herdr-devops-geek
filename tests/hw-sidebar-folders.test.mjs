import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  assignSpaceToFolder,
  buildFolderSections,
  clearManualFolders,
  createFolder,
  deleteFolder,
  parseSpaceFolders,
  removeSpaceFromFolder,
  renameFolder,
  serializeSpaceFolders,
  toggleFolderFold,
} from "../mods/hw-sidebar/folders.js";
import { computeAgentOrder } from "../mods/hw-sidebar/model.js";

const SAMPLE_RAW = {
  root: [
    {
      id: "fdmy38b0su0dewa2",
      name: "Fremd Projekte",
      folded: false,
      on: null,
      spaces: ["sp175a29e69293feba254ae86649acced4"],
      customMeta: { color: "ansi3", icon: "briefcase" },
    },
    {
      id: "fdmy2x6rhqko02qk",
      name: "Projects",
      folded: false,
      on: null,
      spaces: ["sp47e23329d4f9c2a56df6caa6d6500291"],
    },
    {
      id: "fdmy2wps3rwyy6m0",
      name: "Applications",
      folded: false,
      on: null,
      spaces: [
        "sp15368353530e83c7bda3fa6404a77fe1",
        "spffe9bf3a77d7715caaeebfa9d07db3b6",
      ],
    },
    {
      id: "fdmy2wkcb7id2ch4",
      name: "Websites",
      folded: true,
      on: null,
      spaces: [
        "sp2ae28e2cf458a87649442df835898470",
        "sp241fe26450815fcf71f79bba789fe56d",
      ],
    },
    "sp96e63aa017aad65d65d17b3b5ae5bc0b",
    "remote-a/sp91f88d6e46a3988145f917d0f25c6c7c",
    "remote-b/spf9b59798057afc404d15a4b0b90b0b1d",
  ],
  projects: {
    'repo:[null,"/home/alice/Development/devops-geek/products/demo-app/.git"]':
      "fdmy2wps3rwyy6m0",
    'dir:[null,"/home/alice/Development"]': "fdmy2x6rhqko02qk",
  },
  schemaVersion: 2,
  futureFlag: { keepMe: true },
};

describe("hw-sidebar folders parsing and serialization", () => {
  it("parses real space.folders schema and preserves all unknown fields and projects", () => {
    const parsed = parseSpaceFolders(SAMPLE_RAW);
    const serialized = serializeSpaceFolders(parsed);

    assert.equal(serialized.schemaVersion, 2);
    assert.deepEqual(serialized.futureFlag, { keepMe: true });
    assert.deepEqual(serialized.projects, SAMPLE_RAW.projects);
    assert.equal(serialized.root.length, 7);
    assert.deepEqual(serialized.root[0].customMeta, {
      color: "ansi3",
      icon: "briefcase",
    });
    assert.equal(serialized.root[3].name, "Websites");
    assert.equal(serialized.root[3].folded, true);
    assert.equal(serialized.root[4], "sp96e63aa017aad65d65d17b3b5ae5bc0b");
    assert.equal(
      serialized.root[5],
      "remote-a/sp91f88d6e46a3988145f917d0f25c6c7c",
    );

    // Output must be detached from input so later mutations never leak.
    serialized.root[0].spaces.push("extra");
    serialized.futureFlag.keepMe = false;
    assert.equal(SAMPLE_RAW.root[0].spaces.length, 1);
    assert.equal(SAMPLE_RAW.futureFlag.keepMe, true);
  });

  it("handles missing or malformed input safely", () => {
    assert.deepEqual(serializeSpaceFolders(parseSpaceFolders(null)), {
      root: [],
      projects: {},
    });
    assert.deepEqual(serializeSpaceFolders(parseSpaceFolders(undefined)), {
      root: [],
      projects: {},
    });
    assert.deepEqual(
      serializeSpaceFolders(parseSpaceFolders({ root: "bad", projects: null })),
      { root: [], projects: {} },
    );
  });
});

describe("hw-sidebar buildFolderSections and status aggregation", () => {
  it("groups spaces by folder respecting folder.on, preserves root order, and aggregates most urgent agent status", () => {
    const state = parseSpaceFolders({
      root: [
        { id: "f-web", name: "Websites", folded: true, on: null, spaces: ["sp-w1", "sp-w2", "sp-gone"] },
        { id: "f-app", name: "Applications", folded: false, on: null, spaces: ["sp-a1"] },
        { id: "f-mac", name: "Remote Work", folded: false, on: "remote-a", spaces: ["remote-a/sp-m1"] },
        "sp-loose",
      ],
      projects: {},
    });

    const localSpaces = [
      { id: "sp-new", name: "brand-new", machine: null, status: null },
      { id: "sp-loose", name: "notes", machine: null, status: "idle" },
      { id: "sp-a1", name: "herdr-window", machine: null, status: "working" },
      { id: "sp-w1", name: "site-1", machine: null, status: "done" },
      { id: "sp-w2", name: "site-2", machine: null, status: "idle" },
    ];

    const agents = [
      { address: "t1", space: "sp-w1", status: "done" },
      { address: "t2", space: "sp-w2", status: "blocked" },
      { address: "t3", space: "sp-a1", status: "working" },
    ];

    const localSections = buildFolderSections(state, localSpaces, agents, { machine: null });
    assert.deepEqual(
      localSections.folders.map((f) => ({
        id: f.id,
        name: f.name,
        folded: f.folded,
        spaceIds: f.spaces.map((s) => s.id),
        spaceCount: f.spaceCount,
        status: f.status,
      })),
      [
        {
          id: "f-web",
          name: "Websites",
          folded: true,
          spaceIds: ["sp-w1", "sp-w2"],
          spaceCount: 2,
          status: "blocked",
        },
        {
          id: "f-app",
          name: "Applications",
          folded: false,
          spaceIds: ["sp-a1"],
          spaceCount: 1,
          status: "working",
        },
      ],
    );
    assert.deepEqual(
      localSections.ungrouped.map((s) => s.id),
      ["sp-loose", "sp-new"],
    );
    assert.deepEqual(
      localSections.entries.map((e) => (e.kind === "folder" ? `folder:${e.folder.id}` : `space:${e.space.id}`)),
      ["folder:f-web", "folder:f-app", "space:sp-loose", "space:sp-new"],
    );

    // Priority check: done > working > idle
    const doneOverWorking = buildFolderSections(
      state,
      localSpaces,
      [
        { address: "t1", space: "sp-w1", status: "working" },
        { address: "t2", space: "sp-w2", status: "done" },
      ],
      { machine: null },
    );
    assert.equal(doneOverWorking.folders[0].status, "done");

    const macSections = buildFolderSections(
      state,
      [{ id: "remote-a/sp-m1", name: "ios", machine: "remote-a", status: null }],
      [],
      { machine: "remote-a" },
    );
    assert.deepEqual(macSections.folders.map((f) => f.id), ["f-mac"]);
    assert.equal(macSections.folders[0].spaceCount, 1);
    assert.equal(macSections.folders[0].status, null);

    // When agents explicitly report status for a space, prefer live agents over stale space.status.
    const liveOverride = buildFolderSections(
      state,
      [{ id: "sp-w1", name: "site-1", machine: null, status: "blocked" }],
      [{ address: "t1", space: "sp-w1", status: "working" }],
      { machine: null },
    );
    assert.equal(liveOverride.folders[0].status, "working");
  });
});

describe("hw-sidebar folder CRUD and unknown field preservation", () => {
  it("toggles fold state immutably and preserves unknown fields", () => {
    const initial = parseSpaceFolders(SAMPLE_RAW);
    const toggled = toggleFolderFold(initial, "fdmy2wkcb7id2ch4");

    assert.equal(initial.root[3].folded, true);
    assert.equal(toggled.root[3].folded, false);
    assert.equal(toggled.schemaVersion, 2);
    assert.deepEqual(toggled.root[0].customMeta, { color: "ansi3", icon: "briefcase" });
    assert.deepEqual(toggled.projects, SAMPLE_RAW.projects);

    const toggledAgain = toggleFolderFold(toggled, "fdmy2wkcb7id2ch4");
    assert.equal(toggledAgain.root[3].folded, true);

    const unknownId = toggleFolderFold(initial, "does-not-exist");
    assert.deepEqual(serializeSpaceFolders(unknownId), serializeSpaceFolders(initial));
  });

  it("creates and renames folders while rejecting blank names", () => {
    const initial = parseSpaceFolders(SAMPLE_RAW);

    const rejectedCreate = createFolder(initial, "   \t  ", { on: null, id: "fd-bad" });
    assert.deepEqual(serializeSpaceFolders(rejectedCreate), serializeSpaceFolders(initial));

    const created = createFolder(initial, "  Infra  Tools ", { on: "remote-a", id: "fd-infra" });
    assert.equal(initial.root.length, 7);
    assert.equal(created.root.length, 8);
    assert.deepEqual(created.root[7], {
      id: "fd-infra",
      name: "Infra Tools",
      folded: false,
      on: "remote-a",
      spaces: [],
    });
    assert.equal(created.schemaVersion, 2);
    assert.deepEqual(created.futureFlag, { keepMe: true });

    const rejectedRename = renameFolder(created, "fd-infra", "   ");
    assert.equal(rejectedRename.root[7].name, "Infra Tools");

    const renamed = renameFolder(created, "fdmy38b0su0dewa2", "  Client   Work ");
    assert.equal(renamed.root[0].name, "Client Work");
    assert.deepEqual(renamed.root[0].customMeta, { color: "ansi3", icon: "briefcase" });
    assert.equal(initial.root[0].name, "Fremd Projekte");
  });

  it("deletes a folder and returns all contained spaces losslessly to root", () => {
    const initial = parseSpaceFolders(SAMPLE_RAW);
    const deleted = deleteFolder(initial, "fdmy2wps3rwyy6m0");

    assert.equal(deleted.root.length, 8);
    assert.equal(deleted.root.some((e) => typeof e === "object" && e.id === "fdmy2wps3rwyy6m0"), false);
    assert.equal(deleted.root[2], "sp15368353530e83c7bda3fa6404a77fe1");
    assert.equal(deleted.root[3], "spffe9bf3a77d7715caaeebfa9d07db3b6");
    assert.equal(deleted.schemaVersion, 2);
    assert.deepEqual(deleted.futureFlag, { keepMe: true });
    assert.deepEqual(deleted.root[0].customMeta, { color: "ansi3", icon: "briefcase" });
    assert.deepEqual(deleted.projects, SAMPLE_RAW.projects);
    assert.equal(initial.root[2].id, "fdmy2wps3rwyy6m0");
  });

  it("assigns, moves between folders, and removes spaces while preserving unknown fields", () => {
    const initial = parseSpaceFolders(SAMPLE_RAW);

    // Move loose space into Projects
    const assigned = assignSpaceToFolder(
      initial,
      "sp96e63aa017aad65d65d17b3b5ae5bc0b",
      "fdmy2x6rhqko02qk",
    );
    assert.equal(assigned.root.includes("sp96e63aa017aad65d65d17b3b5ae5bc0b"), false);
    assert.deepEqual(assigned.root[1].spaces, [
      "sp47e23329d4f9c2a56df6caa6d6500291",
      "sp96e63aa017aad65d65d17b3b5ae5bc0b",
    ]);

    // Move that space from Projects to Fremd Projekte (with customMeta intact)
    const moved = assignSpaceToFolder(
      assigned,
      "sp96e63aa017aad65d65d17b3b5ae5bc0b",
      "fdmy38b0su0dewa2",
    );
    assert.deepEqual(moved.root[1].spaces, ["sp47e23329d4f9c2a56df6caa6d6500291"]);
    assert.deepEqual(moved.root[0].spaces, [
      "sp175a29e69293feba254ae86649acced4",
      "sp96e63aa017aad65d65d17b3b5ae5bc0b",
    ]);
    assert.deepEqual(moved.root[0].customMeta, { color: "ansi3", icon: "briefcase" });

    // Remove space from folder -> returns as loose root entry once
    const removed = removeSpaceFromFolder(moved, "sp96e63aa017aad65d65d17b3b5ae5bc0b");
    assert.deepEqual(removed.root[0].spaces, ["sp175a29e69293feba254ae86649acced4"]);
    assert.equal(
      removed.root.filter((e) => e === "sp96e63aa017aad65d65d17b3b5ae5bc0b").length,
      1,
    );
    assert.equal(removed.schemaVersion, 2);
    assert.deepEqual(removed.futureFlag, { keepMe: true });
    assert.deepEqual(removed.projects, SAMPLE_RAW.projects);

    // Unknown target folder must leave state unchanged
    const missingTarget = assignSpaceToFolder(initial, "sp96e63aa017aad65d65d17b3b5ae5bc0b", "no-such-folder");
    assert.deepEqual(serializeSpaceFolders(missingTarget), serializeSpaceFolders(initial));
  });

  it("clears manual folders on target machine non-destructively while keeping discovery and other machines", () => {
    const state = parseSpaceFolders({
      schemaVersion: 2,
      root: [
        { id: "fd-manual", name: "Alt", folded: false, on: null, spaces: ["sp-1", "sp-2"] },
        { id: "fd-root", name: "Development", folded: false, on: null, spaces: ["sp-3"] },
        { id: "fd-mac", name: "Mac", folded: false, on: "remote-a", spaces: ["mac-sp"] },
        "sp-1",
      ],
      projects: { keep: true },
    });

    const cleared = clearManualFolders(state, { on: null, keepFolderIds: ["fd-root"] });
    assert.deepEqual(
      cleared.root.filter((e) => typeof e === "object").map((f) => f.id),
      ["fd-root", "fd-mac"],
    );
    assert.equal(cleared.root.filter((e) => e === "sp-1").length, 1);
    assert.equal(cleared.root.includes("sp-2"), true);
    assert.equal(cleared.schemaVersion, 2);
    assert.deepEqual(cleared.projects, { keep: true });
    // Original state unchanged
    assert.equal(state.root.some((e) => typeof e === "object" && e.id === "fd-manual"), true);
  });
});

describe("hw-sidebar computeAgentOrder with spaceFolders", () => {
  it("orders agents according to folder order and skips agents inside folded folders", () => {
    const spaces = [
      { id: "sp-loose", name: "loose", machine: null },
      { id: "sp-web", name: "website", machine: null },
      { id: "sp-app-2", name: "app-2", machine: null },
      { id: "sp-app-1", name: "app-1", machine: null },
      { id: "remote-a/sp-m", name: "ios", machine: "remote-a" },
    ];
    const agents = [
      { address: "t-loose", space: "sp-loose", status: "idle", seq: 1 },
      { address: "t-web", space: "sp-web", status: "blocked", seq: 2 },
      { address: "t-app-2", space: "sp-app-2", status: "working", seq: 3 },
      { address: "t-app-1", space: "sp-app-1", status: "done", seq: 4 },
      { address: "t-mac", space: "remote-a/sp-m", status: "working", seq: 5 },
    ];
    const spaceFolders = parseSpaceFolders({
      root: [
        { id: "f-apps", name: "Applications", folded: false, on: null, spaces: ["sp-app-1", "sp-app-2"] },
        { id: "f-web", name: "Websites", folded: true, on: null, spaces: ["sp-web"] },
        "sp-loose",
      ],
      projects: {},
    });

    // Folded folder Websites skips t-web; Applications emits sp-app-1 then sp-app-2; then loose, then remote-a.
    assert.deepEqual(
      computeAgentOrder({
        mode: "spaces",
        spaces,
        agents,
        terminals: [],
        spaceFolders,
      }),
      ["t-app-1", "t-app-2", "t-loose", "t-mac"],
    );

    // Unfolding Websites brings t-web back in folder order.
    const unfolded = toggleFolderFold(spaceFolders, "f-web");
    assert.deepEqual(
      computeAgentOrder({
        mode: "spaces",
        spaces,
        agents,
        terminals: [],
        spaceFolders: unfolded,
      }),
      ["t-app-1", "t-app-2", "t-web", "t-loose", "t-mac"],
    );
  });
});
