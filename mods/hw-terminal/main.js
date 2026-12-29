// Right-click menu for terminals, and (headless) the window's side of middle-click paste: programs
// that take the mouse read the selection on their own machine, not on the one the person sits at.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, focused, keys, panes, props, run, terminals, theme, window } from "herdr";
import { answerCommand, keyHint, menuItems, pasteRequest, step } from "./model.js";
import { ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const OWN_ICONS = {
  copy: "mods/hw-terminal/icons/copy.svg",
  "clipboard-paste": "mods/hw-terminal/icons/clipboard-paste.svg",
  "text-select": "mods/hw-terminal/icons/text-select.svg",
};

export default class HwTerminal extends View {
  init(_props, cx) {
    this.alive = true;
    this.headless = Boolean(props()?.headless);
    this.lastRequest = null;
    this.at = 0;
    if (this.headless) return;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  close() {
    this.alive = false;
  }

  answerPaste(cx) {
    if (checking()) return;
    const request = pasteRequest({
      terminals: terminals(),
      focused: focused(),
      window: window(),
      last: this.lastRequest,
    });
    if (!request) return;
    this.lastRequest = request.path;
    cx.timer.after(0, (timerCx) =>
      timerCx.spawn(async () => {
        const { command, args } = answerCommand(request);
        try {
          await exec(command, args, { timeout: 5000 });
        } catch {
          // The program stops waiting on its own and reads its own machine instead.
        }
      }),
    );
  }

  choose(item) {
    if (checking() || !item) return;
    closeOverlay(props()?.overlay);
    // Copy, paste and find act on the focused terminal; the right-clicked one may be another.
    if (item.focus) run("pane.focus", { terminal: item.focus });
    run(item.command, item.args ?? {});
  }

  render(cx) {
    if (this.headless) {
      this.answerPaste(cx);
      return div();
    }
    const t = theme();
    const items = menuItems({ target: props()?.target, terminals: terminals(), panes: panes() });
    const bindings = keys();
    return v_flex()
      .id("hw-terminal-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(SPACE.xs)
      .bg(t.popover)
      .map(text("body"))
      .on_key_down((e, keyCx) => {
        if (e.key === "down") this.at = step(items, this.at, 1);
        else if (e.key === "up") this.at = step(items, this.at, -1);
        else if (e.key === "enter") this.choose(items[this.at]);
        else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        keyCx.stop_propagation();
        keyCx.notify();
      })
      .children(
        items.map((item, i) =>
          item
            ? h_flex()
                .id(`hw-terminal-item-${i}`)
                .h(ROW.md)
                .flex_none()
                .px(SPACE.md)
                .gap(SPACE.md)
                .rounded(RADIUS.md)
                .items_center()
                .cursor_pointer()
                .text_color(t.foreground)
                .when(i === this.at, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover))
                .on_click(() => this.choose(item))
                .child(
                  svg(OWN_ICONS[item.icon] ?? `mods/workspace-chrome/${item.icon}.svg`)
                    .size(ICON.md)
                    .flex_none()
                    .text_color(t.muted),
                )
                .child(div().flex_1().min_w(0).truncate().child(item.label))
                .child(div().flex_none().map(text("caption")).text_color(t.dim).child(keyHint(bindings, item)))
            : div().flex_none().h(1).mx(SPACE.md).my(SPACE.xs).bg(t.border),
        ),
      );
  }
}
