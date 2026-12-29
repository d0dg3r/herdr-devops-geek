import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  UNIFIED_EXPANDED_FOLDERS_KEY,
  buildUnifiedRepoView,
  computeUnifiedAgentOrder,
  normalizeGitRemoteUrl,
  resolveMachinePillClick,
  resolveUnifiedRepoClick,
  shouldShowTreePills,
  unifiedRepoPrint,
} from "../mods/hw-sidebar/unified.js";

describe("hw-sidebar unified URL normalization", () => {
  it("normalizes SCP-SSH, ssh://, http://, and https:// URLs identically", () => {
    assert.equal(normalizeGitRemoteUrl("git@github.com:Alice/MyRepo.git"), "github.com/alice/myrepo");
    assert.equal(normalizeGitRemoteUrl("ssh://git@github.com:22/Alice/MyRepo.git"), "github.com/alice/myrepo");
    assert.equal(normalizeGitRemoteUrl("https://github.com/Alice/MyRepo.git"), "github.com/alice/myrepo");
    assert.equal(normalizeGitRemoteUrl("https://github.com:443/Alice/MyRepo/"), "github.com/alice/myrepo");
    assert.equal(
      normalizeGitRemoteUrl("ssh://git@git.example.com:2222/base/infra.git"),
      "git.example.com:2222/base/infra",
    );
    assert.equal(
      normalizeGitRemoteUrl("https://git.example.com/sub/group/app.git"),
      "git.example.com/sub/group/app",
    );
    assert.equal(normalizeGitRemoteUrl(""), null);
    assert.equal(normalizeGitRemoteUrl(null), null);
  });
});

