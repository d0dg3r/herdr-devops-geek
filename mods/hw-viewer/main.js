import * as fs from "fs/promises";
import { View, div, image, svg } from "gpui-kit";
import { Editor, EditorState, Input, InputState, ScrollHandle, TextView, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, props, readTextFile, run, setShared, shared, theme, window } from "herdr";
import {
  externalBrowserUrl,
  isAllowedBrowserUrl,
  mapElementPointer,
  mapKeyEventToSidecarCommand,
  normalizeBrowserUrl,
  shouldPauseBrowser,
  transitionBrowserState,
} from "./browser.js";
import {
  CACHE_LIMIT_BYTES,
  CACHE_SUBDIR,
  REMOTE_BINARY_LIMIT_BYTES,
  buildCacheFileName,
  buildRelativeCachePath,
  formatBytes,
  isWithinRemoteBinaryLimit,
  parseCksum,
  planLruEviction,
  touchCacheEntry,
} from "./cache.js";
import {
  LINK_MODES,
  LINK_MODE_LABELS,
  VIEWER_LINK_MODE_KEY,
  VIEWER_OPEN_KEY,
  closeViewerTab,
  createInitialViewerState,
  cycleLinkMode,
  formatLineSlice,
  openViewerTab,
  parseLinkMode,
  promoteViewerTab,
  stepPdfPage,
  tabTitle,
  updateViewerTab,
} from "./model.js";
import { DOT, ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const CACHE_INDEX_KEY = "hw-viewer.cacheIndex.v1";
const SIDECAR_VERSION = 4;
const TAB_TITLE_MAX_W = 130;
const RAW_EDITOR_H = 600;
const EMPTY_CARD_MAX_W = 380;

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function readCacheIndex() {
  try {
    const raw = localStorage.getItem(CACHE_INDEX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCacheIndex(entries) {
  if (checking()) return;
  try {
    localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(entries));
  } catch {}
}

function tabIcon(kind) {
  switch (kind) {
    case "browser":
      return "mods/workspace-chrome/layers.svg";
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

export default class HwViewer extends View {
  init(initProps, cx) {
    this.alive = true;
    this.menu = initProps?.menu ?? props()?.menu ?? null;
    if (this.menu === "link-chooser") {
      this.menuAt = 0;
      this.focus = cx.focus_handle();
      this.focus.focus();
      return;
    }
    this.state = createInitialViewerState();
    this.lastNonce = null;
    this.tabContent = new Map(); // tabId -> { loading, error, text, relPath, size, pdfText, editorState, browserState, urlInput }
    this.scroll = ScrollHandle.new();
    this.cacheIndex = readCacheIndex();
    this.browserState = "idle";
    this.browserFocus = cx.focus_handle();
    this.sidecar = null;
    this.sidecarBooting = null;
    this.viewportWidth = 900;
    this.viewportHeight = 640;
    this.lastFrameSeq = 0;
    this.pollInFlight = false;
    this.showNewUrlBar = false;
    this.newUrlError = null;
    this.lastSyncedBrowserUrl = "";
    this.browserUrlInput = InputState.new({
      value: "",
      placeholder: "https://…",
    });
    this.browserUrlInput.on("submit", (_e, evCx) => {
      const current = this.state.tabs.find((x) => x.id === this.state.activeId);
      if (!current || current.kind !== "browser") return;
      const nextUrl = normalizeBrowserUrl(this.browserUrlInput.value());
      if (!nextUrl || !isAllowedBrowserUrl(nextUrl)) return;
      this.lastSyncedBrowserUrl = nextUrl;
      this.state = updateViewerTab(this.state, current.id, {
        target: nextUrl,
        title: tabTitle(nextUrl, "browser"),
      });
      const updated = this.state.tabs.find((x) => x.id === current.id);
      if (updated) this.ensureTabLoaded(updated, evCx, { force: true });
    });
    this.newUrlInput = InputState.new({
      value: "",
      placeholder: "https://… or localhost:3000",
    });
    this.newUrlInput.on("change", (_e, innerCx) => {
      this.newUrlError = null;
      innerCx.notify();
    });
    this.newUrlInput.on("submit", (_e, innerCx) => this.openUrlFromInput(innerCx));
    if (checking()) return;
    cx.timer.every(150, (timerCx) => this.pollBrowserFrame(timerCx));
  }

  syncBrowserUrlInput(url) {
    if (typeof url !== "string" || url === this.lastSyncedBrowserUrl) return;
    if (typeof this.browserUrlInput?.set_value === "function") {
      this.lastSyncedBrowserUrl = url;
      this.browserUrlInput.set_value(url);
    }
  }

  openUrlFromInput(cx, { incognito = false } = {}) {
    if (checking() || !this.alive) return;
    const raw = this.newUrlInput?.value?.() ?? "";
    const normalized = normalizeBrowserUrl(raw);
    if (!normalized || !isAllowedBrowserUrl(normalized)) {
      this.newUrlError = "Enter a valid URL (e.g. https://example.com or localhost:3000).";
      cx.notify();
      return;
    }
    this.newUrlError = null;
    this.showNewUrlBar = false;
    if (typeof this.newUrlInput?.set_value === "function") {
      this.newUrlInput.set_value("");
    }
    this.state = openViewerTab(this.state, {
      kind: "browser",
      target: normalized,
      keep: true,
      incognito: Boolean(incognito),
    });
    const active = this.state.tabs.find((t) => t.id === this.state.activeId);
    if (active) this.ensureTabLoaded(active, cx, { force: true });
    cx.notify();
  }

  close() {
    this.alive = false;
    this.browserState = transitionBrowserState(this.browserState, { type: "stop" });
    if (this.sidecar && !checking()) {
      const { port, token } = this.sidecar;
      this.sidecar = null;
      fetch(`http://127.0.0.1:${port}/cmd`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ type: "close" }),
      }).catch(() => {});
    }
  }

  async fetchSidecarState(sc) {
    if (!sc?.port || !sc?.token) return null;
    try {
      const res = await fetch(`http://127.0.0.1:${sc.port}/state`, {
        headers: { Authorization: `Bearer ${sc.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async readSidecarInfoFile() {
    try {
      const raw = await fs.readFile(`${appHome()}/${CACHE_SUBDIR}/sidecar.json`, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && Number.isInteger(parsed.port) && typeof parsed.token === "string") {
        if (parsed.version !== SIDECAR_VERSION) {
          fetch(`http://127.0.0.1:${parsed.port}/cmd`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${parsed.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ type: "close" }),
          }).catch(() => {});
          return { outdated: true };
        }
        return { port: parsed.port, token: parsed.token, version: parsed.version };
      }
    } catch {}
    return null;
  }

  async ensureSidecar(cx) {
    if (checking() || !this.alive) return null;
    if (this.sidecar) {
      const st = await this.fetchSidecarState(this.sidecar);
      if (st?.ready && st.version === SIDECAR_VERSION) return this.sidecar;
      this.sidecar = null;
    }
    if (this.sidecarBooting) return this.sidecarBooting;

    this.sidecarBooting = (async () => {
      const existing = await this.readSidecarInfoFile();
      if (existing?.outdated) {
        await cx.sleep(150);
      } else if (existing) {
        const st = await this.fetchSidecarState(existing);
        if (st?.ready && st.version === SIDECAR_VERSION) {
          this.sidecar = existing;
          return existing;
        }
      }

      const cacheDir = await this.ensureCacheDir();
      const scriptPath = `${appHome()}/mods/hw-viewer/sidecar.mjs`;
      await exec(
        "sh",
        ["-c", `nohup node ${shellQuote(scriptPath)} ${shellQuote(cacheDir)} >/dev/null 2>&1 &`],
        { timeout: 5000 },
      ).catch(() => null);

      for (let i = 0; i < 35; i++) {
        if (!this.alive) return null;
        await cx.sleep(120);
        const info = await this.readSidecarInfoFile();
        if (!info || info.outdated) continue;
        const st = await this.fetchSidecarState(info);
        if (st?.ready && st.version === SIDECAR_VERSION) {
          this.sidecar = info;
          return info;
        }
      }
      return null;
    })().finally(() => {
      this.sidecarBooting = null;
    });

    return this.sidecarBooting;
  }

  sendBrowserCommand(cmd, cx) {
    if (checking() || !this.alive || !cmd) return;
    if (this.sidecar) {
      const { port, token } = this.sidecar;
      fetch(`http://127.0.0.1:${port}/cmd`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(cmd),
      }).catch(() => {
        this.sidecar = null;
      });
      return;
    }
    if (!cx) return;
    cx.spawn(async (innerCx) => {
      const sc = await this.ensureSidecar(innerCx);
      if (!sc || !this.alive) return;
      this.sendBrowserCommand(cmd, null);
    });
  }

  pollBrowserFrame(cx) {
    if (checking() || !this.alive || this.pollInFlight) return;
    if (window()?.visible === false) return;
    const activeTab = this.state.tabs.find((t) => t.id === this.state.activeId);
    if (!activeTab || activeTab.kind !== "browser") return;
    if (!this.tabContent.has(activeTab.id)) {
      this.ensureTabLoaded(activeTab, cx);
      return;
    }
    if (!this.sidecar) return;
    this.pollInFlight = true;
    const sc = this.sidecar;
    cx.spawn(async (innerCx) => {
      try {
        const data = await this.fetchSidecarState(sc);
        if (!this.alive || checking()) return;
        if (!data) {
          this.sidecar = null;
          return;
        }
        let changed = false;
        if (data.tabId && data.tabId !== activeTab.id) return;
        const currentTab = this.state.tabs.find((t) => t.id === activeTab.id);
        const content = this.tabContent.get(activeTab.id);
        if (content && data.frame && data.seq !== this.lastFrameSeq) {
          this.lastFrameSeq = data.seq;
          if (content.relPath && content.relPath !== data.frame) {
            content.prevRelPath = content.relPath;
          }
          content.relPath = data.frame;
          content.loading = false;
          content.error = null;
          content.browserState = "ready";
          changed = true;
        }
        if (content && Boolean(content.blocked) !== Boolean(data.blocked)) {
          content.blocked = Boolean(data.blocked);
          changed = true;
        }
        if (
          currentTab &&
          typeof data.url === "string" &&
          isAllowedBrowserUrl(data.url) &&
          data.url !== currentTab.target &&
          data.url !== "about:blank"
        ) {
          this.state = updateViewerTab(this.state, currentTab.id, {
            target: data.url,
            title: tabTitle(data.url, "browser"),
          });
          this.syncBrowserUrlInput(data.url);
          changed = true;
        }
        if (changed) innerCx.notify();
      } finally {
        this.pollInFlight = false;
      }
    });
  }

  async ensureCacheDir() {
    const dir = `${appHome()}/${CACHE_SUBDIR}`;
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  async recordCacheEntry(key, relPath, size) {
    const previous = this.cacheIndex.find((e) => e?.key === key);
    this.cacheIndex = touchCacheEntry(this.cacheIndex, {
      key,
      relPath,
      size,
      lastUsedAt: Date.now(),
    });
    const plan = planLruEviction(this.cacheIndex, CACHE_LIMIT_BYTES);
    this.cacheIndex = plan.keep;
    writeCacheIndex(this.cacheIndex);
    const staleEntries = [...plan.evict];
    if (previous?.relPath && previous.relPath !== relPath) staleEntries.push(previous);
    for (const stale of staleEntries) {
      try {
        await fs.unlink(`${appHome()}/${stale.relPath}`);
      } catch {}
    }
  }

  openExternally(target) {
    if (checking() || !target) return;
    const opener = window()?.platform === "macos" ? "open" : "xdg-open";
    exec(opener, [externalBrowserUrl(target)], { timeout: 10000 }).catch(() => {});
  }

  activateBrowserTab(tab, cx, { force = false } = {}) {
    if (checking() || !this.alive || !tab || tab.kind !== "browser") return;
    const normalized = normalizeBrowserUrl(tab.target);
    this.syncBrowserUrlInput(normalized || tab.target);
    if (!normalized || !isAllowedBrowserUrl(normalized)) return;
    this.sendBrowserCommand(
      {
        type: "activate",
        tabId: tab.id,
        url: normalized,
        incognito: Boolean(tab.incognito),
        force: Boolean(force),
      },
      cx,
    );
  }

  consumeIncomingOpen(cx) {
    if (checking()) return;
    const req = shared(VIEWER_OPEN_KEY);
    if (!req || typeof req !== "object" || !req.target) return;
    if (req.nonce && req.nonce === this.lastNonce) return;
    this.lastNonce = req.nonce ?? Date.now();
    this.state = openViewerTab(this.state, req);
    const active = this.state.tabs.find((t) => t.id === this.state.activeId);
    if (active) {
      if (active.kind === "browser" && this.tabContent.has(active.id)) {
        this.activateBrowserTab(active, cx);
      } else {
        this.ensureTabLoaded(active, cx);
      }
    }
  }

  ensureTabLoaded(tab, cx, { force = false } = {}) {
    if (checking() || !this.alive || !tab) return;
    const existing = this.tabContent.get(tab.id);
    if (existing && (existing.loading || (!force && (existing.text !== undefined || existing.relPath || existing.error)))) {
      return;
    }
    this.tabContent.set(tab.id, { loading: true, error: null });

    cx.spawn(async (innerCx) => {
      try {
        if (tab.kind === "code" || tab.kind === "markdown") {
          const text = await readTextFile(tab.target, {
            on: tab.machine ?? undefined,
          });
          if (!this.alive) return;
          if (text === null) {
            this.tabContent.set(tab.id, { loading: false, error: "File not found or larger than 1 MiB." });
          } else {
            const slice = formatLineSlice(text, tab.line);
            const editorState = EditorState.new({
              value: slice.text,
              readonly: true,
            });
            this.tabContent.set(tab.id, {
              loading: false,
              text: slice.text,
              truncated: slice.truncated,
              editorState,
            });
          }
          innerCx.notify();
          return;
        }

        if (tab.kind === "image") {
          const relPath = await this.materializeLocalFile(tab);
          if (!this.alive) return;
          this.tabContent.set(tab.id, { loading: false, relPath });
          innerCx.notify();
          return;
        }

        if (tab.kind === "pdf") {
          await this.loadPdfTab(tab, innerCx);
          return;
        }

        if (tab.kind === "browser") {
          await this.loadBrowserTab(tab, innerCx);
          return;
        }

        // Unknown binary metadata
        const statRes = await exec(
          "sh",
          ["-c", `wc -c < ${shellQuote(tab.target)} 2>/dev/null || echo -1`],
          { on: tab.machine ?? undefined, timeout: 10000 },
        );
        if (!this.alive) return;
        const size = Number.parseInt(String(statRes.stdout ?? "").trim(), 10);
        this.tabContent.set(tab.id, {
          loading: false,
          size: Number.isFinite(size) && size >= 0 ? size : null,
        });
        innerCx.notify();
      } catch (err) {
        if (!this.alive) return;
        this.tabContent.set(tab.id, {
          loading: false,
          error: String(err?.message || err || "Failed to load."),
        });
        innerCx.notify();
      }
    });
  }

  async materializeLocalFile(tab) {
    const cacheDir = await this.ensureCacheDir();
    const source = { machine: tab.machine, path: tab.target };
    const key = buildRelativeCachePath(buildCacheFileName(source));
    const stage = `${cacheDir}/.stage-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const encoded = `${stage}.b64`;

    try {
      let expectedSize = null;
      if (tab.machine) {
        const sizeRes = await exec(
          "sh",
          ["-c", `wc -c < ${shellQuote(tab.target)}`],
          { on: tab.machine, timeout: 10000 },
        );
        expectedSize = Number.parseInt(String(sizeRes.stdout ?? "").trim(), 10);
        if (sizeRes.code !== 0 || !Number.isFinite(expectedSize)) {
          throw new Error("Could not read remote file.");
        }
        if (!isWithinRemoteBinaryLimit(expectedSize)) {
          throw new Error(
            `Remote file too large (${formatBytes(expectedSize)}, limit ${formatBytes(REMOTE_BINARY_LIMIT_BYTES)}).`,
          );
        }
        const b64Res = await exec("sh", ["-c", `base64 < ${shellQuote(tab.target)}`], {
          on: tab.machine,
          timeout: 30000,
        });
        if (b64Res.code !== 0) {
          throw new Error("Could not transfer remote file.");
        }
        // exec kennt kein stdin, daher die Base64-Daten über eine Zwischendatei dekodieren.
        await fs.writeFile(encoded, b64Res.stdout);
        const writeRes = await exec(
          "sh",
          ["-c", `base64 -d < ${shellQuote(encoded)} > ${shellQuote(stage)}`],
          { timeout: 20000 },
        );
        if (writeRes.code !== 0) {
          throw new Error("Could not write local cache.");
        }
      } else {
        const cpRes = await exec("cp", ["--", tab.target, stage], { timeout: 15000 });
        if (cpRes.code !== 0) throw new Error("Could not copy file into the viewer cache.");
      }

      const sumRes = await exec("cksum", [stage], { timeout: 10000 });
      const sum = sumRes.code === 0 ? parseCksum(sumRes.stdout) : null;
      if (!sum) throw new Error("Could not write local cache.");
      if (expectedSize !== null && sum.size !== expectedSize) {
        throw new Error("Remote file transfer was incomplete.");
      }

      const fileName = buildCacheFileName({ ...source, version: sum.version });
      const relPath = buildRelativeCachePath(fileName);
      const mvRes = await exec("mv", ["-f", stage, `${cacheDir}/${fileName}`], { timeout: 5000 });
      if (mvRes.code !== 0) throw new Error("Could not write local cache.");
      await this.recordCacheEntry(key, relPath, sum.size);
      return relPath;
    } finally {
      for (const tmp of [stage, encoded]) {
        try {
          await fs.unlink(tmp);
        } catch {}
      }
    }
  }

  async loadBrowserTab(tab, cx) {
    if (checking() || !this.alive) return;
    const normalized = normalizeBrowserUrl(tab.target);
    this.syncBrowserUrlInput(normalized || tab.target);
    if (!normalized || !isAllowedBrowserUrl(normalized)) {
      this.tabContent.set(tab.id, {
        loading: false,
        error: "Invalid URL (only http/https allowed).",
      });
      cx.notify();
      return;
    }

    const paused = shouldPauseBrowser({
      windowVisible: window()?.visible !== false,
      tabActive: this.state.activeId === tab.id,
      panelVisible: true,
    });
    if (paused) {
      this.browserState = transitionBrowserState(this.browserState, { type: "pause" });
      // Not loaded yet: pollBrowserFrame starts it once the window shows this tab again.
      this.tabContent.delete(tab.id);
      return;
    }

    this.browserState = transitionBrowserState(this.browserState, { type: "start" });
    const sc = await this.ensureSidecar(cx);
    if (!this.alive) return;
    if (!sc) {
      this.browserState = transitionBrowserState(this.browserState, { type: "unavailable" });
      this.tabContent.set(tab.id, {
        loading: false,
        browserState: "unavailable",
        error: "Interactive Chromium sidecar unavailable — use “Open externally”.",
      });
      cx.notify();
      return;
    }

    this.lastFrameSeq = 0;
    this.sendBrowserCommand({ type: "resize", width: this.viewportWidth, height: this.viewportHeight }, null);
    this.sendBrowserCommand(
      {
        type: "activate",
        tabId: tab.id,
        url: normalized,
        incognito: Boolean(tab.incognito),
        force: true,
      },
      null,
    );
    const st = await this.fetchSidecarState(sc);
    this.browserState = transitionBrowserState(this.browserState, { type: "ready" });
    this.tabContent.set(tab.id, {
      loading: false,
      relPath: st && (!st.tabId || st.tabId === tab.id) ? st.frame ?? null : null,
      browserState: "ready",
    });
    this.syncBrowserUrlInput(normalized);
    cx.notify();
  }

  async loadPdfTab(tab, cx) {
    const cacheDir = await this.ensureCacheDir();
    const localRel = await this.materializeLocalFile(tab);
    const localAbs = `${appHome()}/${localRel}`;
    const page = tab.pdfPage || 1;
    const prefixName = buildCacheFileName({
      machine: tab.machine,
      path: tab.target,
      suffix: `-p${page}`,
      version: localRel,
    });
    const outPrefix = `${cacheDir}/${prefixName}`;
    const renderRes = await exec(
      "pdftoppm",
      ["-png", "-r", "140", "-f", String(page), "-l", String(page), "-singlefile", localAbs, outPrefix],
      { timeout: 20000 },
    );
    if (!this.alive) return;
    if (renderRes.code !== 0) {
      this.tabContent.set(tab.id, {
        loading: false,
        error: "pdftoppm failed (is Poppler installed?).",
      });
      cx.notify();
      return;
    }
    const pageRel = buildRelativeCachePath(`${prefixName}.png`);
    const textRes = await exec("pdftotext", ["-f", String(page), "-l", String(page), localAbs, "-"], {
      timeout: 15000,
    }).catch(() => ({ code: 1, stdout: "" }));
    const infoRes = await exec("pdfinfo", [localAbs], { timeout: 10000 }).catch(() => ({
      code: 1,
      stdout: "",
    }));
    const pagesMatch = String(infoRes.stdout ?? "").match(/^Pages:\s*(\d+)/m);
    if (pagesMatch) {
      const total = Number.parseInt(pagesMatch[1], 10);
      this.state = updateViewerTab(this.state, tab.id, { pdfPages: total });
    }
    this.tabContent.set(tab.id, {
      loading: false,
      relPath: pageRel,
      pdfText: textRes.code === 0 ? textRes.stdout : "",
    });
    cx.notify();
  }

  renderTabStrip(t) {
    const stop = (_e, evCx) => evCx.stop_propagation();
    const linkMode = parseLinkMode(shared(VIEWER_LINK_MODE_KEY));
    const linkLabel = LINK_MODE_LABELS[linkMode] ?? "Links: Ask";
    return h_flex()
      .id("hw-viewer-tabs")
      .h(ROW.lg)
      .px(SPACE.xs)
      .gap(SPACE.xxs)
      .flex_none()
      .items_center()
      .overflow_x_hidden()
      .bg(t.chrome)
      .border_b_1()
      .border_color(t.border)
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(SPACE.xxs)
          .items_center()
          .overflow_x_hidden()
          .children(
            this.state.tabs.map((tab) => {
              const active = tab.id === this.state.activeId;
              return h_flex()
                .id(`hw-vtab-${tab.id}`)
                .h(ROW.sm)
                .px(SPACE.md)
                .gap(SPACE.sm)
                .flex_none()
                .items_center()
                .rounded(RADIUS.md)
                .cursor_pointer()
                .bg(active ? t.selected : t.chrome)
                .text_color(active ? t.foreground : t.muted)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .map(text("body"))
                .on_mouse_down("left", stop)
                .on_click((_e, evCx) => {
                  if (active && !tab.keep) {
                    this.state = promoteViewerTab(this.state, tab.id);
                  } else {
                    this.state = { ...this.state, activeId: tab.id };
                    if (tab.kind === "browser") {
                      if (this.tabContent.has(tab.id)) this.activateBrowserTab(tab, evCx);
                      else this.ensureTabLoaded(tab, evCx);
                    } else {
                      this.ensureTabLoaded(tab, evCx);
                    }
                  }
                  evCx.notify();
                })
                .when(Boolean(tab.incognito), (el) =>
                  el.child(
                    div()
                      .flex_none()
                      .size(DOT.sm)
                      .rounded_full()
                      .bg(t.ansi5 ?? t.accent)
                      .tooltip("Incognito tab (no login)"),
                  ),
                )
                .child(svg(tabIcon(tab.kind)).size(ICON.md).flex_none())
                .child(
                  div()
                    .max_w(TAB_TITLE_MAX_W)
                    .truncate()
                    .when(!tab.keep, (el) => el.italic())
                    .child(tab.title),
                )
                .child(
                  div()
                    .id(`hw-vtab-close-${tab.id}`)
                    .size(ROW.sm)
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded(RADIUS.sm)
                    .text_color(t.muted)
                    .hover((s) => s.bg(t.raised ?? t.hover).text_color(t.foreground))
                    .on_mouse_down("left", stop)
                    .on_click((_e, evCx) => {
                      evCx.stop_propagation();
                      if (tab.kind === "browser" && this.sidecar) {
                        this.sendBrowserCommand({ type: "close-tab", tabId: tab.id }, evCx);
                      }
                      this.tabContent.delete(tab.id);
                      this.state = closeViewerTab(this.state, tab.id);
                      const nextActive = this.state.tabs.find((x) => x.id === this.state.activeId);
                      if (nextActive && nextActive.kind === "browser") {
                        if (this.tabContent.has(nextActive.id)) this.activateBrowserTab(nextActive, evCx);
                        else this.ensureTabLoaded(nextActive, evCx);
                      }
                      evCx.notify();
                    })
                    .child(svg("mods/workspace-chrome/x.svg").size(ICON.md).flex_none()),
                );
            }),
          )
          .child(
            h_flex()
              .id("hw-vtab-new-url")
              .size(ROW.sm)
              .ml(SPACE.xxs)
              .flex_none()
              .items_center()
              .justify_center()
              .rounded(RADIUS.md)
              .text_color(this.showNewUrlBar ? t.foreground : t.muted)
              .when(this.showNewUrlBar, (el) => el.bg(t.selected))
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .cursor_pointer()
              .tooltip("Open new URL in the browser")
              .on_mouse_down("left", stop)
              .on_click((_e, evCx) => {
                evCx.stop_propagation();
                this.showNewUrlBar = !this.showNewUrlBar;
                this.newUrlError = null;
                if (this.showNewUrlBar && typeof this.newUrlInput?.focus === "function") {
                  this.newUrlInput.focus();
                }
                evCx.notify();
              })
              .child(svg("mods/workspace-chrome/plus.svg").size(ICON.md).flex_none()),
          ),
      )
      .child(
        h_flex()
          .id("hw-viewer-link-mode")
          .h(ROW.sm)
          .px(SPACE.sm)
          .flex_none()
          .items_center()
          .rounded(RADIUS.md)
          .bg(linkMode === "ask" ? t.hover : t.selected)
          .map(text("caption"))
          .text_color(linkMode === "ask" ? t.muted : t.foreground)
          .hover((s) => s.bg(t.selected).text_color(t.foreground))
          .cursor_pointer()
          .tooltip("Change default for terminal links (Ask · Internal · External)")
          .on_mouse_down("left", stop)
          .on_click((_e, evCx) => {
            evCx.stop_propagation();
            if (!checking()) {
              setShared(VIEWER_LINK_MODE_KEY, cycleLinkMode(linkMode));
            }
            evCx.notify();
          })
          .child(linkLabel),
      );
  }

  renderNewUrlBar(t) {
    return v_flex()
      .id("hw-viewer-new-url-bar")
      .flex_none()
      .bg(t.chrome)
      .border_b_1()
      .border_color(t.border)
      .child(
        h_flex()
          .h(ROW.xl)
          .px(SPACE.md)
          .gap(SPACE.sm)
          .items_center()
          .child(
            Input.new(this.newUrlInput)
              .flex_1()
              .h(ROW.sm)
              .px(SPACE.md)
              .rounded(RADIUS.md)
              .border_1()
              .border_color(t.input)
              .bg(t.background)
              .map(text("body"))
              .text_color(t.foreground),
          )
          .child(
            h_flex()
              .id("hw-viewer-new-url-go")
              .h(ROW.sm)
              .px(SPACE.md)
              .flex_none()
              .items_center()
              .rounded(RADIUS.md)
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .map(text("body"))
              .font_medium()
              .cursor_pointer()
              .hover((s) => s.opacity(0.9))
              .on_click((_e, evCx) => this.openUrlFromInput(evCx, { incognito: false }))
              .child("Open"),
          )
          .child(
            h_flex()
              .id("hw-viewer-new-url-incognito")
              .h(ROW.sm)
              .px(SPACE.md)
              .flex_none()
              .items_center()
              .rounded(RADIUS.md)
              .border_1()
              .border_color(t.input)
              .bg(t.hover)
              .text_color(t.foreground)
              .map(text("body"))
              .cursor_pointer()
              .hover((s) => s.bg(t.selected))
              .tooltip("Open in incognito context (no login)")
              .on_click((_e, evCx) => this.openUrlFromInput(evCx, { incognito: true }))
              .child("Incognito"),
          )
          .child(
            h_flex()
              .id("hw-viewer-new-url-cancel")
              .size(ROW.sm)
              .flex_none()
              .items_center()
              .justify_center()
              .rounded(RADIUS.md)
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .cursor_pointer()
              .on_click((_e, evCx) => {
                this.showNewUrlBar = false;
                this.newUrlError = null;
                evCx.notify();
              })
              .child(svg("mods/workspace-chrome/x.svg").size(ICON.md).flex_none()),
          ),
      )
      .when(Boolean(this.newUrlError), (el) =>
        el.child(
          div()
            .px(SPACE.md)
            .pb(SPACE.sm)
            .map(text("meta"))
            .text_color(t.blocked)
            .child(this.newUrlError),
        ),
      );
  }

  renderBody(t, tab, cx) {
    const content = this.tabContent.get(tab.id);
    if (tab.kind === "browser") {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(
          h_flex()
            .h(ROW.lg)
            .px(SPACE.sm)
            .gap(SPACE.xs)
            .flex_none()
            .items_center()
            .border_b_1()
            .border_color(t.border)
            .map(text("body"))
            .child(
              div()
                .id("hw-browser-back")
                .size(ROW.sm)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .tooltip("Back")
                .on_click((_e, evCx) => this.sendBrowserCommand({ type: "back" }, evCx))
                .child(svg("mods/workspace-chrome/chevron-left.svg").size(ICON.md).flex_none()),
            )
            .child(
              div()
                .id("hw-browser-forward")
                .size(ROW.sm)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .tooltip("Forward")
                .on_click((_e, evCx) => this.sendBrowserCommand({ type: "forward" }, evCx))
                .child(svg("mods/workspace-chrome/chevron-right.svg").size(ICON.md).flex_none()),
            )
            .child(
              div()
                .id("hw-browser-reload")
                .size(ROW.sm)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .tooltip("Reload")
                .on_click((_e, evCx) => {
                  if (this.sidecar) this.sendBrowserCommand({ type: "reload" }, evCx);
                  else this.ensureTabLoaded(tab, evCx, { force: true });
                })
                .child(svg("mods/hw-viewer/icons/rotate-cw.svg").size(ICON.md).flex_none()),
            )
            .child(
              Input.new(this.browserUrlInput)
                .flex_1()
                .h(ROW.sm)
                .px(SPACE.sm)
                .rounded(RADIUS.md)
                .border_1()
                .border_color(t.input)
                .bg(t.surface ?? t.chrome)
                .map(text("body"))
                .text_color(t.foreground),
            )
            .when(Boolean(tab.incognito), (el) =>
              el
                .child(
                  div()
                    .flex_none()
                    .px(SPACE.sm)
                    .py(SPACE.xxs)
                    .rounded(RADIUS.sm)
                    .border_1()
                    .border_color(t.ansi5 ?? t.accent)
                    .map(text("caption"))
                    .font_medium()
                    .text_color(t.ansi5 ?? t.accent)
                    .child("Incognito"),
                )
                .child(
                  div()
                    .id("hw-browser-incognito-reset")
                    .px(SPACE.sm)
                    .py(SPACE.xxs)
                    .rounded(RADIUS.sm)
                    .flex_none()
                    .bg(t.hover)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.selected))
                    .tooltip("Clear incognito session & reload")
                    .on_click((_e, evCx) => {
                      this.lastFrameSeq = 0;
                      this.sendBrowserCommand(
                        { type: "reset-incognito", tabId: tab.id, url: tab.target },
                        evCx,
                      );
                      evCx.notify();
                    })
                    .child("Clear"),
                ),
            )
            .when(!tab.incognito, (el) =>
              el.child(
                div()
                  .id("hw-browser-open-incognito")
                  .px(SPACE.sm)
                  .py(SPACE.xxs)
                  .rounded(RADIUS.sm)
                  .flex_none()
                  .bg(t.hover)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.selected))
                  .tooltip("Open this page in an incognito tab (no login)")
                  .on_click((_e, evCx) => {
                    this.state = openViewerTab(this.state, {
                      kind: "browser",
                      target: tab.target,
                      keep: true,
                      incognito: true,
                    });
                    const active = this.state.tabs.find((x) => x.id === this.state.activeId);
                    if (active) this.ensureTabLoaded(active, evCx, { force: true });
                    evCx.notify();
                  })
                  .child("Incognito"),
              ),
            )
            .child(
              div()
                .id("hw-browser-ext")
                .flex()
                .items_center()
                .gap(SPACE.xs)
                .px(SPACE.sm)
                .py(SPACE.xxs)
                .rounded(RADIUS.sm)
                .flex_none()
                .bg(t.hover)
                .cursor_pointer()
                .hover((s) => s.bg(t.selected))
                .tooltip("Open in system browser")
                .on_click(() => this.openExternally(tab.target))
                .child(svg("mods/hw-viewer/icons/external-link.svg").size(ICON.md).flex_none())
                .child("External"),
            ),
        )
        .child(
          !content || content.loading
            ? div().p(SPACE.lg).text_color(t.muted).map(text("meta")).child("Starting interactive browser…")
            : content.error
              ? v_flex()
                  .p(SPACE.xl)
                  .gap(SPACE.md)
                  .child(div().text_color(t.blocked).map(text("meta")).child(content.error))
                  .child(
                    div()
                      .id("hw-viewer-open-ext-err")
                      .px(SPACE.lg)
                      .py(SPACE.sm)
                      .rounded(RADIUS.md)
                      .bg(t.raised ?? t.hover)
                      .map(text("body"))
                      .cursor_pointer()
                      .on_click(() => this.openExternally(tab.target))
                      .child("Open externally"),
                  )
              : content.blocked
              ? v_flex()
                  .p(SPACE.xl)
                  .gap(SPACE.md)
                  .items_start()
                  .child(div().text_color(t.foreground).map(text("body")).font_medium().child("This site doesn't let the built-in browser in"))
                  .child(
                    div()
                      .text_color(t.muted)
                      .map(text("meta"))
                      .child("Its Cloudflare check turns away remote-controlled browsers, so the page was stopped here. A login in your own browser stays there."),
                  )
                  .child(
                    div()
                      .id("hw-browser-blocked-ext")
                      .px(SPACE.lg)
                      .py(SPACE.sm)
                      .rounded(RADIUS.md)
                      .bg(t.accent)
                      .text_color(t.background)
                      .map(text("body"))
                      .font_medium()
                      .cursor_pointer()
                      .hover((s) => s.opacity(0.85))
                      .on_click(() => this.openExternally(tab.target))
                      .child("Open in your browser"),
                  )
              : div()
                  .id(`hw-browser-viewport-${tab.id}`)
                  .relative()
                  .flex_1()
                  .min_h(0)
                  .w_full()
                  .overflow_hidden()
                  .track_focus(this.browserFocus)
                  .cursor_pointer()
                  .on_size_change((size, evCx) => {
                    const nextW = Math.max(240, Math.min(2000, Math.round(size?.width ?? 0)));
                    const nextH = Math.max(240, Math.min(2000, Math.round(size?.height ?? 0)));
                    if (
                      Math.abs(nextW - this.viewportWidth) >= 8 ||
                      Math.abs(nextH - this.viewportHeight) >= 8
                    ) {
                      this.viewportWidth = nextW;
                      this.viewportHeight = nextH;
                      if (this.sidecar) {
                        this.sendBrowserCommand({ type: "resize", width: nextW, height: nextH }, evCx);
                      }
                    }
                  })
                  .on_mouse_down("left", (e, evCx) => {
                    this.browserFocus.focus();
                    const pt = mapElementPointer({
                      localPosition: e.local_position ?? e.position,
                      bounds: e.bounds,
                      viewportWidth: this.viewportWidth,
                      viewportHeight: this.viewportHeight,
                    });
                    this.sendBrowserCommand(
                      {
                        type: "click",
                        x: pt.x,
                        y: pt.y,
                        button: "left",
                        clickCount: e.click_count || 1,
                      },
                      evCx,
                    );
                  })
                  .on_scroll_wheel((e, evCx) => {
                    const pt = mapElementPointer({
                      localPosition: e.local_position ?? e.position,
                      bounds: e.bounds,
                      viewportWidth: this.viewportWidth,
                      viewportHeight: this.viewportHeight,
                    });
                    this.sendBrowserCommand(
                      {
                        type: "wheel",
                        x: pt.x,
                        y: pt.y,
                        deltaX: Math.round(-(e.delta?.x ?? 0)),
                        deltaY: Math.round(-(e.delta?.y ?? 0)),
                      },
                      evCx,
                    );
                  })
                  .on_key_down((e, evCx) => {
                    const cmd = mapKeyEventToSidecarCommand(e);
                    if (!cmd) return;
                    evCx.stop_propagation();
                    this.sendBrowserCommand(cmd, evCx);
                  })
                  .when(
                    Boolean(content.prevRelPath && content.prevRelPath !== content.relPath),
                    (vp) =>
                      vp.child(
                        div()
                          .absolute()
                          .inset_0()
                          .child(image(content.prevRelPath).size_full()),
                      ),
                  )
                  .child(
                    content.relPath
                      ? div()
                          .absolute()
                          .inset_0()
                          .child(image(content.relPath).size_full())
                      : div().p(SPACE.lg).text_color(t.muted).map(text("meta")).child("Loading page…"),
                  ),
        );
    }

    if (!content || content.loading) {
      return div().p(SPACE.lg).text_color(t.muted).map(text("meta")).child("Loading preview…");
    }
    if (content.error) {
      return v_flex()
        .p(SPACE.xl)
        .gap(SPACE.md)
        .child(div().text_color(t.blocked).map(text("meta")).child(content.error))
        .when(!tab.machine, (el) =>
          el.child(
            div()
              .id("hw-viewer-open-ext-err")
              .px(SPACE.lg)
              .py(SPACE.sm)
              .rounded(RADIUS.md)
              .bg(t.raised ?? t.hover)
              .map(text("body"))
              .cursor_pointer()
              .on_click(() => this.openExternally(tab.target))
              .child("Open externally"),
          ),
        );
    }

    if (tab.kind === "image" && content.relPath) {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(
          h_flex()
            .h(ROW.md)
            .px(SPACE.md)
            .gap(SPACE.sm)
            .flex_none()
            .items_center()
            .border_b_1()
            .border_color(t.border)
            .map(text("meta"))
            .child(div().flex_1().truncate().text_color(t.muted).child(tab.target))
            .child(
              div()
                .id("hw-img-zoom-out")
                .size(ROW.sm)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, evCx) => {
                  this.state = updateViewerTab(this.state, tab.id, {
                    zoom: Math.max(0.25, Number((tab.zoom - 0.25).toFixed(2))),
                  });
                  evCx.notify();
                })
                .child(svg("mods/workspace-chrome/minus.svg").size(ICON.md).flex_none()),
            )
            .child(div().text_color(t.muted).child(`${Math.round(tab.zoom * 100)}%`))
            .child(
              div()
                .id("hw-img-zoom-in")
                .size(ROW.sm)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, evCx) => {
                  this.state = updateViewerTab(this.state, tab.id, {
                    zoom: Math.min(4, Number((tab.zoom + 0.25).toFixed(2))),
                  });
                  evCx.notify();
                })
                .child(svg("mods/workspace-chrome/plus.svg").size(ICON.md).flex_none()),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .p(SPACE.md)
            .overflow_y_scrollbar()
            .mode("hover")
            .track_scroll(this.scroll)
            .child(image(content.relPath).w_full()),
        );
    }

    if (tab.kind === "pdf") {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(
          h_flex()
            .h(ROW.md)
            .px(SPACE.md)
            .gap(SPACE.sm)
            .flex_none()
            .items_center()
            .border_b_1()
            .border_color(t.border)
            .map(text("meta"))
            .child(
              div()
                .id("hw-pdf-prev")
                .size(ROW.sm)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, evCx) => {
                  const nextPage = stepPdfPage(tab, -1);
                  if (nextPage === tab.pdfPage) return;
                  this.state = updateViewerTab(this.state, tab.id, { pdfPage: nextPage });
                  const updated = this.state.tabs.find((x) => x.id === tab.id);
                  this.ensureTabLoaded(updated, evCx, { force: true });
                })
                .child(svg("mods/workspace-chrome/chevron-left.svg").size(ICON.md).flex_none()),
            )
            .child(
              div()
                .text_color(t.muted)
                .child(`Page ${tab.pdfPage}${tab.pdfPages ? ` / ${tab.pdfPages}` : ""}`),
            )
            .child(
              div()
                .id("hw-pdf-next")
                .size(ROW.sm)
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, evCx) => {
                  const nextPage = stepPdfPage(tab, 1);
                  if (nextPage === tab.pdfPage) return;
                  this.state = updateViewerTab(this.state, tab.id, { pdfPage: nextPage });
                  const updated = this.state.tabs.find((x) => x.id === tab.id);
                  this.ensureTabLoaded(updated, evCx, { force: true });
                })
                .child(svg("mods/workspace-chrome/chevron-right.svg").size(ICON.md).flex_none()),
            )
            .child(div().flex_1())
            .child(
              div()
                .id("hw-pdf-mode")
                .px(SPACE.sm)
                .rounded(RADIUS.sm)
                .map(text("body"))
                .cursor_pointer()
                .bg(t.hover)
                .on_click((_e, evCx) => {
                  this.state = updateViewerTab(this.state, tab.id, {
                    pdfMode: tab.pdfMode === "text" ? "render" : "text",
                  });
                  evCx.notify();
                })
                .child(tab.pdfMode === "text" ? "Bild" : "Text"),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .p(SPACE.md)
            .overflow_y_scrollbar()
            .mode("hover")
            .track_scroll(this.scroll)
            .child(
              tab.pdfMode === "text"
                ? div()
                    .map(text("body"))
                    .text_color(t.foreground)
                    .child(content.pdfText || "No extractable text.")
                : content.relPath
                  ? image(content.relPath).w_full()
                  : div().text_color(t.dim).child("No preview available."),
            ),
        );
    }

    if (tab.kind === "markdown") {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(
          h_flex()
            .h(ROW.md)
            .px(SPACE.md)
            .gap(SPACE.sm)
            .flex_none()
            .items_center()
            .border_b_1()
            .border_color(t.border)
            .map(text("meta"))
            .child(div().flex_1().truncate().text_color(t.muted).child(tab.target))
            .child(
              div()
                .id("hw-md-toggle")
                .px(SPACE.sm)
                .rounded(RADIUS.sm)
                .map(text("body"))
                .cursor_pointer()
                .bg(t.hover)
                .on_click((_e, evCx) => {
                  this.state = updateViewerTab(this.state, tab.id, { markdownRaw: !tab.markdownRaw });
                  evCx.notify();
                })
                .child(tab.markdownRaw ? "Preview" : "Raw"),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .p(SPACE.lg)
            .overflow_y_scrollbar()
            .mode("hover")
            .track_scroll(this.scroll)
            .child(
              tab.markdownRaw && content.editorState
                ? Editor.new(content.editorState).h(RAW_EDITOR_H)
                : TextView.markdown(`hw-md-${tab.id}`, content.text || "").selectable(true),
            ),
        );
    }

    if (tab.kind === "code" && content.editorState) {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(
          h_flex()
            .h(ROW.md)
            .px(SPACE.md)
            .gap(SPACE.sm)
            .flex_none()
            .items_center()
            .border_b_1()
            .border_color(t.border)
            .map(text("meta"))
            .child(div().flex_1().truncate().text_color(t.muted).child(tab.target))
            .when(Boolean(tab.line), (el) =>
              el.child(div().text_color(t.accent).child(`:${tab.line}`)),
            )
            .when(Boolean(content.truncated), (el) =>
              el.child(div().text_color(t.muted).child("(truncated)")),
            ),
        )
        .child(div().flex_1().min_h(0).child(Editor.new(content.editorState).size_full()));
    }

    // Binary metadata fallback
    return v_flex()
      .p(SPACE.xl)
      .gap(SPACE.md)
      .map(text("body"))
      .child(div().map(text("title")).font_semibold().text_color(t.foreground).child(tab.title))
      .child(
        div()
          .map(text("meta"))
          .text_color(t.muted)
          .child(`Binary file${content.size !== null ? ` · ${formatBytes(content.size)}` : ""}`),
      )
      .when(!tab.machine, (el) =>
        el.child(
          div()
            .id("hw-viewer-open-ext-bin")
            .px(SPACE.lg)
            .py(SPACE.sm)
            .rounded(RADIUS.md)
            .bg(t.raised ?? t.hover)
            .cursor_pointer()
            .on_click(() => this.openExternally(tab.target))
            .child("Open externally (xdg-open)"),
        ),
      );
  }

  renderLinkChooser(t) {
    const opts = props() ?? {};
    const url = typeof opts.url === "string" ? opts.url : "";
    const currentMode = parseLinkMode(shared(VIEWER_LINK_MODE_KEY));
    const openInternal = (incognito) => {
      if (checking() || !url) return;
      setShared(VIEWER_OPEN_KEY, {
        kind: "browser",
        target: url,
        machine: null,
        keep: true,
        incognito: Boolean(incognito),
        nonce: Date.now(),
      });
      run("layout.select", { stack: "panel-body", child: "viewer" });
      run("layout.show", { id: "panel" });
      closeOverlay(opts.overlay);
    };
    const openExternal = () => {
      if (checking() || !url) return;
      this.openExternally(url);
      closeOverlay(opts.overlay);
    };
    const actions = [
      { key: "internal", label: "Open internally (with login)", icon: "mods/hw-viewer/icons/app-window.svg", run: () => openInternal(false) },
      { key: "incognito", label: "Open incognito (no login)", icon: "mods/hw-viewer/icons/eye-off.svg", run: () => openInternal(true) },
      { key: "external", label: "Open externally (system browser)", icon: "mods/hw-viewer/icons/external-link.svg", run: openExternal },
    ];
    const modeLabels = { ask: "Ask", internal: "Always internal", external: "Always external" };

    return v_flex()
      .id("hw-link-chooser")
      .track_focus(this.focus)
      .w_full()
      .min_h(0)
      .p(SPACE.sm)
      .gap(SPACE.xxs)
      .bg(t.popover)
      .map(text("body"))
      .on_key_down((e, evCx) => {
        if (e.key === "escape") {
          if (!checking()) closeOverlay(opts.overlay);
        } else if (e.key === "up" || e.key === "down") {
          this.menuAt = (this.menuAt + (e.key === "down" ? 1 : actions.length - 1)) % actions.length;
        } else if (e.key === "enter" && actions[this.menuAt]) {
          actions[this.menuAt].run();
        } else {
          return;
        }
        evCx.stop_propagation();
        evCx.notify();
      })
      .child(
        div()
          .px(SPACE.md)
          .py(SPACE.xs)
          .map(text("meta"))
          .text_color(t.muted)
          .truncate()
          .child(url || "Open link"),
      )
      .children(
        actions.map((item, idx) =>
          h_flex()
            .id(`hw-link-chooser-${item.key}`)
            .h(ROW.lg)
            .px(SPACE.md)
            .gap(SPACE.md)
            .rounded(RADIUS.md)
            .flex_none()
            .items_center()
            .text_color(t.foreground)
            .when(idx === this.menuAt, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .cursor_pointer()
            .on_click(item.run)
            .child(
              h_flex()
                .w(ICON.md)
                .flex_none()
                .items_center()
                .justify_center()
                .text_color(item.key === "incognito" ? (t.ansi5 ?? t.accent) : t.muted)
                .child(svg(item.icon).size(ICON.md).flex_none()),
            )
            .child(div().flex_1().min_w(0).truncate().child(item.label)),
        ),
      )
      .child(div().h(1).my(SPACE.xs).mx(SPACE.sm).bg(t.border))
      .child(
        div()
          .px(SPACE.md)
          .pb(SPACE.xxs)
          .map(text("meta"))
          .font_medium()
          .text_color(t.muted)
          .child("Default for links"),
      )
      .child(
        h_flex()
          .px(SPACE.sm)
          .pb(SPACE.xxs)
          .gap(SPACE.xs)
          .children(
            LINK_MODES.map((m) =>
              h_flex()
                .id(`hw-link-mode-set-${m}`)
                .flex_1()
                .h(ROW.sm)
                .items_center()
                .justify_center()
                .rounded(RADIUS.md)
                .bg(currentMode === m ? t.selected : t.hover)
                .map(text("caption"))
                .text_color(currentMode === m ? t.foreground : t.muted)
                .hover((s) => s.bg(t.selected).text_color(t.foreground))
                .cursor_pointer()
                .on_click((_e, evCx) => {
                  if (!checking()) setShared(VIEWER_LINK_MODE_KEY, m);
                  evCx.notify();
                })
                .child(modeLabels[m]),
            ),
          ),
      );
  }

  render(cx) {
    const t = theme();
    if (this.menu === "link-chooser") {
      return this.renderLinkChooser(t);
    }
    this.consumeIncomingOpen(cx);
    const activeTab = this.state.tabs.find((tab) => tab.id === this.state.activeId) ?? null;

    if (!activeTab) {
      return v_flex()
        .id("hw-viewer")
        .size_full()
        .items_center()
        .justify_center()
        .p(SPACE.xxl)
        .bg(t.background)
        .child(
          v_flex()
            .w_full()
            .max_w(EMPTY_CARD_MAX_W)
            .gap(SPACE.lg)
            .p(SPACE.xl)
            .rounded(RADIUS.lg)
            .bg(t.raised ?? t.chrome)
            .border_1()
            .border_color(t.border)
            .child(
              div()
                .map(text("title"))
                .font_semibold()
                .text_color(t.foreground)
                .child("Browser & preview"),
            )
            .child(
              div()
                .map(text("meta"))
                .text_color(t.muted)
                .child("Open a URL directly, pick a file or Ctrl+click a link in the terminal."),
            )
            .child(
              h_flex()
                .gap(SPACE.sm)
                .items_center()
                .child(
                  Input.new(this.newUrlInput)
                    .flex_1()
                    .h(ROW.lg)
                    .px(SPACE.lg)
                    .rounded(RADIUS.md)
                    .border_1()
                    .border_color(t.input)
                    .bg(t.background)
                    .map(text("body"))
                    .text_color(t.foreground),
                )
                .child(
                  h_flex()
                    .id("hw-viewer-empty-url-go")
                    .h(ROW.lg)
                    .px(SPACE.lg)
                    .flex_none()
                    .items_center()
                    .rounded(RADIUS.md)
                    .bg(t.solid)
                    .text_color(t.solid_foreground)
                    .map(text("body"))
                    .font_medium()
                    .cursor_pointer()
                    .hover((s) => s.opacity(0.9))
                    .on_click((_e, evCx) => this.openUrlFromInput(evCx, { incognito: false }))
                    .child("Open"),
                )
                .child(
                  h_flex()
                    .id("hw-viewer-empty-url-incognito")
                    .h(ROW.lg)
                    .px(SPACE.lg)
                    .flex_none()
                    .items_center()
                    .rounded(RADIUS.md)
                    .border_1()
                    .border_color(t.input)
                    .bg(t.hover)
                    .text_color(t.foreground)
                    .map(text("body"))
                    .cursor_pointer()
                    .hover((s) => s.bg(t.selected))
                    .tooltip("Open in incognito context (no login)")
                    .on_click((_e, evCx) => this.openUrlFromInput(evCx, { incognito: true }))
                    .child("Incognito"),
                ),
            )
            .when(Boolean(this.newUrlError), (el) =>
              el.child(div().map(text("meta")).text_color(t.blocked).child(this.newUrlError)),
            ),
        );
    }

    return v_flex()
      .id("hw-viewer")
      .size_full()
      .min_h(0)
      .bg(t.background)
      .child(this.renderTabStrip(t))
      .when(this.showNewUrlBar, (el) => el.child(this.renderNewUrlBar(t)))
      .child(div().flex_1().min_h(0).child(this.renderBody(t, activeTab, cx)));
  }
}
