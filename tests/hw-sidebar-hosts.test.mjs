import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHostTabs,
  filterByHost,
  hostListForShare,
  hostTabsFit,
  resolveHostTab,
  targetMachine,
} from "../mods/hw-sidebar/hosts.js";
import { groupSpacesByMachine, moveAktivSpace, reorderAktivSpace } from "../mods/hw-sidebar/model.js";
import { buildUnifiedRepoView } from "../mods/hw-sidebar/unified.js";

const spaces = [
  { id: "l1", name: "alpha", machine: null, folder: "/home/me/alpha", branch: "main" },
  { id: "r1", name: "beta", machine: "remote-a", folder: "/home/me/beta", branch: "main" },
  { id: "r2", name: "alpha", machine: "remote-a", folder: "/srv/alpha", branch: "main" },
];
const agents = [
  { address: "a-l1", space: "l1", status: "working" },
  { address: "a-r1", space: "r1", status: "done" },
  { address: "a-r2", space: "r2", status: "blocked" },
];
const coreMachines = [
  { name: "remote-a", state: "connected" },
  { name: "remote-b", state: "asleep" },
];
const groups = groupSpacesByMachine(spaces, { coreMachines, foldedMachines: ["remote-a"] });

describe("host tabs", () => {
  it("lists All, Local and every known machine, and nothing for a single machine", () => {
    const tabs = buildHostTabs({ groups, spaces, agents });
    assert.deepEqual(tabs.map((tab) => tab.label), ["All", "Local", "remote-a", "remote-b"]);
    assert.deepEqual(tabs.map((tab) => tab.active), [true, false, false, false]);
    assert.equal(tabs[3].connected, false);
    assert.deepEqual(buildHostTabs({ groups: groupSpacesByMachine([spaces[0]]) }), []);
  });

  it("reports the most urgent waiting agent only on hidden machines", () => {
    const statuses = (selected) =>
      buildHostTabs({ groups, selected, spaces, agents }).map((tab) => tab.status);
    assert.deepEqual(statuses(null), [null, null, null, null]);
    assert.deepEqual(statuses("local"), [null, null, "blocked", null]);
    assert.deepEqual(statuses("remote-a"), [null, null, null, null]);
  });

  it("falls back to All for unknown machines and when only one machine is left", () => {
    assert.equal(resolveHostTab("remote-a", groups), "remote-a");
    assert.equal(resolveHostTab("local", groups), "local");
    assert.equal(resolveHostTab("gone", groups), null);
    assert.equal(resolveHostTab(undefined, groups), null);
    assert.equal(resolveHostTab("local", groupSpacesByMachine([spaces[0]])), null);
  });

  it("narrows groups, spaces, agents and discovery roots to the host and unfolds it", () => {
    const discoveryConfig = {
      roots: [
        { folderId: "f1", path: "/home/me", machine: null },
        { folderId: "f2", path: "/srv", machine: "remote-a" },
      ],
    };
    const all = filterByHost(null, { groups, spaces, agents, discoveryConfig });
    assert.equal(all.groups, groups);
    assert.equal(all.agents, agents);

    const remote = filterByHost("remote-a", { groups, spaces, agents, discoveryConfig });
    assert.deepEqual(remote.groups.map((group) => [group.key, group.folded]), [["remote-a", false]]);
    assert.equal(groups.find((group) => group.key === "remote-a").folded, true);
    assert.deepEqual(remote.spaces.map((space) => space.id), ["r1", "r2"]);
    assert.deepEqual(remote.agents.map((agent) => agent.address), ["a-r1", "a-r2"]);
    assert.deepEqual(remote.discoveryConfig.roots.map((root) => root.folderId), ["f2"]);
    assert.deepEqual(
      filterByHost("local", { spaces, agents, discoveryConfig }).discoveryConfig.roots.map((r) => r.folderId),
      ["f1"],
    );
  });

  it("shows only the host's repos, pills and active cards in the repo view", () => {
    const discoveryConfig = {
      roots: [
        { folderId: "f1", path: "/home/me", machine: null },
        { folderId: "f2", path: "/srv", machine: "remote-a" },
      ],
    };
    const discoveryCache = {
      f1: [{ name: "local-only", path: "/home/me/local-only", machine: null }],
      f2: [{ name: "remote-only", path: "/srv/remote-only", machine: "remote-a" }],
    };
    const view = buildUnifiedRepoView({
      ...filterByHost("local", { spaces, agents, discoveryConfig }),
      discoveryCache,
      spaceFolders: { root: [], projects: {} },
    });
    assert.deepEqual(view.ungroupedRepos.map((repo) => repo.name), ["alpha", "local-only"]);
    assert.deepEqual(view.ungroupedRepos[0].pills.map((pill) => pill.machineKey), ["local"]);
    assert.deepEqual(view.activeEntries.map((entry) => entry.space.id), ["l1"]);
  });

  it("fits typical machines beside the header icons and wraps longer lists", () => {
    const tabsFor = (...names) =>
      buildHostTabs({
        groups: groupSpacesByMachine([], { coreMachines: names.map((name) => ({ name, state: "connected" })) }),
      });
    const free = 288 - 16 - 64; // Leistenbreite ohne Rand, Suche und Einklapp-Knopf
    assert.equal(hostTabsFit(tabsFor("base"), free), true);
    assert.equal(hostTabsFit(tabsFor("mac-01", "z13"), free), true);
    assert.equal(hostTabsFit(tabsFor("mac-01", "z13", "workstation"), free), false);
  });

  it("shares only the machine fields the tabs need", () => {
    assert.deepEqual(
      hostListForShare([{ name: "base", state: "connected", target: "base.example", temporary: false }, {}, null]),
      [{ name: "base", state: "connected", temporary: false }],
    );
    assert.deepEqual(hostListForShare(undefined), []);
  });

  it("targets the selected host for new spaces, else the active one", () => {
    assert.equal(targetMachine(null, "remote-a"), "remote-a");
    assert.equal(targetMachine(null, null), null);
    assert.equal(targetMachine("local", "remote-a"), null);
    assert.equal(targetMachine("remote-b", "remote-a"), "remote-b");
  });

  it("keeps cards of hidden hosts in place when sorting inside one host tab", () => {
    const all = ["l1", "r1", "l2", "r2"];
    const order = { mode: "manual", pinned: [], order: [] };
    assert.deepEqual(moveAktivSpace(order, ["r1", "r2"], "r2", "up", all).order, ["l1", "r2", "l2", "r1"]);
    assert.deepEqual(reorderAktivSpace(order, ["r1", "r2"], "r1", "r2", all).order, ["l1", "r2", "l2", "r1"]);

    const stored = { mode: "manual", pinned: [], order: ["l2", "r2", "l1", "r1"] };
    assert.deepEqual(moveAktivSpace(stored, ["r2", "r1"], "r1", "top", all).order, ["l2", "r1", "l1", "r2"]);

    const pinned = { mode: "manual", pinned: ["l1", "r1", "r2"], order: [] };
    assert.deepEqual(moveAktivSpace(pinned, ["r1", "r2"], "r2", "up", all).pinned, ["l1", "r2", "r1"]);
  });
});
