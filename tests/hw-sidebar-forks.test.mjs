import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildForkLookupCommand, parseForkParent } from "../mods/hw-sidebar/forks.js";
import { buildActiveCockpitEntries, resolveEntryCwd } from "../mods/hw-sidebar/model.js";

const remote = (name, url) => `${name}\t${url} (fetch)\n${name}\t${url} (push)\n`;

describe("hw-sidebar Fork-Erkennung", () => {
  it("nennt das Original, wenn upstream auf ein anderes Repo zeigt", () => {
    const out =
      remote("origin", "https://forge.example/me/app.git") + remote("upstream", "git@github.com:them/app.git");
    assert.equal(parseForkParent(out), "them/app");
  });

  it("ist kein Fork ohne upstream oder wenn upstream gleich origin ist", () => {
    assert.equal(parseForkParent(remote("origin", "https://github.com/me/app.git")), null);
    assert.equal(
      parseForkParent(remote("origin", "https://github.com/me/app.git") + remote("upstream", "git@github.com:me/app.git")),
      null,
    );
    assert.equal(parseForkParent(""), null);
  });

  it("übergibt den Ordner als eigenes Argument", () => {
    assert.deepEqual(buildForkLookupCommand("/a b"), { command: "git", args: ["-C", "/a b", "remote", "-v"] });
  });
});

describe("hw-sidebar Ordner einer Space-Karte", () => {
  const space = { id: "s1", folder: "/dev/altes-repo" };

  it("nimmt den Terminal-Ordner des eigenen Space statt des Anlage-Ordners", () => {
    const entry = {
      space,
      agents: [{ agent: { address: "t2", space: "s2" } }, { agent: { address: "t1", space: "s1" } }],
    };
    const panes = [
      { terminal: "t2", cwd: "/dev/fremd" },
      { terminal: "t1", cwd: "/dev/richtig" },
    ];
    assert.equal(resolveEntryCwd(entry, panes), "/dev/richtig");
  });

  it("fällt auf den Space-Ordner zurück, wenn kein Terminal-Ordner bekannt ist", () => {
    assert.equal(resolveEntryCwd({ space, agents: [{ agent: { address: "t1", space: "s1" } }] }, []), "/dev/altes-repo");
    assert.equal(resolveEntryCwd({ space, agents: [] }, []), "/dev/altes-repo");
  });

  it("gruppiert Karten nach Arbeitsordner, nicht nach dem gemeinsamen Anlage-Ordner", () => {
    const folder = "/dev/altes-repo";
    const spaces = [
      { id: "s1", name: "app", folder, active: true },
      { id: "s2", name: "sync", folder },
      { id: "s3", name: "app", folder: "/home/me" },
      { id: "s4", name: "ohne-agent", folder },
    ];
    const agent = (address, space) => [space, [{ agent: { address, space, status: "idle" } }]];
    const entries = buildActiveCockpitEntries({
      spaces,
      agentsBySpace: new Map([agent("t1", "s1"), agent("t2", "s2"), agent("t3", "s3")]),
      panes: [
        { terminal: "t1", cwd: "/dev/app" },
        { terminal: "t2", cwd: "/dev/sync" },
        { terminal: "t3", cwd: "/dev/app" },
      ],
      homeDir: "/home/me",
    });
    assert.deepEqual(
      entries.map((e) => [e.space.name, e.cwd, e.mergedSpaceIds]),
      [
        ["app", "/dev/app", ["s1", "s3"]],
        ["sync", "/dev/sync", ["s2"]],
      ],
    );
  });
});
