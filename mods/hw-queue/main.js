import { View, div } from "gpui-kit";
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
  enqueuePrompt,
  moveQueueItem,
  normalizeQueueItems,
  pickNextAutoSendItem,
  removeQueueItem,
  resolveTargetTerminal,
  toggleItemAutoSend,
  truncatePromptPreview,
} from "./model.js";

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
    this.sendingId = null;
    this.autoPaused = false;
    this.lastError = null;
    this.input = InputState.new({ placeholder: "Prompt für Agent einreihen…" });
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
      this.lastError = "Kein aktives Terminal gefunden.";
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
        this.lastError = detail || `hc send fehlgeschlagen (Exit ${res?.code ?? "?"})`;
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
    if (this.autoPaused || this.inflight.size > 0) return;
    const candidate = pickNextAutoSendItem(this.readItems(), agents(), this.inflight);
    if (!candidate) return;
    this.sendItem(candidate, cx);
  }

  renderHeader(items, target, colors, isRightEdge) {
    const badge = div()
      .px(6)
      .py(2)
      .rounded(4)
      .bg(items.length > 0 ? colors.accent : colors.surface)
      .text_color(items.length > 0 ? colors.background : colors.muted)
      .text_size(11)
      .font_bold()
      .child(String(items.length));

    const titleBlock = h_flex()
      .gap(6)
      .items_center()
      .child(
        div()
          .text_size(12)
          .font_bold()
          .text_color(colors.foreground)
          .child("Prompt Queue"),
      )
      .when(target, (el) =>
        el.child(
          div()
            .text_size(10)
            .text_color(statusColor(target.status, colors))
            .child(`→ ${target.label}`),
        ),
      );

    const controls = h_flex()
      .gap(4)
      .items_center()
      .child(
        div()
          .id("hw-queue-autopause")
          .px(6)
          .py(2)
          .rounded(4)
          .bg(this.autoPaused ? colors.surface : colors.background)
          .border_1()
          .border_color(colors.border)
          .text_size(10)
          .text_color(this.autoPaused ? colors.muted : colors.foreground)
          .cursor_pointer()
          .on_click((_e, cx) => {
            this.autoPaused = !this.autoPaused;
            cx.notify();
          })
          .child(this.autoPaused ? "Pausiert" : "Auto"),
      )
      .when(items.length > 0, (el) =>
        el.child(
          div()
            .id("hw-queue-clear")
            .px(6)
            .py(2)
            .rounded(4)
            .border_1()
            .border_color(colors.border)
            .text_size(10)
            .text_color(colors.muted)
            .cursor_pointer()
            .on_click((_e, cx) => {
              this.writeItems(clearQueue(this.readItems()));
              cx.notify();
            })
            .child("Leeren"),
        ),
      );

    const row = h_flex().w_full().items_center().justify_between().gap(8);
    if (isRightEdge) {
      return row.child(badge).child(titleBlock).child(controls);
    }
    return row.child(titleBlock).child(controls).child(badge);
  }

  renderRow(item, index, total, colors, agentStatus, isRightEdge) {
    const isSending = this.sendingId === item.id;
    const statusDot = div()
      .w(8)
      .h(8)
      .rounded(4)
      .bg(statusColor(agentStatus, colors));

    const textCol = v_flex()
      .flex_1()
      .min_w(0)
      .gap(2)
      .child(
        div()
          .text_size(12)
          .text_color(colors.foreground)
          .truncate()
          .child(truncatePromptPreview(item.text, 44)),
      )
      .child(
        div()
          .text_size(10)
          .text_color(colors.muted)
          .truncate()
          .child(
            `${item.spaceName || item.terminal} · ${item.autoSend ? "Auto" : "Manuell"}${
              isSending ? " · sendet…" : ""
            }`,
          ),
      );

    const actions = h_flex()
      .gap(3)
      .items_center()
      .child(
        div()
          .id(`hw-queue-send-${item.id}`)
          .px(5)
          .py(2)
          .rounded(4)
          .bg(colors.surface)
          .text_size(10)
          .text_color(colors.accent)
          .cursor_pointer()
          .on_click((_e, cx) => {
            this.sendItem(item, cx);
          })
          .child("▶"),
      )
      .child(
        div()
          .id(`hw-queue-auto-${item.id}`)
          .px(5)
          .py(2)
          .rounded(4)
          .bg(item.autoSend ? colors.surface : colors.background)
          .text_size(10)
          .text_color(item.autoSend ? colors.foreground : colors.muted)
          .cursor_pointer()
          .on_click((_e, cx) => {
            this.writeItems(toggleItemAutoSend(this.readItems(), item.id));
            cx.notify();
          })
          .child("⚡"),
      )
      .when(index > 0, (el) =>
        el.child(
          div()
            .id(`hw-queue-up-${item.id}`)
            .px(4)
            .py(2)
            .text_size(10)
            .text_color(colors.muted)
            .cursor_pointer()
            .on_click((_e, cx) => {
              this.writeItems(moveQueueItem(this.readItems(), item.id, -1));
              cx.notify();
            })
            .child("↑"),
        ),
      )
      .when(index < total - 1, (el) =>
        el.child(
          div()
            .id(`hw-queue-down-${item.id}`)
            .px(4)
            .py(2)
            .text_size(10)
            .text_color(colors.muted)
            .cursor_pointer()
            .on_click((_e, cx) => {
              this.writeItems(moveQueueItem(this.readItems(), item.id, 1));
              cx.notify();
            })
            .child("↓"),
        ),
      )
      .child(
        div()
          .id(`hw-queue-del-${item.id}`)
          .px(5)
          .py(2)
          .text_size(11)
          .text_color(colors.muted)
          .cursor_pointer()
          .on_click((_e, cx) => {
            this.writeItems(removeQueueItem(this.readItems(), item.id));
            cx.notify();
          })
          .child("×"),
      );

    const row = h_flex()
      .w_full()
      .px(6)
      .py(5)
      .gap(6)
      .items_center()
      .rounded(5)
      .bg(colors.surface);

    if (isRightEdge) {
      return row.child(statusDot).child(textCol).child(actions);
    }
    return row.child(textCol).child(actions).child(statusDot);
  }

  render() {
    const colors = theme();
    const pos = placement() ?? { edge: "right", vertical: true };
    const isRightEdge = pos.edge === "right";
    const items = this.readItems();
    const agentList = agents();
    const statusByAddr = new Map(agentList.map((a) => [a.address, a.status]));
    const target = resolveTargetTerminal({
      focusedPane: focused(),
      agentsList: agentList,
    });

    return v_flex()
      .w(pos.vertical ? 320 : 420)
      .px(8)
      .py(6)
      .gap(6)
      .child(this.renderHeader(items, target, colors, isRightEdge))
      .child(
        h_flex()
          .w_full()
          .gap(4)
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .child(Input.new(this.input).w_full()),
          )
          .child(
            div()
              .id("hw-queue-add")
              .px(8)
              .py(4)
              .rounded(4)
              .bg(colors.accent)
              .text_color(colors.background)
              .text_size(11)
              .font_bold()
              .cursor_pointer()
              .on_click((_e, cx) => {
                this.enqueueCurrentInput(cx);
              })
              .child("+"),
          ),
      )
      .when(this.lastError, (el) =>
        el.child(
          div()
            .text_size(10)
            .text_color(colors.error ?? colors.accent)
            .child(this.lastError),
        ),
      )
      .child(
        div()
          .w_full()
          .max_h(220)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .child(
            items.length === 0
              ? div()
                  .py(6)
                  .text_size(11)
                  .text_color(colors.muted)
                  .child("Keine Prompts in der Warteschlange.")
              : v_flex()
                  .w_full()
                  .gap(4)
                  .children(
                    items.map((item, idx) =>
                      this.renderRow(
                        item,
                        idx,
                        items.length,
                        colors,
                        statusByAddr.get(item.terminal) ?? null,
                        isRightEdge,
                      ),
                    ),
                  ),
          ),
      );
  }
}
