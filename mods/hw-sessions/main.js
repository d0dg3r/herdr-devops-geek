import * as fs from "fs/promises";
import { View, div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  agents,
  appHome,
  checking,
  closeOverlay,
  machines,
  nextCommand,
  openOverlay,
  props,
  run,
  setShared,
  shared,
  spaces,
  terminals,
  theme,
  window,
} from "herdr";
import {
  SESSIONS_INDEX_REL_PATH,
  SESSIONS_RESTORABLE_KEY,
  buildRestoreCommand,
  createEmptyIndex,
  dismissSession,
  findRestorableSessions,
  needsLinuxLingerHint,
  parseSessionIndex,
  recordLiveSessions,
} from "./model.js";

const INDEX_DIR = () => `${appHome()}/data/hw-sessions`;
const INDEX_PATH = () => `${appHome()}/${SESSIONS_INDEX_REL_PATH}`;

export default class HwSessions extends View {
  init(_props, cx) {
    const opts = props() ?? {};
    this.alive = true;
    this.headless = Boolean(opts.headless);
    this.overlayView = Boolean(opts.overlayView);
    this.index = createEmptyIndex();
    this.loaded = false;
    this.dirty = false;
    this.scroll = ScrollHandle.new();

    if (checking()) return;
    this.loadIndex(cx);
    if (this.headless) {
      this.listenCommands(cx);
      cx.timer.every(15000, (timerCx) => {
        if (!this.alive || checking() || window()?.visible === false) return;
        this.syncAndPersist(timerCx);
      });
    }
  }

  close() {
    this.alive = false;
  }

  loadIndex(cx) {
    if (checking() || !this.alive) return;
    cx.spawn(async (innerCx) => {
      try {
        const raw = await fs.readFile(INDEX_PATH(), "utf8");
        this.index = parseSessionIndex(JSON.parse(raw));
      } catch {
        this.index = createEmptyIndex();
      }
      if (!this.alive) return;
      this.loaded = true;
      this.publishRestorableCount();
      innerCx.notify();
    });
  }

  async saveIndex() {
    if (checking() || !this.dirty) return;
    try {
      await fs.mkdir(INDEX_DIR(), { recursive: true });
      await fs.writeFile(INDEX_PATH(), JSON.stringify(this.index, null, 2), "utf8");
      this.dirty = false;
    } catch {}
  }

  syncAndPersist(cx) {
    if (checking() || !this.alive || !this.loaded) return;
    const prevJson = JSON.stringify(this.index);
    this.index = recordLiveSessions(this.index, {
      agents: agents(),
      terminals: terminals(),
      spaces: spaces(),
    });
    if (JSON.stringify(this.index) !== prevJson) {
      this.dirty = true;
      cx.spawn(async () => {
        await this.saveIndex();
      });
    }
    this.publishRestorableCount();
  }

