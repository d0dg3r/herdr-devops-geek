// Pure logic for hw-queue (no gpui-* or herdr imports).

export const QUEUE_SHARED_KEY = "hw.queue";
export const QUEUE_PAUSED_KEY = "hw.queue.paused";
export const QUEUE_SENDER_KEY = "hw.queue.sender";
export const QUEUE_FOCUS_KEY = "hw.queue.focus";
export const QUEUE_NODE_ID = "prompt-queue";
export const SEND_COMMAND = "send:";
export const FOCUS_MAX_AGE_MS = 3000;
export const MAX_QUEUE_ITEMS = 50;
export const MAX_PROMPT_LENGTH = 4000;
export const AUTO_DISPATCH_INTERVAL_MS = 1500;

/**
 * Normalizes persisted queue entries from shared("hw.queue").
 */
export function normalizeQueueItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : null;
    const terminal =
      typeof entry.terminal === "string" && entry.terminal.trim() ? entry.terminal.trim() : null;
    const text = typeof entry.text === "string" ? entry.text.trim() : "";
    if (!id || !terminal || !text || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      terminal,
      spaceName: typeof entry.spaceName === "string" ? entry.spaceName : "",
      tabName: typeof entry.tabName === "string" ? entry.tabName : "",
      text: text.slice(0, MAX_PROMPT_LENGTH),
      autoSend: entry.autoSend !== false,
      createdAt: typeof entry.createdAt === "number" ? entry.createdAt : 0,
    });
    if (out.length >= MAX_QUEUE_ITEMS) break;
  }
  return out;
}

/**
 * Reads the persisted auto-send pause from shared("hw.queue.paused"); anything but `true` is running.
 */
export function isQueuePaused(raw) {
  return raw === true;
}

/**
 * Appends a new prompt to the FIFO queue. Returns { items, added } or null on invalid input.
 */
export function enqueuePrompt(
  items,
  { terminal, spaceName = "", tabName = "", text, autoSend = true, now = Date.now(), id } = {},
) {
  const cleanTerminal = typeof terminal === "string" ? terminal.trim() : "";
  const cleanText = typeof text === "string" ? text.trim().slice(0, MAX_PROMPT_LENGTH) : "";
  if (!cleanTerminal || !cleanText) return null;

  const list = normalizeQueueItems(items);
  if (list.length >= MAX_QUEUE_ITEMS) return null;

  const itemId =
    typeof id === "string" && id.trim()
      ? id.trim()
      : `q-${now}-${Math.random().toString(36).slice(2, 8)}`;

  const added = {
    id: itemId,
    terminal: cleanTerminal,
    spaceName: typeof spaceName === "string" ? spaceName : "",
    tabName: typeof tabName === "string" ? tabName : "",
    text: cleanText,
    autoSend: Boolean(autoSend),
    createdAt: now,
  };

  return { items: [...list, added], added };
}

/**
 * Removes an item by ID.
 */
export function removeQueueItem(items, id) {
  const list = normalizeQueueItems(items);
  return list.filter((item) => item.id !== id);
}

/**
 * Moves an item up (delta = -1) or down (delta = +1) within the queue.
 */
export function moveQueueItem(items, id, delta) {
  const list = normalizeQueueItems(items);
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) return list;
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}

/**
 * Toggles autoSend on a single queue item.
 */
export function toggleItemAutoSend(items, id) {
  const list = normalizeQueueItems(items);
  return list.map((item) => (item.id === id ? { ...item, autoSend: !item.autoSend } : item));
}

/**
 * Clears all items (or only items for the specified terminal).
 */
export function clearQueue(items, terminal = null) {
  if (!terminal) return [];
  const list = normalizeQueueItems(items);
  return list.filter((item) => item.terminal !== terminal);
}

/**
 * Resolves the active target terminal from focused() and agents().
 */
export function resolveTargetTerminal({ focusedPane = null, agentsList = [] } = {}) {
  const agents = Array.isArray(agentsList) ? agentsList : [];
  if (focusedPane && typeof focusedPane.terminal === "string" && focusedPane.terminal.trim()) {
    const matchedAgent = agents.find((a) => a?.address === focusedPane.terminal);
    return {
      terminal: focusedPane.terminal,
      label:
        focusedPane.name ||
        matchedAgent?.space_name ||
        focusedPane.title ||
        focusedPane.terminal,
      spaceName: matchedAgent?.space_name || "",
      tabName: matchedAgent?.tab_name || "",
      status: matchedAgent?.status ?? focusedPane.status ?? null,
      isAgent: Boolean(matchedAgent || focusedPane.status),
    };
  }

  const fallback = agents.find((a) => a?.focused) ?? agents[0];
  if (fallback && typeof fallback.address === "string" && fallback.address.trim()) {
    return {
      terminal: fallback.address,
      label: fallback.pane_name || fallback.space_name || fallback.title || fallback.address,
      spaceName: fallback.space_name || "",
      tabName: fallback.tab_name || "",
      status: fallback.status ?? null,
      isAgent: true,
    };
  }

  return null;
}

