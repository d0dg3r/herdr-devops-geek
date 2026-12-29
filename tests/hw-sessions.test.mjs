import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RETENTION_MS,
  buildPreAssignArgv,
  buildRestoreCommand,
  buildResumeArgv,
  dismissSession,
  findRestorableSessions,
  needsLinuxLingerHint,
  needsSave,
  parseOpenCodeSessionListJson,
  parseSessionIndex,
  pruneOldSessions,
  recordLiveSessions,
} from "../mods/hw-sessions/model.js";

describe("hw-sessions metadata index and 30-day cleanup", () => {
  it("records live sessions with optional hw.session label and prunes entries older than 30 days", () => {
    const now = 100_000_000_000;
    const oldTime = now - RETENTION_MS - 1000;
    let idx = {
      version: 1,
      sessions: [{ id: "local::old", terminalAddress: "old", agent: "claude", lastSeenAt: oldTime }],
    };
    idx = pruneOldSessions(idx, now);
    assert.equal(idx.sessions.length, 0);

    idx = recordLiveSessions(idx, {
      agents: [{ address: "t1", space: "s1", tab: "tb1", tab_name: "Fix API", program: { key: "claude" } }],
      terminals: [{ address: "t1", cwd: "/repo", state: "live", labels: { "hw.session": "uuid-123" } }],
      spaces: [{ id: "s1", machine: null, folder: "/repo" }],
      now,
    });
    assert.equal(idx.sessions.length, 1);
    assert.equal(idx.sessions[0].sessionId, "uuid-123");
    assert.equal(idx.sessions[0].resumeConfidence, "exact");
  });

  const shell = (address, pid) => ({ address, pid, state: "live", program: { shell: true } });
  const session = (address, extra = {}) => ({
    id: `x::${address}`,
    machine: null,
    terminalAddress: address,
    pid: 10,
    agent: "claude",
    lastSeenAt: Date.now(),
    ...extra,
  });
  const restorable = (sessions, rest) =>
    findRestorableSessions({ index: { sessions }, ...rest }).map((s) => s.terminalAddress);

  it("offers only sessions whose terminal came back with a new process", () => {
    const sessions = ["lost", "quit", "closed", "running", "resumed"].map((a) => session(a));
    assert.deepEqual(
      restorable(sessions, {
        liveAgents: [{ address: "running" }],
        liveTerminals: [
          shell("lost", 99), // Absturz: gleiche Adresse, neue Shell
          shell("quit", 10), // Agent selbst beendet, Shell läuft weiter
          shell("running", 99),
          { address: "resumed", pid: 99, state: "live", program: { shell: false } },
        ],
      }),
      ["lost"],
    );
  });

  it("leaves sessions alone that are dismissed, unknown, away or already running elsewhere", () => {
    const sessions = [
      session("a", { dismissed: true }),
      session("b", { pid: null }),
      session("box/c", { machine: "box" }),
      session("d", { sessionId: "u1" }),
    ];
    const liveTerminals = [
      ...["a", "b", "box/c", "d"].map((a) => shell(a, 99)),
      { address: "z", pid: 5, state: "live", labels: { "hw.session": "u1" } },
    ];
    assert.deepEqual(restorable(sessions, { liveTerminals, machines: [{ name: "box", layout: "unavailable" }] }), []);
    assert.deepEqual(restorable(sessions, { liveTerminals, machines: [{ name: "box", layout: "ready" }] }), ["box/c"]);
    assert.equal(needsLinuxLingerHint([session("box/c", { machine: "box", cwd: "/home/a" })]), true);
    assert.equal(dismissSession({ sessions }, "x::d").sessions.find((s) => s.id === "x::d").dismissed, true);
  });

  it("records the process and saves only when something lasting changed", () => {
    const now = 1_000 * 60 * 60 * 1000;
    const live = (title, pid, at) =>
      recordLiveSessions(
        { sessions: [] },
        {
          agents: [{ address: "t1", space: "s1", tab_name: "2", title, program: { key: "grok" } }],
          terminals: [{ address: "t1", cwd: "/repo", pid }],
          spaces: [{ id: "s1" }],
          now: at,
        },
      );
    const first = { ...live("Thinking", 10, now) };
    assert.equal(first.sessions[0].pid, 10);
    assert.equal(first.sessions[0].title, "Thinking");
    const at = (index) => ({ ...index, sessions: index.sessions.map((s) => ({ ...s, startedAt: 0 })) });
    assert.equal(needsSave(at(first), at(live("Running", 10, now + 15_000))), false);
    assert.equal(needsSave(at(first), at(live("Thinking", 11, now + 15_000))), true);
    assert.equal(needsSave(at(first), at(live("Thinking", 10, now + 60 * 60 * 1000))), true);
  });

  it("restores into the session's own space, on whichever machine it is", () => {
    const cmd = buildRestoreCommand({ agent: "claude", title: "Fix", cwd: "/repo", machine: "box", spaceId: "box/s1" });
    assert.deepEqual(cmd.args, { name: "Fix", argv: ["claude", "--continue"], folder: "/repo", space: "box/s1" });
  });

  it("builds native pre-assign, resume, and fresh fallback argv per CLI", () => {
    assert.deepEqual(buildPreAssignArgv("claude", "abc"), ["claude", "--session-id", "abc"]);
    assert.deepEqual(buildPreAssignArgv("grok", "abc"), ["grok", "-s", "abc"]);
    assert.deepEqual(buildPreAssignArgv("opencode", "abc"), ["opencode", "-s", "ses_abc"]);
    assert.deepEqual(buildPreAssignArgv("agy", "abc"), ["agy"]);

    assert.deepEqual(buildResumeArgv({ agent: "claude", sessionId: "u1" }), ["claude", "--resume", "u1"]);
    assert.deepEqual(buildResumeArgv({ agent: "opencode", sessionId: "ses_1" }), ["opencode", "-s", "ses_1"]);
    assert.deepEqual(buildResumeArgv({ agent: "agy", sessionId: null }), ["agy", "--continue"]);

    const freshCmd = buildRestoreCommand({ agent: "claude", cwd: "/repo", title: "Work" }, { fresh: true });
    assert.deepEqual(freshCmd, { name: "tab.new", args: { name: "Work", argv: ["claude"], folder: "/repo" } });

    const oc = parseOpenCodeSessionListJson([{ id: "ses_99", directory: "/repo", title: "Debug" }]);
    assert.equal(oc[0].sessionId, "ses_99");
  });
});
