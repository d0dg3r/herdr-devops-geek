import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_MAX_DEPTH,
  bindFolderToDiscoveryRoot,
  buildDiscoveryScanCommand,
  buildListDirsCommand,
  canonicalRepoKey,
  groupDiscoverySubfolders,
  ignoreDiscoveredRepo,
  mergeDiscoveredIntoFolders,
  parseDiscoveryConfig,
  parseDiscoveryScanOutput,
  parseListDirsOutput,
  parentDirPath,
  relativeParentDir,
  toggleSubfolderFold,
  unhideDiscoveredRepo,
  unlinkDiscoveryRoot,
} from "../mods/hw-sidebar/discovery.js";
import { buildFolderSections } from "../mods/hw-sidebar/folders.js";

describe("hw-sidebar discovery config CRUD", () => {
  it("parses safely and preserves defaults (maxDepth=2, includeWorktrees=true)", () => {
    assert.equal(DEFAULT_MAX_DEPTH, 10);
    assert.deepEqual(parseDiscoveryConfig(null), { roots: [] });
    const added = bindFolderToDiscoveryRoot(
      {},
      { folderId: "fd-infra", path: "/home/alice/Development/infra/", machine: null },
    );
    assert.equal(added.roots.length, 1);
    assert.deepEqual(added.roots[0], {
      id: "dr:local:fd-infra",
      folderId: "fd-infra",
      path: "/home/alice/Development/infra",
      machine: null,
      maxDepth: DEFAULT_MAX_DEPTH,
      includeWorktrees: true,
      ignored: [],
    });
  });

  it("ignores and unhides repos and unlinks roots non-destructively", () => {
    let cfg = bindFolderToDiscoveryRoot({}, { folderId: "f1", path: "/work", machine: "remote-b" });
    cfg = ignoreDiscoveredRepo(cfg, "f1", "/work/old-repo/");
    assert.deepEqual(cfg.roots[0].ignored, ["/work/old-repo"]);
    cfg = unhideDiscoveredRepo(cfg, "f1", "/work/old-repo");
    assert.deepEqual(cfg.roots[0].ignored, []);
    cfg = unlinkDiscoveryRoot(cfg, "f1");
    assert.deepEqual(cfg.roots, []);
  });
});

describe("hw-sidebar discovery scan command and parser", () => {
  it("builds a POSIX scan command skipping build dirs and respecting worktree flag", () => {
    const cmd = buildDiscoveryScanCommand({
      path: "/home/alice/dev",
      maxDepth: 2,
      includeWorktrees: false,
    });
    assert.equal(cmd.command, "sh");
    assert.equal(cmd.args[0], "-c");
    assert.match(cmd.args[1], /MAX_DEPTH=2/);
    assert.match(cmd.args[1], /INCLUDE_WT=0/);
    assert.match(cmd.args[1], /node_modules\|target\|dist\|\.venv\|\.git/);
  });

  it("parses tab-separated scan output including worktrees and remote URLs", () => {
    const out = [
      "/home/alice/dev/zeta\trepo\tgit@github.com:alice/zeta.git",
      "/home/alice/dev/alpha-wt\tworktree\thttps://git.example.com/alice/alpha.git",
      "/home/alice/dev/alpha-wt\tworktree\thttps://git.example.com/alice/alpha.git",
      "/home/alice/dev/no-remote\trepo\t",
    ].join("\n");

    const parsed = parseDiscoveryScanOutput(out, { machine: "remote-b", rootPath: "/home/alice/dev" });
    assert.equal(parsed.length, 3);
    assert.deepEqual(
      parsed.map((r) => ({ name: r.name, isWorktree: r.isWorktree, remoteUrl: r.remoteUrl })),
      [
        { name: "alpha-wt", isWorktree: true, remoteUrl: "https://git.example.com/alice/alpha.git" },
        { name: "no-remote", isWorktree: false, remoteUrl: null },
        { name: "zeta", isWorktree: false, remoteUrl: "git@github.com:alice/zeta.git" },
      ],
    );
  });
});

