import { View, div, svg } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  agents,
  checking,
  focused,
  hc,
  nextCommand,
  placement,
  run,
  setShared,
  shared,
  theme,
  window,
} from "herdr";
import {
  AUTO_DISPATCH_INTERVAL_MS,
  QUEUE_SHARED_KEY,
  buildHcSendArgs,
  clearQueue,
  collectBusySeenIds,
  enqueuePrompt,
  moveQueueItem,
  normalizeQueueItems,
  pickNextAutoSendItem,
  removeQueueItem,
  resolveTargetTerminal,
  toggleItemAutoSend,
  truncatePromptPreview,
} from "./model.js";
import { DOT, FONT, ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const LIST_MAX_H = 220;
const BODY_W = 300;
const QUEUE_ICON = "mods/workspace-chrome/layers.svg";
const ICON_CLEAR = "mods/workspace-chrome/x.svg";
const ICON_ADD = "mods/workspace-chrome/plus.svg";
const ICON_SEND = "mods/hw-queue/icons/play.svg";
const ICON_AUTO = "mods/hw-queue/icons/zap.svg";
const ICON_UP = "mods/hw-queue/icons/arrow-up.svg";
const ICON_DOWN = "mods/hw-queue/icons/arrow-down.svg";

function statusColor(status, colors) {
  switch (status) {
    case "working":
      return colors.accent;
    case "blocked":
      return colors.error ?? colors.warning ?? colors.accent;
    case "done":
      return colors.success ?? colors.accent;
    case "idle":
      return colors.muted;
    default:
      return colors.muted;
  }
}

export default class HwQueue extends View {
  init(_props, cx) {
    this.alive = true;
    this.inflight = new Set();
    this.busySeen = new Set();
    this.sendingId = null;
    this.autoPaused = false;
    this.lastError = null;
    this.input = InputState.new({ placeholder: "Queue a prompt for the agent…" });
    this.input.on("submit", (_e, submitCx) => this.enqueueCurrentInput(submitCx));
    this.scroll = ScrollHandle.new();

    if (checking()) return;

    this.listenCommands(cx);
    cx.timer.every(AUTO_DISPATCH_INTERVAL_MS, (timerCx) => {
      if (!this.alive || checking() || window()?.visible === false) return;
      this.tryAutoDispatch(timerCx);
    });
  }

  close() {
    this.alive = false;
    this.input?.release?.();
  }

  listenCommands(cx) {
    cx.spawn(async (innerCx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (!this.alive) break;
        if (!cmd || cmd.name !== "toggle") continue;
        run("layout.toggle", { id: "queue" });
        innerCx.notify();
      }
    });
  }

  readItems() {
    return normalizeQueueItems(shared(QUEUE_SHARED_KEY));
  }

  writeItems(nextItems) {
    if (checking()) return;
    setShared(QUEUE_SHARED_KEY, nextItems);
  }

  enqueueCurrentInput(cx) {
    const rawText = this.input.value(cx);
    const target = resolveTargetTerminal({
      focusedPane: focused(),
      agentsList: agents(),
    });
    if (!target) {
      this.lastError = "No active terminal found.";
      cx.notify();
      return;
    }
    const result = enqueuePrompt(this.readItems(), {
      terminal: target.terminal,
      spaceName: target.spaceName,
      tabName: target.tabName,
      text: rawText,
      autoSend: true,
    });
    if (!result) return;
    this.lastError = null;
    this.writeItems(result.items);
    this.input.set_value("", cx);
    cx.notify();
  }

  async sendItem(item, cx) {
    if (!item || this.inflight.has(item.id) || checking()) return;
    this.inflight.add(item.id);
    this.sendingId = item.id;
    this.lastError = null;
    cx.notify();

    try {
      const res = await hc(buildHcSendArgs(item));
      if (!this.alive) return;
      if (res && res.code === 0) {
        this.writeItems(removeQueueItem(this.readItems(), item.id));
      } else {
        const detail = (res?.stderr || res?.stdout || "").trim();
        this.lastError = detail || `hc send failed (exit ${res?.code ?? "?"})`;
      }
    } catch (err) {
      if (!this.alive) return;
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.inflight.delete(item.id);
      if (this.sendingId === item.id) this.sendingId = null;
      if (this.alive) cx.notify();
    }
  }

  tryAutoDispatch(cx) {
    const items = this.readItems();
    const agentList = agents();
    this.busySeen = collectBusySeenIds(items, agentList, this.busySeen);
    if (this.autoPaused || this.inflight.size > 0) return;
    const candidate = pickNextAutoSendItem(items, agentList, this.inflight, this.busySeen);
    if (!candidate) return;
    this.sendItem(candidate, cx);
  }

  iconButton(id, iconPath, tooltip, colors, onClick, { active = false, accent = false } = {}) {
    return div()
      .id(id)
      .size(ROW.sm)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(RADIUS.sm)
      .bg(active ? colors.surface : colors.background)
      .text_color(accent ? colors.accent : active ? colors.foreground : colors.muted)
      .cursor_pointer()
      .hover((s) => s.bg(colors.hover).text_color(colors.foreground))
      .tooltip(tooltip)
      .on_click((_e, cx) => onClick(cx))
      .child(svg(iconPath).size(ICON.md).flex_none());
  }

  // Randspalte: das Einzige, was im eingeklappten Drawer (peek) sichtbar ist.
  renderEdge(items, colors) {
    const hasItems = items.length > 0;
    return v_flex()
      .id("hw-queue-edge")
      .w(ROW.sm)
      .flex_none()
      .items_center()
      .gap(SPACE.xs)
      .py(SPACE.xs)
      .tooltip(
        hasItems
          ? `Prompt queue: ${items.length} waiting${this.autoPaused ? " (auto-send paused)" : ""}`
          : "Prompt queue (Alt+Shift+Q)",
      )
      .child(
        svg(QUEUE_ICON)
          .size(ICON.md)
          .flex_none()
          .text_color(hasItems ? colors.accent : colors.muted),
      )
      .child(
        div()
          .map(text("caption"))
          .font_medium()
          .font_family(FONT.mono)
          .text_color(hasItems ? colors.foreground : colors.muted)
          .child(String(items.length)),
      )
      .when(this.autoPaused, (el) =>
        el.child(div().size(DOT.sm).rounded_full().bg(colors.blocked ?? colors.muted)),
      );
  }

  renderHeader(items, target, colors) {
    const title = v_flex()
      .flex_1()
      .min_w(0)
      .child(
        div()
          .map(text("title"))
          .font_semibold()
          .text_color(colors.foreground)
          .child("Prompt queue"),
      )
      .child(
        div()
          .map(text("meta"))
          .truncate()
          .text_color(target ? statusColor(target.status, colors) : colors.muted)
          .child(target ? `→ ${target.label}` : "No target"),
      );

    const autoToggle = div()
      .id("hw-queue-autopause")
      .h(ROW.sm)
      .px(SPACE.md)
      .flex()
      .items_center()
      .flex_none()
      .rounded(RADIUS.md)
      .border_1()
      .border_color(colors.border)
      .bg(this.autoPaused ? colors.surface : colors.background)
      .map(text("meta"))
      .font_medium()
      .text_color(this.autoPaused ? colors.muted : colors.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(colors.hover))
      .tooltip(
        this.autoPaused
          ? "Auto-send is paused. Click to resume."
          : "Sends each prompt after its agent finishes its next turn. Click to pause.",
      )
      .on_click((_e, cx) => {
        this.autoPaused = !this.autoPaused;
        cx.notify();
      })
      .child(this.autoPaused ? "Paused" : "Auto-send");

    return h_flex()
      .w_full()
      .items_center()
      .gap(SPACE.sm)
      .child(title)
      .child(autoToggle)
      .when(items.length > 0, (el) =>
        el.child(
          this.iconButton("hw-queue-clear", ICON_CLEAR, "Clear the queue", colors, (cx) => {
            this.writeItems(clearQueue(this.readItems()));
            cx.notify();
          }),
        ),
      );
  }

  renderRow(item, index, total, colors, agentStatus) {
    const isSending = this.sendingId === item.id;
    const textCol = v_flex()
      .flex_1()
      .min_w(0)
      .child(
        div()
          .map(text("body"))
          .text_color(colors.foreground)
          .truncate()
          .child(truncatePromptPreview(item.text, 44)),
      )
      .child(
        div()
          .map(text("meta"))
          .text_color(colors.muted)
          .truncate()
          .child(
            `${item.spaceName || item.terminal} · ${item.autoSend ? "after next turn" : "manual"}${
              isSending ? " · sending…" : ""
            }`,
          ),
      );

    const actions = h_flex()
      .flex_none()
      .gap(SPACE.xxs)
      .items_center()
      .child(
        this.iconButton(`hw-queue-send-${item.id}`, ICON_SEND, "Send now", colors, (cx) => this.sendItem(item, cx), {
          accent: true,
        }),
      )
      .child(
        this.iconButton(
          `hw-queue-auto-${item.id}`,
          ICON_AUTO,
          item.autoSend ? "Auto-send after the agent's next turn" : "Manual: send with Send now only",
          colors,
          (cx) => {
            this.writeItems(toggleItemAutoSend(this.readItems(), item.id));
            cx.notify();
          },
          { active: item.autoSend },
        ),
      )
      .when(index > 0, (el) =>
        el.child(
          this.iconButton(`hw-queue-up-${item.id}`, ICON_UP, "Move up", colors, (cx) => {
            this.writeItems(moveQueueItem(this.readItems(), item.id, -1));
            cx.notify();
          }),
        ),
      )
      .when(index < total - 1, (el) =>
        el.child(
          this.iconButton(`hw-queue-down-${item.id}`, ICON_DOWN, "Move down", colors, (cx) => {
            this.writeItems(moveQueueItem(this.readItems(), item.id, 1));
            cx.notify();
          }),
        ),
      )
      .child(
        this.iconButton(`hw-queue-del-${item.id}`, ICON_CLEAR, "Remove", colors, (cx) => {
          this.writeItems(removeQueueItem(this.readItems(), item.id));
          cx.notify();
        }),
      );

    return h_flex()
      .w_full()
      .px(SPACE.sm)
      .py(SPACE.xs)
      .gap(SPACE.sm)
      .items_center()
      .rounded(RADIUS.md)
      .bg(colors.surface)
      .child(div().size(DOT.md).flex_none().rounded_full().bg(statusColor(agentStatus, colors)))
      .child(textCol)
      .child(actions);
  }

  renderBody(items, target, colors, statusByAddr) {
    return v_flex()
      .w(BODY_W)
      .flex_none()
      .gap(SPACE.md)
      .child(this.renderHeader(items, target, colors))
      .child(
        h_flex()
          .w_full()
          .gap(SPACE.xs)
          .items_center()
          .child(
            Input.new(this.input)
              .flex_1()
              .min_w(0)
              .h(ROW.sm)
              .px(SPACE.sm)
              .rounded(RADIUS.md)
              .border_1()
              .border_color(colors.input)
              .bg(colors.background)
              .map(text("body"))
              .text_color(colors.foreground),
          )
          .child(
            this.iconButton("hw-queue-add", ICON_ADD, "Add to queue (Enter)", colors, (cx) => this.enqueueCurrentInput(cx), {
              accent: true,
              active: true,
            }),
          ),
      )
      .when(this.lastError, (el) =>
        el.child(
          div()
            .map(text("meta"))
            .text_color(colors.error ?? colors.blocked ?? colors.accent)
            .child(this.lastError),
        ),
      )
      .child(
        div()
          .w_full()
          .max_h(LIST_MAX_H)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .child(
            items.length === 0
              ? div()
                  .py(SPACE.xs)
                  .map(text("meta"))
                  .text_color(colors.muted)
                  .child("No prompts queued. Each is sent after the agent finishes its next turn.")
              : v_flex()
                  .w_full()
                  .gap(SPACE.xs)
                  .children(
                    items.map((item, idx) =>
                      this.renderRow(item, idx, items.length, colors, statusByAddr.get(item.terminal) ?? null),
                    ),
                  ),
          ),
      );
  }

  render() {
    const colors = theme();
    const pos = placement() ?? { edge: "right", vertical: true };
    const items = this.readItems();
    const agentList = agents();
    const statusByAddr = new Map(agentList.map((a) => [a.address, a.status]));
    const target = resolveTargetTerminal({
      focusedPane: focused(),
      agentsList: agentList,
    });

    const edge = this.renderEdge(items, colors);
    const body = this.renderBody(items, target, colors, statusByAddr);
    // Am rechten Rand liegt die Randspalte rechts, sonst links (Peek zeigt die Randseite).
    const root = h_flex().px(SPACE.sm).py(SPACE.xs).gap(SPACE.lg).items_start();
    return pos.edge === "right" ? root.child(body).child(edge) : root.child(edge).child(body);
  }
}
