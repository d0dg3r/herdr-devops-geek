import { View, div, svg } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  checking,
  exec,
  focused,
  panes,
  run,
  setShared,
  spaces,
  theme,
  watchFolder,
  window,
} from "herdr";
import {
  VIEWER_OPEN_KEY,
  buildListDirCommand,
  filterEntries,
  openInViewerPayload,
  parentDirectory,
  parseListDirOutput,
  resolveBrowseTarget,
} from "./model.js";
import { ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const DIR_CACHE_TTL_MS = 60 * 1000;
const DIR_CACHE_MAX = 64;

function fileIconPath(entry) {
  if (entry.kind === "dir") return "mods/files/folder.svg";
  switch (entry.fileKind) {
    case "image":
      return "mods/workspace-chrome/layers.svg";
    case "pdf":
      return "mods/workspace-chrome/file-text.svg";
    case "markdown":
      return "mods/workspace-chrome/file-text.svg";
    default:
      return "mods/files/file.svg";
  }
}

export default class HwFiles extends View {
  init(_props, cx) {
    this.alive = true;
    this.currentDir = null;
    this.currentMachine = null;
    this.entries = [];
    this.truncated = false;
    this.error = null;
    this.loading = false;
    this.filterText = "";
    this.lastClickPath = null;
    this.lastClickAt = 0;
    this.watchHandle = null;
    this.loadGen = 0;
    this.dirCache = new Map();
    this.lastRootKey = null;
    this.scroll = ScrollHandle.new();

    this.filterInput = InputState.new({
      value: "",
      placeholder: "Filter files…",
    });
    this.filterInput.on("change", (_e, innerCx) => {
      this.filterText = this.filterInput.value();
      innerCx.notify();
    });

    if (checking()) return;
    this.syncTarget(cx);
  }

  close() {
    this.alive = false;
    this.cancelWatch();
  }

  cancelWatch() {
    if (this.watchHandle && typeof this.watchHandle.cancel === "function") {
      try {
        this.watchHandle.cancel();
      } catch {}
    }
    this.watchHandle = null;
  }

  startWatch(dir, cx) {
    this.cancelWatch();
    if (checking() || !this.alive || this.currentMachine || !dir) return;
    let watch;
    try {
      watch = watchFolder(dir);
    } catch {
      return;
    }
    this.watchHandle = watch;
    cx.spawn(async (innerCx) => {
      while (this.alive && this.watchHandle === watch) {
        try {
          const changed = await watch;
          if (!this.alive || this.watchHandle !== watch) return;
          if (Array.isArray(changed) && changed.length === 0) return;
          if (window()?.visible === false) continue;
          this.loadDir(dir, null, innerCx, { rewatch: false });
          return;
        } catch {
          return;
        }
      }
    });
  }

  syncTarget(cx) {
    if (checking() || !this.alive) return;
    const target = resolveBrowseTarget({
      spaces: spaces(),
      panes: panes(),
      focused: focused(),
    });
    if (!target) return;
    if (target.cwd === this.currentDir && target.machine === this.currentMachine) return;
    this.loadDir(target.cwd, target.machine, cx);
  }

  loadDir(dir, machine, cx, { rewatch = true, force = false, notifyOnCacheHit = true } = {}) {
    if (checking() || !this.alive || !dir) return;
    const normMachine = machine ?? null;
    const key = `${normMachine ?? "local"}::${dir}`;
    this.currentDir = dir;
    this.currentMachine = normMachine;
    this.error = null;
    const cached = this.dirCache.get(key);
    if (cached) {
      this.entries = cached.entries;
      this.truncated = cached.truncated;
      this.loading = false;
      if (!force && Date.now() - cached.at < DIR_CACHE_TTL_MS) {
        if (rewatch && !normMachine) this.startWatch(dir, cx);
        if (notifyOnCacheHit) cx.notify();
        return;
      }
    } else {
      this.loading = true;
    }
    const gen = ++this.loadGen;
    const { command, args } = buildListDirCommand(dir);

    // Render asks for the folder too, and starting a process inside it stalls the app.
    cx.timer.after(0, (timerCx) => timerCx.spawn(async (innerCx) => {
      if (!this.alive || gen !== this.loadGen) return;
      try {
        const res = await exec(command, args, {
          on: normMachine ?? undefined,
          timeout: 15000,
        });
        if (!this.alive || gen !== this.loadGen) return;
        this.loading = false;
        if (res.code !== 0) {
          if (!cached) this.entries = [];
          this.error = "Could not load folder.";
        } else {
          const parsed = parseListDirOutput(res.stdout);
          this.entries = parsed.entries;
          this.truncated = parsed.truncated;
          if (this.dirCache.size >= DIR_CACHE_MAX) {
            const oldestKey = this.dirCache.keys().next().value;
            if (oldestKey !== undefined) this.dirCache.delete(oldestKey);
          }
          this.dirCache.set(key, {
            at: Date.now(),
            entries: parsed.entries,
            truncated: parsed.truncated,
          });
        }
        if (rewatch && !this.currentMachine) {
          this.startWatch(dir, innerCx);
        }
        innerCx.notify();
      } catch {
        if (!this.alive || gen !== this.loadGen) return;
        this.loading = false;
        if (!cached) this.entries = [];
        this.error = "Could not connect to the machine.";
        innerCx.notify();
      }
    }));
  }

  openEntry(entry, cx) {
    if (checking()) return;
    if (entry.kind === "dir") {
      this.loadDir(entry.path, this.currentMachine, cx);
      return;
    }
    const now = Date.now();
    const isDouble = this.lastClickPath === entry.path && now - this.lastClickAt < 400;
    this.lastClickPath = entry.path;
    this.lastClickAt = now;

    setShared(
      VIEWER_OPEN_KEY,
      openInViewerPayload({
        path: entry.path,
        machine: this.currentMachine,
        keep: isDouble,
        nonce: now,
      }),
    );
    run("layout.select", { stack: "panel-body", child: "viewer" });
    run("layout.show", { id: "panel" });
  }

  render(cx) {
    const t = theme();
    if (!checking()) {
      const target = resolveBrowseTarget({
        spaces: spaces(),
        panes: panes(),
        focused: focused(),
      });
      if (target) {
        const rootKey = `${target.machine ?? "local"}::${target.cwd}`;
        if (rootKey !== this.lastRootKey) {
          this.lastRootKey = rootKey;
          this.filterText = "";
          this.loadDir(target.cwd, target.machine, cx, { notifyOnCacheHit: false });
        }
      }
    }

    const visible = filterEntries(this.entries, this.filterText);
    const parent = parentDirectory(this.currentDir);
    const stop = (_e, evCx) => evCx.stop_propagation();

    return v_flex()
      .id("hw-files")
      .size_full()
      .min_h(0)
      .bg(t.background)
      .map(text("body"))
      .text_color(t.foreground)
      // Header bar
      .child(
        h_flex()
          .h(ROW.xl)
          .px(SPACE.md)
          .gap(SPACE.xs)
          .flex_none()
          .items_center()
          .border_b_1()
          .border_color(t.border)
          .when(Boolean(parent), (el) =>
            el.child(
              div()
                .id("hw-files-up")
                .size(ROW.sm)
                .flex()
                .items_center()
                .justify_center()
                .rounded(RADIUS.md)
                .cursor_pointer()
                .text_color(t.muted)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .tooltip("Parent folder")
                .on_mouse_down("left", stop)
                .on_click((_e, evCx) => this.loadDir(parent, this.currentMachine, evCx))
                .child(svg("mods/workspace-chrome/chevron-left.svg").size(ICON.md)),
            ),
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .map(text("meta"))
              .text_color(t.muted)
              .child(this.currentDir || "No folder"),
          )
          .when(Boolean(this.currentMachine), (el) =>
            el.child(
              div()
                .flex_none()
                .px(SPACE.xs)
                .rounded(RADIUS.sm)
                .bg(t.hover)
                .map(text("caption"))
                .text_color(t.accent)
                .child(this.currentMachine),
            ),
          )
          .child(
            div()
              .id("hw-files-refresh")
              .size(ROW.sm)
              .flex()
              .items_center()
              .justify_center()
              .rounded(RADIUS.md)
              .cursor_pointer()
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip("Refresh")
              .on_mouse_down("left", stop)
              .on_click((_e, evCx) => {
                if (this.currentDir) {
                  this.loadDir(this.currentDir, this.currentMachine, evCx, { force: true });
                }
              })
              .child(svg("mods/hw-files/icons/rotate-cw.svg").size(ICON.md).flex_none()),
          ),
      )
      // Filter input
      .child(
        div()
          .px(SPACE.md)
          .py(SPACE.sm)
          .flex_none()
          .child(
            Input.new(this.filterInput)
              .h(ROW.md)
              .px(SPACE.md)
              .rounded(RADIUS.md)
              .border_1()
              .border_color(t.input)
              .bg(t.surface ?? t.chrome)
              .map(text("body"))
              .text_color(t.foreground),
          ),
      )
      .when(Boolean(this.error), (el) =>
        el.child(div().px(SPACE.lg).py(SPACE.sm).map(text("meta")).text_color(t.blocked).child(this.error)),
      )
      .when(this.loading && visible.length === 0, (el) =>
        el.child(div().px(SPACE.lg).py(SPACE.sm).map(text("meta")).text_color(t.dim).child("Loading…")),
      )
      // Entries list
      .child(
        v_flex()
          .id("hw-files-list")
          .flex_1()
          .min_h(0)
          .px(SPACE.sm)
          .pb(SPACE.sm)
          .gap(SPACE.xxs)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .children(
            visible.map((entry) =>
              h_flex()
                .id(`hw-file-${entry.path}`)
                .h(ROW.md)
                .px(SPACE.sm)
                .gap(SPACE.md)
                .rounded(RADIUS.md)
                .flex_none()
                .items_center()
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .tooltip(
                  entry.kind === "dir"
                    ? entry.path
                    : `${entry.path} · Click: preview · Double-click: pin`,
                )
                .on_mouse_down("left", stop)
                .on_click((_e, evCx) => this.openEntry(entry, evCx))
                .child(
                  svg(fileIconPath(entry))
                    .size(ICON.md)
                    .flex_none()
                    .text_color(entry.kind === "dir" ? t.accent : t.muted),
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_color(entry.kind === "dir" ? t.foreground : t.muted)
                    .child(entry.name),
                )
                .when(entry.kind === "file" && entry.fileKind === "image", (el) =>
                  el.child(div().map(text("caption")).text_color(t.muted).child("IMG")),
                )
                .when(entry.kind === "file" && entry.fileKind === "pdf", (el) =>
                  el.child(div().map(text("caption")).text_color(t.muted).child("PDF")),
                ),
            ),
          )
          .when(this.truncated, (el) =>
            el.child(
              div()
                .px(SPACE.sm)
                .py(SPACE.xs)
                .map(text("meta"))
                .text_color(t.muted)
                .child("List capped at 500 entries."),
            ),
          ),
      );
  }
}