describe("hw-sidebar mergeDiscoveredIntoFolders", () => {
  it("links open spaces without duplicates, keeps manual assignments, sorts closed repos, and hides them in narrow rail", () => {
    const spaces = [
      { id: "sp-open", name: "alpha", folder: "/dev/alpha", machine: null, status: "working" },
      { id: "sp-manual", name: "beta", folder: "/dev/beta", machine: null, status: "idle" },
    ];
    const spaceFolders = {
      root: [
        { id: "fd-auto", name: "Dev", folded: false, on: null, spaces: [] },
        { id: "fd-manual", name: "Pinned", folded: false, on: null, spaces: ["sp-manual"] },
      ],
      projects: {},
    };
    const discoveryConfig = bindFolderToDiscoveryRoot(
      {},
      { folderId: "fd-auto", path: "/dev", machine: null },
    );
    const cfgWithIgnore = ignoreDiscoveredRepo(discoveryConfig, "fd-auto", "/dev/hidden-repo");
    const scanCache = {
      "fd-auto": [
        { path: "/dev/alpha", name: "alpha", machine: null, remoteUrl: null, isWorktree: false },
        { path: "/dev/beta", name: "beta", machine: null, remoteUrl: null, isWorktree: false },
        { path: "/dev/delta", name: "delta", machine: null, remoteUrl: null, isWorktree: false },
        { path: "/dev/charlie", name: "charlie", machine: null, remoteUrl: null, isWorktree: false },
        { path: "/dev/hidden-repo", name: "hidden-repo", machine: null, remoteUrl: null, isWorktree: false },
      ],
    };

    const base = buildFolderSections(spaceFolders, spaces, [], { machine: null });
    const merged = mergeDiscoveredIntoFolders({
      folderSections: base,
      discoveryConfig: cfgWithIgnore,
      scanCache,
      spaces,
      narrow: false,
    });

    const autoFolder = merged.entries.find((e) => e.kind === "folder" && e.folder.id === "fd-auto").folder;
    assert.deepEqual(
      autoFolder.spaces.map((s) => s.id),
      ["sp-open"],
    );
    assert.deepEqual(
      autoFolder.discoveredRepos.map((r) => r.name),
      ["charlie", "delta"],
    );
    // Open space sp-open must not also appear as loose root entry
    assert.equal(
      merged.entries.some((e) => e.kind === "space" && e.space.id === "sp-open"),
      false,
    );
    // Manual assignment wins
    const manualFolder = merged.entries.find((e) => e.kind === "folder" && e.folder.id === "fd-manual").folder;
    assert.deepEqual(
      manualFolder.spaces.map((s) => s.id),
      ["sp-manual"],
    );

    // Narrow Sidebar Rail excludes inactive Discovered Repos
    const rail = mergeDiscoveredIntoFolders({
      folderSections: base,
      discoveryConfig: cfgWithIgnore,
      scanCache,
      spaces,
      narrow: true,
    });
    const railAuto = rail.entries.find((e) => e.kind === "folder" && e.folder.id === "fd-auto").folder;
    assert.deepEqual(railAuto.discoveredRepos, []);
    assert.equal(canonicalRepoKey(null, "/dev/alpha/"), "local::/dev/alpha");
  });

  it("claims all duplicate open spaces pointing to the same discovered repo path", () => {
    const spaces = [
      { id: "tw-1", name: "shop-app", folder: "/dev/shop-app", machine: null, status: "working" },
      { id: "tw-2", name: "shop-app", folder: "/dev/shop-app/", machine: null, status: "idle" },
    ];
    const spaceFolders = {
      root: [{ id: "fd-auto", name: "Dev", folded: false, on: null, spaces: [] }],
      projects: {},
    };
    const discoveryConfig = bindFolderToDiscoveryRoot(
      {},
      { folderId: "fd-auto", path: "/dev", machine: null },
    );
    const scanCache = {
      "fd-auto": [
        { path: "/dev/shop-app", name: "shop-app", machine: null, remoteUrl: null, isWorktree: false },
      ],
    };

    const base = buildFolderSections(spaceFolders, spaces, [], { machine: null });
    const merged = mergeDiscoveredIntoFolders({
      folderSections: base,
      discoveryConfig,
      scanCache,
      spaces,
      narrow: false,
    });

    const autoFolder = merged.entries.find((e) => e.kind === "folder" && e.folder.id === "fd-auto").folder;
    assert.deepEqual(
      autoFolder.spaces.map((s) => s.id),
      ["tw-1", "tw-2"],
    );
    assert.equal(autoFolder.discoveredCount, 0);
    assert.deepEqual(autoFolder.discoveredRepos, []);
    assert.equal(
      merged.entries.some((e) => e.kind === "space"),
      false,
    );
  });
});

describe("hw-sidebar discovery subfolder hierarchy", () => {
  it("computes relative parent dirs for direct, nested, trailing-slash, and outside paths", () => {
    const root = "/home/alice/Development";
    assert.equal(relativeParentDir(root, "/home/alice/Development/herdr-window"), "");
    assert.equal(relativeParentDir(root, "/home/alice/Development/Websites/overland-motors/"), "Websites");
    assert.equal(
      relativeParentDir(root, "/home/alice/Development/devops-geek/products/herdr-window"),
      "devops-geek/products",
    );
    assert.equal(relativeParentDir(root, "/opt/other/repo"), "");
    assert.equal(relativeParentDir(root, "/home/alice/Development"), "");
  });

  it("groups consolidated spaces and discovered repos into sorted collapsible subfolders with status aggregation", () => {
    const root = "/home/alice/Development";
    const consolidatedSpaces = [
      { space: { id: "s-direct", name: "root-repo", folder: `${root}/root-repo`, status: "idle" }, agents: [] },
      { space: { id: "s-app-1", name: "demo-app", folder: `${root}/Applications/demo-app`, status: "working" }, agents: [] },
      { space: { id: "s-app-2", name: "rust-movie", folder: `${root}/Applications/rust-movie`, status: "blocked" }, agents: [] },
      { space: { id: "s-prod", name: "herdr-window", folder: `${root}/devops-geek/products/herdr-window`, status: "done" }, agents: [] },
    ];
    const discoveredRepos = [
      { path: `${root}/top-closed`, name: "top-closed" },
      { path: `${root}/Websites/overland-motors`, name: "overland-motors" },
      { path: `${root}/Applications/other-app`, name: "other-app" },
    ];
    const folded = toggleSubfolderFold([], "fd-dev::Websites");
    assert.deepEqual(folded, ["fd-dev::Websites"]);
    assert.deepEqual(toggleSubfolderFold(folded, "fd-dev::Websites"), []);

    const grouped = groupDiscoverySubfolders({
      folderId: "fd-dev",
      rootPath: root,
      consolidatedSpaces,
      discoveredRepos,
      foldedSubfolders: folded,
    });

    assert.deepEqual(grouped.directSpaces.map((i) => i.space.id), ["s-direct"]);
    assert.deepEqual(grouped.directRepos.map((r) => r.name), ["top-closed"]);
    assert.deepEqual(
      grouped.subfolders.map((sf) => ({
        label: sf.label,
        folded: sf.folded,
        totalCount: sf.totalCount,
        status: sf.status,
      })),
      [
        { label: "Applications", folded: false, totalCount: 3, status: "blocked" },
        { label: "devops-geek/products", folded: false, totalCount: 1, status: "done" },
        { label: "Websites", folded: true, totalCount: 1, status: null },
      ],
    );
  });
});

