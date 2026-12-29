import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, layout, nextCommand, run, shared, setShared, theme } from "herdr";
import {
  PANEL_IDS,
  cleanupWorkspacePanels,
  getActivePanel,
  hasPanelChild,
  mergeWorkspacePanels,
  panelToggleCommands,
  parseTogglePanelCommand,
  resolvePanelItems,
  waitingPrompts,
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
    this.claimPanels();
    this.listenCommands(cx);
  }

  // Läuft bei jedem Render erneut: beim Hot-Reload kann die alte Instanz erst nach dem
  // Start der neuen aufräumen und die Shipped-Namen wieder eintragen.
  claimPanels() {
    if (!this.alive || checking()) return;
    const merged = mergeWorkspacePanels(shared("workspace.panels"), PANEL_IDS);
    if (!merged.changed) return;
    this.addedPanels = [...new Set([...this.addedPanels, ...merged.added])];
    setShared("workspace.panels", merged.next);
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
    this.claimPanels();
    const t = theme();
    const tree = layout();
    const active = getActivePanel(tree);
    const items = resolvePanelItems(tree).filter((item) => item.available);
    const waiting = waitingPrompts(shared("hw.queue"));
    const stop = (_e, cx) => cx.stop_propagation();

    const tab = (item) => {
      const on = active === item.id;
      const queued = item.id === "prompt-queue" ? waiting : 0;
      const name = item.hub ? `${item.label} (Hub View)` : queued ? `${item.label} (${queued} waiting)` : item.label;
      const tip = on ? `Close ${item.label}` : name;
      return h_flex()
        .id(`panel-bar-${item.id}`)
        .relative()
        .size(ROW.md)
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(RADIUS.md)
        .cursor_pointer()
        .accessibility_label(tip)
        .tooltip(tip)
        .text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", stop)
        .on_click(() => runAll(panelToggleCommands(item.id, active)))
        .child(svg(item.icon).size(ICON.md).flex_none())
        .when(item.hub || queued > 0, (el) =>
          el.child(
            div()
              .absolute()
              .top(SPACE.xs)
              .right(SPACE.xs)
              .size(DOT.sm)
              .rounded_full()
              .bg(on || queued > 0 ? t.accent : t.dim),
          ),
        );
    };

    // Der Name steht links neben der Gruppe statt im Knopf: so behält jedes Icon seinen Platz.
    const current = items.find((item) => item.id === active);

    // Unten ausgerichtet wie die Tabs von `sheet-tabs` daneben, rechts bündig mit dem Sheet.
    return h_flex()
      .id("hw-panel-bar")
      .size_full()
      .pr(SPACE.md)
      .pb(SPACE.xs)
      .gap(SPACE.xxs)
      .items_end()
      .justify_end()
      .when(Boolean(current), (el) =>
        el.child(
          h_flex()
            .id("panel-bar-name")
            .h(ROW.md)
            .mr(SPACE.xs)
            .min_w(0)
            .items_center()
            .map(text("meta"))
            .font_medium()
            .text_color(t.foreground)
            .child(div().min_w(0).truncate().child(current.label)),
        ),
      )
      .children(items.map(tab));
  }
}
