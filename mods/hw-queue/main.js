import { View, div, svg } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  agents,
  checking,
  focused,
  hc,
  nextCommand,
  props,
  run,
  setShared,
  shared,
  theme,
  window,
} from "herdr";
import {
  AUTO_DISPATCH_INTERVAL_MS,
  MAX_QUEUE_ITEMS,
  QUEUE_FOCUS_KEY,
  QUEUE_PAUSED_KEY,
  QUEUE_SENDER_KEY,
  QUEUE_SHARED_KEY,
  SEND_COMMAND,
  buildHcSendArgs,
  clearQueue,
  collectBusySeenIds,
  enqueuePrompt,
  isQueuePaused,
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
} from "./model.js";
import { DOT, ICON, RADIUS, ROW, SPACE, text } from "./style.js";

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

/**
 * Zwei Rollen: Die versteckte Kopie (`headless`) sendet als einzige, auch bei geschlossenem
 * Tab. Der Tab zeichnet und bearbeitet die Liste und bittet sie per Befehl ums Senden; so
 * geht kein Prompt doppelt raus.
 */
export default class HwQueue extends View {
  init(_props, cx) {
    this.alive = true;
    this.headless = Boolean((props() ?? {}).headless);
    if (this.headless) this.initSender(cx);
    else this.initTab();
  }

  initSender(cx) {
    this.busySeen = new Set();
    this.sending = false;
    if (checking()) return;
    // Nach einem Absturz mitten im Senden bliebe der alte Stand sonst stehen.
    this.publish({});
    this.listenCommands(cx);
    cx.timer.every(AUTO_DISPATCH_INTERVAL_MS, (timerCx) => {
      if (!this.alive || checking() || window()?.visible === false) return;
      this.tryAutoDispatch(timerCx);
    });
  }

  initTab() {
    this.inputError = null;
    this.inputFocused = false;
    this.focusHandled = null;
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Queue a prompt for the agent…" });
    this.input.on("submit", (_e, cx) => this.addPrompt(cx));
    this.input.on("focus", (_e, cx) => {
      this.inputFocused = true;
      cx.notify();
    });
    this.input.on("blur", (_e, cx) => {
      this.inputFocused = false;
      cx.notify();
    });
  }

  close() {
    this.alive = false;
    this.input?.release?.();
  }

  listenCommands(cx) {
    cx.spawn(async (innerCx) => {
      for (;;) {
        let cmd;
        try {
          cmd = await nextCommand();
        } catch {
          return;
        }
        if (!this.alive) return;
        if (cmd === "compose") {
          for (const c of openTabCommands()) run(c.name, c.args);
          setShared(QUEUE_FOCUS_KEY, Date.now());
        } else if (cmd.startsWith(SEND_COMMAND)) {
          const id = cmd.slice(SEND_COMMAND.length);
          this.sendItem(this.readItems().find((item) => item.id === id), innerCx);
        }
      }
    });
  }

  get autoPaused() {
    return isQueuePaused(shared(QUEUE_PAUSED_KEY));
  }

  readItems() {
    return normalizeQueueItems(shared(QUEUE_SHARED_KEY));
  }

  writeItems(nextItems) {
    if (checking()) return;
    setShared(QUEUE_SHARED_KEY, nextItems);
  }

  publish({ sendingId = null, error = null }) {
    if (checking()) return;
    setShared(QUEUE_SENDER_KEY, { sendingId, error });
  }

  addPrompt(cx) {
    const rawText = this.input.value();
    if (!rawText.trim()) return;
    const target = resolveTargetTerminal({ focusedPane: focused(), agentsList: agents() });
    const result = enqueuePrompt(this.readItems(), {
      terminal: target?.terminal,
      spaceName: target?.spaceName,
      tabName: target?.tabName,
      text: rawText,
      autoSend: true,
    });
    if (result) {
      this.inputError = null;
      this.writeItems(result.items);
      this.input.set_value("");
    } else {
      this.inputError = target ? `The queue is full (${MAX_QUEUE_ITEMS} prompts).` : "No active terminal found.";
    }
    cx.notify();
  }

  // Der Tab wird zum Tastenbefehl oft erst geöffnet, darum holt er sich den Fokus beim Zeichnen.
  takeRequestedFocus(cx) {
    if (checking()) return;
    const requestedAt = shared(QUEUE_FOCUS_KEY);
    if (!shouldTakeFocus(requestedAt, this.focusHandled, Date.now())) return;
    this.focusHandled = requestedAt;
    cx.timer.after(0, (timerCx) => {
      if (!this.alive) return;
      this.input.focus();
      this.inputFocused = true;
      timerCx.notify();
    });
  }