describe("hw-sidebar buildUnifiedRepoView", () => {
  it("merges identical repos across machines, bundles worktrees, keeps non-git separate, and merges matching folders optically", () => {
    const spaces = [
      { id: "sp-local", name: "herdr-window", folder: "/home/alice/herdr-window", machine: null, branch: "main", active: false, status: "working" },
      { id: "sp-remote-b", name: "herdr-window", folder: "/home/alice/herdr-window", machine: "remote-b", branch: "feat/x", active: false, status: "blocked" },
      { id: "sp-home", name: "~", folder: "~", machine: null, branch: null, active: false, status: null },
      { id: "sp-local-noremote", name: "local-notes", folder: "/opt/local-notes", machine: null, branch: "main", active: false, status: "idle" },
    ];
    const agents = [
      { address: "t1", space: "sp-local", status: "working" },
      { address: "t2", space: "sp-remote-b", status: "blocked" },
      { address: "t3", space: "sp-home", status: "idle" },
    ];
    const spaceFolders = {
      root: [
        { id: "fd-l", name: "Apps", folded: false, on: null, spaces: ["sp-local"] },
        { id: "fd-z", name: "apps", folded: false, on: "remote-b", spaces: ["sp-remote-b"] },
      ],
      projects: {},
    };
    const discoveryConfig = {
      roots: [
        { id: "dr-l", folderId: "fd-l", path: "/home/alice", machine: null, maxDepth: 2, includeWorktrees: true, ignored: [] },
        { id: "dr-z", folderId: "fd-z", path: "/home/alice", machine: "remote-b", maxDepth: 2, includeWorktrees: true, ignored: [] },
      ],
    };
    const discoveryCache = {
      "fd-l": [
        { path: "/home/alice/herdr-window", name: "herdr-window", machine: null, remoteUrl: "git@github.com:alice/herdr-devops-geek.git", isWorktree: false },
        { path: "/home/alice/herdr-window-wt", name: "herdr-window-wt", machine: null, remoteUrl: "https://github.com/alice/herdr-devops-geek.git", isWorktree: true },
      ],
      "fd-z": [
        { path: "/home/alice/herdr-window", name: "herdr-window", machine: "remote-b", remoteUrl: "ssh://git@github.com/alice/herdr-devops-geek.git", isWorktree: false },
      ],
    };

    const view = buildUnifiedRepoView({
      spaces,
      agents,
      discoveryCache,
      discoveryConfig,
      spaceFolders,
    });

    // Optically merged single folder "Apps"
    assert.equal(view.folders.length, 1);
    assert.equal(view.folders[0].name, "Apps");
    assert.equal(view.folders[0].repos.length, 1);

    const unified = view.folders[0].repos[0];
    assert.equal(unified.name, "herdr-devops-geek");
    assert.equal(unified.status, "blocked");
    assert.equal(unified.hasWorktrees, true);
    assert.deepEqual(
      unified.pills.map((p) => p.machineKey),
      ["local", "remote-b"],
    );

    // Click repo title selects blocked remote-b space first
    assert.deepEqual(resolveUnifiedRepoClick(unified), {
      command: "space.select",
      args: { id: "sp-remote-b" },
    });

    // Click pill selects target machine directly
    assert.deepEqual(resolveMachinePillClick(unified.pills[0]), {
      command: "space.select",
      args: { id: "sp-local" },
    });

    // Non-git home space kept separate
    assert.equal(view.otherSpaces.length, 1);
    assert.equal(view.otherSpaces[0].space.id, "sp-home");

    // Git repo without remote falls back to folder name
    assert.equal(view.ungroupedRepos.length, 1);
    assert.equal(view.ungroupedRepos[0].name, "local-notes");

    // Agent order matches visible unified order (blocked remote-b before working local, then otherSpaces)
    assert.deepEqual(computeUnifiedAgentOrder(view), ["t2", "t1", "t3"]);
  });

  it("uses live pane.cwd instead of stale space.folder, ignores bare home paths, groups subfolders, and builds unified AKTIV entries", () => {
    assert.equal(UNIFIED_EXPANDED_FOLDERS_KEY, "hw-sidebar.unifiedExpandedFolders.v1");
    assert.equal(shouldShowTreePills({ pills: [{ machineKey: "local" }] }), false);
    assert.equal(shouldShowTreePills({ pills: [{ machineKey: "remote-b" }] }), true);
    assert.equal(
      shouldShowTreePills({ pills: [{ machineKey: "local" }, { machineKey: "remote-a" }] }),
      true,
    );

    const spaces = [
      { id: "sp-stale", name: "clint-editor", folder: "/home/alice/Development/clint-editor", machine: null, branch: "main", active: false, status: "working" },
      { id: "sp-home-abs", name: "alice", folder: "/home/alice", machine: null, branch: null, active: false, status: null },
      { id: "sp-hw-local", name: "herdr-window", folder: "/home/alice/Development/devops-geek/herdr-window", machine: null, branch: "feat/v2", active: false, status: "idle" },
      { id: "sp-hw-remote-b", name: "herdr-window", folder: "/home/alice/Development/devops-geek/herdr-window", machine: "remote-b", branch: "feat/v2", active: true, status: "blocked" },
    ];
    const agents = [
      { address: "a-real", space: "sp-stale", status: "working", tab_index: 0 },
      { address: "a-home", space: "sp-home-abs", status: "idle", tab_index: 0 },
      { address: "a-hw-l2", space: "sp-hw-local", status: "working", tab_index: 2 },
      { address: "a-hw-l1", space: "sp-hw-local", status: "idle", tab_index: 1 },
      { address: "a-hw-z0", space: "sp-hw-remote-b", status: "blocked", tab_index: 0 },
    ];
    const panes = [
      { terminal: "a-real", cwd: "/home/alice/Development/infra/real-repo" },
      { terminal: "a-hw-l2", cwd: "/home/alice/Development/devops-geek/herdr-window" },
      { terminal: "a-hw-l1", cwd: "/home/alice/Development/devops-geek/herdr-window" },
      { terminal: "a-hw-z0", cwd: "/home/alice/Development/devops-geek/herdr-window" },
    ];
    const spaceFolders = {
      root: [{ id: "fd-dev", name: "Development", folded: false, on: null, spaces: [] }],
      projects: {},
    };
    const discoveryConfig = {
      roots: [
        { id: "dr-dev", folderId: "fd-dev", path: "/home/alice/Development", machine: null, maxDepth: 4, includeWorktrees: true, ignored: [] },
      ],
    };
    const discoveryCache = {
      "fd-dev": [
        { path: "/home/alice/Development/top-repo", name: "top-repo", machine: null, remoteUrl: "https://github.com/alice/top-repo.git", isWorktree: false },
        { path: "/home/alice/Development/infra/real-repo", name: "real-repo", machine: null, remoteUrl: "https://github.com/alice/real-repo.git", isWorktree: false },
        { path: "/home/alice/Development/devops-geek/herdr-window", name: "herdr-window", machine: null, remoteUrl: "git@github.com:alice/herdr-devops-geek.git", isWorktree: false },
      ],
    };
    const manualRemoteCache = {
      "remote-b::/home/alice/Development/devops-geek/herdr-window": {
        isGit: true,
        remoteUrl: "https://github.com/alice/herdr-devops-geek.git",
      },
    };

    const view = buildUnifiedRepoView({
      spaces,
      agents,
      panes,
      discoveryCache,
      manualRemoteCache,
      discoveryConfig,
      spaceFolders,
      homeDir: "/home/alice",
    });

    // Bare /home/alice goes into otherSpaces
    assert.deepEqual(view.otherSpaces.map((o) => o.space.id), ["sp-home-abs"]);

    // Folder groups directRepos and subfolders cleanly
    const devFolder = view.folders.find((f) => f.name === "Development");
    assert.ok(devFolder);
    assert.deepEqual(devFolder.directRepos.map((r) => r.name), ["top-repo"]);
    assert.deepEqual(
      devFolder.subfolders.map((s) => ({ name: s.name, repos: s.repos.map((r) => r.name) })),
      [
        { name: "devops-geek", repos: ["herdr-devops-geek"] },
        { name: "infra", repos: ["real-repo"] },
      ],
    );

    // Unified AKTIV entries keep manual opening order and merge multi-machine repo into one card
    assert.deepEqual(
      view.activeEntries.map((e) => e.space.name),
      ["real-repo", "alice", "herdr-devops-geek"],
    );
    const hwCard = view.activeEntries[2];
    assert.equal(hwCard.mergedCount, 2);
    assert.deepEqual(hwCard.machinePills.map((p) => p.machineKey), ["local", "remote-b"]);
    assert.deepEqual(
      hwCard.agents.map((a) => a.agent.address),
      ["a-hw-z0", "a-hw-l1", "a-hw-l2"],
    );

    // Status mode sorts blocked herdr-devops-geek first; pinned overrides name mode
    const statusView = buildUnifiedRepoView({
      spaces,
      agents,
      panes,
      discoveryCache,
      manualRemoteCache,
      discoveryConfig,
      spaceFolders,
      homeDir: "/home/alice",
      aktivOrder: { mode: "status" },
    });
    assert.equal(statusView.activeEntries[0].space.name, "herdr-devops-geek");

    const pinnedView = buildUnifiedRepoView({
      spaces,
      agents,
      panes,
      discoveryCache,
      manualRemoteCache,
      discoveryConfig,
      spaceFolders,
      homeDir: "/home/alice",
      aktivOrder: { mode: "name", pinned: ["sp-stale"] },
    });
    assert.equal(pinnedView.activeEntries[0].space.name, "real-repo");
    assert.equal(pinnedView.activeEntries[0].pinned, true);
  });
});

