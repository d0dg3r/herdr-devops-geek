import { View, div, svg } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  home,
  nextCommand,
  openOverlay,
  props,
  readTextFile,
  setShared,
  shared,
  theme,
  window,
} from "herdr";
import {
  cursorIndividualUnreported,
  parseAgyUsageJson,
  parseClaudeStatuslineCache,
  parseDropInQuota,
  parseGrokUsageJson,
  parseOpenCodeStatsJson,
} from "./collectors.js";
import {
  OFFLINE_POLL_MS,
  ONLINE_POLL_MS,
  QUOTA_CONFIG_KEY,
  QUOTA_SUMMARY_KEY,
  classifyReadingState,
  formatMoney,
  formatWindowSummary,
  parseQuotaConfig,
  selectStatusBarChip,
  severityForWindow,
  toggleProviderOnline,
} from "./model.js";
import { FONT, ICON, RADIUS, SPACE, text } from "./style.js";

function mergeReadings(map, reading) {
  if (!reading || !reading.provider) return map;
  return { ...map, [reading.provider]: reading };
}

export default class HwQuota extends View {
  init(_props, cx) {
    const opts = props() ?? {};
    this.alive = true;
    this.headless = Boolean(opts.headless);
    this.overlayView = Boolean(opts.overlayView);
    this.readings = { cursor: cursorIndividualUnreported() };
    this.scroll = ScrollHandle.new();

    if (checking()) return;
    if (this.headless) {
      this.listenCommands(cx);
      this.pollOffline(cx);
      this.pollOnlineIfOptedIn(cx);
      cx.timer.every(OFFLINE_POLL_MS, (timerCx) => {
        if (!this.alive || checking() || window()?.visible === false) return;
        this.pollOffline(timerCx);
      });
      cx.timer.every(ONLINE_POLL_MS, (timerCx) => {
        if (!this.alive || checking() || window()?.visible === false) return;
        this.pollOnlineIfOptedIn(timerCx);
      });
    } else if (this.overlayView) {
      this.pollOffline(cx);
    }
  }

  close() {
    this.alive = false;
  }

