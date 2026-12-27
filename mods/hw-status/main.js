import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  agents,
  checking,
  focused,
  layout,
  layoutOptions,
  nextCommand,
  panes,
  run,
  shared,
  spaces,
  theme,
} from "herdr";
import {
  FORGE_UNREAD_KEY,
  MACHINE_COLORS_KEY,
  QUOTA_SUMMARY_KEY,
  SESSIONS_RESTORABLE_KEY,
  STATUS_PANEL_ITEMS,
  aggregateAttention,
  getActivePanel,
  isMachineColorsEnabled,
  normalizeRestorableCount,
  normalizeUnreadCount,
  pickNextAttentionAgent,
  resolveMachineColor,
  resolvePanelItems,
  resolveQuotaChip,
  resolveStatusContext,
  statusPanelToggleCommands,
} from "./model.js";
import { DOT, FONT, ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function alphaHex(color, alpha = "26") {
  return typeof color === "string" && HEX_COLOR.test(color) ? `${color}${alpha}` : color;
}

function runAll(commands) {
  for (const cmd of commands) {
    run(cmd.name, cmd.args);
  }
}

function currentAgentAddress(agentList, focusState) {
  return (
    focusState?.agent ??
    focusState?.terminal ??
    (Array.isArray(agentList) ? agentList.find((a) => a?.focused)?.address : null) ??
    null
  );
}

export default class StatusBar extends View {
  init(_props, cx) {
    this.alive = true;
    if (checking()) return;
    this.listenCommands(cx);
  }

  close() {
    this.alive = false;
  }

  listenCommands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        let cmd;
        try {
          cmd = await nextCommand();
        } catch {
          return;
        }
        if (!this.alive) return;
        if (cmd === "next-attention") {
          this.focusNextAttention();
          cx.notify();
        }
      }
    });
  }

  focusNextAttention() {
    if (checking()) return;
    const agentList = agents();
    const target = pickNextAttentionAgent(agentList, currentAgentAddress(agentList, focused()));
    if (target) run("agent.focus", { terminal: target });
  }

  renderBadge(id, count, color, label) {
    return h_flex()
      .id(id)
      .h(ROW.xs)
      .px(SPACE.sm)
      .gap(SPACE.xs)
      .flex_none()
      .items_center()
      .rounded(RADIUS.sm)
      .bg(alphaHex(color, "26"))
      .text_color(color)
      .map(text("caption"))
      .font_medium()
      .child(div().size(DOT.sm).rounded_full().flex_none().bg(color))
      .child(div().child(`${count} ${label}`));
  }

  render() {
    const t = theme();
    const tree = layout();
    const opts = layoutOptions();
    const focusState = focused();
    const ctx = resolveStatusContext({
      spaces: spaces(),
      panes: panes(),
      focused: focusState,
    });
    const machineColor = resolveMachineColor(
      ctx.isRemote ? ctx.machineLabel : null,
      shared(MACHINE_COLORS_KEY),
      { enabled: isMachineColorsEnabled(opts), themeColors: t },
    );
    const attention = aggregateAttention(agents());
    const forgeUnread = normalizeUnreadCount(shared(FORGE_UNREAD_KEY));
    const restorableCount = normalizeRestorableCount(shared(SESSIONS_RESTORABLE_KEY));
    const quotaChip = resolveQuotaChip(shared(QUOTA_SUMMARY_KEY), opts);
    const activePanel = getActivePanel(tree);
    const panelItems = resolvePanelItems(tree, STATUS_PANEL_ITEMS).filter(
      (item) => item.available,
    );
    const stop = (_e, evCx) => evCx.stop_propagation();

    const machineIcon = ctx.isRemote
      ? "mods/workspace-chrome/server.svg"
      : "mods/workspace-chrome/monitor.svg";

    const panelToggle = (item) => {
      const on = activePanel === item.id;
      const tip = item.hub ? `Toggle ${item.label} (Hub View)` : `Toggle ${item.label}`;
      return h_flex()
        .id(`status-panel-${item.id}`)
        .h(ROW.sm)
        .px(SPACE.sm)
        .gap(SPACE.xs)
        .flex_none()
        .items_center()
        .rounded(RADIUS.md)
        .cursor_pointer()
        .map(text("meta"))
        .accessibility_label(tip)
        .tooltip(tip)
        .text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.selected).font_medium())
        .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", stop)
        .on_click(() => runAll(statusPanelToggleCommands(layout(), item.id)))
        .child(div().child(item.label))
        .when(item.hub, (el) =>
          el.child(div().size(DOT.sm).rounded_full().flex_none().bg(on ? t.accent : t.dim)),
        );
    };

    const attentionTip =
      attention.total > 0
        ? "Focus next waiting agent (blocked before done)"
        : "No agents waiting for attention";
    const hasAttention = attention.total + attention.working > 0;
    // An open panel brings its own switcher bar; repeating it here duplicates the control.
    const showPanelToggles = activePanel === null && panelItems.length > 0;

    return h_flex()
      .id("hw-status")
      .w_full()
      .h(ROW.lg)
      .px(SPACE.md)
      .gap(SPACE.md)
      .items_center()
      .bg(t.chrome)
      .border_t_1()
      .border_color(t.border)
      .map(text("meta"))
      .text_color(t.muted)
      // Left: machine indicator, active space, git branch
      .child(
        h_flex()
          .id("status-context")
          .flex_1()
          .min_w(0)
          .gap(SPACE.md)
          .items_center()
          .child(
            h_flex()
              .id("status-machine")
              .h(ROW.sm)
              .px(machineColor ? SPACE.sm : SPACE.xxs)
              .gap(SPACE.xs)
              .flex_none()
              .items_center()
              .rounded(RADIUS.md)
              .when(Boolean(machineColor), (el) => el.bg(alphaHex(machineColor, "22")))
              .text_color(machineColor ?? (ctx.isRemote ? t.accent : t.muted))
              .when(Boolean(machineColor), (el) =>
                el.child(div().size(DOT.sm).rounded_full().flex_none().bg(machineColor)),
              )
              .child(svg(machineIcon).size(ICON.sm).flex_none())
              .child(div().font_medium().child(ctx.machineLabel)),
          )
          .when(Boolean(ctx.spaceName), (el) =>
            el.child(
              div()
                .id("status-space")
                .min_w(0)
                .truncate()
                .text_color(t.foreground)
                .child(ctx.spaceName),
            ),
          )
          .when(Boolean(ctx.branch), (el) =>
            el.child(
              h_flex()
                .id("status-branch")
                .min_w(0)
                .gap(SPACE.xs)
                .items_center()
                .text_color(t.muted)
                .child(svg("mods/workspace-chrome/git-branch.svg").size(ICON.sm).flex_none())
                .child(div().min_w(0).truncate().child(ctx.branch)),
            ),
          ),
      )
      // Middle/Right: conditional Restore + quota chip + Forge badge + attention badges
      .when(restorableCount > 0, (el) =>
        el.child(
          h_flex()
            .id("status-sessions-restore")
            .h(ROW.sm)
            .px(SPACE.sm)
            .gap(SPACE.xs)
            .flex_none()
            .items_center()
            .rounded(RADIUS.md)
            .cursor_pointer()
            .bg(alphaHex(t.working, "26"))
            .text_color(t.working)
            .map(text("caption"))
            .font_medium()
            .tooltip("Restore earlier agent sessions")
            .on_mouse_down("left", stop)
            .on_click(() => run("hw-sessions.open"))
            .child(`Restore ${restorableCount}`),
        ),
      )
      .when(Boolean(quotaChip), (el) => {
        const qColor =
          quotaChip.severity === "critical"
            ? t.blocked
            : quotaChip.severity === "warning"
              ? t.working
              : quotaChip.stale
                ? t.dim
                : t.muted;
        return el.child(
          h_flex()
            .id("status-quota")
            .h(ROW.sm)
            .px(SPACE.sm)
            .flex_none()
            .items_center()
            .rounded(RADIUS.md)
            .cursor_pointer()
            .bg(quotaChip.severity === "ok" ? t.hover : alphaHex(qColor, "26"))
            .text_color(qColor)
            .map(text("caption"))
            .font_medium()
            .when(!quotaChip.placeholder, (chip) => chip.font_family(FONT.mono))
            .tooltip("Open agent quotas & budgets")
            .on_mouse_down("left", stop)
            .on_click(() => run("hw-quota.toggle"))
            .child(quotaChip.text),
        );
      })
      .when(forgeUnread > 0, (el) =>
        el.child(
          h_flex()
            .id("status-forge-unread")
            .h(ROW.sm)
            .px(SPACE.sm)
            .gap(SPACE.xs)
            .flex_none()
            .items_center()
            .rounded(RADIUS.md)
            .cursor_pointer()
            .bg(alphaHex(t.accent, "26"))
            .text_color(t.accent)
            .map(text("caption"))
            .font_medium()
            .tooltip("Open unread Forge notifications")
            .on_mouse_down("left", stop)
            .on_click(() => run("hw-forge.open-inbox"))
            .child(svg("mods/workspace-chrome/git-compare.svg").size(ICON.sm).flex_none())
            .child(div().child(String(forgeUnread))),
        ),
      )
      .when(hasAttention, (el) =>
        el.child(
          h_flex()
            .id("status-attention")
            .h(ROW.sm)
            .px(SPACE.xs)
            .gap(SPACE.xs)
            .flex_none()
            .items_center()
            .rounded(RADIUS.md)
            .cursor_pointer()
            .accessibility_label(attentionTip)
            .tooltip(attentionTip)
            .hover((s) => s.bg(t.hover))
            .on_mouse_down("left", stop)
            .on_click(() => this.focusNextAttention())
            .when(attention.blocked > 0, (group) =>
              group.child(
                this.renderBadge("status-blocked", attention.blocked, t.blocked, "blocked"),
              ),
            )
            .when(attention.done > 0, (group) =>
              group.child(this.renderBadge("status-done", attention.done, t.done, "done")),
            )
            .when(attention.working > 0, (group) =>
              group.child(
                this.renderBadge("status-working", attention.working, t.working, "working"),
              ),
            ),
        ),
      )
      // Right: panel toggles, only while the side panel is closed
      .when(showPanelToggles, (el) =>
        el.child(div().w(1).h(ICON.sm).flex_none().bg(t.border)).child(
          h_flex()
            .id("status-panels")
            .gap(SPACE.xxs)
            .flex_none()
            .items_center()
            .children(panelItems.map(panelToggle)),
        ),
      );
  }
}