describe("hw-sidebar recursive discovery scanner integration", () => {
  it("scans nested sibling repos without clobbering depth and ignores all symlinks", () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "hw-disc-test-"));
    const root = path.join(tmpBase, "Development");
    const extRepo = path.join(tmpBase, "external-repo");
    try {
      const mkRepo = (relPath) => {
        const dir = path.join(root, relPath);
        fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
        return dir;
      };
      mkRepo("a/b/c/d/deep-repo");
      mkRepo("a/sibling-repo");
      mkRepo("z/second-branch/sub/repo-2");
      mkRepo("node_modules/nested-skip");
      // Worktree entry
      const wtDir = path.join(root, "wt-repo");
      fs.mkdirSync(wtDir, { recursive: true });
      fs.writeFileSync(path.join(wtDir, ".git"), "gitdir: /tmp/fake-gitdir\n");
      // External repo referenced via symlink (must be ignored)
      fs.mkdirSync(path.join(extRepo, ".git"), { recursive: true });
      fs.symlinkSync(extRepo, path.join(root, "symlinked-repo"));
      // Cyclic symlink back to root (must not hang or recurse)
      fs.symlinkSync(root, path.join(root, "a", "loop"));
      // Directory with symlinked .git (must be ignored)
      const symGitRepo = path.join(root, "sym-git-repo");
      fs.mkdirSync(symGitRepo, { recursive: true });
      fs.symlinkSync(path.join(extRepo, ".git"), path.join(symGitRepo, ".git"));

      const cmdWithWt = buildDiscoveryScanCommand({ path: root, includeWorktrees: true });
      const outWithWt = execFileSync(cmdWithWt.command, cmdWithWt.args, { encoding: "utf8", timeout: 5000 });
      const reposWithWt = parseDiscoveryScanOutput(outWithWt, { rootPath: root });
      assert.deepEqual(
        reposWithWt.map((r) => r.name),
        ["deep-repo", "repo-2", "sibling-repo", "wt-repo"],
      );

      const cmdNoWt = buildDiscoveryScanCommand({ path: root, includeWorktrees: false });
      const outNoWt = execFileSync(cmdNoWt.command, cmdNoWt.args, { encoding: "utf8", timeout: 5000 });
      const reposNoWt = parseDiscoveryScanOutput(outNoWt, { rootPath: root });
      assert.deepEqual(
        reposNoWt.map((r) => r.name),
        ["deep-repo", "repo-2", "sibling-repo"],
      );
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("lists direct subdirectories (ignoring symlinks) and computes parentDirPath", () => {
    assert.equal(parentDirPath("/home/user/projects"), "/home/user");
    assert.equal(parentDirPath("/home"), "/");
    assert.equal(parentDirPath("/"), null);
    assert.equal(parentDirPath(""), null);

    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "hw-listdirs-"));
    try {
      const aDir = path.join(tmpBase, "alpha");
      const bDir = path.join(tmpBase, "beta");
      const targetDir = path.join(tmpBase, "target-real");
      fs.mkdirSync(aDir);
      fs.mkdirSync(bDir);
      fs.mkdirSync(targetDir);
      fs.writeFileSync(path.join(tmpBase, "file.txt"), "hi");
      fs.symlinkSync(targetDir, path.join(tmpBase, "symlink-dir"));

      const cmd = buildListDirsCommand(tmpBase);
      const out = execFileSync(cmd.command, cmd.args, { encoding: "utf8", timeout: 5000 });
      const parsed = parseListDirsOutput(out);
      assert.equal(parsed.cwd, fs.realpathSync(tmpBase));
      assert.deepEqual(
        parsed.dirs.map((d) => d.name),
        ["alpha", "beta", "target-real"],
      );
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});
