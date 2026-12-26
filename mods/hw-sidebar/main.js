import { View, div, image, svg } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  agents,
  checking,
  closeOverlay,
  exec,
  hc,
  home,
  keys,
  layout,
  layoutOptions,
  machines,
  nextCommand,
  openOverlay,
  panes,
  pickFolder,
  props,
  run,
  setAgentOrder,
  setShared,
  shared,
  spaces,
  terminals,
  theme,
  updates,
  window,
} from "herdr";
import {
  assignSpaceToFolder,
  buildFolderSections,
  clearManualFolders,
  createFolder,
  deleteFolder,
  parseSpaceFolders,
  removeSpaceFromFolder,
  renameFolder,
  serializeSpaceFolders,
  toggleFolderFold,
} from "./folders.js";
import {
  FORK_TTL_MS,
  buildForkLookupCommand,
  forkCacheKey,
  parseForkParent,
} from "./forks.js";
import {
  MANUAL_REMOTE_CACHE_KEY,
  SIDEBAR_VIEW_KEY,
  UNIFIED_EXPANDED_FOLDERS_KEY,
  buildManualRemoteLookupCommand,
  buildUnifiedRepoView,
  computeUnifiedAgentOrder,
  resolveMachinePillClick,
  resolveUnifiedRepoClick,
  shouldShowTreePills,
} from "./unified.js";
import {
  DISCOVERY_CACHE_KEY,
  DISCOVERY_KEY,
  FOLDED_SUBFOLDERS_KEY,
  bindFolderToDiscoveryRoot,
  buildDiscoveryScanCommand,
  buildListDirsCommand,
  buildValidateDirCommand,
  folderBaseName,
  groupDiscoverySubfolders,
  ignoreDiscoveredRepo,
  mergeDiscoveredIntoFolders,
  parseDiscoveryConfig,
  parseDiscoveryScanOutput,
  parseListDirsOutput,
  parentDirPath,
  serializeDiscoveryConfig,
  toggleSubfolderFold,
  unlinkDiscoveryRoot,
} from "./discovery.js";
import {
  MACHINE_COLORS_KEY,
  MACHINE_PALETTE,
  isMachineColorsEnabled,
  normalizeMachineKey,
  resolveMachineColor,
  setMachineColor,
} from "./machines.js";
import {
  AKTIV_ORDER_KEY,
  AKTIV_SORT_LABELS,
  DEFAULT_SIDEBAR_WIDTH,
  SIDEBAR_ID,
  assignSpaceColors,
  attentionCounts,
  buildActiveCockpitEntries,
  buildAgentListView,
  buildMachineMenuItems,
  buildSpaceAgentsMap,
  computeAgentOrder,
  consolidateSpacesByFolder,
  cycleAktivSortMode,
  expanded,
  filterCoreMachines,
  findAgentlessSpaces,
  findNode,
  formatAge,
  formatShortcut,
  groupSpacesByMachine,
  hasCustomAktivOrder,
  isPromptQueueEnabled,
  moveAktivSpace,
  normalizeMachine,
  parseAktivOrder,
  planRememberWidth,
  planToggleSidebar,
  queueVisibilityCommand,
  reorderAktivSpace,
  resetAktivOrder,
  resolveEntryCwd,
  sidebarMode,
  spaceMark,
  toggleAktivPin,
  toggleMachineFold,
} from "./model.js";
import {
  TELEMETRY_POLL_MS,
  TELEMETRY_TIMEOUT_MS,
  buildMachineTelemetryCommand,
  parseMachineTelemetryOutput,
  telemetryTone,
} from "./telemetry.js";

const RAIL_CELL = 32;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const FOLDERS_KEY = "space.folders";
const FORGE_OPEN_KEY = "hw.forge.open";
const FORGE_REPO_UNREAD_KEY = "hw.forge.repoUnread";
const FORGE_SUMMARY_KEY = "hw.forge.summary";

function folderStatusDot(t, status, size = 7) {
  if (!status) return null;
  if (status === "working") {
    return svg("mods/workspace-chrome/spinner.svg")
      .size(Math.max(10, size + 3))
      .flex_none()
      .text_color(t.working)
      .spin(900);
  }
  const dot = div().size(size).flex_none().rounded_full();
  if (status === "blocked") return dot.bg(t.blocked);
  if (status === "done") return dot.bg(t.done);
  return dot.border(1.5).border_color(t.idle ?? t.dim);
}

function icon(name, size) {
  return svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
}

function forkIcon(size) {
  return svg("mods/hw-sidebar/icons/git-fork.svg").size(size).flex_none();
}

