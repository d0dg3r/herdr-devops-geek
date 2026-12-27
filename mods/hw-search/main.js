import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import {
  checking,
  exec,
  focused,
  layout,
  nextCommand,
  panes,
  run,
  spaces,
  theme,
  window as hostWindow,
} from "herdr";
import {
  DEFAULT_MAX_MATCHES,
  buildSearchCommand,
  createGenerationTracker,
  isMissingBinaryError,
  parseGitGrepOutput,
  parseRgJsonOutput,
  resolveSearchTarget,
  toggleSearchCommands,
} from "./model.js";
import { ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const DEBOUNCE_MS = 180;
const COPY_FEEDBACK_MS = 1400;

export default class ProjectSearch extends View {
  init(_props, cx) {
    this.alive = true;
    this.query = InputState.new({ placeholder: "Search project…" });
    this.caseSensitive = false;
    this.regex = false;
    this.running = false;
    this.error = null;
    this.toolUsed = null;
    this.lastQuery = "";
    this.targetKey = "";
    this.result = { groups: [], total: 0, truncated: false };
    this.foldedFiles = new Set();
    this.expandedLoc = null;
    this.copiedLoc = null;

    this.searchGen = createGenerationTracker();
    this.debounceGen = createGenerationTracker();
    this.copyGen = createGenerationTracker();

    this.query.on("change", (_e, cx) => this.scheduleSearch(cx));
    this.query.on("submit", (_e, cx) => this.runSearch(cx));

    if (checking()) return;
    this.listenCommands(cx);
  }

  close() {
    this.alive = false;
    this.searchGen.next();
    this.debounceGen.next();
    this.copyGen.next();
    this.query?.release?.();
  }

  currentTarget() {
    return resolveSearchTarget({
      focused: focused(),
      panes: panes(),
      spaces: spaces(),
    });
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
        if (cmd === "toggle") {
          const action = toggleSearchCommands(layout());
          for (const c of action.commands) run(c.name, c.args);
          if (action.focus) this.query.focus();
          cx.notify();
        } else if (cmd === "focus") {
          this.query.focus();
          cx.notify();
        }
      }
    });
  }

  scheduleSearch(cx) {
    if (checking() || !this.alive) return;
    const text = this.query.value();
    const dGen = this.debounceGen.next();
    if (!text) {
      this.searchGen.next();
      this.running = false;
      this.error = null;
      this.toolUsed = null;
      this.lastQuery = "";
      this.result = { groups: [], total: 0, truncated: false };
      this.expandedLoc = null;
      cx.notify();
      return;
    }

    cx.timer.after(DEBOUNCE_MS, (cx) => {
      if (!this.alive || !this.debounceGen.isCurrent(dGen)) return;
      if (hostWindow()?.visible === false) return;
      this.runSearch(cx);
    });
  }

  runSearch(cx) {
    if (checking() || !this.alive) return;
    const q = this.query.value();
    const gen = this.searchGen.next();
    this.error = null;

    if (!q) {
      this.running = false;
      this.lastQuery = "";
      this.result = { groups: [], total: 0, truncated: false };
      cx.notify();
      return;
    }

    const target = this.currentTarget();
    this.targetKey = `${target.on ?? "local"}::${target.cwd ?? ""}`;
    if (!target.cwd) {
      this.running = false;
      this.toolUsed = null;
      this.result = { groups: [], total: 0, truncated: false };
      this.error = "No active folder to search.";
      cx.notify();
      return;
    }

    const opts = {
      query: q,
      caseSensitive: this.caseSensitive,
      regex: this.regex,
    };

    this.running = true;
    this.lastQuery = q;
    cx.notify();

    cx.spawn(async (cx) => {
      const outcome = await this.executeWithFallback(opts, target);
      if (!this.alive || !this.searchGen.isCurrent(gen)) return;
      this.running = false;
      this.toolUsed = outcome.tool;
      this.error = outcome.error;
      this.result = outcome.result;
      this.expandedLoc = null;
      cx.notify();
    });
  }

  async executeWithFallback(opts, target) {
    const execOpts = target.on ? { cwd: target.cwd, on: target.on } : { cwd: target.cwd };
    const mapOutcome = (tool, res, parse) => {
      if (res.code === 0) {
        return { tool, error: null, result: parse(res.stdout, DEFAULT_MAX_MATCHES) };
      }
      if (res.code === 1) {
        return { tool, error: null, result: { groups: [], total: 0, truncated: false } };
      }
      const msg = String(res.stderr ?? "").trim().split("\n")[0] || `${tool} exited with ${res.code}`;
      return { tool, error: msg, result: { groups: [], total: 0, truncated: false } };
    };

    const rgCmd = buildSearchCommand({ ...opts, tool: "rg" });
    try {
      const rgRes = await exec(rgCmd.command, rgCmd.args, execOpts);
      if (!isMissingBinaryError(rgRes)) {
        return mapOutcome("rg", rgRes, parseRgJsonOutput);
      }
    } catch (err) {
      if (!isMissingBinaryError(err)) {
        return {
          tool: "rg",
          error: String(err?.message ?? err),
          result: { groups: [], total: 0, truncated: false },
        };
      }
    }

    const gitCmd = buildSearchCommand({ ...opts, tool: "git-grep" });
    try {
      const ggRes = await exec(gitCmd.command, gitCmd.args, execOpts);
      return mapOutcome("git grep", ggRes, parseGitGrepOutput);
    } catch (err) {
      return {
        tool: "git grep",
        error: String(err?.message ?? err),
        result: { groups: [], total: 0, truncated: false },
      };
    }
  }

  toggleFlag(flag, cx) {
    this[flag] = !this[flag];
    this.runSearch(cx);
  }

  toggleFile(file, cx) {
    if (this.foldedFiles.has(file)) this.foldedFiles.delete(file);
    else this.foldedFiles.add(file);
    cx.notify();
  }

  activateMatch(match, cx) {
    cx.write_to_clipboard(match.loc);
    this.copiedLoc = match.loc;
    this.expandedLoc = this.expandedLoc === match.loc ? null : match.loc;
    const cGen = this.copyGen.next();
    cx.timer.after(COPY_FEEDBACK_MS, (cx) => {
      if (!this.alive || !this.copyGen.isCurrent(cGen)) return;
      if (this.copiedLoc === match.loc) {
        this.copiedLoc = null;
        cx.notify();
      }
    });
    cx.notify();
  }

  renderToggle(id, label, active, tip, t, onClick) {
    return div()
      .id(id)
      .h(ROW.sm)
      .min_w(ROW.sm)
      .px(SPACE.sm)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(RADIUS.md)
      .cursor_pointer()
      .map(text("body"))
      .font_medium()
      .border_1()
      .border_color(active ? t.accent : t.border)
      .bg(active ? t.accent : t.chrome)
      .text_color(active ? t.accent_foreground : t.muted)
      .when(!active, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .accessibility_label(tip)
      .tooltip(tip)
      .on_click(onClick)
      .child(label);
  }

  render() {
    const t = theme();
    const target = this.currentTarget();
    const currentKey = `${target.on ?? "local"}::${target.cwd ?? ""}`;
    const targetChanged = Boolean(this.lastQuery && this.targetKey && this.targetKey !== currentKey);

    const statusParts = [];
    if (target.label) statusParts.push(target.label);
    if (this.toolUsed) statusParts.push(this.toolUsed);
    if (this.running) statusParts.push("Searching…");
    else if (this.lastQuery && !this.error) {
      const fileCount = this.result.groups.length;
      const capSuffix = this.result.truncated ? " (capped)" : "";
      statusParts.push(`${this.result.total} matches in ${fileCount} files${capSuffix}`);
    }

    const groupRows = this.result.groups.map((group) => {
      const folded = this.foldedFiles.has(group.file);
      return v_flex()
        .id(`search-group-${group.file}`)
        .w_full()
        .gap(SPACE.xxs)
        .child(
          h_flex()
            .id(`search-file-${group.file}`)
            .w_full()
            .h(ROW.sm)
            .px(SPACE.md)
            .gap(SPACE.sm)
            .items_center()
            .cursor_pointer()
            .bg(t.chrome)
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.toggleFile(group.file, cx))
            .child(
              svg(
                folded
                  ? "mods/workspace-chrome/chevron-right.svg"
                  : "mods/workspace-chrome/chevron-down.svg",
              )
                .size(ICON.sm)
                .flex_none()
                .text_color(t.muted),
            )
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .map(text("meta"))
                .font_medium()
                .text_color(t.foreground)
                .child(group.file),
            )
            .child(
              div()
                .flex_none()
                .px(SPACE.sm)
                .py(SPACE.xxs)
                .rounded(RADIUS.sm)
                .bg(t.selected)
                .map(text("caption"))
                .text_color(t.muted)
                .child(String(group.matches.length)),
            ),
        )
        .when(!folded, (el) =>
          el.children(
            group.matches.map((match) => {
              const expanded = this.expandedLoc === match.loc;
              const copied = this.copiedLoc === match.loc;
              return v_flex()
                .id(`search-hit-${match.loc}-${match.column}`)
                .w_full()
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .when(expanded, (row) => row.bg(t.selected))
                .on_click((_e, cx) => this.activateMatch(match, cx))
                .child(
                  h_flex()
                    .w_full()
                    .px(SPACE.lg)
                    .py(SPACE.xs)
                    .gap(SPACE.md)
                    .items_center()
                    .child(
                      div()
                        .w(34)
                        .flex_none()
                        .map(text("meta"))
                        .text_color(t.muted)
                        .child(String(match.line)),
                    )
                    .child(
                      div()
                        .flex_1()
                        .min_w(0)
                        .truncate()
                        .map(text("body"))
                        .text_color(t.foreground)
                        .child(match.text.trim() || "(empty line)"),
                    )
                    .when(copied, (row) =>
                      row.child(
                        div()
                          .flex_none()
                          .px(SPACE.sm)
                          .py(SPACE.xxs)
                          .rounded(RADIUS.sm)
                          .bg(t.done)
                          .map(text("caption"))
                          .font_medium()
                          .text_color(t.accent_foreground)
                          .child("Copied"),
                      ),
                    ),
                )
                .when(expanded, (row) =>
                  row.child(
                    v_flex()
                      .w_full()
                      .px(SPACE.lg)
                      .pb(SPACE.sm)
                      .gap(SPACE.xxs)
                      .child(
                        div()
                          .map(text("meta"))
                          .text_color(t.muted)
                          .child(`${match.loc}:${match.column}`),
                      )
                      .child(
                        div()
                          .w_full()
                          .p(SPACE.sm)
                          .rounded(RADIUS.sm)
                          .bg(t.background)
                          .border_1()
                          .border_color(t.border)
                          .map(text("body"))
                          .text_color(t.foreground)
                          .child(match.text),
                      ),
                  ),
                );
            }),
          ),
        );
    });

    return v_flex()
      .id("hw-search")
      .size_full()
      .min_h(0)
      .bg(t.background)
      .text_color(t.foreground)
      .child(
        v_flex()
          .w_full()
          .p(SPACE.md)
          .gap(SPACE.sm)
          .flex_none()
          .bg(t.chrome)
          .border_b_1()
          .border_color(t.border)
          .child(
            h_flex()
              .w_full()
              .gap(SPACE.xs)
              .items_center()
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .h(ROW.md)
                  .px(SPACE.md)
                  .flex()
                  .items_center()
                  .rounded(RADIUS.md)
                  .bg(t.background)
                  .border_1()
                  .border_color(t.input)
                  .child(Input.new(this.query).w_full().map(text("body"))),
              )
              .child(
                this.renderToggle(
                  "search-toggle-case",
                  "Aa",
                  this.caseSensitive,
                  "Match case",
                  t,
                  (_e, cx) => this.toggleFlag("caseSensitive", cx),
                ),
              )
              .child(
                this.renderToggle(
                  "search-toggle-regex",
                  ".*",
                  this.regex,
                  "Use regular expression",
                  t,
                  (_e, cx) => this.toggleFlag("regex", cx),
                ),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .gap(SPACE.sm)
              .items_center()
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .map(text("meta"))
                  .text_color(this.error ? t.blocked : t.muted)
                  .child(this.error || statusParts.join(" · ") || "Type to search files"),
              )
              .when(targetChanged, (el) =>
                el.child(
                  div()
                    .id("search-refresh-target")
                    .px(SPACE.sm)
                    .py(SPACE.xxs)
                    .rounded(RADIUS.sm)
                    .cursor_pointer()
                    .bg(t.hover)
                    .map(text("body"))
                    .text_color(t.foreground)
                    .on_click((_e, cx) => this.runSearch(cx))
                    .child("Rerun"),
                ),
              ),
          ),
      )
      .child(
        v_flex()
          .id("hw-search-results")
          .flex_1()
          .min_h(0)
          .w_full()
          .overflow_y_scrollbar()
          .when(this.result.groups.length > 0, (el) => el.children(groupRows))
          .when(this.result.groups.length === 0 && !this.running && !this.error, (el) =>
            el.child(
              div()
                .w_full()
                .p(SPACE.xl)
                .map(text("meta"))
                .text_color(t.muted)
                .child(
                  this.lastQuery
                    ? `No matches for "${this.lastQuery}".`
                    : target.cwd
                      ? `Search in ${target.label ?? target.cwd}`
                      : "Focus a space or pane to search.",
                ),
            ),
          ),
      );
  }
}
