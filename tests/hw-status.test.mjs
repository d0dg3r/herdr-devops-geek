import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  aggregateAttention,
  pickNextAttentionAgent,
  formatUnread,
  resolveQuotaChip,
  resolveStatusContext,
} from "../mods/hw-status/model.js";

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

describe("hw-status resolveQuotaChip", () => {
  const now = 1_000_000_000;
  const agent = (id, name, ...percents) => ({
    id,
    name,
    apps: id === "claude" ? ["claude-code"] : [id],
    measuredAt: now,
    windows: percents.map((usedPercent) => ({ usedPercent, resetsAtMs: now + 1000 })),
  });

  it("falls back to a plain Usage chip without readings", () => {
    const expected = { text: "Usage", severity: "ok", stale: false, placeholder: true };
    assert.deepEqual(resolveQuotaChip(null, {}), expected);
    assert.deepEqual(resolveQuotaChip({ providers: [agent("opencode", "OpenCode")] }, undefined), expected);
  });

  it("shows the focused agent below 75 %, else the highest one", () => {
    const summary = { providers: [agent("claude", "Claude", 19.3, 21.8), agent("grok", "Grok", 23.5)] };
    const text = (activeApp) => resolveQuotaChip(summary, {}, { activeApp, now }).text;
    assert.equal(text("claude-code"), "Claude 22 %");
    assert.equal(text(null), "Grok 24 %");
    assert.equal(text("opencode"), "Grok 24 %");
  });

  it("shows the most critical agent from 75 % on, whatever has the focus", () => {
    const summary = { providers: [agent("claude", "Claude", 10), agent("grok", "Grok", 80), agent("agy", "Antigravity", 92)] };
    const chip = resolveQuotaChip(summary, {}, { activeApp: "claude-code", now });
    assert.equal(chip.text, "Antigravity 92 %");
    assert.equal(chip.severity, "critical");
  });

  it("ignores limits that were reset since and dims old readings", () => {
    const old = agent("grok", "Grok", 95);
    old.windows[0].resetsAtMs = now - 1;
    assert.equal(resolveQuotaChip({ providers: [old] }, {}, { now }).placeholder, true);
    const stale = { ...agent("grok", "Grok", 20), measuredAt: now - 7 * 60 * 60 * 1000 };
    assert.equal(resolveQuotaChip({ providers: [stale] }, {}, { now }).stale, true);
  });

  it("returns null when quota_indicator is explicitly false", () => {
    assert.equal(resolveQuotaChip({ providers: [agent("grok", "Grok", 95)] }, { quota_indicator: false }, { now }), null);
  });
});

describe("hw-status formatUnread", () => {
  it("adds a plus when the forge delivered only its first page", () => {
    assert.equal(formatUnread(50, { capped: true }), "50+");
    assert.equal(formatUnread(6, { capped: false }), "6");
    assert.equal(formatUnread(6, null), "6");
  });
});