function alphaHex(color, alpha = "26") {
  return typeof color === "string" && HEX_COLOR.test(color) ? `${color}${alpha}` : color;
}

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  if (checking()) return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function readHelperFolds() {
  const value = readJsonStorage("helpers.folded", {});
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function readFoldedMachines() {
  const value = readJsonStorage("machines.folded", []);
  return Array.isArray(value) ? value : [];
}

function readFoldedSubfolders() {
  const value = readJsonStorage(FOLDED_SUBFOLDERS_KEY, []);
  return Array.isArray(value) ? value : [];
}

function readUnifiedExpandedFolders() {
  const value = readJsonStorage(UNIFIED_EXPANDED_FOLDERS_KEY, []);
  return Array.isArray(value) ? value : [];
}

function safeHome() {
  try {
    const value = home();
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function readAgentChanged() {
  const value = readJsonStorage("agents.changed", {});
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function applyActions(actions) {
  if (checking()) return;
  for (const action of actions) {
    if (action.type === "setShared") setShared(action.key, action.value);
    else if (action.type === "run") run(action.name, action.args);
  }
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

function statusMark(t, status, compact = false) {
  if (status === "blocked") {
    return h_flex()
      .h(18)
      .px(compact ? 4 : 6)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(5)
      .bg(alphaHex(t.blocked, "26"))
      .text_color(t.blocked)
      .text_size(10.5)
      .font_semibold()
      .child(compact ? "!" : "Needs you");
  }
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") {
    return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  }
  const dot = div().size(7).rounded_full();
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  if (status === "done") return slot.child(dot.bg(t.done));
  return slot;
}

function renderSpaceMark(mark, compact) {
  if (mark.kind === "emoji") {
    return h_flex()
      .w(compact ? 18 : 16)
      .flex_none()
      .items_center()
      .justify_center()
      .child(div().text_size(compact ? 14 : 13).child(mark.text));
  }
  if (mark.kind === "color") {
    return h_flex()
      .w(compact ? 18 : 15)
      .flex_none()
      .items_center()
      .justify_center()
      .child(div().size(compact ? 11 : 9).rounded(compact ? 4 : 3).bg(mark.fill));
  }
  return h_flex()
    .size(18)
    .flex_none()
    .rounded(5)
    .bg(mark.fill)
    .items_center()
    .justify_center()
    .text_size(10.5)
    .font_bold()
    .text_color(mark.fg)
    .child(mark.text);
}

async function fetchCoreMachines() {
  if (checking()) return null;
  try {
    const result = await hc(["machine", "ls", "--json"]);
    if (result.code !== 0) return null;
    const parsed = JSON.parse(result.stdout);
    return filterCoreMachines(parsed.machines ?? []);
  } catch {
    return null;
  }
}

export default class HwSidebar extends View {
  init(_props, cx) {
    const opts = props() ?? {};
    this.alive = true;
    this.menu = opts.menu ?? null;
    this.part = opts.part ?? "spaces";
    this.coreMachines = [];
    this.changed = readAgentChanged();
    this.discoveryCache = readJsonStorage(DISCOVERY_CACHE_KEY, {});
    if (!this.discoveryCache || typeof this.discoveryCache !== "object") this.discoveryCache = {};
    this.remoteCache = readJsonStorage(MANUAL_REMOTE_CACHE_KEY, {});
    if (!this.remoteCache || typeof this.remoteCache !== "object") this.remoteCache = {};
    this.pendingRemoteLookups = new Set();
    this.forkCache = {};
    this.pendingForkLookups = new Set();
    this.scanningRoots = new Set();
    this.attemptedRoots = new Set();
    this.machineTelemetry = {};
    this.pendingTelemetry = new Set();
    this.scroll = ScrollHandle.new();
    this.menuAt = 0;
    this.lastQueueEnabled = null;
    this.pendingQueueSync = false;
    this.dragAktivId = null;
    this.dragAktivOver = null;
    this.dragAktivStart = null;
    this.dragAktivActive = false;

    if (this.menu === "machines") {
      this.focus = cx.focus_handle();
      this.focus.focus();
      if (checking()) return;
      cx.spawn(async (innerCx) => {
        const list = await fetchCoreMachines();
        if (!this.alive || checking()) return;
        if (list) {
          this.coreMachines = list;
          innerCx.notify();
        }
      });
      return;
    }

    if (this.menu === "folder-prompt") {
      this.focus = cx.focus_handle();
      this.folderText = String(opts.value ?? "");
      this.folderInputFocused = true;
      this.folderInput = InputState.new({
        value: this.folderText,
        placeholder: "Ordnername",
      });
      if (this.folderText && typeof this.folderInput.set_selected_range === "function") {
        this.folderInput.set_selected_range({ start: 0, end: this.folderText.length });
      }
      this.folderInput.on("change", (_e, innerCx) => {
        this.folderText = this.folderInput.value();
        innerCx.notify();
      });
      this.folderInput.on("submit", () => this.submitFolderPrompt());
      this.folderInput.on("focus", (_e, innerCx) => {
        this.folderInputFocused = true;
        innerCx.notify();
      });
      this.folderInput.on("blur", (_e, innerCx) => {
        this.folderInputFocused = false;
        innerCx.notify();
      });
      this.folderInput.focus();
      if (!checking()) {
        cx.timer.after(150, () => {
          if (!this.alive || checking()) return;
          this.folderInput?.focus();
        });
      }
      return;
    }

    if (this.menu === "folder-menu" || this.menu === "space-menu" || this.menu === "machine-color-menu" || this.menu === "repo-menu") {
      this.focus = cx.focus_handle();
      this.focus.focus();
      return;
    }

    if (this.menu === "discovery-prompt") {
      this.focus = cx.focus_handle();
      this.discoveryPathText = String(opts.path ?? "");
      this.discoveryError = null;
      this.remoteBrowserCwd = this.discoveryPathText;
      this.remoteBrowserDirs = [];
      this.remoteBrowserLoading = false;
      this.remoteBrowserScroll = ScrollHandle.new();
      this.discoveryInput = InputState.new({
        value: this.discoveryPathText,
        placeholder: "~/projects",
      });
      this.discoveryInput.on("change", (_e, innerCx) => {
        this.discoveryPathText = this.discoveryInput.value();
        this.discoveryError = null;
        innerCx.notify();
      });
      this.discoveryInput.on("submit", (_e, innerCx) => {
        this.loadRemoteDirs(opts.machine ?? null, this.discoveryPathText, innerCx);
      });
      if (!checking()) {
        this.loadRemoteDirs(opts.machine ?? null, this.discoveryPathText, cx);
      }
      return;
    }

    if (checking()) return;
    if (this.part === "top") {
      this.listenCommands(cx);
      cx.timer.every(1000, (timerCx) => {
        if (!this.alive || checking() || !window()?.visible) return;
        if (this.lastQueueEnabled !== isPromptQueueEnabled(layoutOptions())) {
          this.scheduleQueueSync(layout(), layoutOptions(), timerCx);
        }
      });
    } else if (this.part === "spaces") {
      this.refreshMachines(cx);
      this.refreshAllDiscoveryRoots(cx);
      this.refreshMachineTelemetry(cx);
      cx.timer.every(15000, (timerCx) => {
        if (!this.alive || !window()?.visible) return;
        this.refreshMachines(timerCx);
      });
      cx.timer.every(TELEMETRY_POLL_MS, (timerCx) => {
        if (!this.alive || checking() || !window()?.visible) return;
        this.refreshMachineTelemetry(timerCx);
      });
    } else if (this.part === "agents") {
      cx.timer.every(30000, (timerCx) => {
        if (!this.alive || !window()?.visible) return;
        if (agents().length > 0) timerCx.notify();
      });
    }
  }

  close() {
    this.alive = false;
  }

  listenCommands(cx) {
    if (checking() || !this.alive) return;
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
          this.toggleSidebar();
          innerCx.notify();
        } else if (cmd === "toggle-view") {
          const next = shared("hw.sidebarView") === "repos" ? "machines" : "repos";
          setShared("hw.sidebarView", next);
          innerCx.notify();
        } else if (cmd === "close-idle-spaces") {
          this.closeAgentlessSpaces(undefined);
          innerCx.notify();
        }
      }
    });
  }

  // Fallback toggle for the floating `queue` drawer: AGENTS.md does not guarantee
  // that `options.*.set` accepts floating node IDs, so `prompt_queue` is synced
  // here on `part === "top"` (independent of `status_bar`) via `layout.hide` / `layout.show`.
  scheduleQueueSync(tree, options, cx) {
    if (checking() || !this.alive) return;
    const enabled = isPromptQueueEnabled(options);
    if (this.lastQueueEnabled === enabled) return;
    const cmd = queueVisibilityCommand(tree, enabled);
    if (!cmd) {
      this.lastQueueEnabled = enabled;
      return;
    }
    if (window()?.visible === false) return;
    if (this.pendingQueueSync) return;
    this.pendingQueueSync = true;
    cx.timer.after(0, () => {
      this.pendingQueueSync = false;
      if (!this.alive || checking()) return;
      if (window()?.visible === false) return;
      const latestEnabled = isPromptQueueEnabled(layoutOptions());
      const latestCmd = queueVisibilityCommand(layout(), latestEnabled);
      this.lastQueueEnabled = latestEnabled;
      if (latestCmd) run(latestCmd.name, latestCmd.args);
    });
  }

  refreshMachines(cx) {
    if (checking() || !this.alive) return;
    cx.spawn(async (innerCx) => {
      const list = await fetchCoreMachines();
      if (!this.alive || checking()) return;
      if (list) {
        this.coreMachines = list;
        innerCx.notify();
        this.refreshMachineTelemetry(innerCx);
      }
    });
  }

  refreshMachineTelemetry(cx) {
    if (checking() || !this.alive || !cx) return;
    const folded = new Set(readFoldedMachines());
    const targets = [
      null,
      ...this.coreMachines.filter((m) => m && m.state === "connected" && m.name).map((m) => m.name),
    ];
    const { command, args } = buildMachineTelemetryCommand();
    for (const target of targets) {
      const key = normalizeMachineKey(target);
      if (folded.has(key) || this.pendingTelemetry.has(key)) continue;
      this.pendingTelemetry.add(key);
      cx.spawn(async (innerCx) => {
        try {
          const res = await exec(command, args, {
            on: target ?? undefined,
            timeout: TELEMETRY_TIMEOUT_MS,
          });
          if (!this.alive || checking()) return;
          if (res.code === 0) {
            const parsed = parseMachineTelemetryOutput(res.stdout, Date.now());
            if (parsed) {
              this.machineTelemetry = { ...this.machineTelemetry, [key]: parsed };
              innerCx.notify();
            }
          }
        } catch {
          // Offline or unsupported host: leave previous sample untouched.
        } finally {
          this.pendingTelemetry.delete(key);
        }
      });
    }
  }

  toggleSidebar() {
    if (checking()) return;
    const actions = planToggleSidebar(layout(), {
      layoutOptions: layoutOptions(),
      currentLayout: shared("layout"),
      getShared: shared,
      platform: window()?.platform,
    });
    applyActions(actions);
  }

  rememberWidth(root, sidebarNode) {
    if (checking()) return;
    const plan = planRememberWidth(root, sidebarNode, {
      currentLayout: shared("layout"),
      getShared: shared,
    });
    if (plan) setShared(plan.key, plan.value);
  }

  trackAgents(list, now) {
    let dirty = false;
    for (const agent of list) {
      const normalized = agent.status === "done" ? "idle" : agent.status;
      const previous = this.changed[agent.address];
      if ((previous?.s ?? previous?.status) === normalized) continue;
      this.changed[agent.address] = { s: normalized, at: now };
      dirty = true;
    }
    if (!dirty || checking()) return;
    const liveAddresses = new Set(list.map((a) => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!liveAddresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    writeJsonStorage("agents.changed", this.changed);
  }

  toggleHelperFold(address, currentlyFolded, cx) {
    if (checking()) return;
    const next = { ...readHelperFolds(), [address]: !currentlyFolded };
    writeJsonStorage("helpers.folded", next);
    cx.notify();
  }

  readFolders() {
    return parseSpaceFolders(shared(FOLDERS_KEY));
  }

  writeFolders(nextState) {
    if (checking()) return;
    setShared(FOLDERS_KEY, serializeSpaceFolders(nextState));
  }

  openFolderPrompt({ mode = "create", folderId = null, value = "", on = null } = {}) {
    if (checking()) return;
    openOverlay({
      mod: "hw-sidebar",
      kind: "dialog",
      width: 380,
      height: 192,
      props: {
        menu: "folder-prompt",
        mode,
        folderId,
        value,
        on: normalizeMachine(on),
      },
    });
  }

  openFolderMenu(folder) {
    if (checking()) return;
    openOverlay({
      mod: "hw-sidebar",
      kind: "popup",
      width: 220,
      height: 168,
      props: {
        menu: "folder-menu",
        folderId: folder.id,
        folderName: folder.name,
        on: normalizeMachine(folder.on),
      },
    });
  }

  clearManualFoldersOnMachine(machine) {
    if (checking()) return;
    const discoveryCfg = this.readDiscoveryConfig();
    const keepFolderIds = discoveryCfg.roots.map((r) => r.folderId);
    this.writeFolders(clearManualFolders(this.readFolders(), { on: machine, keepFolderIds }));
  }

  readAktivOrder() {
    return parseAktivOrder(shared(AKTIV_ORDER_KEY));
  }

  writeAktivOrder(next) {
    if (checking()) return;
    setShared(AKTIV_ORDER_KEY, parseAktivOrder(next));
  }

  cancelAktivDrag(cx) {
    if (this.dragAktivId === null) return;
    this.dragAktivId = null;
    this.dragAktivOver = null;
    this.dragAktivStart = null;
    this.dragAktivActive = false;
    cx.notify();
  }

  openSpaceMenu(space, { fromAktiv = false, aktivIds = null } = {}) {
    if (checking()) return;
    openOverlay({
      mod: "hw-sidebar",
      kind: "popup",
      width: 240,
      height: fromAktiv ? 450 : 300,
      props: {
        menu: "space-menu",
        spaceId: space.id,
        spaceName: space.name,
        machine: normalizeMachine(space.machine),
        fromAktiv: Boolean(fromAktiv),
        aktivIds: Array.isArray(aktivIds) ? aktivIds : [],
      },
    });
  }

  submitFolderPrompt() {
    if (checking()) return;
    const opts = props() ?? {};
    const cleaned = String(this.folderText ?? "").replace(/\s+/g, " ").trim();
    if (!cleaned) return;
    const current = this.readFolders();
    const next = opts.mode === "rename" && opts.folderId
      ? renameFolder(current, opts.folderId, cleaned)
      : createFolder(current, cleaned, { on: normalizeMachine(opts.on) });
    this.writeFolders(next);
    closeOverlay(opts.overlay);
  }

  button(t, id, glyph, label, action) {
    return h_flex()
      .id(id)
      .size(26)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(7)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer()
      .tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .child(icon(glyph, 15));
  }

  heading(t, title) {
    return h_flex()
      .h(30)
      .flex_none()
      .px(8)
      .items_center()
      .justify_between()
      .text_size(11.5)
      .font_medium()
      .text_color(t.dim)
      .child(title);
  }

  paletteTrigger(t, mac, width) {
    const rawKeys = keys().find((k) => k.section === "global" && k.action === "app.palette")?.keys;
    const hint = formatShortcut(rawKeys, mac);
    return h_flex()
      .id("hw-palette-trigger")
      .h(28)
      .flex_1()
      .min_w(0)
      .items_center()
      .px(9)
      .gap(8)
      .rounded(7)
      .bg(t.hover)
      .text_color(t.dim)
      .hover((s) => s.bg(t.selected).text_color(t.foreground))
      .cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => {
        if (!checking()) run("app.palette");
      })
      .child(icon("search", 14))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, (el) => el.child(div().flex_none().text_size(11).child(hint)));
  }

  renderTop(t, narrow, mac, width) {
    const mode = sidebarMode(layoutOptions());
    const label = narrow ? "Expand sidebar" : mode === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = this.button(t, "hw-sidebar-toggle", "sidebar", label, () => this.toggleSidebar());
    if (narrow) {
      return h_flex().size_full().pt(11).items_center().justify_center().child(toggle);
    }
    return h_flex()
      .size_full()
      .pt(11)
      .pl(10)
      .pr(8)
      .gap(3)
      .items_center()
      .child(this.paletteTrigger(t, mac, width))
      .child(toggle);
  }

  renderHelperRow(t, parentAddress, helper, compact) {
    const term = helper.terminal;
    const pic = appIcon(term.program, 13, t);
    const label = term.name || term.template || term.program?.name || term.address;
    return h_flex()
      .id(`hw-helper-${parentAddress}-${term.address}`)
      .h(24)
      .pl(compact ? 22 : 28)
      .pr(8)
      .rounded(6)
      .flex_none()
      .items_center()
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .on_click(() => {
        if (!checking()) run("agent.focus", { terminal: term.address });
      })
      .children(
        helper.lines.map((line) =>
          div()
            .self_start()
            .mt(-4)
            .w(9)
            .h(16)
            .mr(3)
            .flex_none()
            .when(Boolean(line), (el) => el.border_l(1.5).border_color(t.input))
            .when(line === "└" || line === "├", (el) => el.border_b(1.5).rounded_bl(5)),
        ),
      )
      .when(Boolean(pic), (el) => el.child(div().mr(6).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(label))
      .child(statusMark(t, helper.status, compact));
  }

  closeAgentlessSpaces(machine = undefined) {
    if (checking()) return 0;
    const targets = findAgentlessSpaces(
      spaces(),
      agents(),
      machine !== undefined ? { machine } : {},
    );
    for (const space of targets) {
      run("space.close", { id: space.id });
    }
    return targets.length;
  }

  openMachineColorMenu(machineKey, label) {
    if (checking()) return;
    openOverlay({
      mod: "hw-sidebar",
      kind: "popup",
      width: 245,
      height: 372,
      props: {
        menu: "machine-color-menu",
        machineKey,
        label,
      },
    });
  }

  renderMachineColorMenu(t) {
    const opts = props() ?? {};
    const machineKey = normalizeMachineKey(opts.machineKey);
    const targetMachine = opts.machineKey === "local" ? null : opts.machineKey;
    const idleCount = findAgentlessSpaces(spaces(), agents(), { machine: targetMachine }).length;
    const customColors = shared(MACHINE_COLORS_KEY) ?? {};
    const current = resolveMachineColor(machineKey, customColors, { enabled: true, themeColors: t });
    const pick = (colorId) => {
      if (checking()) return;
      setShared(MACHINE_COLORS_KEY, setMachineColor(shared(MACHINE_COLORS_KEY), machineKey, colorId));
      closeOverlay(opts.overlay);
    };

    return v_flex()
      .id("hw-machine-color-menu")
      .track_focus(this.focus)
      .w_full()
      .min_h(0)
      .p(6)
      .gap(2)
      .bg(t.popover)
      .text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (!checking()) closeOverlay(opts.overlay);
          cx.stop_propagation();
        }
      })
      .child(
        div()
          .px(8)
          .py(4)
          .text_size(11)
          .font_medium()
          .text_color(t.dim)
          .truncate()
          .child(`Farbe: ${opts.label ?? machineKey}`),
      )
      .children(
        MACHINE_PALETTE.map((entry) =>
          h_flex()
            .id(`hw-machine-color-${entry.id}`)
            .h(28)
            .px(8)
            .gap(8)
            .rounded(7)
            .flex_none()
            .items_center()
            .text_color(t.foreground)
            .hover((s) => s.bg(t.hover))
            .cursor_pointer()
            .on_click(() => pick(entry.id))
            .child(div().size(10).rounded_full().flex_none().bg(entry.hex))
            .child(div().flex_1().child(entry.label))
            .when(current?.toLowerCase() === entry.hex.toLowerCase(), (el) =>
              el.child(icon("check", 13).text_color(t.accent)),
            ),
        ),
      )
      .child(
        h_flex()
          .id("hw-machine-color-reset")
          .h(28)
          .px(8)
          .gap(8)
          .rounded(7)
          .flex_none()
          .items_center()
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .on_click(() => pick(null))
          .child(div().flex_1().child("Standard zurücksetzen")),
      )
      .child(div().h(1).my(2).bg(t.border))
      .child(
        h_flex()
          .id("hw-machine-clear-folders")
          .h(28)
          .px(8)
          .gap(8)
          .rounded(7)
          .flex_none()
          .items_center()
          .text_color(t.blocked)
          .hover((s) => s.bg(t.hover))
          .cursor_pointer()
          .on_click(() => {
            if (checking()) return;
            this.clearManualFoldersOnMachine(targetMachine);
            closeOverlay(opts.overlay);
          })
          .child(icon("x", 13).text_color(t.blocked))
          .child(div().flex_1().child("Manuelle Ordner leeren")),
      )
      .child(
        h_flex()
          .id("hw-machine-close-idle-spaces")
          .h(28)
          .px(8)
          .gap(8)
          .rounded(7)
          .flex_none()
          .items_center()
          .text_color(idleCount > 0 ? t.blocked : t.dim)
          .when(idleCount === 0, (el) => el.opacity(0.55))
          .when(idleCount > 0, (el) =>
            el
              .hover((s) => s.bg(t.hover))
              .cursor_pointer()
              .tooltip(`Schließt ${idleCount} Spaces ohne Agent; Spaces mit Agent & deren Shells bleiben offen`)
              .on_click(() => {
                if (checking()) return;
                this.closeAgentlessSpaces(targetMachine);
                closeOverlay(opts.overlay);
              }),
          )
          .child(icon("x", 13).text_color(idleCount > 0 ? t.blocked : t.dim))
          .child(div().flex_1().truncate().child(`Spaces ohne Agent schließen (${idleCount})`)),
      );
  }

  renderAgentRow(t, entry, now, { nestedUnderSpace = false, compact = false, machineColor = null, machineLabel = null, showMachinePill = false, indent = null } = {}) {
    const { agent, helpers, folded, forced } = entry;
    const pic = appIcon(agent.program, 14, t);
    const title = nestedUnderSpace
      ? agent.tab_name || agent.title || agent.program?.name || agent.address
      : agent.space_name || agent.tab_name || agent.title || agent.address;
    const detail = nestedUnderSpace
      ? null
      : agent.tab_name && agent.tab_name !== title
        ? agent.tab_name
        : null;
    const duration = entry.ageAt ? formatAge(now - entry.ageAt) : "";
    const hasHelpers = helpers.length > 0;
    const helperUrgency = helpers.reduce(
      (acc, h) => (h.status === "blocked" ? "blocked" : h.status === "working" && acc !== "blocked" ? "working" : acc),
      "dim",
    );
    const helperColor = helperUrgency === "blocked" ? t.blocked : helperUrgency === "working" ? t.working : t.dim;

    const row = h_flex()
      .id(`hw-agent-${nestedUnderSpace ? "space-" : ""}${agent.address}`)
      .relative()
      .h(nestedUnderSpace ? 26 : 30)
      .pl(indent !== null ? indent : nestedUnderSpace ? 24 : machineColor ? 11 : 8)
      .pr(8)
      .gap(6)
      .rounded(7)
      .flex_none()
      .items_center()
      .when(agent.focused, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .tooltip([agent.space_name, agent.tab_name, agent.program?.name, machineLabel].filter(Boolean).join(" · "))
      .on_click(() => {
        if (!checking()) run("agent.focus", { terminal: agent.address });
      })
      .when(Boolean(machineColor), (el) =>
        el.child(
          div()
            .absolute()
            .left(nestedUnderSpace ? 14 : 2)
            .top(4)
            .bottom(4)
            .w(2.5)
            .rounded(2)
            .bg(machineColor),
        ),
      )
      .when(Boolean(pic), (el) => el.child(pic))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .items_center()
          .gap(4)
          .child(
            div()
              .min_w(0)
              .truncate()
              .text_size(nestedUnderSpace ? 12 : 12.5)
              .text_color(agent.status === "idle" && !agent.focused ? t.muted : t.foreground)
              .child(title),
          )
          .when(Boolean(detail), (el) =>
            el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`· ${detail}`)),
          ),
      )
      .when(showMachinePill && Boolean(machineLabel) && Boolean(machineColor), (el) =>
        el.child(
          div()
            .flex_none()
            .h(16)
            .px(4)
            .rounded(4)
            .bg(alphaHex(machineColor, "22"))
            .text_size(9.5)
            .font_medium()
            .text_color(machineColor)
            .flex()
            .items_center()
            .child(machineLabel),
        ),
      )
      .when(hasHelpers, (el) =>
        el.child(
          h_flex()
            .id(`hw-helper-fold-${agent.address}`)
            .h(18)
            .px(3)
            .gap(2)
            .rounded(4)
            .flex_none()
            .items_center()
            .text_size(11)
            .text_color(folded ? helperColor : t.dim)
            .when(!forced, (btn) =>
              btn
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.toggleHelperFold(agent.address, folded, cx);
                })
                .tooltip(folded ? "Show helpers" : "Hide helpers"),
            )
            .child(icon(folded ? "chevron-right" : "chevron-down", 10))
            .when(folded, (btn) => btn.child(String(helpers.length))),
        ),
      )
      .when(Boolean(duration) && !nestedUnderSpace, (el) =>
        el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration)),
      )
      .child(statusMark(t, agent.status, compact));

    const helperRows = folded
      ? []
      : helpers.map((helper) => this.renderHelperRow(t, agent.address, helper, nestedUnderSpace || compact));

    return [row, ...helperRows];
  }

  renderSpaceRow(t, space, mark, narrow, spaceAgents, now, { insideFolder = false, indent = null, machineColor = null, mergedCount = 1, monochromeTree = false, hasActiveAgents = false } = {}) {
    const openMenu = (_e, cx) => {
      cx.stop_propagation();
      this.openSpaceMenu(space);
    };
    const rowIndent = indent !== null ? indent : insideFolder ? 22 : 8;
    const agentIndent = indent !== null && indent > 22 ? indent + 8 : null;
    const spaceTooltip = [
      mark.label || space.name,
      space.folder || null,
      mergedCount > 1 ? `${mergedCount} Spaces zusammengefasst` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    if (narrow) {
      const dotColor = space.status ? (t[space.status] ?? t.dim) : null;
      return h_flex()
        .flex_none()
        .justify_center()
        .child(
          h_flex()
            .id(`hw-space-${space.id}`)
            .relative()
            .w(RAIL_CELL)
            .h(26)
            .rounded(6)
            .items_center()
            .justify_center()
            .when(space.active, (el) => el.bg(t.selected))
            .when(!space.active, (el) => el.hover((s) => s.bg(t.hover)))
            .cursor_pointer()
            .tooltip(spaceTooltip)
            .on_mouse_down("right", openMenu)
            .on_click(() => {
              if (!checking()) run("space.select", { id: space.id });
            })
            .child(renderSpaceMark(mark, true))
            .when(Boolean(machineColor), (el) =>
              el.child(
                div()
                  .absolute()
                  .left(2)
                  .bottom(2)
                  .size(5)
                  .rounded_full()
                  .bg(machineColor),
              ),
            )
            .when(Boolean(dotColor), (el) =>
              el.child(
                div()
                  .absolute()
                  .right(2)
                  .bottom(2)
                  .size(6)
                  .rounded_full()
                  .bg(dotColor),
              ),
            ),
        );
    }

    if (monochromeTree) {
      const dotTone =
        space.status === "blocked"
          ? t.blocked
          : space.status === "done"
            ? t.done
            : space.status === "working"
              ? t.working
              : space.active || hasActiveAgents
                ? t.accent
                : null;
      const branchLabel = space.branch || "";
      const isDefaultBranch = branchLabel === "main" || branchLabel === "master";
      const treeRow = h_flex()
        .id(`hw-space-${space.id}`)
        .h(25)
        .pl(rowIndent)
        .pr(8)
        .gap(6)
        .rounded(6)
        .flex_none()
        .items_center()
        .when(space.active, (el) => el.bg(t.selected))
        .when(!space.active, (el) => el.hover((s) => s.bg(t.hover)))
        .cursor_pointer()
        .tooltip(spaceTooltip)
        .on_mouse_down("right", openMenu)
        .on_click(() => {
          if (!checking()) run("space.select", { id: space.id });
        })
        .child(
          dotTone
            ? div().size(6).rounded_full().flex_none().bg(dotTone)
            : div().size(6).flex_none(),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(12.2)
            .when(space.active || hasActiveAgents, (el) => el.font_medium().text_color(t.foreground))
            .when(!space.active && !hasActiveAgents, (el) => el.text_color(t.muted))
            .child(mark.label || space.name),
        )
        .when(Boolean(branchLabel), (el) =>
          el.child(
            div()
              .max_w(82)
              .truncate()
              .text_size(10.5)
              .text_color(t.dim)
              .when(isDefaultBranch, (b) => b.opacity(0.6))
              .child(branchLabel),
          ),
        )
        .when(mergedCount > 1, (el) =>
          el.child(
            div()
              .flex_none()
              .px(4)
              .rounded(4)
              .text_size(9.5)
              .text_color(t.dim)
              .child(`×${mergedCount}`),
          ),
        );
      return [treeRow];
    }

    const row = h_flex()
      .id(`hw-space-${space.id}`)
      .h(30)
      .pl(rowIndent)
      .pr(8)
      .gap(8)
      .rounded(7)
      .flex_none()
      .items_center()
      .when(space.active, (el) => el.bg(t.selected))
      .when(!space.active, (el) => el.hover((s) => s.bg(t.hover)))
      .cursor_pointer()
      .when(mergedCount > 1, (el) => el.tooltip(spaceTooltip))
      .on_mouse_down("right", openMenu)
      .on_click(() => {
        if (!checking()) run("space.select", { id: space.id });
      })
      .child(renderSpaceMark(mark, false))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_color(space.active ? t.foreground : t.muted)
          .child(mark.label || space.name),
      )
      .when(Boolean(space.branch) && space.branch !== "main" && space.branch !== "master", (el) =>
        el.child(div().max_w(84).truncate().text_size(11).text_color(t.dim).child(space.branch)),
      )
      .when(mergedCount > 1, (el) =>
        el.child(
          div()
            .flex_none()
            .px(4)
            .rounded(4)
            .text_size(10)
            .text_color(t.dim)
            .child(`×${mergedCount}`),
        ),
      )
      .when(space.status === "blocked" || space.status === "done", (el) =>
        el.child(div().size(7).rounded_full().flex_none().bg(t[space.status] ?? t.dim)),
      );

    if (!spaceAgents.length) return [row];
    return [
      row,
      ...spaceAgents.flatMap((entry) =>
        this.renderAgentRow(t, entry, now, {
          nestedUnderSpace: true,
          compact: true,
          machineColor,
          machineLabel: normalizeMachineKey(space.machine),
          showMachinePill: false,
          indent: agentIndent,
        }),
      ),
    ];
  }

  readDiscoveryConfig() {
    return parseDiscoveryConfig(shared(DISCOVERY_KEY));
  }

  writeDiscoveryConfig(nextConfig) {
    if (checking()) return;
    setShared(DISCOVERY_KEY, serializeDiscoveryConfig(nextConfig));
  }

  scanDiscoveryRoot(root, cx) {
    if (checking() || !this.alive || !root?.folderId || !root?.path || !cx) return;
    if (this.scanningRoots.has(root.folderId)) return;
    this.attemptedRoots.add(root.folderId);
    this.scanningRoots.add(root.folderId);
    const { command, args } = buildDiscoveryScanCommand(root);
    cx.spawn(async (innerCx) => {
      try {
        const result = await exec(command, args, {
          on: root.machine ?? undefined,
          timeout: 15000,
        });
        if (!this.alive || checking()) return;
        if (result.code === 0) {
          const repos = parseDiscoveryScanOutput(result.stdout, {
            machine: root.machine,
            rootPath: root.path,
          });
          this.discoveryCache = { ...this.discoveryCache, [root.folderId]: repos };
          writeJsonStorage(DISCOVERY_CACHE_KEY, this.discoveryCache);
          innerCx.notify();
        }
      } catch {
        // Offline or unreachable machine: preserve existing cached scan results.
      } finally {
        this.scanningRoots.delete(root.folderId);
      }
    });
  }

  ensureDiscoveryRootsScanned(cx) {
    if (checking() || !this.alive || !cx) return;
    const cfg = this.readDiscoveryConfig();
    for (const root of cfg.roots) {
      if (
        !Object.hasOwn(this.discoveryCache, root.folderId) &&
        !this.scanningRoots.has(root.folderId) &&
        !this.attemptedRoots.has(root.folderId)
      ) {
        this.scanDiscoveryRoot(root, cx);
      }
    }
  }

  refreshAllDiscoveryRoots(cx) {
    if (checking() || !this.alive) return;
    const cfg = this.readDiscoveryConfig();
    for (const root of cfg.roots) {
      this.attemptedRoots.delete(root.folderId);
      this.scanDiscoveryRoot(root, cx);
    }
  }

  addDiscoveryRootLocal(cx, { folderId = null } = {}) {
    if (checking() || !this.alive || !cx) return;
    cx.spawn(async (innerCx) => {
      try {
        const picked = await pickFolder({ prompt: "Ordner zum Scannen wählen" });
        if (!picked || !this.alive || checking()) return;
        let targetFolderId = folderId;
        if (!targetFolderId) {
          const folderName = folderBaseName(picked);
          const folders = this.readFolders();
          const updated = createFolder(folders, folderName, { on: null });
          const created = updated.root[updated.root.length - 1];
          if (!created || typeof created !== "object") return;
          this.writeFolders(updated);
          targetFolderId = created.id;
        }
        const cfg = bindFolderToDiscoveryRoot(this.readDiscoveryConfig(), {
          folderId: targetFolderId,
          path: picked,
          machine: null,
        });
        this.writeDiscoveryConfig(cfg);
        const root = cfg.roots.find((r) => r.folderId === targetFolderId);
        if (root) {
          this.attemptedRoots.delete(root.folderId);
          this.scanDiscoveryRoot(root, innerCx);
        }
        innerCx.notify();
      } catch {}
    });
  }

  openDiscoveryPrompt({ folderId = null, machine = null, path = "" } = {}) {
    if (checking()) return;
    openOverlay({
      mod: "hw-sidebar",
      kind: "dialog",
      width: 440,
      height: 420,
      props: {
        menu: "discovery-prompt",
        folderId,
        machine: normalizeMachine(machine),
        path,
      },
    });
  }

  loadRemoteDirs(machine, dirPath, cx) {
    if (checking() || !this.alive || !cx) return;
    const targetMachine = normalizeMachine(machine);
    this.remoteBrowserLoading = true;
    this.discoveryError = null;
    cx.notify();
    const { command, args } = buildListDirsCommand(dirPath);
    cx.spawn(async (innerCx) => {
      try {
        const res = await exec(command, args, {
          on: targetMachine ?? undefined,
          timeout: 10000,
        });
        if (!this.alive || checking()) return;
        if (res.code !== 0) {
          this.discoveryError = "Ordner auf Zielmaschine nicht lesbar.";
          return;
        }
        const parsed = parseListDirsOutput(res.stdout);
        this.remoteBrowserDirs = parsed.dirs;
        if (parsed.cwd) {
          this.remoteBrowserCwd = parsed.cwd;
          this.discoveryPathText = parsed.cwd;
          if (typeof this.discoveryInput?.set_value === "function") {
            this.discoveryInput.set_value(parsed.cwd);
          }
        }
      } catch {
        if (!this.alive) return;
        this.discoveryError = "Verbindung zur Maschine fehlgeschlagen.";
      } finally {
        this.remoteBrowserLoading = false;
        if (this.alive) innerCx.notify();
      }
    });
  }

  submitDiscoveryPrompt(cx) {
    if (checking()) return;
    const opts = props() ?? {};
    const targetPath = String(this.discoveryPathText || this.remoteBrowserCwd || "").trim();
    if (!targetPath) return;
    const targetMachine = normalizeMachine(opts.machine);
    const { command, args } = buildValidateDirCommand(targetPath);
    cx.spawn(async (innerCx) => {
      try {
        const res = await exec(command, args, {
          on: targetMachine ?? undefined,
          timeout: 10000,
        });
        if (!this.alive || checking()) return;
        if (res.code !== 0) {
          this.discoveryError = "Ordner auf Zielmaschine nicht gefunden.";
          innerCx.notify();
          return;
        }
        let folderId = opts.folderId;
        if (!folderId) {
          const updated = createFolder(this.readFolders(), folderBaseName(targetPath), {
            on: targetMachine,
          });
          const created = updated.root[updated.root.length - 1];
          folderId = created?.id ?? null;
          if (folderId) this.writeFolders(updated);
        }
        if (folderId) {
          const cfg = bindFolderToDiscoveryRoot(this.readDiscoveryConfig(), {
            folderId,
            path: targetPath,
            machine: targetMachine,
          });
          this.writeDiscoveryConfig(cfg);
        }
        closeOverlay(opts.overlay);
      } catch {
        this.discoveryError = "Verbindung zur Maschine fehlgeschlagen.";
        innerCx.notify();
      }
    });
  }

  openRepoMenu(repo) {
    if (checking()) return;
    openOverlay({
      mod: "hw-sidebar",
      kind: "popup",
      width: 220,
      height: 112,
      props: {
        menu: "repo-menu",
        repoPath: repo.path,
        repoName: repo.name,
        folderId: repo.folderId,
        machine: normalizeMachine(repo.machine),
      },
    });
  }

  renderDiscoveryPrompt(t) {
    const opts = props() ?? {};
    const targetMachine = normalizeMachine(opts.machine);
    const machineLabel = targetMachine ?? "local";
    const parentPath = parentDirPath(this.remoteBrowserCwd);
    const dirs = Array.isArray(this.remoteBrowserDirs) ? this.remoteBrowserDirs : [];
    const navBtn = (id, label, tooltip, disabled, onClick) =>
      h_flex()
        .id(id)
        .h(30)
        .px(8)
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(7)
        .border_1()
        .border_color(t.input)
        .bg(t.raised)
        .text_size(11.5)
        .text_color(disabled ? t.dim : t.foreground)
        .when(disabled, (el) => el.opacity(0.45))
        .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
        .tooltip(tooltip)
        .child(label);

    return v_flex()
      .id("hw-discovery-prompt")
      .track_focus(this.focus)
      .size_full()
      .min_h(0)
      .p(16)
      .gap(8)
      .bg(t.popover)
      .text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (!checking()) closeOverlay(opts.overlay);
          cx.stop_propagation();
        }
      })
      .child(
        h_flex()
          .flex_none()
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(14)
              .font_semibold()
              .child(`Ordner wählen (${machineLabel})`),
          )
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(
        h_flex()
          .flex_none()
          .gap(6)
          .items_center()
          .child(
            navBtn("hw-discovery-up", "..", "Übergeordneter Ordner", !parentPath, (_e, evCx) => {
              if (parentPath) this.loadRemoteDirs(targetMachine, parentPath, evCx);
            }),
          )
          .child(
            navBtn("hw-discovery-home", "~", "Home-Verzeichnis", false, (_e, evCx) => {
              this.loadRemoteDirs(targetMachine, "", evCx);
            }),
          )
          .child(
            Input.new(this.discoveryInput)
              .flex_1()
              .h(30)
              .px(8)
              .rounded(7)
              .border_1()
              .border_color(t.input)
              .bg(t.background)
              .text_size(12)
              .text_color(t.foreground),
          )
          .child(
            navBtn("hw-discovery-go", "Los", "Ordner öffnen", false, (_e, evCx) => {
              this.loadRemoteDirs(targetMachine, this.discoveryPathText, evCx);
            }),
          ),
      )
      .when(Boolean(this.discoveryError), (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(11.5)
            .text_color(t.blocked)
            .child(this.discoveryError),
        ),
      )
      .child(
        v_flex()
          .id("hw-discovery-dirs")
          .flex_1()
          .min_h(0)
          .p(4)
          .gap(2)
          .rounded(8)
          .border_1()
          .border_color(t.border)
          .bg(t.background)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.remoteBrowserScroll)
          .when(Boolean(this.remoteBrowserLoading), (el) =>
            el.child(
              div()
                .px(8)
                .py(8)
                .text_size(12)
                .text_color(t.dim)
                .child("Lade Ordner…"),
            ),
          )
          .when(!this.remoteBrowserLoading && dirs.length === 0, (el) =>
            el.child(
              div()
                .px(8)
                .py(8)
                .text_size(12)
                .text_color(t.dim)
                .child("Keine Unterordner gefunden."),
            ),
          )
          .when(!this.remoteBrowserLoading && dirs.length > 0, (el) =>
            el.children(
              dirs.map((dir) =>
                h_flex()
                  .id(`hw-discovery-dir-${dir.path}`)
                  .h(28)
                  .px(8)
                  .gap(8)
                  .rounded(6)
                  .flex_none()
                  .items_center()
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click((_e, evCx) => {
                    this.loadRemoteDirs(targetMachine, dir.path, evCx);
                  })
                  .child(icon("folder", 13).text_color(t.accent))
                  .child(div().flex_1().min_w(0).truncate().text_size(12).child(dir.name)),
              ),
            ),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .pt(4)
          .gap(8)
          .justify_end()
          .child(
            h_flex()
              .id("hw-discovery-cancel")
              .h(30)
              .px(12)
              .items_center()
              .rounded(7)
              .border_1()
              .border_color(t.input)
              .bg(t.raised)
              .text_size(12)
              .cursor_pointer()
              .on_click(() => {
                if (!checking()) closeOverlay(opts.overlay);
              })
              .child("Abbrechen"),
          )
          .child(
            h_flex()
              .id("hw-discovery-save")
              .h(30)
              .px(12)
              .items_center()
              .rounded(7)
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .text_size(12)
              .font_medium()
              .cursor_pointer()
              .on_click((_e, cx) => this.submitDiscoveryPrompt(cx))
              .child("Diesen Ordner scannen"),
          ),
      );
  }

  renderRepoMenu(t) {
    const opts = props() ?? {};
    const openSpace = () => {
      if (checking()) return;
      closeOverlay(opts.overlay);
      run("space.new", { folder: opts.repoPath, machine: opts.machine ?? "" });
    };
    const hideRepo = () => {
      if (checking()) return;
      this.writeDiscoveryConfig(
        ignoreDiscoveredRepo(this.readDiscoveryConfig(), opts.folderId, opts.repoPath),
      );
      closeOverlay(opts.overlay);
    };
    return v_flex()
      .id("hw-repo-menu")
      .track_focus(this.focus)
      .w_full()
      .min_h(0)
      .p(6)
      .gap(2)
      .bg(t.popover)
      .text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (!checking()) closeOverlay(opts.overlay);
          cx.stop_propagation();
        }
      })
      .child(
        div()
          .px(8)
          .py(4)
          .text_size(11)
          .font_medium()
          .text_color(t.dim)
          .truncate()
          .child(opts.repoName ?? "Repository"),
      )
      .child(
        h_flex()
          .id("hw-repo-menu-open")
          .h(28)
          .px(8)
          .gap(8)
          .rounded(7)
          .items_center()
          .hover((s) => s.bg(t.hover))
          .cursor_pointer()
          .on_click(openSpace)
          .child(icon("plus", 13).text_color(t.muted))
          .child("Als Space öffnen"),
      )
      .child(
        h_flex()
          .id("hw-repo-menu-hide")
          .h(28)
          .px(8)
          .gap(8)
          .rounded(7)
          .items_center()
          .hover((s) => s.bg(t.hover))
          .cursor_pointer()
          .on_click(hideRepo)
          .child(icon("minus", 13).text_color(t.muted))
          .child("Ausblenden"),
      );
  }

  renderDiscoveredRepoRow(t, repo, { indent = 22 } = {}) {
    return h_flex()
      .id(`hw-discovered-${repo.folderId}-${repo.path}`)
      .h(26)
      .pl(indent)
      .pr(8)
      .gap(8)
      .rounded(7)
      .flex_none()
      .items_center()
      .opacity(0.68)
      .hover((s) => s.opacity(1).bg(t.hover))
      .cursor_pointer()
      .tooltip(`${repo.path} · Klick zum Öffnen als Space`)
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        this.openRepoMenu(repo);
      })
      .on_click(() => {
        if (!checking()) run("space.new", { folder: repo.path, machine: repo.machine ?? "" });
      })
      .child(icon(repo.isWorktree ? "git-branch" : "folder", 12).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(repo.name))
      .when(Boolean(repo.isWorktree), (el) =>
        el.child(div().flex_none().text_size(9.5).text_color(t.dim).child("wt")),
      );
  }

  renderDiscoverySubfolderRow(t, subfolder) {
    const statusIndicator = subfolder.folded ? folderStatusDot(t, subfolder.status, 6) : null;
    return h_flex()
      .id(`hw-subfolder-${subfolder.key}`)
      .h(24)
      .pl(18)
      .pr(8)
      .gap(5)
      .rounded(6)
      .flex_none()
      .items_center()
      .text_size(11.5)
      .font_medium()
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer()
      .on_click((_e, cx) => {
        if (checking()) return;
        const next = toggleSubfolderFold(readFoldedSubfolders(), subfolder.key);
        writeJsonStorage(FOLDED_SUBFOLDERS_KEY, next);
        cx.notify();
      })
      .child(icon(subfolder.folded ? "chevron-right" : "chevron-down", 10).text_color(t.dim))
      .child(icon("folder", 11.5).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().child(subfolder.label))
      .when(Boolean(statusIndicator), (el) => el.child(statusIndicator))
      .child(div().flex_none().px(4).text_size(10).text_color(t.dim).child(String(subfolder.totalCount)));
  }

  renderFolderRow(t, folder, narrow, { displayCount = null } = {}) {
    const toggle = (_e, cx) => {
      if (checking()) return;
      this.writeFolders(toggleFolderFold(this.readFolders(), folder.id));
      cx.notify();
    };
    const openMenu = (_e, cx) => {
      cx.stop_propagation();
      this.openFolderMenu(folder);
    };
    const isAuto = Boolean(folder.discoveryRoot);
    const isScanning = isAuto && this.scanningRoots.has(folder.id);
    const countLabel = isScanning
      ? "…"
      : String(
          displayCount !== null
            ? displayCount
            : folder.spaceCount + (isAuto ? (folder.discoveredRepos?.length ?? 0) : 0),
        );

    if (narrow) {
      const indicator = folderStatusDot(t, folder.status, 5);
      return h_flex()
        .flex_none()
        .justify_center()
        .child(
          h_flex()
            .id(`hw-folder-rail-${folder.id}`)
            .relative()
            .mt(3)
            .w(RAIL_CELL)
            .h(18)
            .gap(3)
            .rounded(5)
            .items_center()
            .justify_center()
            .text_color(folder.folded ? t.muted : t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .cursor_pointer()
            .tooltip(`${folder.name} (${countLabel})`)
            .on_mouse_down("right", openMenu)
            .on_click(toggle)
            .child(icon("folder", 11))
            .when(Boolean(indicator), (el) => el.child(indicator)),
        );
    }

    const statusIndicator = folder.folded ? folderStatusDot(t, folder.status, 7) : null;
    return h_flex()
      .id(`hw-folder-${folder.id}`)
      .h(28)
      .px(8)
      .gap(6)
      .rounded(7)
      .flex_none()
      .items_center()
      .text_size(12)
      .font_medium()
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer()
      .on_mouse_down("right", openMenu)
      .on_click(toggle)
      .child(icon(folder.folded ? "chevron-right" : "chevron-down", 11).text_color(t.dim))
      .child(icon("folder", 13).text_color(isAuto ? t.accent : t.dim))
      .child(div().flex_1().min_w(0).truncate().child(folder.name))
      .when(isAuto, (el) =>
        el.child(
          div()
            .id(`hw-folder-refresh-${folder.id}`)
            .flex_none()
            .px(4)
            .rounded(4)
            .text_size(10.5)
            .text_color(t.dim)
            .hover((s) => s.bg(t.selected).text_color(t.foreground))
            .tooltip(`Discovery Root neu scannen: ${folder.discoveryRoot.path}`)
            .on_click((_e, evCx) => {
              evCx.stop_propagation();
              this.attemptedRoots.delete(folder.discoveryRoot.folderId);
              this.scanDiscoveryRoot(folder.discoveryRoot, evCx);
            })
            .child("↻"),
        ),
      )
      .when(Boolean(statusIndicator), (el) => el.child(statusIndicator))
      .child(
        div()
          .flex_none()
          .px(5)
          .rounded(4)
          .text_size(10.5)
          .text_color(t.dim)
          .child(countLabel),
      );
  }

  renderMachineTelemetryBar(t, machineKeyStr, stats) {
    if (!stats) return null;
    const cells = [
      { key: "cpu", label: "CPU", value: stats.cpu, barColor: t.accent },
      { key: "gpu", label: "GPU", value: stats.gpu, barColor: t.ansi6 ?? t.accent },
      { key: "ram", label: "RAM", value: stats.ram, barColor: t.ansi4 ?? t.accent },
      { key: "disk", label: "DSK", value: stats.disk, barColor: t.ansi5 ?? t.working },
    ];
    return h_flex()
      .id(`hw-telemetry-${machineKeyStr}`)
      .px(6)
      .pb(6)
      .pt(2)
      .gap(4)
      .flex_none()
      .children(
        cells.map((cell) => {
          const val = cell.value;
          const hasVal = typeof val === "number";
          const pct = hasVal ? Math.max(0, Math.min(100, val)) : 0;
          const tone = telemetryTone(val);
          const valueColor =
            !hasVal || pct === 0
              ? t.dim
              : tone === "high"
                ? t.ansi5 ?? t.blocked
                : tone === "warn"
                  ? t.working
                  : t.foreground;
          const fillColor =
            tone === "high"
              ? t.ansi5 ?? t.blocked
              : tone === "warn"
                ? t.working
                : cell.barColor;
          return v_flex()
            .id(`hw-telemetry-${machineKeyStr}-${cell.key}`)
            .flex_1()
            .min_w(0)
            .px(6)
            .py(4)
            .gap(3)
            .rounded(6)
            .bg(t.raised)
            .border_1()
            .border_color(t.border)
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .gap(2)
                .child(div().text_size(9).text_color(t.dim).child(cell.label))
                .child(
                  div()
                    .text_size(10.5)
                    .font_medium()
                    .text_color(valueColor)
                    .child(hasVal ? `${pct}%` : "–"),
                ),
            )
            .child(
              h_flex()
                .h(2.5)
                .w_full()
                .rounded(2)
                .overflow_hidden()
                .bg(t.hover)
                .when(pct > 0, (bar) =>
                  bar
                    .child(div().h_full().flex_grow(pct).rounded(2).bg(fillColor))
                    .when(pct < 100, (b2) => b2.child(div().h_full().flex_grow(100 - pct))),
                ),
            );
        }),
      );
  }

  /** Original-Repo (`owner/repo`), wenn der Ordner ein Fork ist; stößt fehlende Abfragen an. */
  forkParentFor(machine, cwd, cx) {
    if (!cwd) return null;
    const target = normalizeMachine(machine);
    const key = forkCacheKey(target, cwd);
    const hit = this.forkCache[key];
    const fresh = hit && Date.now() - hit.at < FORK_TTL_MS;
    if (!fresh && cx && !checking() && this.alive && !this.pendingForkLookups.has(key)) {
      this.pendingForkLookups.add(key);
      const { command, args } = buildForkLookupCommand(cwd);
      cx.spawn(async (innerCx) => {
        let parent = hit?.parent ?? null;
        try {
          const res = await exec(command, args, { on: target ?? undefined, timeout: 8000 });
          parent = res.code === 0 ? parseForkParent(res.stdout) : null;
        } catch {
          // Maschine nicht erreichbar: letzten Stand behalten, nach Ablauf erneut versuchen.
        }
        this.pendingForkLookups.delete(key);
        if (!this.alive) return;
        this.forkCache[key] = { at: Date.now(), parent };
        innerCx.notify();
      });
    }
    return hit?.parent ?? null;
  }

  openForgeQuick({ mode = "repo", tab = "prs", spaceId = null, cwd = null } = {}) {
    if (checking()) return;
    if (spaceId) run("space.select", { id: spaceId });
    setShared(FORGE_OPEN_KEY, { mode, tab, spaceId, cwd, nonce: Date.now() });
    run("layout.select", { stack: "panel-body", child: "forge" });
    run("layout.show", { id: "panel" });
  }

  renderActiveCockpitSection(t, activeEntries, cx, aktivOrder = parseAktivOrder(null)) {
    if (!Array.isArray(activeEntries) || activeEntries.length === 0) return [];
    const repoUnreadMap = shared(FORGE_REPO_UNREAD_KEY);
    const forgeSummary = shared(FORGE_SUMMARY_KEY);
    const aktivIds = activeEntries.map((e) => e.space.id);
    const sortLabel = AKTIV_SORT_LABELS[aktivOrder.mode] ?? "Manuell";
    const header = h_flex()
      .id("hw-aktiv-head")
      .h(22)
      .px(6)
      .mb(4)
      .flex_none()
      .items_center()
      .justify_between()
      .child(div().text_size(10).font_semibold().text_color(t.dim).child("AKTIV"))
      .child(
        h_flex()
          .gap(4)
          .items_center()
          .child(
            h_flex()
              .id("hw-aktiv-sort-mode")
              .h(18)
              .px(5)
              .items_center()
              .rounded(4)
              .bg(aktivOrder.mode === "manual" ? t.hover : alphaHex(t.accent, "24"))
              .text_size(9.5)
              .font_medium()
              .text_color(aktivOrder.mode === "manual" ? t.dim : t.accent)
              .hover((s) => s.bg(t.selected).text_color(t.foreground))
              .cursor_pointer()
              .tooltip("Sortierung wechseln (Manuell · A–Z · Status)")
              .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
              .on_click((_e, evCx) => {
                evCx.stop_propagation();
                this.writeAktivOrder(cycleAktivSortMode(this.readAktivOrder()));
                evCx.notify();
              })
              .child(sortLabel),
          )
          .child(
            div()
              .px(5)
              .rounded(4)
              .bg(t.hover)
              .text_size(10)
              .text_color(t.dim)
              .child(String(activeEntries.length)),
          ),
      );

    const fromIndex = this.dragAktivId ? aktivIds.indexOf(this.dragAktivId) : -1;
    const fromEntry = fromIndex >= 0 ? activeEntries[fromIndex] : null;
    const isDragging = Boolean(this.dragAktivActive && fromEntry);
    const dragBanner = isDragging
      ? [
          h_flex()
            .id("hw-aktiv-drag-banner")
            .h(24)
            .px(8)
            .mb(6)
            .gap(6)
            .flex_none()
            .items_center()
            .rounded(6)
            .bg(alphaHex(t.accent, "24"))
            .border_1()
            .border_color(alphaHex(t.accent, "77"))
            .text_size(10.5)
            .font_medium()
            .text_color(t.accent)
            .child(div().flex_none().child("↕"))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .child(`Verschieben: ${fromEntry.space.name} — auf Zielkarte loslassen`),
            ),
        ]
      : [];
    const cards = activeEntries.map((entry, cardIndex) => {
      const { space, agents: cardAgents, cwd, mergedCount, machineKey: mKey, machineColor: mColor, pinned } = entry;
      const isSource = isDragging && this.dragAktivId === space.id;
      const isDropTarget = isDragging && this.dragAktivOver === space.id && this.dragAktivId !== space.id;
      const isIncompatible =
        isDragging && fromEntry && Boolean(fromEntry.pinned) !== Boolean(entry.pinned);
      const statusDotColor =
        space.status === "blocked"
          ? t.blocked
          : space.status === "done"
            ? t.done
            : space.status === "working"
              ? t.working
              : space.active
                ? t.accent
                : null;
      const branchText = space.branch || "main";
      const summary = forgeSummary?.bySpace?.[space.id] ?? null;
      const forkParent =
        this.forkParentFor(space.machine, cwd, cx) ??
        summary?.targets?.find((tgt) => tgt.role === "upstream")?.fullName ??
        null;
      const isFork = Boolean(forkParent || summary?.isFork);
      const prsCount = summary?.prs?.total ?? 0;
      const prsLabel =
        prsCount > 0 ? `PRs · ${summary.prs.capped ? `${prsCount}+` : prsCount}` : "PRs";
      const issuesCount = summary?.issues?.total ?? 0;
      const issuesLabel =
        issuesCount > 0 ? `Issues · ${summary.issues.capped ? `${issuesCount}+` : issuesCount}` : "Issues";
      const repoUnread =
        summary?.notifs
          ? Number(summary.notifs.total) || 0
          : Number(repoUnreadMap?.[String(space.name ?? "").toLowerCase()]) || 0;
      const breakdown = (bucket) =>
        summary?.isFork && bucket
          ? ` (Fork: ${bucket.fork} · Upstream: ${bucket.upstream})`
          : "";

      return v_flex()
        .id(`hw-aktiv-card-${space.id}`)
        .relative()
        .flex_none()
        .rounded(9)
        .bg(
          isSource
            ? alphaHex(t.accent, "18")
            : isDropTarget
              ? t.hover
              : t.raised,
        )
        .border_1()
        .border_color(
          isSource
            ? t.accent
            : isDropTarget
              ? alphaHex(t.accent, "99")
              : space.active
                ? alphaHex(t.accent, "66")
                : t.border,
        )
        .p(8)
        .mb(6)
        .gap(4)
        .when(isSource, (el) => el.opacity(0.7))
        .when(isIncompatible, (el) => el.opacity(0.4))
        .when(isDropTarget, (el) =>
          el.child(
            h_flex()
              .absolute()
              .left(0)
              .right(0)
              .h(4)
              .items_center()
              .when(fromIndex < cardIndex, (line) => line.bottom(-5))
              .when(fromIndex > cardIndex, (line) => line.top(-5))
              .child(div().size(8).rounded_full().flex_none().bg(t.accent))
              .child(div().flex_1().h(3).rounded(2).bg(t.accent)),
          ),
        )
        .on_mouse_move((e, evCx) => {
          if (this.dragAktivId === null) return;
          const movedEnough = Boolean(
            this.dragAktivStart &&
              e?.position &&
              Math.hypot(
                (Number(e.position.x) || 0) - this.dragAktivStart.x,
                (Number(e.position.y) || 0) - this.dragAktivStart.y,
              ) >= 5,
          );
          const sameGroup = Boolean(
            fromEntry && Boolean(fromEntry.pinned) === Boolean(entry.pinned),
          );
          const nextOver = sameGroup ? space.id : null;
          const nextActive =
            this.dragAktivActive ||
            movedEnough ||
            (nextOver !== null && nextOver !== this.dragAktivId);
          if (this.dragAktivOver !== nextOver || this.dragAktivActive !== nextActive) {
            this.dragAktivOver = nextOver;
            this.dragAktivActive = nextActive;
            evCx.notify();
          }
        })
        .on_mouse_up("left", (_e, evCx) => {
          const from = this.dragAktivId;
          const over = this.dragAktivOver;
          this.dragAktivId = null;
          this.dragAktivOver = null;
          this.dragAktivStart = null;
          this.dragAktivActive = false;
          if (from && over === space.id && from !== space.id) {
            this.writeAktivOrder(
              reorderAktivSpace(this.readAktivOrder(), aktivIds, from, space.id),
            );
          } else if (from === space.id && !checking()) {
            run("space.select", { id: space.id });
          }
          evCx.stop_propagation();
          evCx.notify();
        })
        .child(
          v_flex()
            .id(`hw-aktiv-space-${space.id}`)
            .gap(2)
            .cursor_pointer()
            .on_mouse_down("left", (e) => {
              this.dragAktivId = space.id;
              this.dragAktivOver = space.id;
              this.dragAktivActive = false;
              this.dragAktivStart = e?.position
                ? { x: Number(e.position.x) || 0, y: Number(e.position.y) || 0 }
                : null;
            })
            .on_mouse_down("right", (_e, cx) => {
              cx.stop_propagation();
              this.openSpaceMenu(space, { fromAktiv: true, aktivIds });
            })
            .child(
              h_flex()
                .items_center()
                .gap(6)
                .child(
                  div()
                    .flex_none()
                    .text_size(11)
                    .text_color(isSource ? t.accent : t.dim)
                    .tooltip("Ziehen zum Umsortieren")
                    .child("⋮⋮"),
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(13)
                    .font_semibold()
                    .text_color(t.foreground)
                    .child(space.name),
                )
                .when(isSource, (el) =>
                  el.child(
                    div()
                      .flex_none()
                      .px(5)
                      .py(1)
                      .rounded(4)
                      .bg(alphaHex(t.accent, "28"))
                      .text_size(9.5)
                      .font_medium()
                      .text_color(t.accent)
                      .child("↕ Zieht"),
                  ),
                )
                .when(Boolean(pinned), (el) =>
                  el.child(
                    div()
                      .flex_none()
                      .text_size(10)
                      .text_color(t.accent)
                      .tooltip("Angepinnt")
                      .child("★"),
                  ),
                )
                .when(mergedCount > 1, (el) =>
                  el.child(
                    div()
                      .flex_none()
                      .text_size(10)
                      .text_color(t.dim)
                      .child(`×${mergedCount}`),
                  ),
                )
                .when(Boolean(statusDotColor), (el) =>
                  el.child(div().size(7).rounded_full().flex_none().bg(statusDotColor)),
                ),
            )
            .child(
              h_flex()
                .items_center()
                .gap(5)
                .child(icon("git-branch", 11).text_color(t.dim))
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(11)
                    .text_color(t.dim)
                    .child(branchText),
                )
                .when(isFork, (el) =>
                  el.child(
                    h_flex()
                      .id(`hw-aktiv-fork-${space.id}`)
                      .flex_none()
                      .h(16)
                      .px(5)
                      .gap(3)
                      .items_center()
                      .rounded(4)
                      .border_1()
                      .border_color(t.border)
                      .text_size(9.5)
                      .text_color(t.dim)
                      .tooltip(forkParent ? `Fork von ${forkParent}` : "Fork")
                      .child(forkIcon(9).text_color(t.dim))
                      .child("Fork"),
                  ),
                )
                .when(
                  Array.isArray(entry.machinePills) && entry.machinePills.length > 0,
                  (el) =>
                    el.child(
                      h_flex()
                        .flex_none()
                        .gap(3)
                        .items_center()
                        .children(
                          entry.machinePills.map((pill) =>
                            h_flex()
                              .id(`hw-aktiv-mpill-${space.id}-${pill.machineKey}`)
                              .h(16)
                              .px(5)
                              .gap(3)
                              .flex_none()
                              .items_center()
                              .rounded(4)
                              .cursor_pointer()
                              .opacity(pill.isOpen ? 1 : 0.6)
                              .bg(pill.color ? alphaHex(pill.color, pill.isOpen ? "26" : "14") : t.hover)
                              .text_color(pill.color ?? (pill.isOpen ? t.foreground : t.muted))
                              .text_size(9.5)
                              .font_medium()
                              .hover((s) => s.opacity(1))
                              .tooltip(
                                pill.isOpen
                                  ? `${pill.machineKey} · Fokus wechseln`
                                  : `${pill.machineKey} · Als Space öffnen`,
                              )
                              .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
                              .on_click((_e, evCx) => {
                                evCx.stop_propagation();
                                if (checking()) return;
                                const cmd = resolveMachinePillClick(pill);
                                if (cmd) run(cmd.command, cmd.args);
                              })
                              .when(Boolean(pill.color), (pEl) =>
                                pEl.child(div().size(5).rounded_full().flex_none().bg(pill.color)),
                              )
                              .child(pill.machineKey),
                          ),
                        ),
                    ),
                )
                .when(
                  !(Array.isArray(entry.machinePills) && entry.machinePills.length > 0) &&
                    Boolean(mColor),
                  (el) =>
                    el.child(
                      div()
                        .flex_none()
                        .h(16)
                        .px(5)
                        .rounded(4)
                        .bg(alphaHex(mColor, "24"))
                        .text_size(9.5)
                        .font_medium()
                        .text_color(mColor)
                        .flex()
                        .items_center()
                        .child(mKey),
                    ),
                ),
            ),
        )
        .child(
          h_flex()
            .id(`hw-aktiv-forge-${space.id}`)
            .gap(4)
            .pt(1)
            .child(
              h_flex()
                .id(`hw-aktiv-forge-prs-${space.id}`)
                .h(18)
                .px(6)
                .items_center()
                .rounded(5)
                .bg(t.hover)
                .text_size(10)
                .text_color(prsCount > 0 ? t.foreground : t.dim)
                .hover((s) => s.bg(t.selected).text_color(t.foreground))
                .cursor_pointer()
                .tooltip(`PRs für ${space.name} öffnen${breakdown(summary?.prs)}`)
                .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
                .on_click((_e, evCx) => {
                  evCx.stop_propagation();
                  this.openForgeQuick({ mode: "repo", tab: "prs", spaceId: space.id, cwd });
                })
                .child(prsLabel),
            )
            .child(
              h_flex()
                .id(`hw-aktiv-forge-issues-${space.id}`)
                .h(18)
                .px(6)
                .items_center()
                .rounded(5)
                .bg(t.hover)
                .text_size(10)
                .text_color(issuesCount > 0 ? t.foreground : t.dim)
                .hover((s) => s.bg(t.selected).text_color(t.foreground))
                .cursor_pointer()
                .tooltip(`Issues für ${space.name} öffnen${breakdown(summary?.issues)}`)
                .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
                .on_click((_e, evCx) => {
                  evCx.stop_propagation();
                  this.openForgeQuick({ mode: "repo", tab: "issues", spaceId: space.id, cwd });
                })
                .child(issuesLabel),
            )
            .child(
              h_flex()
                .id(`hw-aktiv-forge-notif-${space.id}`)
                .h(18)
                .px(6)
                .items_center()
                .rounded(5)
                .bg(t.hover)
                .text_size(10)
                .text_color(repoUnread > 0 ? t.accent : t.dim)
                .hover((s) => s.bg(t.selected).text_color(t.foreground))
                .cursor_pointer()
                .tooltip(`Notifications für ${space.name} öffnen${breakdown(summary?.notifs)}`)
                .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
                .on_click((_e, evCx) => {
                  evCx.stop_propagation();
                  this.openForgeQuick({ mode: "repo", tab: "notifications", spaceId: space.id, cwd });
                })
                .child(repoUnread > 0 ? `Notif · ${repoUnread}` : "Notif"),
            ),
        )
        .child(
          v_flex()
            .mt(2)
            .pl(8)
            .border_l(1.5)
            .border_color(t.border)
            .gap(4)
            .children(
              cardAgents.map((agentEntry) => {
                const { agent, meta } = agentEntry;
                const pic = appIcon(agent.program, 13, t);
                const title = agent.tab_name || agent.title || agent.program?.name || agent.address;
                const titleColor =
                  agent.focused || agent.status === "working" || agent.status === "blocked"
                    ? t.foreground
                    : t.muted;
                const pctColor =
                  meta.contextPct >= 85
                    ? t.blocked
                    : meta.contextPct >= 60
                      ? t.working
                      : t.ansi2;
                const showAgentMachine =
                  Array.isArray(entry.machinePills) && entry.machinePills.length > 1;
                const agentMColor = showAgentMachine ? agentEntry.machineColor : null;
                return v_flex()
                  .id(`hw-aktiv-agent-${agent.address}`)
                  .relative()
                  .py(2)
                  .pl(agentMColor ? 8 : 4)
                  .pr(4)
                  .rounded(5)
                  .gap(1)
                  .when(agent.focused, (el) => el.bg(t.selected))
                  .hover((s) => s.bg(t.hover))
                  .cursor_pointer()
                  .on_mouse_down("left", (_e, evCx) => evCx.stop_propagation())
                  .on_click(() => {
                    if (!checking()) run("agent.focus", { terminal: agent.address });
                  })
                  .when(Boolean(agentMColor), (el) =>
                    el.child(
                      div()
                        .absolute()
                        .left(1)
                        .top(3)
                        .bottom(3)
                        .w(2.5)
                        .rounded(2)
                        .bg(agentMColor),
                    ),
                  )
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .when(Boolean(pic), (el) => el.child(pic))
                      .child(
                        div()
                          .flex_1()
                          .min_w(0)
                          .truncate()
                          .text_size(12)
                          .text_color(titleColor)
                          .child(title),
                      )
                      .when(showAgentMachine && Boolean(agentEntry.machineKey), (el) =>
                        el.child(
                          div()
                            .flex_none()
                            .h(14)
                            .px(4)
                            .rounded(4)
                            .bg(agentMColor ? alphaHex(agentMColor, "22") : t.hover)
                            .text_size(9)
                            .font_medium()
                            .text_color(agentMColor ?? t.dim)
                            .flex()
                            .items_center()
                            .child(agentEntry.machineKey),
                        ),
                      )
                      .child(statusMark(t, agent.status, true)),
                  )
                  .child(
                    meta.kind === "report"
                      ? h_flex()
                          .pl(19)
                          .gap(3)
                          .min_w(0)
                          .overflow_hidden()
                          .text_size(10.2)
                          .child(div().flex_none().text_color(t.dim).child(meta.cwdShort))
                          .when(Boolean(meta.model), (el) =>
                            el.child(div().min_w(0).truncate().text_color(t.dim).child(`· ${meta.model}`)),
                          )
                          .when(Boolean(meta.effort), (el) =>
                            el.child(div().flex_none().text_color(t.dim).child(`· ${meta.effort}`)),
                          )
                          .when(meta.contextPct !== null, (el) =>
                            el.child(
                              div()
                                .flex_none()
                                .text_color(pctColor)
                                .child(`· ${meta.contextPct}%`),
                            ),
                          )
                          .when(Boolean(meta.age), (el) =>
                            el.child(div().flex_none().text_color(t.dim).child(`· ${meta.age}`)),
                          )
                          .when(Boolean(meta.cacheExpired), (el) =>
                            el.child(div().flex_none().text_color(t.blocked).child("exp.")),
                          )
                      : h_flex()
                          .pl(19)
                          .gap(3)
                          .min_w(0)
                          .overflow_hidden()
                          .text_size(10.2)
                          .child(div().min_w(0).truncate().text_color(t.dim).child(meta.text))
                          .when(Boolean(meta.age), (el) =>
                            el.child(div().flex_none().text_color(t.dim).child(`· ${meta.age}`)),
                          ),
                  );
              }),
            ),
        );
    });

    return [header, ...dragBanner, ...cards, div().h(1).my(6).mx(4).flex_none().bg(t.border)];
  }

  renderMachineGroup(t, group, { narrow, showHeaders, markMode, colors, agentsBySpace, now, foldersState, allAgents, machineColors, colorsEnabled, homeDir = null, hideNestedAgents = false }) {
    const mColor = resolveMachineColor(group.name, machineColors, { enabled: colorsEnabled, themeColors: t });
    const stats = this.machineTelemetry[group.key] ?? null;
    const head = h_flex()
      .id(`hw-machine-${group.key}`)
      .h(26)
      .mt(4)
      .flex_none()
      .px(narrow ? 0 : 6)
      .gap(6)
      .items_center()
      .rounded(6)
      .text_size(10.5)
      .font_semibold()
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(narrow, (el) =>
        el.mt(4).w(RAIL_CELL).justify_center().tooltip(
          group.isLocal ? "This computer" : `${group.label} · ${group.connected ? "connected" : group.state}`,
        ),
      )
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        this.openMachineColorMenu(group.key, group.label);
      })
      .on_click((_e, cx) => {
        const next = toggleMachineFold(readFoldedMachines(), group.key);
        writeJsonStorage("machines.folded", next);
        cx.notify();
      })
      .when(Boolean(mColor) && !narrow, (el) =>
        el.child(div().size(6).rounded_full().flex_none().bg(mColor)),
      )
      .child(icon(group.isLocal ? "monitor" : "server", 12).text_color(t.dim))
      .when(!narrow, (el) =>
        el
          .child(div().flex_1().min_w(0).truncate().child(group.label.toUpperCase()))
          .when(stats?.watts !== null && stats?.watts !== undefined, (w) =>
            w.child(div().flex_none().text_size(10).font_normal().text_color(t.dim).child(`⚡${stats.watts}W`)),
          )
          .when(stats?.tempC !== null && stats?.tempC !== undefined, (tp) =>
            tp.child(div().flex_none().text_size(10).font_normal().text_color(t.dim).child(`${stats.tempC}°`)),
          )
          .child(
            div()
              .id(`hw-machine-scan-${group.key}`)
              .flex_none()
              .px(3)
              .py(2)
              .rounded(4)
              .text_color(t.dim)
              .hover((s) => s.bg(t.selected).text_color(t.foreground))
              .tooltip(`Ordner auf ${group.label} scannen`)
              .on_click((_e, cx) => {
                cx.stop_propagation();
                if (group.isLocal) this.addDiscoveryRootLocal(cx);
                else this.openDiscoveryPrompt({ machine: group.name });
              })
              .child(icon("folder-plus", 12)),
          )
          .child(
            div()
              .id(`hw-machine-add-${group.key}`)
              .flex_none()
              .px(3)
              .rounded(4)
              .hover((s) => s.bg(t.selected).text_color(t.foreground))
              .tooltip(`New space on ${group.label}`)
              .on_click((_e, cx) => {
                cx.stop_propagation();
                if (!checking()) run("space.new", { machine: group.name ?? "" });
              })
              .child("+"),
          )
          .child(div().size(6).rounded_full().flex_none().bg(group.connected ? t.ansi2 : t.dim))
          .child(icon(group.folded ? "chevron-right" : "chevron-down", 11)),
      );

    const spaceItems = [];
    if (!group.folded && !narrow && stats) {
      const bar = this.renderMachineTelemetryBar(t, group.key, stats);
      if (bar) spaceItems.push(bar);
    }
    if (!group.folded) {
      const baseSections = buildFolderSections(foldersState, group.spaces, allAgents, {
        machine: group.name,
      });
      const sections = mergeDiscoveredIntoFolders({
        folderSections: baseSections,
        discoveryConfig: this.readDiscoveryConfig(),
        scanCache: this.discoveryCache,
        spaces: group.spaces,
        narrow,
      });
      const pushConsolidated = (item, insideFolder, indent = null) => {
        const mark = spaceMark(item.space, {
          mode: markMode,
          color: colors[item.space.id],
          themeColors: t,
        });
        const spaceAgents = !narrow && !hideNestedAgents && agentsBySpace ? item.agents : [];
        spaceItems.push(
          ...this.renderSpaceRow(t, item.space, mark, narrow, spaceAgents, now, {
            insideFolder,
            indent,
            machineColor: null,
            mergedCount: item.mergedCount,
            monochromeTree: !narrow,
            hasActiveAgents: item.agents.length > 0,
          }),
        );
      };

      const looseSpaces = sections.entries
        .filter((entry) => entry.kind === "space")
        .map((entry) => entry.space);
      const consolidatedLoose = consolidateSpacesByFolder(looseSpaces, agentsBySpace, {
        changed: this.changed,
        homeDir,
      });
      const looseGroupBySpaceId = new Map();
      for (const item of consolidatedLoose) {
        for (const id of item.mergedSpaceIds) {
          looseGroupBySpaceId.set(id, item);
        }
      }
      const emittedLooseKeys = new Set();

      for (const entry of sections.entries) {
        if (entry.kind === "folder") {
          const { folder } = entry;
          const consolidatedFolder = consolidateSpacesByFolder(folder.spaces, agentsBySpace, {
            changed: this.changed,
            homeDir,
          });
          const discoveredCount = !narrow && Array.isArray(folder.discoveredRepos) ? folder.discoveredRepos.length : 0;
          const displayCount = consolidatedFolder.length + (folder.discoveryRoot ? discoveredCount : 0);
          spaceItems.push(this.renderFolderRow(t, folder, narrow, { displayCount }));
          // In the 44 px Sidebar Rail, all spaces remain reachable even if a folder is folded.
          if (narrow || !folder.folded) {
            if (!narrow && folder.discoveryRoot) {
              const grouped = groupDiscoverySubfolders({
                folderId: folder.id,
                rootPath: folder.discoveryRoot.path,
                consolidatedSpaces: consolidatedFolder,
                discoveredRepos: folder.discoveredRepos ?? [],
                foldedSubfolders: readFoldedSubfolders(),
              });
              for (const item of grouped.directSpaces) {
                pushConsolidated(item, true, 22);
              }
              for (const repo of grouped.directRepos) {
                spaceItems.push(this.renderDiscoveredRepoRow(t, repo, { indent: 22 }));
              }
              for (const subfolder of grouped.subfolders) {
                spaceItems.push(this.renderDiscoverySubfolderRow(t, subfolder));
                if (!subfolder.folded) {
                  for (const item of subfolder.spaces) {
                    pushConsolidated(item, true, 30);
                  }
                  for (const repo of subfolder.repos) {
                    spaceItems.push(this.renderDiscoveredRepoRow(t, repo, { indent: 30 }));
                  }
                }
              }
            } else {
              for (const item of consolidatedFolder) {
                pushConsolidated(item, true);
              }
              if (!narrow && Array.isArray(folder.discoveredRepos)) {
                for (const repo of folder.discoveredRepos) {
                  spaceItems.push(this.renderDiscoveredRepoRow(t, repo));
                }
              }
            }
          }
        } else {
          const item = looseGroupBySpaceId.get(entry.space.id);
          if (!item || emittedLooseKeys.has(item.space.id)) continue;
          emittedLooseKeys.add(item.space.id);
          pushConsolidated(item, false);
        }
      }
    }

    if (!showHeaders) return spaceItems;
    const headerItem = narrow ? h_flex().flex_none().justify_center().child(head) : head;
    return [headerItem, ...spaceItems];
  }

  ensureManualRemotes(allSpaces, allAgents, allPanes, cx) {
    if (checking() || !this.alive) return;
    const agentsBySpace = new Map();
    for (const agent of Array.isArray(allAgents) ? allAgents : []) {
      if (!agent?.space) continue;
      if (!agentsBySpace.has(agent.space)) agentsBySpace.set(agent.space, []);
      agentsBySpace.get(agent.space).push({ agent });
    }
    const homeDir = safeHome();
    for (const space of Array.isArray(allSpaces) ? allSpaces : []) {
      const liveFolder =
        resolveEntryCwd({ space, agents: agentsBySpace.get(space.id) ?? [] }, allPanes) ??
        space?.folder;
      if (!liveFolder || liveFolder === "~" || liveFolder === "/" || liveFolder === homeDir) continue;
      const cleanFolder = String(liveFolder).replace(/\/+$/, "");
      if (/^\/(?:home|Users)\/[^/]+$/.test(cleanFolder)) continue;
      const machine = normalizeMachine(space.machine);
      const key = `${machine ?? "local"}::${cleanFolder}`;
      if (Object.hasOwn(this.remoteCache, key) || this.pendingRemoteLookups.has(key)) continue;
      this.pendingRemoteLookups.add(key);
      const { command, args } = buildManualRemoteLookupCommand(cleanFolder);
      cx.spawn(async (innerCx) => {
        try {
          const res = await exec(command, args, { on: machine ?? undefined, timeout: 8000 });
          if (!this.alive || checking()) return;
          const parts = String(res.stdout ?? "").trim().split("\t");
          const isGit = res.code === 0 && parts[0] === "git";
          const remoteUrl = isGit ? (parts[1] ?? "").trim() || null : null;
          this.remoteCache = { ...this.remoteCache, [key]: { isGit, remoteUrl } };
          writeJsonStorage(MANUAL_REMOTE_CACHE_KEY, this.remoteCache);
          innerCx.notify();
        } catch {
          // Leave uncached for later retry when machine reconnects.
        } finally {
          this.pendingRemoteLookups.delete(key);
        }
      });
    }
  }

  toggleUnifiedFolder(folderKey, cx) {
    if (checking()) return;
    const current = new Set(readUnifiedExpandedFolders());
    if (current.has(folderKey)) current.delete(folderKey);
    else current.add(folderKey);
    writeJsonStorage(UNIFIED_EXPANDED_FOLDERS_KEY, [...current]);
    cx.notify();
  }

  renderUnifiedRepoRow(t, repo, now, { insideFolder = false, indent = null, showAgents = true, colorsEnabled = true } = {}) {
    const showPills = shouldShowTreePills(repo);
    const pills = showPills
      ? (repo.pills ?? []).map((pill) =>
          h_flex()
            .id(`hw-upill-${repo.key}-${pill.machineKey}`)
            .h(16)
            .px(5)
            .gap(3)
            .flex_none()
            .items_center()
            .rounded(4)
            .cursor_pointer()
            .opacity(pill.isOpen ? 1 : 0.55)
            .bg(pill.color ? alphaHex(pill.color, pill.isOpen ? "26" : "14") : t.hover)
            .text_color(pill.color ?? (pill.isOpen ? t.foreground : t.muted))
            .text_size(9.5)
            .font_medium()
            .hover((s) => s.opacity(1))
            .tooltip(
              pill.isOpen
                ? `${pill.machineKey} · Fokus wechseln`
                : `${pill.machineKey} · Lazy als Space öffnen`,
            )
            .on_click((_e, evCx) => {
              evCx.stop_propagation();
              if (checking()) return;
              const cmd = resolveMachinePillClick(pill);
              if (cmd) run(cmd.command, cmd.args);
            })
            .when(Boolean(pill.color), (el) =>
              el.child(div().size(5).rounded_full().flex_none().bg(pill.color)),
            )
            .child(pill.machineKey),
        )
      : [];

    const hasAgents = Array.isArray(repo.agents) && repo.agents.length > 0;
    const head = h_flex()
      .id(`hw-urepo-${repo.key}`)
      .h(26)
      .pl(indent !== null ? indent : insideFolder ? 20 : 8)
      .pr(8)
      .gap(6)
      .rounded(7)
      .flex_none()
      .items_center()
      .opacity(repo.hasOpenSpace ? 1 : 0.72)
      .hover((s) => s.opacity(1).bg(t.hover))
      .cursor_pointer()
      .on_click(() => {
        if (checking()) return;
        const cmd = resolveUnifiedRepoClick(repo);
        if (cmd) run(cmd.command, cmd.args);
      })
      .child(
        icon(repo.hasWorktrees ? "git-branch" : "folder", 12).text_color(
          repo.hasOpenSpace ? t.foreground : t.dim,
        ),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12)
          .text_color(repo.hasOpenSpace ? t.foreground : t.muted)
          .child(repo.name),
      )
      .children(pills)
      .when(hasAgents && repo.status !== "blocked" && repo.status !== "done", (el) =>
        el.child(div().size(5).rounded_full().flex_none().bg(t.accent)),
      )
      .when(repo.status === "blocked" || repo.status === "done", (el) =>
        el.child(div().size(7).rounded_full().flex_none().bg(t[repo.status] ?? t.dim)),
      );

    if (!showAgents || !repo.agents?.length) return [head];
    const agentRows = repo.agents.flatMap((entry) =>
      this.renderAgentRow(
        t,
        {
          agent: entry.agent,
          helpers: [],
          folded: true,
          forced: false,
          ageAt: this.changed?.[entry.agent.address]?.at ?? null,
        },
        now,
        {
          nestedUnderSpace: true,
          compact: true,
          machineColor: colorsEnabled ? entry.machineColor : null,
          machineLabel: entry.machineKey,
          showMachinePill: colorsEnabled,
        },
      ),
    );
    return [head, ...agentRows];
  }

  renderSpaces(t, narrow, opts, allSpaces, allAgents, allTerminals, now, foldersState, cx) {
    this.ensureDiscoveryRootsScanned(cx);
    const homeDir = safeHome();
    const existingColors = shared("space.colors") ?? {};
    const assigned = assignSpaceColors(allSpaces, existingColors, { homeDir });
    if (assigned.changed && !checking()) setShared("space.colors", assigned.colors);

    const foldedMachines = readFoldedMachines();
    const groups = groupSpacesByMachine(allSpaces, {
      coreMachines: this.coreMachines,
      foldedMachines,
      machineStates: machines(),
    });
    const showHeaders = groups.length > 1;
    const markMode = opts.space_marks === "color" ? "color" : "letter";
    const embedAgents = opts.agents !== "list";
    const agentsBySpace = embedAgents
      ? buildSpaceAgentsMap({
          agents: allAgents,
          terminals: allTerminals,
          helperMode: opts.helpers === "folded" ? "folded" : "show",
          helperFolds: readHelperFolds(),
          changed: this.changed,
        })
      : null;

    const machineColors = shared(MACHINE_COLORS_KEY) ?? {};
    const colorsEnabled = isMachineColorsEnabled(opts);
    const sidebarView = shared(SIDEBAR_VIEW_KEY) === "repos" ? "repos" : "machines";

    const allPanes = panes();
    let children;
    if (sidebarView === "repos" && !narrow) {
      if (cx) this.ensureManualRemotes(allSpaces, allAgents, allPanes, cx);
      const aktivOrder = embedAgents ? this.readAktivOrder() : null;
      const unified = buildUnifiedRepoView({
        spaces: allSpaces,
        agents: allAgents,
        terminals: allTerminals,
        panes: allPanes,
        discoveryCache: this.discoveryCache,
        manualRemoteCache: this.remoteCache,
        discoveryConfig: this.readDiscoveryConfig(),
        spaceFolders: foldersState,
        machineColors,
        colorsEnabled,
        themeColors: t,
        changed: this.changed,
        homeDir,
        now,
        aktivOrder,
      });
      const expandedFolders = new Set(readUnifiedExpandedFolders());
      const foldedSubfolders = new Set(readFoldedSubfolders());
      const aktivItems = embedAgents
        ? this.renderActiveCockpitSection(t, unified.activeEntries, cx, aktivOrder)
        : [];
      children = [...aktivItems];

      for (const fg of unified.folders) {
        const isExpanded = expandedFolders.has(fg.key);
        const statusIndicator = !isExpanded ? folderStatusDot(t, fg.status, 7) : null;
        children.push(
          h_flex()
            .id(`hw-ufolder-${fg.key}`)
            .h(28)
            .px(8)
            .gap(6)
            .rounded(7)
            .flex_none()
            .items_center()
            .text_size(12)
            .font_medium()
            .text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .cursor_pointer()
            .on_click((_e, evCx) => this.toggleUnifiedFolder(fg.key, evCx))
            .child(icon(isExpanded ? "chevron-down" : "chevron-right", 11).text_color(t.dim))
            .child(icon("folder", 13).text_color(t.accent))
            .child(div().flex_1().min_w(0).truncate().child(fg.name))
            .when(Boolean(statusIndicator), (el) => el.child(statusIndicator))
            .child(div().text_size(10.5).text_color(t.dim).child(String(fg.repos.length))),
        );
        if (!isExpanded) continue;
        for (const repo of fg.directRepos ?? fg.repos) {
          children.push(
            ...this.renderUnifiedRepoRow(t, repo, now, {
              insideFolder: true,
              indent: 22,
              showAgents: false,
              colorsEnabled,
            }),
          );
        }
        for (const sub of fg.subfolders ?? []) {
          const subFolded = foldedSubfolders.has(sub.key);
          const subIndicator = subFolded ? folderStatusDot(t, sub.status, 6) : null;
          children.push(
            h_flex()
              .id(`hw-usub-${sub.key}`)
              .h(26)
              .pl(20)
              .pr(8)
              .gap(6)
              .rounded(7)
              .flex_none()
              .items_center()
              .text_size(11.5)
              .font_medium()
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .cursor_pointer()
              .on_click((_e, evCx) => {
                if (checking()) return;
                writeJsonStorage(
                  FOLDED_SUBFOLDERS_KEY,
                  toggleSubfolderFold(readFoldedSubfolders(), sub.key),
                );
                evCx.notify();
              })
              .child(icon(subFolded ? "chevron-right" : "chevron-down", 10).text_color(t.dim))
              .child(icon("folder", 12).text_color(t.dim))
              .child(div().flex_1().min_w(0).truncate().child(sub.name))
              .when(Boolean(subIndicator), (el) => el.child(subIndicator))
              .child(div().text_size(10).text_color(t.dim).child(String(sub.repos.length))),
          );
          if (subFolded) continue;
          for (const repo of sub.repos) {
            children.push(
              ...this.renderUnifiedRepoRow(t, repo, now, {
                insideFolder: true,
                indent: 32,
                showAgents: false,
                colorsEnabled,
              }),
            );
          }
        }
      }
      for (const repo of unified.ungroupedRepos) {
        children.push(
          ...this.renderUnifiedRepoRow(t, repo, now, {
            insideFolder: false,
            showAgents: false,
            colorsEnabled,
          }),
        );
      }
      if (unified.otherSpaces.length > 0) {
        children.push(
          h_flex()
            .id("hw-uother-head")
            .h(26)
            .px(8)
            .mt(4)
            .flex_none()
            .items_center()
            .text_size(11)
            .font_medium()
            .text_color(t.dim)
            .child("Sonstige"),
        );
        for (const other of unified.otherSpaces) {
          const mark = spaceMark(other.space, {
            mode: markMode,
            color: assigned.colors[other.space.id],
            themeColors: t,
          });
          children.push(
            ...this.renderSpaceRow(t, other.space, mark, false, [], now, {
              insideFolder: false,
              machineColor: other.machineColor,
              monochromeTree: true,
              hasActiveAgents: (other.agents?.length ?? 0) > 0,
            }),
          );
        }
      }
    } else {
      const showAktiv = !narrow && embedAgents;
      const aktivOrder = showAktiv ? this.readAktivOrder() : null;
      const aktivItems = showAktiv
        ? this.renderActiveCockpitSection(
            t,
            buildActiveCockpitEntries({
              spaces: allSpaces,
              coreMachines: this.coreMachines,
              agentsBySpace,
              terminals: allTerminals,
              panes: panes(),
              changed: this.changed,
              homeDir,
              now,
              getMachineColor: (m) =>
                resolveMachineColor(m, machineColors, { enabled: colorsEnabled, themeColors: t }),
              aktivOrder,
            }),
            cx,
            aktivOrder,
          )
        : [];
      const machineItems = groups.flatMap((group) =>
        this.renderMachineGroup(t, group, {
          narrow,
          showHeaders,
          markMode,
          colors: assigned.colors,
          agentsBySpace,
          now,
          foldersState,
          allAgents,
          machineColors,
          colorsEnabled,
          homeDir,
          hideNestedAgents: showAktiv,
        }),
      );
      children = [...aktivItems, ...machineItems];
    }

    const activeMachine = normalizeMachine(allSpaces.find((s) => s.active)?.machine);
    const viewToggle = this.button(
      t,
      "hw-view-toggle",
      sidebarView === "repos" ? "layers" : "monitor",
      sidebarView === "repos" ? "Zur Maschinen-Ansicht wechseln" : "Zur Unified Repo View wechseln",
      () => {
        if (!checking()) {
          setShared(SIDEBAR_VIEW_KEY, sidebarView === "repos" ? "machines" : "repos");
        }
      },
    );
    const headerActions = h_flex()
      .gap(2)
      .items_center()
      .when(!narrow, (el) =>
        el
          .child(viewToggle)
          .child(
            this.button(t, "hw-add-discovery", "folder-plus", "Ordner öffnen & Repos scannen", (_e, evCx) => {
              if (activeMachine) this.openDiscoveryPrompt({ machine: activeMachine });
              else this.addDiscoveryRootLocal(evCx);
            }),
          )
          .child(
            this.button(t, "hw-new-folder", "folder", "Neuer leerer Ordner", () => {
              this.openFolderPrompt({ mode: "create", on: activeMachine });
            }),
          ),
      )
      .child(
        this.button(t, "hw-new-space", "plus", "New space", () => {
          if (!checking()) run("space.new");
        }),
      );

    return v_flex()
      .size_full()
      .min_h(0)
      .text_size(13)
      .on_window_mouse_move((e, evCx) => {
        if (e.pressed_button !== "left") this.cancelAktivDrag(evCx);
      })
      .child(
        this.heading(t, narrow ? "" : "Spaces")
          .mt(1)
          .mx(narrow ? 0 : 8)
          .when(narrow, (el) => el.justify_center().px(0))
          .child(headerActions),
      )
      .child(
        v_flex()
          .id("hw-spaces-scroll")
          .flex_1()
          .min_h(0)
          .px(narrow ? 0 : 8)
          .gap(1)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .on_mouse_up("left", (_e, evCx) => this.cancelAktivDrag(evCx))
          .children(children),
      );
  }

  renderAgents(t, narrow, opts, allAgents, allTerminals, now, allSpaces) {
    if (opts.agents !== "list") {
      return div().size_full();
    }
    const machineColors = shared(MACHINE_COLORS_KEY) ?? {};
    const colorsEnabled = isMachineColorsEnabled(opts);
    const spaceMachineMap = new Map(
      (Array.isArray(allSpaces) ? allSpaces : []).map((s) => [s.id, normalizeMachine(s.machine)]),
    );
    const counts = attentionCounts(allAgents);
    const listEntries = buildAgentListView({
      agents: allAgents,
      terminals: allTerminals,
      helperMode: opts.helpers === "folded" ? "folded" : "show",
      helperFolds: readHelperFolds(),
      changed: this.changed,
    });

    const title = h_flex()
      .gap(6)
      .items_center()
      .child("Agents")
      .when(counts.total > 0, (el) =>
        el.child(div().text_color(t.dim).child(String(counts.total))),
      )
      .when(counts.blocked > 0, (el) =>
        el.child(div().text_color(t.blocked).child(`${counts.blocked} blocked`)),
      )
      .when(counts.done > 0, (el) =>
        el.child(div().text_color(t.done).child(`${counts.done} done`)),
      );

    if (narrow) {
      const compactRows = listEntries.map((entry) => {
        const a = entry.agent;
        return h_flex()
          .flex_none()
          .justify_center()
          .child(
            h_flex()
              .id(`hw-agent-rail-${a.address}`)
              .w(RAIL_CELL)
              .h(26)
              .rounded(6)
              .items_center()
              .justify_center()
              .when(a.focused, (el) => el.bg(t.selected))
              .hover((s) => s.bg(t.hover))
              .cursor_pointer()
              .tooltip(`${a.space_name} · ${a.tab_name}`)
              .on_click(() => {
                if (!checking()) run("agent.focus", { terminal: a.address });
              })
              .child(statusMark(t, a.status, true)),
          );
      });
      return v_flex()
        .size_full()
        .min_h(0)
        .overflow_y_scrollbar()
        .mode("hover")
        .children(compactRows);
    }

    const rows = listEntries.flatMap((entry) => {
      const m = spaceMachineMap.get(entry.agent.space) ?? null;
      return this.renderAgentRow(t, entry, now, {
        nestedUnderSpace: false,
        compact: true,
        machineColor: resolveMachineColor(m, machineColors, { enabled: colorsEnabled, themeColors: t }),
        machineLabel: normalizeMachineKey(m),
        showMachinePill: colorsEnabled,
      });
    });

    return v_flex()
      .size_full()
      .min_h(0)
      .text_size(13)
      .child(this.heading(t, title).mx(8).mt(6))
      .when(listEntries.length === 0, (el) =>
        el.child(
          div()
            .px(16)
            .py(6)
            .text_size(12)
            .text_color(t.dim)
            .child("Agents appear here once they report status."),
        ),
      )
      .child(
        v_flex()
          .id("hw-agents-scroll")
          .flex_1()
          .min_h(0)
          .px(8)
          .gap(1)
          .overflow_y_scrollbar()
          .mode("hover")
          .children(rows),
      );
  }

  renderFooter(t, narrow, allSpaces) {
    const activeMachine = allSpaces.find((s) => s.active)?.machine ?? null;
    const label = activeMachine ?? "This computer";
    const openMachines = () => {
      if (checking()) return;
      openOverlay({
        mod: "hw-sidebar",
        kind: "popup",
        width: 220,
        height: 280,
        props: { menu: "machines" },
      });
    };
    const { app, mode } = updates();
    const hasUpdate = Boolean(app?.ready || (app?.available && !(mode === "auto" && app?.downloading)));
    const settingsBtn = this.button(t, "hw-settings", "settings", "Settings", () => {
      if (!checking()) run("app.settings");
    })
      .relative()
      .when(hasUpdate, (el) =>
        el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)),
      );
    const quitApp = () => {
      if (checking()) return;
      run(window()?.platform === "macos" ? "app.quit" : "window.close");
    };
    const quitBtn = h_flex()
      .id("hw-app-quit")
      .size(26)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(7)
      .text_color(t.dim)
      .hover((s) => s.bg(alphaHex(t.blocked, "22")).text_color(t.blocked))
      .cursor_pointer()
      .tooltip("Herdr beenden (Terminals laufen im Hintergrund weiter)")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(quitApp)
      .child(div().text_size(13).child("⏻"));

    if (narrow) {
      return h_flex()
        .size_full()
        .items_center()
        .justify_center()
        .child(this.button(t, "hw-machines", activeMachine ? "server" : "monitor", label, openMachines).w(22))
        .child(settingsBtn.w(22));
    }

    return h_flex()
      .size_full()
      .px(8)
      .items_center()
      .justify_between()
      .border_t(1)
      .border_color(t.border)
      .child(
        h_flex()
          .id("hw-machines")
          .h(28)
          .min_w(0)
          .px(8)
          .gap(8)
          .items_center()
          .rounded(7)
          .text_size(12.5)
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .on_click(openMachines)
          .child(icon(activeMachine ? "server" : "monitor", 15))
          .child(div().min_w(0).truncate().child(label))
          .child(icon("chevron-down", 13)),
      )
      .child(h_flex().gap(2).items_center().child(settingsBtn).child(quitBtn));
  }

  renderMachineMenu(t) {
    const allSpaces = spaces();
    const activeMachine = allSpaces.find((s) => s.active)?.machine ?? null;
    const items = buildMachineMenuItems({
      spaces: allSpaces,
      coreMachines: this.coreMachines,
      machines: machines(),
      activeMachine,
    });
    const runItem = (item) => {
      if (checking()) return;
      closeOverlay(props().overlay);
      run(item.command, item.args);
    };

    return v_flex()
      .id("hw-machine-menu")
      .track_focus(this.focus)
      .w_full()
      .min_h(0)
      .p(6)
      .gap(2)
      .bg(t.popover)
      .text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          closeOverlay(props().overlay);
        } else if (e.key === "up" || e.key === "down") {
          const len = Math.max(1, items.length);
          this.menuAt = (this.menuAt + (e.key === "down" ? 1 : len - 1)) % len;
        } else if (e.key === "enter") {
          const target = items[this.menuAt];
          if (target) runItem(target);
        } else {
          return;
        }
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        div()
          .px(8)
          .py(4)
          .text_size(11)
          .font_medium()
          .text_color(t.dim)
          .child("New space on machine"),
      )
      .children(
        items.map((item, index) =>
          h_flex()
            .id(`hw-machine-menu-${item.key}`)
            .h(30)
            .px(8)
            .gap(8)
            .rounded(7)
            .flex_none()
            .items_center()
            .text_color(t.foreground)
            .when(index === this.menuAt, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .cursor_pointer()
            .on_click(() => runItem(item))
            .child(icon(item.isLocal ? "monitor" : "server", 14).text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().child(item.label))
            .when(item.active, (el) => el.child(icon("check", 13).text_color(t.accent))),
        ),
      );
  }

  renderFolderPrompt(t) {
    const opts = props() ?? {};
    const isRename = opts.mode === "rename";
    const title = isRename ? "Ordner umbenennen" : "Neuer Ordner";
    const canSave = String(this.folderText ?? "").replace(/\s+/g, " ").trim().length > 0;
    const btn = (id, label, primary, action) =>
      h_flex()
        .id(id)
        .h(32)
        .px(14)
        .items_center()
        .rounded(8)
        .border_1()
        .border_color(primary ? t.solid : t.input)
        .bg(primary ? t.solid : t.raised)
        .text_color(primary ? t.solid_foreground : t.foreground)
        .text_size(12.5)
        .font_medium()
        .cursor_pointer()
        .when(primary && !canSave, (el) => el.opacity(0.5))
        .hover((s) => s.opacity(0.88))
        .on_click(action)
        .child(label);

    return v_flex()
      .id("hw-folder-prompt")
      .track_focus(this.focus)
      .w_full()
      .min_h(0)
      .p(18)
      .bg(t.popover)
      .text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (!checking()) closeOverlay(opts.overlay);
          cx.stop_propagation();
        }
      })
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(15).font_semibold().child(title))
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child("Name"))
      .child(
        Input.new(this.folderInput)
          .h(36)
          .px(10)
          .rounded(9)
          .border_1()
          .border_color(this.folderInputFocused ? t.accent : t.input)
          .bg(t.background)
          .text_size(12.8)
          .text_color(t.foreground),
      )
      .child(
        h_flex()
          .pt(18)
          .gap(8)
          .justify_end()
          .child(btn("hw-folder-cancel", "Abbrechen", false, () => {
            if (!checking()) closeOverlay(opts.overlay);
          }))
          .child(btn("hw-folder-save", "Speichern", true, () => this.submitFolderPrompt())),
      );
  }

  renderFolderMenu(t) {
    const opts = props() ?? {};
    const discoveryCfg = this.readDiscoveryConfig();
    const linkedRoot = discoveryCfg.roots.find((r) => r.folderId === opts.folderId) ?? null;
    const items = [
      {
        key: "rename",
        label: "Umbenennen",
        icon: "square-pen",
        danger: false,
        run: () => {
          if (checking()) return;
          closeOverlay(opts.overlay);
          this.openFolderPrompt({
            mode: "rename",
            folderId: opts.folderId,
            value: opts.folderName ?? "",
            on: opts.on ?? null,
          });
        },
      },
      {
        key: linkedRoot ? "unlink-discovery" : "bind-discovery",
        label: linkedRoot ? "Discovery trennen" : "An Discovery Root binden",
        icon: linkedRoot ? "minus" : "search",
        danger: false,
        run: (evCx) => {
          if (checking()) return;
          if (linkedRoot) {
            this.writeDiscoveryConfig(unlinkDiscoveryRoot(discoveryCfg, opts.folderId));
            closeOverlay(opts.overlay);
          } else if (normalizeMachine(opts.on) === null) {
            this.addDiscoveryRootLocal(evCx, { folderId: opts.folderId });
            closeOverlay(opts.overlay);
          } else {
            closeOverlay(opts.overlay);
            this.openDiscoveryPrompt({ folderId: opts.folderId, machine: opts.on ?? null });
          }
        },
      },
      {
        key: "delete",
        label: "Ordner löschen",
        icon: "x",
        danger: true,
        run: () => {
          if (checking()) return;
          this.writeFolders(deleteFolder(this.readFolders(), opts.folderId));
          this.writeDiscoveryConfig(unlinkDiscoveryRoot(discoveryCfg, opts.folderId));
          closeOverlay(opts.overlay);
        },
      },
      {
        key: "clear-manual",
        label: "Alle manuellen Ordner leeren",
        icon: "x",
        danger: true,
        run: () => {
          if (checking()) return;
          this.clearManualFoldersOnMachine(opts.on ?? null);
          closeOverlay(opts.overlay);
        },
      },
    ];

    return v_flex()
      .id("hw-folder-menu")
      .track_focus(this.focus)
      .w_full()
      .min_h(0)
      .p(6)
      .gap(2)
      .bg(t.popover)
      .text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (!checking()) closeOverlay(opts.overlay);
        } else if (e.key === "up" || e.key === "down") {
          this.menuAt = (this.menuAt + (e.key === "down" ? 1 : items.length - 1)) % items.length;
        } else if (e.key === "enter") {
          items[this.menuAt]?.run(cx);
        } else {
          return;
        }
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        div()
          .px(8)
          .py(4)
          .text_size(11)
          .font_medium()
          .text_color(t.dim)
          .truncate()
          .child(opts.folderName ?? "Ordner"),
      )
      .children(
        items.map((item, index) =>
          h_flex()
            .id(`hw-folder-menu-${item.key}`)
            .h(30)
            .px(8)
            .gap(8)
            .rounded(7)
            .flex_none()
            .items_center()
            .text_color(item.danger ? t.blocked : t.foreground)
            .when(index === this.menuAt, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .cursor_pointer()
            .on_click((_e, evCx) => item.run(evCx))
            .child(icon(item.icon, 14).text_color(item.danger ? t.blocked : t.muted))
            .child(div().flex_1().min_w(0).truncate().child(item.label)),
        ),
      );
  }

  renderSpaceMenu(t) {
    const opts = props() ?? {};
    const spaceId = opts.spaceId;
    const machine = normalizeMachine(opts.machine);
    const fromAktiv = Boolean(opts.fromAktiv);
    const aktivIds = Array.isArray(opts.aktivIds) ? opts.aktivIds : [];
    const aktivOrder = this.readAktivOrder();
    const foldersState = this.readFolders();
    const compatibleFolders = foldersState.root.filter(
      (entry) => entry && typeof entry === "object" && normalizeMachine(entry.on) === machine,
    );
    const currentFolder = compatibleFolders.find((f) => f.spaces.includes(spaceId)) ?? null;

    const aktivActions = [];
    if (fromAktiv && spaceId) {
      const isPinned = aktivOrder.pinned.includes(spaceId);
      const groupVisible = aktivIds.filter((id) => aktivOrder.pinned.includes(id) === isPinned);
      const idx = groupVisible.indexOf(spaceId);
      aktivActions.push({
        key: "aktiv-pin",
        label: isPinned ? "Pin lösen" : "Anpinnen",
        glyph: "★",
        active: isPinned,
        danger: false,
        run: () => {
          if (checking()) return;
          this.writeAktivOrder(toggleAktivPin(this.readAktivOrder(), spaceId));
          closeOverlay(opts.overlay);
        },
      });
      if (idx > 0) {
        aktivActions.push({
          key: "aktiv-top",
          label: "Ganz nach oben",
          glyph: "⤒",
          active: false,
          danger: false,
          run: () => {
            if (checking()) return;
            this.writeAktivOrder(moveAktivSpace(this.readAktivOrder(), aktivIds, spaceId, "top"));
            closeOverlay(opts.overlay);
          },
        });
        aktivActions.push({
          key: "aktiv-up",
          label: "Nach oben",
          glyph: "↑",
          active: false,
          danger: false,
          run: () => {
            if (checking()) return;
            this.writeAktivOrder(moveAktivSpace(this.readAktivOrder(), aktivIds, spaceId, "up"));
            closeOverlay(opts.overlay);
          },
        });
      }
      if (idx >= 0 && idx < groupVisible.length - 1) {
        aktivActions.push({
          key: "aktiv-down",
          label: "Nach unten",
          glyph: "↓",
          active: false,
          danger: false,
          run: () => {
            if (checking()) return;
            this.writeAktivOrder(moveAktivSpace(this.readAktivOrder(), aktivIds, spaceId, "down"));
            closeOverlay(opts.overlay);
          },
        });
        aktivActions.push({
          key: "aktiv-bottom",
          label: "Ganz nach unten",
          glyph: "⤓",
          active: false,
          danger: false,
          run: () => {
            if (checking()) return;
            this.writeAktivOrder(moveAktivSpace(this.readAktivOrder(), aktivIds, spaceId, "bottom"));
            closeOverlay(opts.overlay);
          },
        });
      }
      if (hasCustomAktivOrder(aktivOrder)) {
        aktivActions.push({
          key: "aktiv-reset",
          label: "Reihenfolge zurücksetzen",
          glyph: "↺",
          active: false,
          danger: false,
          run: () => {
            if (checking()) return;
            this.writeAktivOrder(resetAktivOrder());
            closeOverlay(opts.overlay);
          },
        });
      }
    }

    const folderActions = compatibleFolders.map((folder) => ({
      key: `move-${folder.id}`,
      label: folder.name,
      icon: "folder",
      active: currentFolder?.id === folder.id,
      danger: false,
      run: () => {
        if (checking()) return;
        this.writeFolders(assignSpaceToFolder(this.readFolders(), spaceId, folder.id));
        closeOverlay(opts.overlay);
      },
    }));

    if (currentFolder) {
      folderActions.push({
        key: "remove",
        label: "Aus Ordner entfernen",
        icon: "minus",
        active: false,
        danger: false,
        run: () => {
          if (checking()) return;
          this.writeFolders(removeSpaceFromFolder(this.readFolders(), spaceId));
          closeOverlay(opts.overlay);
        },
      });
    }

    const actions = [...aktivActions, ...folderActions];
    const renderActionItem = (item, index) =>
      h_flex()
        .id(`hw-space-menu-${item.key}`)
        .h(30)
        .px(8)
        .gap(8)
        .rounded(7)
        .flex_none()
        .items_center()
        .text_color(item.danger ? t.blocked : t.foreground)
        .when(index === this.menuAt, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .cursor_pointer()
        .on_click(item.run)
        .child(
          item.glyph
            ? h_flex()
                .w(14)
                .flex_none()
                .items_center()
                .justify_center()
                .text_size(12)
                .text_color(item.active ? t.accent : t.muted)
                .child(item.glyph)
            : icon(item.icon, 14).text_color(t.muted),
        )
        .child(div().flex_1().min_w(0).truncate().child(item.label))
        .when(item.active, (el) => el.child(icon("check", 13).text_color(t.accent)));

    return v_flex()
      .id("hw-space-menu")
      .track_focus(this.focus)
      .w_full()
      .min_h(0)
      .p(6)
      .gap(2)
      .bg(t.popover)
      .text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (!checking()) closeOverlay(opts.overlay);
        } else if ((e.key === "up" || e.key === "down") && actions.length > 0) {
          this.menuAt = (this.menuAt + (e.key === "down" ? 1 : actions.length - 1)) % actions.length;
        } else if (e.key === "enter" && actions[this.menuAt]) {
          actions[this.menuAt].run();
        } else {
          return;
        }
        cx.stop_propagation();
        cx.notify();
      })
      .when(aktivActions.length > 0, (el) =>
        el
          .child(
            div()
              .px(8)
              .py(4)
              .text_size(11)
              .font_medium()
              .text_color(t.dim)
              .truncate()
              .child("AKTIV-Reihenfolge"),
          )
          .children(aktivActions.map((item, i) => renderActionItem(item, i)))
          .child(div().h(1).my(4).mx(6).bg(t.border)),
      )
      .child(
        div()
          .px(8)
          .py(4)
          .text_size(11)
          .font_medium()
          .text_color(t.dim)
          .truncate()
          .child("In Ordner verschieben"),
      )
      .when(compatibleFolders.length === 0, (el) =>
        el.child(
          div()
            .px(8)
            .py(6)
            .text_size(12)
            .text_color(t.dim)
            .child("Keine Ordner auf dieser Maschine."),
        ),
      )
      .children(folderActions.map((item, i) => renderActionItem(item, aktivActions.length + i)));
  }

  render(cx) {
    const t = theme();
    if (this.menu === "machines") {
      return this.renderMachineMenu(t);
    }
    if (this.menu === "folder-prompt") {
      return this.renderFolderPrompt(t);
    }
    if (this.menu === "folder-menu") {
      return this.renderFolderMenu(t);
    }
    if (this.menu === "space-menu") {
      return this.renderSpaceMenu(t);
    }
    if (this.menu === "machine-color-menu") {
      return this.renderMachineColorMenu(t);
    }
    if (this.menu === "discovery-prompt") {
      return this.renderDiscoveryPrompt(t);
    }
    if (this.menu === "repo-menu") {
      return this.renderRepoMenu(t);
    }

    const root = layout();
    const sidebarNode = findNode(root, SIDEBAR_ID);
    const width = sidebarNode?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    const opts = layoutOptions();
    const allSpaces = spaces();
    const allAgents = agents();
    const allTerminals = terminals();
    const foldersState = this.readFolders();
    const now = Date.now();

    if (this.part === "top") {
      this.rememberWidth(root, sidebarNode);
      this.scheduleQueueSync(root, opts, cx);
    }

    const mode = opts.agents === "list" ? "list" : "spaces";
    if (this.part === mode) {
      this.trackAgents(allAgents, now);
      const sidebarView = shared(SIDEBAR_VIEW_KEY) === "repos" ? "repos" : "machines";
      const agentOrder =
        mode === "spaces" && sidebarView === "repos"
          ? computeUnifiedAgentOrder(
              buildUnifiedRepoView({
                spaces: allSpaces,
                agents: allAgents,
                terminals: allTerminals,
                panes: panes(),
                discoveryCache: this.discoveryCache,
                manualRemoteCache: this.remoteCache,
                discoveryConfig: this.readDiscoveryConfig(),
                spaceFolders: foldersState,
                changed: this.changed,
                homeDir: safeHome(),
              }),
            )
          : computeAgentOrder({
              mode,
              spaces: allSpaces,
              agents: allAgents,
              terminals: allTerminals,
              coreMachines: this.coreMachines,
              helperMode: opts.helpers === "folded" ? "folded" : "show",
              helperFolds: readHelperFolds(),
              changed: this.changed,
              foldedMachines: readFoldedMachines(),
              spaceFolders: foldersState,
              homeDir: safeHome(),
            });
      if (!checking()) setAgentOrder(agentOrder);
    }

    switch (this.part) {
      case "top":
        return this.renderTop(t, narrow, window()?.platform === "macos", width);
      case "foot":
        return this.renderFooter(t, narrow, allSpaces);
      case "agents":
        return this.renderAgents(t, narrow, opts, allAgents, allTerminals, now, allSpaces);
      default:
        return this.renderSpaces(t, narrow, opts, allSpaces, allAgents, allTerminals, now, foldersState, cx);
    }
  }
}