describe("cached scan results", () => {
  const root = { folderId: "f1", machine: null, path: "/w", ignored: [] };
  const repos = [
    { path: "/w/a/open", name: "open", machine: null, remoteUrl: "git@github.com:o/open.git", isWorktree: false },
    { path: "/w/a/closed", name: "closed", machine: null, remoteUrl: null, isWorktree: false },
    { path: "/w/b/open-wt", name: "open-wt", machine: null, remoteUrl: "git@github.com:o/open.git", isWorktree: true },
  ];
  const input = {
    spaces: [{ id: "s1", name: "open", folder: "/w/a/open", machine: null }],
    agents: [{ address: "t1", space: "s1", status: "working" }],
    discoveryCache: { f1: repos },
    discoveryConfig: { roots: [root] },
    spaceFolders: { root: [{ id: "f1", name: "Work", spaces: [] }], projects: {} },
    now: 1,
  };
  const names = (view) => view.folders.flatMap((folder) => folder.repos.map((repo) => repo.name));

  it("builds the same view on every render", () => {
    assert.deepEqual(buildUnifiedRepoView(input), buildUnifiedRepoView(input));
  });

  it("follows changes to ignored repos and machine colors", () => {
    assert.deepEqual(names(buildUnifiedRepoView(input)), ["open", "closed"]);
    const ignoring = { roots: [{ ...root, ignored: ["/w/a/closed"] }] };
    assert.deepEqual(names(buildUnifiedRepoView({ ...input, discoveryConfig: ignoring })), ["open"]);
    const colored = buildUnifiedRepoView({ ...input, machineColors: { local: "#123456" } });
    const closed = colored.folders[0].repos.find((repo) => repo.name === "closed");
    assert.equal(closed.pills[0].color, "#123456");
  });

  it("keeps closed repos and their prints between renders, and rebuilds them once they change", () => {
    const repoOf = (view, name) => view.folders[0].repos.find((repo) => repo.name === name);
    const first = repoOf(buildUnifiedRepoView(input), "closed");
    assert.equal(repoOf(buildUnifiedRepoView(input), "closed"), first);

    // The agent order asks without colors in between; that must not evict the sidebar's variant.
    const colors = { ...input, machineColors: { local: "#123456" } };
    const colored = repoOf(buildUnifiedRepoView(colors), "closed");
    buildUnifiedRepoView({ ...input, openOnly: true });
    assert.equal(repoOf(buildUnifiedRepoView(colors), "closed"), colored);

    const spaces = [...input.spaces, { id: "s2", name: "closed", folder: "/w/a/closed", machine: null }];
    const opened = repoOf(buildUnifiedRepoView({ ...input, spaces }), "closed");
    assert.equal(opened.hasOpenSpace, true);
    assert.notEqual(unifiedRepoPrint(opened), unifiedRepoPrint(first));

    const renamed = { root: [{ id: "f1", name: "Other", spaces: [] }], projects: {} };
    const moved = buildUnifiedRepoView({ ...input, spaces: [], spaceFolders: renamed });
    assert.equal(moved.folders[0].name, "Other");
  });

  it("keeps the agent order when closed repos are left out", () => {
    const openOnly = buildUnifiedRepoView({ ...input, openOnly: true });
    assert.deepEqual(names(openOnly), ["open"]);
    assert.deepEqual(computeUnifiedAgentOrder(openOnly), computeUnifiedAgentOrder(buildUnifiedRepoView(input)));
  });
});
