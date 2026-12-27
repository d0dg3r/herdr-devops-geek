import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, layout, nextCommand, run, shared, setShared, theme } from "herdr";
import {
  PANEL_IDS,
  cleanupWorkspacePanels,
  getActivePanel,
  hasPanelChild,
  mergeWorkspacePanels,
  panelCloseCommands,
  panelToggleCommands,
  parseTogglePanelCommand,
  resolvePanelItems,
} from "./model.js";
import { DOT, ICON, RADIUS, ROW, SPACE, text } from "./style.js";

function runAll(commands) {
  for (const cmd of commands) {
    run(cmd.name, cmd.args);
  }
}

export default class PanelBar extends View {
  init(_props, cx) {
    this.alive = true;
    this.addedPanels = [];
    if (checking()) return;
    const merged = mergeWorkspacePanels(shared("workspace.panels"), PANEL_IDS);
    this.addedPanels = merged.added;
    if (merged.changed) setShared("workspace.panels", merged.next);
    this.listenCommands(cx);
  }

  close() {
    this.alive = false;
    if (checking()) return;
    const cleaned = cleanupWorkspacePanels(shared("workspace.panels"), this.addedPanels);
    this.addedPanels = [];
    if (cleaned.changed) setShared("workspace.panels", cleaned.next);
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
        const panelId = parseTogglePanelCommand(cmd);
        if (!panelId) continue;
        const tree = layout();
        if (!hasPanelChild(tree, panelId)) continue;
        runAll(panelToggleCommands(panelId, getActivePanel(tree)));
        innerCx.notify();
      }
    });
  }

  render() {
    const t = theme();
    const tree = layout();
    const active = getActivePanel(tree);
    const items = resolvePanelItems(tree).filter((item) => item.available);
    const stop = (_e, cx) => cx.stop_propagation();

    const tab = (item) => {
      const on = active === item.id;
      const tip = item.hub ? `${item.label} (Hub View)` : item.label;
      return v_flex()
        .id(`panel-bar-${item.id}`)
        .relative()
        .h(ROW.xl)
        .px(SPACE.sm)
        .gap(SPACE.xxs)
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(RADIUS.md)
        .cursor_pointer()
        .map(text("caption"))
        .accessibility_label(tip)
        .tooltip(tip)
        .text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.selected).font_medium())
        .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", stop)
        .on_click(() => runAll(panelToggleCommands(item.id, active)))
        .child(svg(item.icon).size(ICON.lg).flex_none())
        .child(div().child(item.label))
        .when(item.hub, (el) =>
          el.child(
            div()
              .absolute()
              .top(SPACE.xs)
              .right(SPACE.xs)
              .size(DOT.sm)
              .rounded_full()
              .bg(on ? t.accent : t.dim),
          ),
        )
        .when(on, (el) =>
          el.child(
            div().absolute().left(SPACE.sm).right(SPACE.sm).bottom(0).h(2).rounded_full().bg(t.accent),
          ),
        );
    };

    return h_flex()
      .id("hw-panel-bar")
      .size_full()
      .h(ROW.xl)
      .px(SPACE.sm)
      .gap(SPACE.xxs)
      .items_center()
      .bg(t.chrome)
      .border_b_1()
      .border_color(t.border)
      .children(items.map(tab))
      .child(div().flex_1().min_w(SPACE.xs))
      .child(
        div()
          .id("panel-bar-close")
          .size(ROW.sm)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded(RADIUS.md)
          .cursor_pointer()
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .accessibility_label("Close side panel")
          .tooltip("Close side panel")
          .on_mouse_down("left", stop)
          .on_click(() => runAll(panelCloseCommands()))
          .child(svg("mods/pane/close.svg").size(ICON.md)),
      );
  }
}