  sendItem(item, cx) {
    if (!item || this.sending || checking()) return;
    this.sending = true;
    this.publish({ sendingId: item.id });
    cx.spawn(async () => {
      let error = null;
      try {
        const res = await hc(buildHcSendArgs(item));
        if (res?.code !== 0) {
          error = (res?.stderr || res?.stdout || "").trim() || `hc send failed (exit ${res?.code ?? "?"})`;
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      this.sending = false;
      if (!error) this.writeItems(removeQueueItem(this.readItems(), item.id));
      this.publish({ error });
    });
  }

  tryAutoDispatch(cx) {
    const items = this.readItems();
    const agentList = agents();
    this.busySeen = collectBusySeenIds(items, agentList, this.busySeen);
    if (this.autoPaused || this.sending) return;
    this.sendItem(pickNextAutoSendItem(items, agentList, new Set(), this.busySeen), cx);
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
        if (!checking()) setShared(QUEUE_PAUSED_KEY, !this.autoPaused);
        cx.notify();
      })
      .child(this.autoPaused ? "Paused" : "Auto-send");

    return h_flex()
      .h(ROW.xl)
      .flex_none()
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

  renderRow(item, index, total, colors, agentStatus, isSending) {
    const textCol = v_flex()
      .flex_1()
      .min_w(0)
      .child(
        div()
          .map(text("body"))
          .text_color(colors.foreground)
          .truncate()
          .child(truncatePromptPreview(item.text, 120)),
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
        this.iconButton(`hw-queue-send-${item.id}`, ICON_SEND, "Send now", colors, () => run(`hw-queue.${SEND_COMMAND}${item.id}`), {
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

  renderInput(colors) {
    return h_flex()
      .flex_none()
      .gap(SPACE.xs)
      .items_center()
      .child(
        div()
          .id("hw-queue-input")
          .flex_1()
          .min_w(0)
          .h(ROW.lg)
          .px(SPACE.sm)
          .flex()
          .items_center()
          .rounded(RADIUS.md)
          .border_1()
          .border_color(this.inputFocused ? colors.accent : colors.input)
          .bg(colors.background)
          .text_color(colors.foreground)
          .child(Input.new(this.input).w_full().map(text("body"))),
      )
      .child(
        this.iconButton("hw-queue-add", ICON_ADD, "Add to queue (Enter)", colors, (cx) => this.addPrompt(cx), {
          accent: true,
          active: true,
        }),
      );
  }

  render(cx) {
    if (this.headless) return div();
    this.takeRequestedFocus(cx);
    const colors = theme();
    const items = this.readItems();
    const agentList = agents();
    const statusByAddr = new Map(agentList.map((a) => [a.address, a.status]));
    const target = resolveTargetTerminal({ focusedPane: focused(), agentsList: agentList });
    const sender = readSenderState(shared(QUEUE_SENDER_KEY));
    const error = this.inputError ?? sender.error;

    return v_flex()
      .id("hw-queue")
      .size_full()
      .min_h(0)
      .px(SPACE.lg)
      .pb(SPACE.lg)
      .gap(SPACE.md)
      .bg(colors.background)
      .text_color(colors.foreground)
      .on_key_down((e, keyCx) => {
        if (e.key !== "escape" || !target) return;
        run("pane.focus", { terminal: target.terminal });
        keyCx.stop_propagation();
      })
      .child(this.renderHeader(items, target, colors))
      .child(this.renderInput(colors))
      .when(Boolean(error), (el) =>
        el.child(
          div()
            .flex_none()
            .map(text("meta"))
            .text_color(colors.error ?? colors.blocked ?? colors.accent)
            .child(error),
        ),
      )
      .child(
        v_flex()
          .id("hw-queue-list")
          .flex_1()
          .min_h(0)
          .gap(SPACE.xs)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(items.length === 0, (el) =>
            el.child(
              div()
                .py(SPACE.xs)
                .map(text("meta"))
                .text_color(colors.muted)
                .child("No prompts queued. Each is sent after the agent finishes its next turn."),
            ),
          )
          .children(
            items.map((item, idx) =>
              this.renderRow(
                item,
                idx,
                items.length,
                colors,
                statusByAddr.get(item.terminal) ?? null,
                sender.sendingId === item.id,
              ),
            ),
          ),
      );
  }
}
