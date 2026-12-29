import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHcSendArgs,
  clearQueue,
  collectBusySeenIds,
  enqueuePrompt,
  isQueuePaused,
  isTerminalReadyForAutoSend,
  moveQueueItem,
  normalizeQueueItems,
  openTabCommands,
  pickNextAutoSendItem,
  readSenderState,
  removeQueueItem,
  resolveTargetTerminal,
  shouldTakeFocus,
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

  it("auto-dispatches only FIFO items whose agent finished a turn after queueing and not inflight", () => {
    assert.equal(isTerminalReadyForAutoSend("idle"), true);
    assert.equal(isTerminalReadyForAutoSend("done"), true);
    assert.equal(isTerminalReadyForAutoSend("working"), false);
    assert.equal(isTerminalReadyForAutoSend("blocked"), false);

    const items = [
      { id: "q1", terminal: "t1", text: "still working", autoSend: true, createdAt: 100 },
      { id: "q2", terminal: "t2", text: "manual only", autoSend: false, createdAt: 100 },
      { id: "q3", terminal: "t3", text: "ready", autoSend: true, createdAt: 100 },
    ];
    const agentsList = [
      { address: "t1", status: "working", since: 50 },
      { address: "t2", status: "idle", since: 500 },
      { address: "t3", status: "done", since: 500 },
    ];

    const picked = pickNextAutoSendItem(items, agentsList, new Set());
    assert.equal(picked?.id, "q3");
    assert.deepEqual(buildHcSendArgs(picked), ["send", "t3", "ready"]);
    assert.equal(pickNextAutoSendItem(items, agentsList, new Set(["q3"])), null);
  });

  it("holds a prompt queued while its agent was already idle until the next turn ends", () => {
    const items = [{ id: "q1", terminal: "t1", text: "follow-up", autoSend: true, createdAt: 1000 }];

    assert.equal(pickNextAutoSendItem(items, [{ address: "t1", status: "idle", since: 400 }]), null);
    assert.equal(pickNextAutoSendItem(items, [{ address: "t1", status: "done", since: 400 }]), null);
    assert.equal(pickNextAutoSendItem(items, [{ address: "t1", status: "idle", since: null }]), null);

    assert.equal(pickNextAutoSendItem(items, [{ address: "t1", status: "idle", since: 2000 }])?.id, "q1");
  });

  it("uses busy sightings when the agent reports no since time", () => {
    const items = [
      { id: "q1", terminal: "t1", text: "a", autoSend: true, createdAt: 1000 },
      { id: "q2", terminal: "t2", text: "b", autoSend: true, createdAt: 1000 },
    ];

    const seen = collectBusySeenIds(items, [
      { address: "t1", status: "working", since: null },
      { address: "t2", status: "idle", since: null },
    ]);
    assert.deepEqual([...seen], ["q1"]);

    const later = [
      { address: "t1", status: "idle", since: null },
      { address: "t2", status: "idle", since: null },
    ];
    const carried = collectBusySeenIds(items, later, seen);
    assert.deepEqual([...carried], ["q1"]);
    assert.equal(pickNextAutoSendItem(items, later, new Set(), carried)?.id, "q1");

    assert.deepEqual([...collectBusySeenIds([items[1]], later, carried)], []);
  });

  it("treats only a persisted true as a paused queue", () => {
    assert.equal(isQueuePaused(true), true);
    assert.equal(isQueuePaused(false), false);
    assert.equal(isQueuePaused(undefined), false);
    assert.equal(isQueuePaused("true"), false);
  });

  it("reads the sender state and ignores malformed values", () => {
    assert.deepEqual(readSenderState({ sendingId: "q1", error: null }), { sendingId: "q1", error: null });
    assert.deepEqual(readSenderState({ sendingId: 3, error: "offline" }), { sendingId: null, error: "offline" });
    assert.deepEqual(readSenderState(undefined), { sendingId: null, error: null });
  });

  it("opens the tab without ever hiding it", () => {
    assert.deepEqual(openTabCommands(), [
      { name: "layout.select", args: { stack: "panel-body", child: "prompt-queue" } },
      { name: "layout.show", args: { id: "panel" } },
    ]);
  });

  it("takes the keyboard once per fresh request, never from a stored old one", () => {
    assert.equal(shouldTakeFocus(1000, null, 1200), true);
    assert.equal(shouldTakeFocus(1000, 1000, 1200), false);
    assert.equal(shouldTakeFocus(1000, null, 60000), false);
    assert.equal(shouldTakeFocus(undefined, null, 1200), false);
  });

  it("truncates multi-line prompt previews cleanly", () => {
    assert.equal(truncatePromptPreview("line 1\n  line 2", 20), "line 1 line 2");
    assert.equal(truncatePromptPreview("abcdefghij", 5), "abcd…");
  });
});
