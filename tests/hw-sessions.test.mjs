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

  it("filters out live/OSC-7577-revived agents and holds offline remote machines untouched", () => {
    const now = Date.now();
    const idx = parseSessionIndex(
      {
        version: 1,
        sessions: [
          { id: "local::t1", machine: null, terminalAddress: "t1", agent: "claude", sessionId: "u1", cwd: "/a", lastSeenAt: now },
          { id: "local::t2", machine: null, terminalAddress: "t2", agent: "grok", sessionId: "u2", cwd: "/b", lastSeenAt: now },
          { id: "remote-b::t3", machine: "remote-b", terminalAddress: "t3", agent: "agy", cwd: "/c", lastSeenAt: now },
          { id: "remote-a::t4", machine: "remote-a", terminalAddress: "t4", agent: "agent", sessionId: "c1", cwd: "/Users/alice/app", lastSeenAt: now },
        ],
      },
      now,
    );

    const restorable = findRestorableSessions({
      index: idx,
      liveAgents: [{ address: "t1" }],
      liveTerminals: [{ address: "t1", state: "live", program: { shell: false } }],
      machines: [{ name: "remote-a", layout: "unavailable" }],
    });

    assert.deepEqual(
      restorable.map((s) => s.id).sort(),
      ["local::t2", "remote-b::t3"],
    );
    assert.equal(needsLinuxLingerHint(restorable), true);

    const dismissed = dismissSession(idx, "local::t2");
    assert.equal(dismissed.sessions.find((s) => s.id === "local::t2").dismissed, true);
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