  publishRestorableCount() {
    if (checking() || !this.headless) return;
    const restorable = findRestorableSessions({
      index: this.index,
      liveAgents: agents(),
      liveTerminals: terminals(),
      machines: machines(),
    });
    if (shared(SESSIONS_RESTORABLE_KEY) !== restorable.length) {
      setShared(SESSIONS_RESTORABLE_KEY, restorable.length);
    }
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
        if (cmd === "open") {
          openOverlay({
            mod: "hw-sessions",
            kind: "dialog",
            width: 580,
            height: 460,
            props: { overlayView: true },
          });
          innerCx.notify();
        }
      }
    });
  }

  restoreOne(session, { fresh = false } = {}) {
    if (checking()) return;
    const cmd = buildRestoreCommand(session, { fresh });
    if (cmd) run(cmd.name, cmd.args);
    this.index = dismissSession(this.index, session.id);
    this.dirty = true;
    this.saveIndex().catch(() => {});
  }

  dismissOne(session) {
    if (checking()) return;
    this.index = dismissSession(this.index, session.id);
    this.dirty = true;
    this.saveIndex().catch(() => {});
  }

  render(cx) {
    if (this.headless) {
      if (this.loaded && !checking()) this.syncAndPersist(cx);
      return div();
    }

    const t = theme();
    const restorable = findRestorableSessions({
      index: this.index,
      liveAgents: agents(),
      liveTerminals: terminals(),
      machines: machines(),
    });
    const showLingerHint = needsLinuxLingerHint(restorable);

    return v_flex()
      .id("hw-sessions")
      .size_full()
      .min_h(0)
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(14.5).font_semibold().child("Sessions wiederaufnehmen"))
          .when(restorable.length > 0, (el) =>
            el.child(
              div()
                .id("hw-sessions-resume-all")
                .px(8)
                .py(3)
                .rounded(6)
                .bg(t.solid)
                .text_color(t.solid_foreground)
                .text_size(11.5)
                .font_medium()
                .cursor_pointer()
                .on_click((_e, evCx) => {
                  for (const s of restorable) this.restoreOne(s);
                  evCx.notify();
                })
                .child("Alle starten"),
            ),
          )
          .child(
            div()
              .id("hw-sessions-close")
              .ml(6)
              .px(8)
              .py(3)
              .rounded(6)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => {
                if (!checking() && props()?.overlay) closeOverlay(props().overlay);
              })
              .child("Esc"),
          ),
      )
      .when(showLingerHint, (el) =>
        el.child(
          div()
            .p(8)
            .rounded(6)
            .bg(t.hover)
            .text_size(11)
            .text_color(t.muted)
            .child("Hinweis für Linux-Remotes: `loginctl enable-linger` verhindert Abbrüche beim Logout."),
        ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .gap(6)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(restorable.length === 0, (el) =>
            el.child(
              div()
                .p(12)
                .text_size(12)
                .text_color(t.dim)
                .child("Keine abgebrochenen Sessions zum Wiederaufnehmen."),
            ),
          )
          .children(
            restorable.map((s) =>
              v_flex()
                .id(`hw-session-${s.id}`)
                .p(10)
                .gap(4)
                .rounded(8)
                .bg(t.surface ?? t.background)
                .border_1()
                .border_color(t.border)
                .child(
                  h_flex()
                    .gap(6)
                    .items_center()
                    .child(div().flex_1().font_semibold().text_size(12.5).truncate().child(s.title))
                    .child(
                      div()
                        .px(5)
                        .rounded(4)
                        .bg(t.hover)
                        .text_size(10)
                        .text_color(t.accent)
                        .child(s.machine ?? "local"),
                    )
                    .child(div().text_size(10.5).text_color(t.dim).child(s.agent)),
                )
                .when(Boolean(s.cwd), (el) =>
                  el.child(div().text_size(11).text_color(t.muted).truncate().child(s.cwd)),
                )
                .child(
                  h_flex()
                    .gap(6)
                    .pt(2)
                    .text_size(11)
                    .child(
                      div()
                        .id(`hw-session-res-${s.id}`)
                        .px(8)
                        .py(2)
                        .rounded(5)
                        .bg(t.selected)
                        .cursor_pointer()
                        .on_click((_e, evCx) => {
                          this.restoreOne(s);
                          evCx.notify();
                        })
                        .child(s.resumeConfidence === "exact" ? "Resume" : "Mit --continue"),
                    )
                    .child(
                      div()
                        .id(`hw-session-fresh-${s.id}`)
                        .px(8)
                        .py(2)
                        .rounded(5)
                        .bg(t.hover)
                        .cursor_pointer()
                        .on_click((_e, evCx) => {
                          this.restoreOne(s, { fresh: true });
                          evCx.notify();
                        })
                        .child("Frisch starten"),
                    )
                    .child(
                      div()
                        .id(`hw-session-dis-${s.id}`)
                        .px(8)
                        .py(2)
                        .rounded(5)
                        .text_color(t.muted)
                        .cursor_pointer()
                        .hover((st) => st.bg(t.hover).text_color(t.foreground))
                        .on_click((_e, evCx) => {
                          this.dismissOne(s);
                          evCx.notify();
                        })
                        .child("Verwerfen"),
                    ),
                ),
            ),
          ),
      );
  }
}