  publishSummary() {
    if (checking()) return;
    const providers = Object.values(this.readings).map((r) => ({
      ...r,
      state: classifyReadingState(r),
    }));
    setShared(QUOTA_SUMMARY_KEY, {
      at: Date.now(),
      chip: selectStatusBarChip(providers),
      providers,
    });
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
        if (cmd === "toggle") {
          openOverlay({
            mod: "hw-quota",
            kind: "dialog",
            width: 560,
            height: 460,
            props: { overlayView: true },
          });
          innerCx.notify();
        }
      }
    });
  }

  pollOffline(cx) {
    if (checking() || !this.alive) return;
    const baseHome = home();
    cx.spawn(async (innerCx) => {
      // 1. Claude statusline cache (never reads .credentials.json!)
      try {
        const text = await readTextFile(`${baseHome}/.claude/statusline/.usage-cache.json`);
        if (text) {
          this.readings = mergeReadings(
            this.readings,
            parseClaudeStatuslineCache(JSON.parse(text)),
          );
        }
      } catch {}

      // 2. OpenCode local stats (usage-only)
      try {
        const res = await exec("opencode", ["stats", "--json"], { timeout: 12000 });
        if (res.code === 0 && res.stdout) {
          this.readings = mergeReadings(
            this.readings,
            parseOpenCodeStatsJson(JSON.parse(res.stdout)),
          );
        }
      } catch {}

      // 3. Optional local drop-in JSONs (~/.local/state/herdr-usage/quotas/*.json)
      try {
        const ls = await exec(
          "sh",
          ["-c", `ls -1 '${baseHome}/.local/state/herdr-usage/quotas'/*.json 2>/dev/null | head -n 32`],
          { timeout: 5000 },
        );
        if (ls.code === 0 && ls.stdout) {
          for (const file of ls.stdout.split(/\r?\n/).filter(Boolean)) {
            const raw = await readTextFile(file);
            if (!raw) continue;
            const parsed = parseDropInQuota(JSON.parse(raw));
            if (parsed) this.readings = mergeReadings(this.readings, parsed);
          }
        }
      } catch {}

      if (!this.alive || checking()) return;
      this.publishSummary();
      innerCx.notify();
    });
  }

  pollOnlineIfOptedIn(cx) {
    if (checking() || !this.alive) return;
    const cfg = parseQuotaConfig(shared(QUOTA_CONFIG_KEY));
    cx.spawn(async (innerCx) => {
      if (cfg.online.agy) {
        try {
          const res = await exec("agy", ["usage", "--json"], { timeout: 12000 });
          if (res.code === 0 && res.stdout) {
            this.readings = mergeReadings(this.readings, parseAgyUsageJson(JSON.parse(res.stdout)));
          }
        } catch {}
      }
      if (cfg.online.grok) {
        try {
          const res = await exec("grok", ["usage", "--json"], { timeout: 12000 });
          if (res.code === 0 && res.stdout) {
            this.readings = mergeReadings(this.readings, parseGrokUsageJson(JSON.parse(res.stdout)));
          }
        } catch {}
      }
      if (!this.alive || checking()) return;
      this.publishSummary();
      innerCx.notify();
    });
  }

  render(cx) {
    if (this.headless) return div();
    const t = theme();
    const summary = shared(QUOTA_SUMMARY_KEY);
    const providers = Array.isArray(summary?.providers)
      ? summary.providers
      : Object.values(this.readings);
    const cfg = parseQuotaConfig(shared(QUOTA_CONFIG_KEY));

    return v_flex()
      .id("hw-quota")
      .size_full()
      .min_h(0)
      .p(SPACE.xl)
      .gap(SPACE.lg)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().map(text("heading")).font_semibold().child("Agent Quotas & Budgets"))
          .child(
            div()
              .id("hw-quota-refresh")
              .flex()
              .items_center()
              .gap(SPACE.xs)
              .px(SPACE.md)
              .py(SPACE.xs)
              .rounded(RADIUS.md)
              .bg(t.hover)
              .map(text("body"))
              .cursor_pointer()
              .on_click((_e, evCx) => {
                this.pollOffline(evCx);
                this.pollOnlineIfOptedIn(evCx);
              })
              .child(svg("mods/hw-quota/icons/rotate-cw.svg").size(ICON.md).flex_none())
              .child("Refresh"),
          )
          .child(
            div()
              .id("hw-quota-close")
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
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .gap(SPACE.md)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .children(
            providers.map((p) => {
              const sev = severityForWindow(p);
              const color =
                sev === "critical" ? t.blocked : sev === "warning" ? t.working : t.done;
              const optedIn = Boolean(cfg.online[p.provider]);
              return v_flex()
                .id(`hw-quota-card-${p.provider}`)
                .p(SPACE.lg)
                .gap(SPACE.xs)
                .rounded(RADIUS.lg)
                .bg(t.surface ?? t.background)
                .border_1()
                .border_color(t.border)
                .child(
                  h_flex()
                    .items_center()
                    .gap(SPACE.md)
                    .child(div().flex_1().font_semibold().map(text("title")).child(p.provider))
                    .child(
                      div()
                        .map(text("meta"))
                        .font_family(FONT.mono)
                        .text_color(p.state === "unreported" ? t.dim : color)
                        .child(
                          p.usedPercent !== null && p.usedPercent !== undefined
                            ? formatWindowSummary(p)
                            : p.state,
                        ),
                    )
                    .when(p.provider === "agy" || p.provider === "grok", (el) =>
                      el.child(
                        div()
                          .id(`hw-quota-opt-${p.provider}`)
                          .px(SPACE.sm)
                          .py(SPACE.xxs)
                          .rounded(RADIUS.sm)
                          .bg(optedIn ? t.selected : t.hover)
                          .map(text("caption"))
                          .cursor_pointer()
                          .on_click(() => {
                            if (!checking()) {
                              setShared(QUOTA_CONFIG_KEY, toggleProviderOnline(cfg, p.provider));
                            }
                          })
                          .child(optedIn ? "Online: AN" : "Online: AUS"),
                      ),
                    ),
                )
                .when(p.spentUsd !== null && p.spentUsd !== undefined, (el) =>
                  el.child(
                    div()
                      .map(text("meta"))
                      .text_color(t.muted)
                      .child(`Verbrauch: ${formatMoney(p.spentUsd, { estimated: Boolean(p.estimated) })}`),
                  ),
                )
                .when(p.remainingUsd !== null && p.remainingUsd !== undefined, (el) =>
                  el.child(
                    div()
                      .map(text("meta"))
                      .text_color(t.muted)
                      .child(`Restbudget: ${formatMoney(p.remainingUsd, { estimated: Boolean(p.estimated) })}`),
                  ),
                )
                .when(Boolean(p.note), (el) =>
                  el.child(div().map(text("meta")).text_color(t.muted).child(p.note)),
                );
            }),
          ),
      );
  }
}
