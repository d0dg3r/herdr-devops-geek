import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHcSendArgs,
  clearQueue,
  enqueuePrompt,
  isTerminalReadyForAutoSend,
  moveQueueItem,
  normalizeQueueItems,
  pickNextAutoSendItem,
  removeQueueItem,
  resolveTargetTerminal,
  toggleItemAutoSend,
  truncatePromptPreview,
} from "../mods/hw-queue/model.js";

describe("hw-queue model", () => {
  it("normalizes, enqueues, reorders, toggles autoSend, and removes items", () => {
    const first = enqueuePrompt([], {
      id: "q1",
      terminal: "t1",
      spaceName: "repo-a",
      text: "  Run tests  ",
      now: 100,
    });
    assert.equal(first.added.text, "Run tests");
    assert.equal(first.items.length, 1);

    const second = enqueuePrompt(first.items, {
      id: "q2",
      terminal: "remote/t2",
      spaceName: "repo-b",
      text: "Check lint",
      autoSend: false,
      now: 200,
    });
    assert.equal(second.items.length, 2);

    const movedUp = moveQueueItem(second.items, "q2", -1);
    assert.deepEqual(movedUp.map((i) => i.id), ["q2", "q1"]);

    const toggled = toggleItemAutoSend(movedUp, "q2");
    assert.equal(toggled[0].autoSend, true);

    const removed = removeQueueItem(toggled, "q1");
    assert.deepEqual(removed.map((i) => i.id), ["q2"]);

    assert.deepEqual(clearQueue(toggled, "t1").map((i) => i.id), ["q2"]);
    assert.deepEqual(clearQueue(toggled), []);
  });

  it("drops malformed entries during normalizeQueueItems and rejects empty prompts", () => {
    assert.equal(enqueuePrompt([], { terminal: "t1", text: "   " }), null);
    assert.equal(enqueuePrompt([], { terminal: "", text: "hi" }), null);

    const normalized = normalizeQueueItems([
      null,
      { id: "ok", terminal: "t1", text: "hello" },
      { id: "ok", terminal: "t1", text: "duplicate id" },
      { id: "no-text", terminal: "t1", text: "   " },
    ]);
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].id, "ok");
  });

  it("resolves target terminal from focused pane or fallback agent", () => {
    const target = resolveTargetTerminal({
      focusedPane: { terminal: "t5", title: "claude", name: null, status: "working" },
      agentsList: [{ address: "t5", space_name: "herdr-devops-geek", tab_name: "1", status: "working" }],
    });
    assert.equal(target.terminal, "t5");
    assert.equal(target.label, "herdr-devops-geek");
    assert.equal(target.isAgent, true);

    const fallback = resolveTargetTerminal({
      focusedPane: null,
      agentsList: [{ address: "base/t9", space_name: "infra", focused: true, status: "idle" }],
    });
    assert.equal(fallback.terminal, "base/t9");
    assert.equal(fallback.label, "infra");
  });

  it("auto-dispatches only FIFO items whose agent is idle or done and not inflight", () => {
    assert.equal(isTerminalReadyForAutoSend("idle"), true);
    assert.equal(isTerminalReadyForAutoSend("done"), true);
    assert.equal(isTerminalReadyForAutoSend("working"), false);
    assert.equal(isTerminalReadyForAutoSend("blocked"), false);

    const items = [
      { id: "q1", terminal: "t1", text: "still working", autoSend: true },
      { id: "q2", terminal: "t2", text: "manual only", autoSend: false },
      { id: "q3", terminal: "t3", text: "ready", autoSend: true },
    ];
    const agentsList = [
      { address: "t1", status: "working" },
      { address: "t2", status: "idle" },
      { address: "t3", status: "done" },
    ];

    const picked = pickNextAutoSendItem(items, agentsList, new Set());
    assert.equal(picked?.id, "q3");
    assert.deepEqual(buildHcSendArgs(picked), ["send", "t3", "ready"]);
    assert.equal(pickNextAutoSendItem(items, agentsList, new Set(["q3"])), null);
  });

  it("truncates multi-line prompt previews cleanly", () => {
    assert.equal(truncatePromptPreview("line 1\n  line 2", 20), "line 1 line 2");
    assert.equal(truncatePromptPreview("abcdefghij", 5), "abcd…");
  });
});
