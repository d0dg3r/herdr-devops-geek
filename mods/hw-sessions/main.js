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
  needsSave,
  parseSessionIndex,
  recordLiveSessions,
} from "./model.js";
import { RADIUS, SPACE, text } from "./style.js";

const SYNC_MS = 15 * 1000;
const DISMISS = "dismiss:";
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
      cx.timer.every(SYNC_MS, (timerCx) => {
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
    const next = recordLiveSessions(this.index, {
      agents: agents(),
      terminals: terminals(),
      spaces: spaces(),
    });
    if (needsSave(this.index, next)) this.dirty = true;
    this.index = next;
    if (this.dirty) cx.spawn(() => this.saveIndex());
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
        } else if (cmd.startsWith(DISMISS)) {
          this.index = dismissSession(this.index, cmd.slice(DISMISS.length));
          this.dirty = true;
          await this.saveIndex();
          this.publishRestorableCount();
        }
      }
    });
  }

  /** Nur die versteckte Kopie schreibt die Datei, sonst überschriebe sie das Verwerfen wieder. */
  restoreOne(session, { fresh = false } = {}) {
    if (checking()) return;
    const cmd = buildRestoreCommand(session, { fresh });
    if (cmd) run(cmd.name, cmd.args);
    this.dismissOne(session);
  }

  dismissOne(session) {
    if (checking()) return;
    this.index = dismissSession(this.index, session.id);
    run(`hw-sessions.${DISMISS}${session.id}`);
  }

  render() {
    if (this.headless) return div();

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
      .p(SPACE.xl)
      .gap(SPACE.lg)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().map(text("heading")).font_semibold().child("Restore sessions"))
          .when(restorable.length > 0, (el) =>
            el.child(
              div()
                .id("hw-sessions-resume-all")
                .px(SPACE.md)
                .py(SPACE.xs)
                .rounded(RADIUS.md)
                .bg(t.solid)
                .text_color(t.solid_foreground)
                .map(text("body"))
                .font_medium()
                .cursor_pointer()
                .on_click((_e, evCx) => {
                  for (const s of restorable) this.restoreOne(s);
                  evCx.notify();
                })
                .child("Start all"),
            ),
          )
          .child(
            div()
              .id("hw-sessions-close")
              .ml(SPACE.sm)
              .px(SPACE.md)
              .py(SPACE.xs)
              .rounded(RADIUS.md)
              .map(text("caption"))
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
            .p(SPACE.md)
            .rounded(RADIUS.md)
            .bg(t.hover)
            .map(text("meta"))
            .text_color(t.muted)
            .child("Linux remotes: `loginctl enable-linger` keeps sessions alive after logout."),
        ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .gap(SPACE.sm)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(restorable.length === 0, (el) =>
            el.child(
              div()
                .p(SPACE.lg)
                .map(text("meta"))
                .text_color(t.dim)
                .child("No interrupted sessions to restore."),
            ),
          )
          .children(
            restorable.map((s) =>
              v_flex()
                .id(`hw-session-${s.id}`)
                .p(SPACE.lg)
                .gap(SPACE.xs)
                .rounded(RADIUS.lg)
                .bg(t.surface ?? t.background)
                .border_1()
                .border_color(t.border)
                .child(
                  h_flex()
                    .gap(SPACE.sm)
                    .items_center()
                    .child(div().flex_1().font_semibold().map(text("title")).truncate().child(s.title))
                    .child(
                      div()
                        .px(SPACE.sm)
                        .rounded(RADIUS.sm)
                        .bg(t.hover)
                        .map(text("caption"))
                        .text_color(t.accent)
                        .child(s.machine ?? "local"),
                    )
                    .child(div().map(text("meta")).text_color(t.muted).child(s.agent)),
                )
                .when(Boolean(s.cwd), (el) =>
                  el.child(div().map(text("meta")).text_color(t.muted).truncate().child(s.cwd)),
                )
                .child(
                  h_flex()
                    .gap(SPACE.sm)
                    .pt(SPACE.xxs)
                    .map(text("body"))
                    .child(
                      div()
                        .id(`hw-session-res-${s.id}`)
                        .px(SPACE.md)
                        .py(SPACE.xxs)
                        .rounded(RADIUS.md)
                        .bg(t.selected)
                        .cursor_pointer()
                        .on_click((_e, evCx) => {
                          this.restoreOne(s);
                          evCx.notify();
                        })
                        .child(s.resumeConfidence === "exact" ? "Resume" : "Continue last"),
                    )
                    .child(
                      div()
                        .id(`hw-session-fresh-${s.id}`)
                        .px(SPACE.md)
                        .py(SPACE.xxs)
                        .rounded(RADIUS.md)
                        .bg(t.hover)
                        .cursor_pointer()
                        .on_click((_e, evCx) => {
                          this.restoreOne(s, { fresh: true });
                          evCx.notify();
                        })
                        .child("Start fresh"),
                    )
                    .child(
                      div()
                        .id(`hw-session-dis-${s.id}`)
                        .px(SPACE.md)
                        .py(SPACE.xxs)
                        .rounded(RADIUS.md)
                        .text_color(t.muted)
                        .cursor_pointer()
                        .hover((st) => st.bg(t.hover).text_color(t.foreground))
                        .on_click((_e, evCx) => {
                          this.dismissOne(s);
                          evCx.notify();
                        })
                        .child("Discard"),
                    ),
                ),
            ),
          ),
      );
  }
}
