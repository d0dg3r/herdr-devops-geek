import { View, div, svg } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  agents,
  checking,
  exec,
  home,
  machines,
  nextCommand,
  props,
  run,
  setShared,
  shared,
  theme,
  window,
} from "herdr";
import { PROVIDERS, parseDropIn, readResult, usageScript } from "./collectors.js";
import {
  QUOTA_CONFIG_KEY,
  QUOTA_SUMMARY_KEY,
  SUMMARY_VERSION,
  TICK_MS,
  emptyAt,
  formatAge,
  formatDate,
  formatMoment,
  formatMoney,
  formatPercent,
  formatReset,
  groupWindows,
  hasValue,
  hiddenAgents,
  isBusy,
  isExpired,
  isPollDue,
  isStale,
  mergeOutcome,
  readSummary,
  severityOf,
  toggleAgent,
} from "./model.js";
import { FONT, ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const CALL_TIMEOUT_MS = 30 * 1000;
const DROPIN_DIR = ".local/state/herdr-usage/quotas";
const DROPIN_MAX = 32;

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function remoteMachines() {
  const remotes = machines().filter((m) => m?.name);
  return {
    ready: remotes.filter((m) => m.layout === "ready").map((m) => m.name),
    waiting: remotes.some((m) => m.layout !== "ready"),
  };
}

const LABEL_WIDTH = 52;
const PERCENT_WIDTH = 44;

const stop = (_e, cx) => cx.stop_propagation();

/** Rot, Gelb, Grün der Terminalpalette: Die Status-Farben sind je Theme andere (Cyberpunk: Türkis). */
function toneOf(t, severity) {
  return severity === "critical" ? t.ansi1 : severity === "warning" ? t.ansi3 : t.ansi2;
}

function iconButton(t, { id, icon, tip, on = false, onClick }) {
  return div()
    .id(id)
    .size(ROW.sm)
    .flex()
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(RADIUS.md)
    .cursor_pointer()
    .text_color(on ? t.foreground : t.muted)
    .when(on, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .accessibility_label(tip)
    .tooltip(tip)
    .on_mouse_down("left", stop)
    .on_click(onClick)
    .child(svg(icon).size(ICON.md).flex_none());
}

function note(t, content, color = t.muted) {
  return div().map(text("caption")).text_color(color).child(content);
}

function windowRow(t, win, provider, now) {
  const expired = isExpired(win, now);
  const faded = expired || isStale(provider, now);
  const tone = faded ? t.dim : toneOf(t, severityOf(win.usedPercent));
  const reset = formatReset(win, now);
  const runsOut = faded ? null : emptyAt(win, provider.measuredAt);
  return v_flex()
    .id(`usage-${provider.id}-${win.id}`)
    .gap(SPACE.xxs)
    .child(
      h_flex()
        .items_center()
        .gap(SPACE.md)
        .map(text("meta"))
        .child(div().w(LABEL_WIDTH).flex_none().truncate().text_color(t.muted).child(win.label))
        .child(
          div()
            .relative()
            .flex_1()
            .min_w(0)
            .h(SPACE.sm)
            .rounded_full()
            .overflow_hidden()
            .bg(t.hover)
            .child(div().absolute().left(0).top(0).h_full().w(`${win.usedPercent}%`).rounded_full().bg(tone)),
        )
        .child(
          div()
            .w(PERCENT_WIDTH)
            .flex_none()
            .text_right()
            .font_family(FONT.mono)
            .text_color(faded ? t.muted : t.foreground)
            .child(formatPercent(win.usedPercent)),
        ),
    )
    .when(Boolean(reset), (el) => el.child(note(t, reset).pl(LABEL_WIDTH + SPACE.md)))
    .when(runsOut !== null, (el) =>
      el.child(
        note(t, `At this pace, empty by ${formatMoment(runsOut, now)}`, t.ansi3).pl(LABEL_WIDTH + SPACE.md),
      ),
    );
}

function spending(provider) {
  if (Number.isFinite(provider.remainingUsd)) {
    return `${formatMoney(provider.remainingUsd, { estimated: provider.estimated })} left`;
  }
  if (!Number.isFinite(provider.spentUsd)) return null;
  const since = Number.isFinite(provider.spentSinceMs) ? ` since ${formatDate(provider.spentSinceMs)}` : "";
  return `${formatMoney(provider.spentUsd)} spent${since}`;
}

function card(t, provider, active, now) {
  const age = hasValue(provider) ? formatAge(provider, now) : null;
  const money = spending(provider);
  const footer = [provider.reason, age].filter(Boolean).join(", ");
  return v_flex()
    .id(`usage-card-${provider.id}`)
    .flex_none()
    .p(SPACE.lg)
    .gap(SPACE.md)
    .rounded(RADIUS.lg)
    .border_1()
    .border_color(active ? t.accent : t.border)
    .child(
      h_flex()
        .items_center()
        .gap(SPACE.md)
        .child(div().flex_1().min_w(0).truncate().map(text("title")).font_semibold().child(provider.name))
        .when(Boolean(provider.plan), (el) => el.child(note(t, provider.plan).flex_none())),
    )
    .children(
      groupWindows(provider.windows).map((group) =>
        v_flex()
          .gap(SPACE.sm)
          .when(Boolean(group.name), (el) => el.child(note(t, group.name).font_medium()))
          .children(group.windows.map((win) => windowRow(t, win, provider, now))),
      ),
    )
    .when(Boolean(money), (el) => el.child(div().map(text("meta")).text_color(t.foreground).child(money)))
    .when(Boolean(footer), (el) => el.child(note(t, footer)));
}

function settings(t, off, onToggleAgent) {
  return v_flex()
    .id("usage-settings")
    .flex_none()
    .px(SPACE.lg)
    .py(SPACE.md)
    .rounded(RADIUS.lg)
    .bg(t.hover)
    .child(note(t, "Agents shown on this computer"))
    .children(
      PROVIDERS.map((provider) => {
        const on = !off.includes(provider.id);
        return h_flex()
          .id(`usage-switch-${provider.id}`)
          .h(ROW.md)
          .items_center()
          .cursor_pointer()
          .accessibility_label(`${provider.name}: ${on ? "on" : "off"}`)
          .on_mouse_down("left", stop)
          .on_click(() => onToggleAgent(provider.id))
          .child(div().flex_1().map(text("body")).text_color(on ? t.foreground : t.muted).child(provider.name))
          .child(
            h_flex()
              .w(ROW.md)
              .h(SPACE.xl)
              .flex_none()
              .items_center()
              .px(SPACE.xxs)
              .rounded_full()
              .bg(on ? t.accent : t.border)
              .when(on, (el) => el.justify_end())
              .child(div().size(SPACE.lg).rounded_full().bg(t.background)),
          );
      }),
    );
}

function usagePanel({
  summary,
  off,
  activeApp,
  showSettings,
  scroll,
  now,
  onRefresh,
  onSettings,
  onToggleAgent,
}) {
  const t = theme();
  const providers = summary.providers.filter((p) => !off.includes(p.id));
  const busy = isBusy(summary, now);
  const empty = busy || summary.at === null ? "Reading usage…" : "No agent with usage data found on your machines.";
  return v_flex()
    .id("hw-usage")
    .size_full()
    .min_h(0)
    .bg(t.background)
    .text_color(t.foreground)
    .child(
      h_flex()
        .h(ROW.xl)
        .px(SPACE.lg)
        .gap(SPACE.xs)
        .flex_none()
        .items_center()
        .child(div().flex_1().map(text("title")).font_semibold().child("Usage"))
        .when(busy, (el) => el.child(note(t, "Updating…").mr(SPACE.xs)))
        .child(
          iconButton(t, {
            id: "usage-refresh",
            icon: "mods/hw-quota/icons/rotate-cw.svg",
            tip: "Refresh",
            onClick: () => onRefresh(),
          }),
        )
        .child(
          iconButton(t, {
            id: "usage-settings-toggle",
            icon: "mods/workspace-chrome/settings.svg",
            tip: "Choose agents",
            on: showSettings,
            onClick: (_e, cx) => onSettings(cx),
          }),
        ),
    )
    .child(
      v_flex()
        .id("usage-cards")
        .flex_1()
        .min_h(0)
        .px(SPACE.lg)
        .pb(SPACE.lg)
        .gap(SPACE.md)
        .overflow_y_scrollbar()
        .mode("hover")
        .track_scroll(scroll)
        .when(showSettings, (el) => el.child(settings(t, off, onToggleAgent)))
        .children(providers.map((p) => card(t, p, Boolean(activeApp) && p.apps?.includes(activeApp), now)))
        .when(providers.length === 0, (el) => el.child(note(t, empty))),
    );
}

/**
 * Zwei Rollen: Die versteckte Kopie (`headless`) fragt ab und veröffentlicht den Stand,
 * der Tab zeichnet ihn nur.
 */
export default class HwQuota extends View {
  init(_props, cx) {
    this.alive = true;
    this.headless = Boolean((props() ?? {}).headless);
    this.showSettings = false;
    this.polling = false;
    this.pollAgain = false;
    this.missing = false;
    this.machinesKey = "";
    this.scroll = ScrollHandle.new();
    if (checking()) return;

    if (!this.headless) {
      // Restzeiten laufen auch ohne neue Werte weiter.
      cx.timer.every(TICK_MS, (timerCx) => {
        if (this.alive && window()?.visible !== false) timerCx.notify();
      });
      return;
    }
    this.listenCommands(cx);
    cx.timer.after(0, (timerCx) => this.pollIfDue(timerCx));
    cx.timer.every(TICK_MS, (timerCx) => this.pollIfDue(timerCx));
  }

  close() {
    this.alive = false;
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
        if (cmd === "toggle") run("hw-panel-bar.toggle:usage");
        else if (cmd === "refresh") this.poll(innerCx);
      }
    });
  }

  pollIfDue(cx) {
    if (!this.alive || checking() || window()?.visible === false) return;
    // Ein Agent, den es bisher nirgends gab, kann auf einem neu verbundenen Rechner liegen.
    const joined = this.missing && remoteMachines().ready.join("\n") !== this.machinesKey;
    if (joined || isPollDue(readSummary(shared(QUOTA_SUMMARY_KEY)), Date.now())) this.poll(cx);
  }

  poll(cx) {
    if (!this.alive || checking()) return;
    if (this.polling) {
      this.pollAgain = true;
      return;
    }
    this.polling = true;
    cx.spawn(async (innerCx) => {
      try {
        do {
          this.pollAgain = false;
          await this.pollOnce();
        } while (this.pollAgain && this.alive);
      } finally {
        this.polling = false;
      }
      innerCx.notify();
    });
  }

  async pollOnce() {
    const before = readSummary(shared(QUOTA_SUMMARY_KEY));
    setShared(QUOTA_SUMMARY_KEY, { v: SUMMARY_VERSION, ...before, busyAt: Date.now() });
    const remotes = remoteMachines();
    const off = hiddenAgents(shared(QUOTA_CONFIG_KEY));
    const wanted = PROVIDERS.filter((p) => !off.includes(p.id));

    const [results, dropIns] = await Promise.all([
      Promise.all(
        wanted.map(async (provider) => {
          const previous = before.providers.find((p) => p.id === provider.id) ?? null;
          const outcome = await this.ask(provider, remotes);
          return mergeOutcome(provider, previous, outcome, Date.now());
        }),
      ),
      this.readDropIns(),
    ]);
    if (!this.alive) return;
    this.missing = results.includes(null);
    this.machinesKey = remotes.ready.join("\n");
    setShared(QUOTA_SUMMARY_KEY, {
      v: SUMMARY_VERSION,
      at: Date.now(),
      busyAt: null,
      providers: [...results.filter(Boolean), ...dropIns],
    });
  }

  /**
   * Fragt zuerst diesen Rechner, dann die verbundenen. Weiter geht es nur, wenn der Agent
   * dort fehlt oder nicht angemeldet ist: Bei einer Störung könnte der nächste Rechner
   * sonst die Werte eines anderen Kontos liefern.
   */
  async ask(provider, remotes) {
    const args = ["-c", usageScript(provider)];
    let signedOut = null;
    let unreachable = remotes.waiting;
    for (const machine of [null, ...remotes.ready]) {
      let outcome;
      try {
        outcome = readResult(provider, await exec("sh", args, { on: machine ?? undefined, timeout: CALL_TIMEOUT_MS }));
      } catch {
        if (machine) {
          unreachable = true;
          continue;
        }
        outcome = { kind: "failed", reason: "Could not read usage" };
      }
      if (outcome.kind === "signed_out") signedOut ??= outcome;
      else if (outcome.kind !== "missing") return outcome;
    }
    return signedOut ?? { kind: "missing", unreachable };
  }

  async readDropIns() {
    const dir = shellQuote(`${home()}/${DROPIN_DIR}`);
    const found = [];
    try {
      const script = `for f in ${dir}/*.json; do [ -f "$f" ] && head -c 8192 "$f" | tr '\\n' ' ' && echo; done | head -n ${DROPIN_MAX}`;
      const res = await exec("sh", ["-c", script], { timeout: 5000 });
      for (const line of String(res.stdout ?? "").split("\n")) {
        const parsed = line.trim() ? parseDropIn(line) : null;
        if (parsed && !found.some((other) => other.id === parsed.id)) found.push(parsed);
      }
    } catch {}
    return found;
  }

  render() {
    if (this.headless) return div();
    const config = shared(QUOTA_CONFIG_KEY);
    const active = agents().find((agent) => agent?.focused);
    return usagePanel({
      summary: readSummary(shared(QUOTA_SUMMARY_KEY)),
      off: hiddenAgents(config),
      activeApp: active?.app ?? active?.program?.key ?? null,
      showSettings: this.showSettings,
      scroll: this.scroll,
      now: Date.now(),
      onRefresh: () => run("hw-quota.refresh"),
      onSettings: (cx) => {
        this.showSettings = !this.showSettings;
        cx.notify();
      },
      onToggleAgent: (id) => {
        setShared(QUOTA_CONFIG_KEY, toggleAgent(config, id));
        run("hw-quota.refresh");
      },
    });
  }
}
