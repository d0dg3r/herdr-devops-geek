import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  filterFolderSections,
  filterUnifiedView,
  matchesNameFilter,
  parseNameFilter,
} from "../mods/hw-sidebar/filter.js";

describe("hw-sidebar name filter matching", () => {
  it("splits the query into lower-cased tokens and ignores blank input", () => {
    assert.deepEqual(parseNameFilter("  Herdr   Mods "), ["herdr", "mods"]);
    assert.deepEqual(parseNameFilter("   "), []);
    assert.deepEqual(parseNameFilter(undefined), []);
  });

  it("matches case-insensitively when every token occurs in some name", () => {
    assert.equal(matchesNameFilter(parseNameFilter("DEVOPS geek"), "herdr-devops-geek"), true);
    assert.equal(matchesNameFilter(parseNameFilter("herdr vault"), "herdr-devops-geek"), false);
    assert.equal(matchesNameFilter(parseNameFilter("proxmox vault"), "tf-proxmox-vault", null), true);
    assert.equal(matchesNameFilter([], "anything"), true);
  });
});

describe("hw-sidebar machine view filter", () => {
  const sections = {
    entries: [
      {
        kind: "folder",
        folder: {
          id: "f1",
          name: "Homelab",
          folded: true,
          spaces: [{ id: "s1", name: "vault", folder: "/home/joe/homelab/tf-proxmox-vault" }],
          spaceCount: 1,
          discoveredRepos: [
            { name: "tf-proxmox-grafana", path: "/home/joe/homelab/tf-proxmox-grafana" },
            { name: "infra-wiki", path: "/home/joe/homelab/docs/infra-wiki" },
          ],
          discoveredCount: 2,
          discoveryRoot: { path: "/home/joe/homelab" },
        },
      },
      {
        kind: "folder",
        folder: { id: "f2", name: "Work", folded: true, spaces: [], discoveredRepos: [{ name: "crm", path: "/w/crm" }] },
      },
      { kind: "space", space: { id: "s2", name: "scratch", folder: "/tmp/scratch" } },
    ],
  };

  it("returns the sections unchanged for an empty query", () => {
    assert.equal(filterFolderSections(sections, "  "), sections);
  });

  it("keeps only matching spaces and repos and unfolds their folder", () => {
    const out = filterFolderSections(sections, "grafana");
    assert.equal(out.entries.length, 1);
    const { folder } = out.entries[0];
    assert.equal(folder.folded, false);
    assert.deepEqual(folder.spaces, []);
    assert.deepEqual(folder.discoveredRepos.map((r) => r.name), ["tf-proxmox-grafana"]);
    assert.equal(folder.discoveredCount, 1);
  });

  it("matches open spaces by the folder basename, not just the space name", () => {
    const out = filterFolderSections(sections, "proxmox-vault");
    assert.deepEqual(out.entries[0].folder.spaces.map((s) => s.id), ["s1"]);
  });

  it("matches repos by their subfolder below the discovery root", () => {
    const out = filterFolderSections(sections, "docs");
    assert.deepEqual(out.entries[0].folder.discoveredRepos.map((r) => r.name), ["infra-wiki"]);
  });

  it("keeps a whole folder when its own name matches", () => {
    const out = filterFolderSections(sections, "work");
    assert.equal(out.entries.length, 1);
    assert.equal(out.entries[0].folder.id, "f2");
    assert.equal(out.entries[0].folder.folded, false);
    assert.equal(out.entries[0].folder.discoveredRepos.length, 1);
  });

  it("filters loose spaces and drops everything that does not match", () => {
    assert.deepEqual(filterFolderSections(sections, "scratch").entries.map((e) => e.kind), ["space"]);
    assert.deepEqual(filterFolderSections(sections, "nomatch").entries, []);
  });
});

describe("hw-sidebar unified view filter", () => {
  const repo = (name) => ({ key: name, name });
  const view = {
    activeEntries: [],
    folders: [
      {
        key: "homelab",
        name: "homelab",
        repos: [repo("base-architecture"), repo("tf-proxmox-vault"), repo("tf-proxmox-grafana")],
        directRepos: [repo("base-architecture")],
        subfolders: [
          { key: "homelab::tf", name: "tf", repos: [repo("tf-proxmox-vault"), repo("tf-proxmox-grafana")] },
        ],
      },
      { key: "work", name: "work", repos: [repo("crm")], directRepos: [repo("crm")], subfolders: [] },
    ],
    ungroupedRepos: [repo("dotfiles")],
    otherSpaces: [{ space: { id: "o1", name: "notes", folder: "/home/joe/notes" } }],
  };

  it("returns the view unchanged for an empty query", () => {
    assert.equal(filterUnifiedView(view, ""), view);
  });

  it("narrows folders, subfolders and repo counts to the matches", () => {
    const out = filterUnifiedView(view, "vault");
    assert.deepEqual(out.folders.map((fg) => fg.key), ["homelab"]);
    const [fg] = out.folders;
    assert.deepEqual(fg.directRepos, []);
    assert.deepEqual(fg.subfolders.map((sub) => sub.repos.map((r) => r.name)), [["tf-proxmox-vault"]]);
    assert.deepEqual(fg.repos.map((r) => r.name), ["tf-proxmox-vault"]);
    assert.deepEqual(out.ungroupedRepos, []);
    assert.deepEqual(out.otherSpaces, []);
  });

  it("keeps a whole subfolder or folder when its name matches", () => {
    const sub = filterUnifiedView(view, "tf");
    assert.equal(sub.folders[0].repos.length, 2);
    const folder = filterUnifiedView(view, "work");
    assert.deepEqual(folder.folders.map((fg) => fg.key), ["work"]);
    assert.equal(folder.folders[0].repos.length, 1);
  });

  it("filters ungrouped repos and other spaces", () => {
    assert.deepEqual(filterUnifiedView(view, "dot").ungroupedRepos.map((r) => r.name), ["dotfiles"]);
    assert.deepEqual(filterUnifiedView(view, "notes").otherSpaces.map((o) => o.space.id), ["o1"]);
  });
});