/**
 * Only auto-dispatch when an agent is idle or done (never while working or blocked).
 */
export function isTerminalReadyForAutoSend(status) {
  return status === "idle" || status === "done";
}

function isAgentBusy(status) {
  return status === "working" || status === "blocked";
}

/**
 * Returns the IDs of queued items whose agent has been seen working or blocked
 * (carrying over earlier sightings for items that are still queued).
 */
export function collectBusySeenIds(items, agentsList = [], seen = new Set()) {
  const list = normalizeQueueItems(items);
  const agents = Array.isArray(agentsList) ? agentsList : [];
  const statusByAddress = new Map();
  for (const agent of agents) {
    if (agent && typeof agent.address === "string") {
      statusByAddress.set(agent.address, agent.status);
    }
  }
  const next = new Set();
  for (const item of list) {
    if (seen instanceof Set && seen.has(item.id)) next.add(item.id);
    else if (isAgentBusy(statusByAddress.get(item.terminal))) next.add(item.id);
  }
  return next;
}

/**
 * True once the agent has finished a turn after the item was queued: its state
 * changed after createdAt, or it was seen busy since then. `since` alone misses
 * agents whose core omits it; the busy sighting alone misses turns shorter than
 * one dispatch tick.
 */
export function hasFinishedTurnSinceQueued(item, agent, busySeenIds = new Set()) {
  if (!item || !agent || !isTerminalReadyForAutoSend(agent.status)) return false;
  if (busySeenIds instanceof Set && busySeenIds.has(item.id)) return true;
  return typeof agent.since === "number" && agent.since > item.createdAt;
}

/**
 * Picks the first FIFO queue item whose target agent has finished a turn since it was queued.
 */
export function pickNextAutoSendItem(items, agentsList = [], inflightIds = new Set(), busySeenIds = new Set()) {
  const list = normalizeQueueItems(items);
  const agents = Array.isArray(agentsList) ? agentsList : [];
  const byAddress = new Map();
  for (const agent of agents) {
    if (agent && typeof agent.address === "string") {
      byAddress.set(agent.address, agent);
    }
  }

  for (const item of list) {
    if (!item.autoSend) continue;
    if (inflightIds instanceof Set && inflightIds.has(item.id)) continue;
    if (hasFinishedTurnSinceQueued(item, byAddress.get(item.terminal), busySeenIds)) {
      return item;
    }
  }
  return null;
}

/**
 * Builds the `hc` CLI arguments for sending a queued prompt.
 */
export function buildHcSendArgs(item) {
  return ["send", item.terminal, item.text];
}

/**
 * Formats a compact single-line preview for queue rows.
 */
export function truncatePromptPreview(text, max = 56) {
  const singleLine = String(text ?? "").replace(/\s+/g, " ").trim();
  if (singleLine.length <= max) return singleLine;
  return `${singleLine.slice(0, Math.max(1, max - 1))}…`;
}

/**
 * Stand des Senders aus shared("hw.queue.sender"): welcher Prompt gerade gesendet wird
 * und warum der letzte Versuch scheiterte.
 */
export function readSenderState(raw) {
  const text = (value) => (typeof value === "string" && value ? value : null);
  return { sendingId: text(raw?.sendingId), error: text(raw?.error) };
}

/** Layout-Befehle, die den Tab öffnen, ohne ihn wieder zu schließen, falls er schon offen ist. */
export function openTabCommands() {
  return [
    { name: "layout.select", args: { stack: "panel-body", child: QUEUE_NODE_ID } },
    { name: "layout.show", args: { id: "panel" } },
  ];
}

/**
 * True, wenn das Eingabefeld den Fokus holen soll: neue Anforderung, die noch frisch ist.
 * Der Wert bleibt gespeichert, ein Neustart darf die Tastatur deshalb nicht an sich ziehen.
 */
export function shouldTakeFocus(requestedAt, handledAt, now) {
  if (typeof requestedAt !== "number" || requestedAt === handledAt) return false;
  return Math.abs(now - requestedAt) <= FOCUS_MAX_AGE_MS;
}
