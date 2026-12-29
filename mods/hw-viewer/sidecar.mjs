#!/usr/bin/env node
// Zweck: Interaktiver Wayland-tauglicher Chromium-CDP-Screencast-Sidecar für hw-viewer.
//        Startet Chromium headless mit persistentem Profil (Logins bleiben erhalten)
//        und isoliertem Inkognito-Kontext via CDP (`Target.createBrowserContext`),
//        nutzt `--remote-debugging-pipe` (keine offenen Chrome-Debugging-Ports) und
//        bedient einen authentifizierten Loopback-HTTP-Endpunkt (127.0.0.1:0 + Bearer-Token)
//        für Live-Frames, Multi-Tab-Umschaltung, Klicks, Scrollen, Tastatureingaben, Resize und Navigation.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const CACHE_DIR = process.argv[2] || path.join(os.homedir(), ".config", "herdr-app", "data", "hw-viewer");
const STATE_FILE = path.join(CACHE_DIR, "sidecar.json");
const PROFILE_DIR = path.join(CACHE_DIR, "browser-profile");
const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const SIDECAR_VERSION = 5;
const LOG_FILE = path.join(CACHE_DIR, "sidecar.log");
const LOG_LIMIT_BYTES = 256 * 1024;
// So lange darf eine CSS-Datei brauchen, bevor sie als ausgefallen gilt (Tests verkürzen das).
const CSS_TIMEOUT_MS = Number(process.env.HW_SIDECAR_CSS_TIMEOUT_MS) || 15000;
// Kurz sammeln, damit mehrere Ausfälle derselben Seite nur ein Neuladen auslösen.
const CSS_RETRY_DELAY_MS = 500;

function findChromium() {
  for (const candidate of ["chromium", "google-chrome", "google-chrome-stable", "chromium-browser"]) {
    const res = spawnSync("which", [candidate], { encoding: "utf8" });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim();
  }
  if (process.platform !== "darwin") return null;
  // macOS-Apps legen keinen Befehl im PATH an.
  const apps = ["Chromium.app/Contents/MacOS/Chromium", "Google Chrome.app/Contents/MacOS/Google Chrome"];
  return (
    ["/Applications", path.join(os.homedir(), "Applications")]
      .flatMap((dir) => apps.map((app) => path.join(dir, app)))
      .find((file) => fs.existsSync(file)) ?? null
  );
}

const chromePath = findChromium();
if (!chromePath) {
  process.stderr.write("No Chromium/Chrome binary found on PATH\n");
  process.exit(1);
}

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 });
const token = crypto.randomBytes(32).toString("hex");

let viewportWidth = 900;
let viewportHeight = 640;
let ready = false;
let paused = false;
let seq = 0;
let latestFrameRel = null;
let currentUrl = "about:blank";
let nextId = 1;
let cdpBuffer = "";
let shuttingDown = false;
let idleTimer = null;

// Multi-Tab- und Inkognito-Verwaltung
const tabs = new Map(); // tabId -> { tabId, targetId, sessionId, incognito, url, pendingUrl }
let activeTabId = null;
let incognitoContextId = null;
let versionRequestId = null;
let pendingCreateContextId = null;
let pendingIncognitoQueue = [];
const pendingCreateTargets = new Map(); // cdpId -> tabId

const child = spawn(
  chromePath,
  [
    "--headless=new",
    "--disable-gpu-sandbox",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${PROFILE_DIR}`,
    `--window-size=${viewportWidth},${viewportHeight}`,
    "--remote-debugging-pipe",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
);

const cdpIn = child.stdio[3];
const cdpOut = child.stdio[4];
cdpIn.on("error", () => cleanupAndExit(0));
cdpOut.on("error", () => cleanupAndExit(0));
child.on("error", () => cleanupAndExit(1));

let server = null;

function removeFrameFiles() {
  try {
    for (const file of fs.readdirSync(CACHE_DIR)) {
      if (
        file.startsWith("browser-frame-") &&
        (file.endsWith(".jpg") || file.endsWith(".png") || file.endsWith(".tmp"))
      ) {
        fs.rmSync(path.join(CACHE_DIR, file), { force: true });
      }
    }
  } catch {}
}

function finalizeExit(code = 0) {
  try {
    if (server) server.close();
  } catch {}
  try {
    fs.rmSync(STATE_FILE, { force: true });
  } catch {}
  removeFrameFiles();
  try {
    if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
  } catch {}
  process.exit(code);
}

function cleanupAndExit(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (idleTimer) clearTimeout(idleTimer);
  // Chromium sauber beenden, damit Cookies/Logins im persistenten Profil auf Platte geschrieben werden.
  const canCloseGracefully = child.exitCode === null && !child.killed && cdpIn?.writable;
  if (canCloseGracefully) {
    try {
      const msg = { id: nextId++, method: "Browser.close", params: {} };
      cdpIn.write(`${JSON.stringify(msg)}\0`);
    } catch {}
    const timer = setTimeout(() => finalizeExit(code), 400);
    timer.unref?.();
    child.once("exit", () => {
      clearTimeout(timer);
      finalizeExit(code);
    });
    return;
  }
  finalizeExit(code);
}

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => cleanupAndExit(0), IDLE_TIMEOUT_MS);
  idleTimer.unref?.();
}

function getActiveTab() {
  return activeTabId ? tabs.get(activeTabId) ?? null : null;
}

function getActiveSessionId() {
  return getActiveTab()?.sessionId ?? null;
}

function sendCdp(method, params = {}, sid = getActiveSessionId()) {
  if (shuttingDown || !cdpIn?.writable) return null;
  const id = nextId++;
  const msg = sid ? { id, sessionId: sid, method, params } : { id, method, params };
  try {
    cdpIn.write(`${JSON.stringify(msg)}\0`);
  } catch {}
  return id;
}

function startScreencast(sid = getActiveSessionId()) {
  if (!sid) return;
  sendCdp(
    "Page.startScreencast",
    {
      format: "jpeg",
      quality: 85,
      maxWidth: 1600,
      maxHeight: 1600,
      everyNthFrame: 1,
    },
    sid,
  );
}

function stopScreencast(sid) {
  if (!sid) return;
  sendCdp("Page.stopScreencast", {}, sid);
}

function clampDim(val, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(240, Math.min(2000, Math.round(num)));
}

// Cloudflares Prüfseite (Header `cf-mitigated: challenge`) lässt ferngesteuerte Browser nicht durch
// und lädt sich endlos neu. Erkannt wird sie am Dokument, das gerade im Haupt-Frame steht.
function isBlocked(tab) {
  return Boolean(tab?.challengeLoader && tab.challengeLoader === tab.loaderId);
}

function stopIfBlocked(tab) {
  if (!isBlocked(tab) || tab.stopped) return;
  tab.stopped = true;
  sendCdp("Emulation.setScriptExecutionDisabled", { value: true }, tab.sessionId);
  sendCdp("Page.stopLoading", {}, tab.sessionId);
}

function resume(tab) {
  if (!tab?.stopped) return;
  tab.stopped = false;
  tab.challengeLoader = null;
  sendCdp("Emulation.setScriptExecutionDisabled", { value: false }, tab.sessionId);
}

function logLine(message) {
  try {
    const size = fs.statSync(LOG_FILE, { throwIfNoEntry: false })?.size ?? 0;
    if (size > LOG_LIMIT_BYTES) fs.renameSync(LOG_FILE, `${LOG_FILE}.old`);
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 });
  } catch {}
}

// Query und Fragment können Tokens enthalten und gehören nicht ins Log.
function loggableUrl(url) {
  return String(url ?? "").replace(/[?#].*$/s, "");
}

function forgetStylesheets(tab) {
  for (const entry of tab.stylesheets.values()) clearTimeout(entry.timer);
  tab.stylesheets.clear();
  clearTimeout(tab.retryTimer);
  tab.retryTimer = null;
}

// Ohne einzelne CSS-Dateien zerfällt das Layout, ohne dass die Seite einen Fehler zeigt.
// Deshalb einmal neu laden, aber nie, wenn dabei Eingaben verloren gingen oder ein
// abgeschicktes Formular (POST) erneut gesendet würde.
function stylesheetLost(tab, entry, reason) {
  if (!tab.incognito) logLine(`CSS fehlt (${reason}): ${loggableUrl(entry.url)} auf ${loggableUrl(tab.url)}`);
  if (tab.retryTimer) return;
  tab.retryTimer = setTimeout(() => {
    tab.retryTimer = null;
    if (shuttingDown || tabs.get(tab.tabId) !== tab || !tab.sessionId) return;
    const sameDocument = entry.loaderId === tab.loaderId;
    const isGet = tab.documentRequest?.loaderId === tab.loaderId && tab.documentRequest.method === "GET";
    if (!sameDocument || !isGet || tab.touched || tab.stopped || tab.retriedUrl === tab.url) return;
    tab.retriedUrl = tab.url;
    if (!tab.incognito) logLine(`Lade einmal neu: ${loggableUrl(tab.url)}`);
    sendCdp("Page.reload", {}, tab.sessionId);
  }, CSS_RETRY_DELAY_MS);
}

/** Navigiert sofort oder, solange der Tab noch eingerichtet wird, danach. */
function navigate(tab, url) {
  tab.url = url;
  tab.retriedUrl = null;
  if (!tab.sessionId || tab.setupIds.size > 0) {
    tab.pendingUrl = url;
    return;
  }
  tab.pendingUrl = null;
  sendCdp("Page.navigate", { url }, tab.sessionId);
}

function trackRequest(tab, params) {
  const { requestId, loaderId, frameId, type, request } = params;
  // Die ID des Haupt-Frames ist die des Targets.
  if (frameId !== tab.targetId) return;
  if (type === "Document") tab.documentRequest = { loaderId, method: request?.method };
  if (type !== "Stylesheet") return;
  clearTimeout(tab.stylesheets.get(requestId)?.timer);
  const entry = { url: request?.url, loaderId };
  entry.timer = setTimeout(() => {
    tab.stylesheets.delete(requestId);
    stylesheetLost(tab, entry, "keine Antwort");
  }, CSS_TIMEOUT_MS);
  tab.stylesheets.set(requestId, entry);
}

function settleRequest(tab, params, failed) {
  const entry = tab.stylesheets.get(params.requestId);
  if (!entry) return;
  clearTimeout(entry.timer);
  tab.stylesheets.delete(params.requestId);
  // Abgebrochen: Seite verlassen. Blockiert: Erweiterung oder CSP, das hilft auch neu geladen nicht.
  if (failed && !params.canceled && !params.blockedReason) {
    stylesheetLost(tab, entry, params.errorText || "unbekannt");
  }
}

function safeHttpUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url) ? url : "about:blank";
}

function findTabByTargetId(targetId) {
  for (const tab of tabs.values()) {
    if (tab.targetId === targetId) return tab;
  }
  return null;
}

function findTabBySessionId(sessionId) {
  for (const tab of tabs.values()) {
    if (tab.sessionId === sessionId) return tab;
  }
  return null;
}

function maybeDisposeIncognitoContext() {
  if (!incognitoContextId) return;
  for (const tab of tabs.values()) {
    if (tab.incognito) return;
  }
  const ctxId = incognitoContextId;
  incognitoContextId = null;
  sendCdp("Target.disposeBrowserContext", { browserContextId: ctxId }, null);
}

function createTabTarget(tab) {
  // Leer öffnen und erst nach dem Verbinden navigieren: sonst lädt die Seite schon, bevor
  // Grösse und Netzwerk-Ereignisse eingerichtet sind.
  const params = { url: "about:blank" };
  tab.pendingUrl ??= tab.url;
  if (tab.incognito && incognitoContextId) {
    params.browserContextId = incognitoContextId;
  }
  const reqId = sendCdp("Target.createTarget", params, null);
  if (reqId !== null) pendingCreateTargets.set(reqId, tab.tabId);
}

function ensureIncognitoContextThenCreate(tab) {
  if (incognitoContextId) {
    createTabTarget(tab);
    return;
  }
  pendingIncognitoQueue.push(tab);
  if (pendingCreateContextId === null) {
    pendingCreateContextId = sendCdp(
      "Target.createBrowserContext",
      { disposeOnDetach: true },
      null,
    );
  }
}

function activateTab({ tabId, url, incognito = false, force = false }) {
  if (typeof tabId !== "string" || !tabId) return;
  const prevTab = getActiveTab();
  if (prevTab && prevTab.tabId !== tabId && prevTab.sessionId) {
    stopScreencast(prevTab.sessionId);
  }
  activeTabId = tabId;
  const nextUrl = safeHttpUrl(url);

  const existing = tabs.get(tabId);
  if (existing) {
    if (force && nextUrl !== "about:blank") {
      resume(existing);
      navigate(existing, nextUrl);
    }
    currentUrl = existing.url || "about:blank";
    if (existing.sessionId) {
      sendCdp(
        "Emulation.setDeviceMetricsOverride",
        {
          width: viewportWidth,
          height: viewportHeight,
          deviceScaleFactor: 1,
          mobile: false,
        },
        existing.sessionId,
      );
      if (!paused) startScreencast(existing.sessionId);
    }
    return;
  }

  const tab = {
    tabId,
    targetId: null,
    sessionId: null,
    incognito: Boolean(incognito),
    url: nextUrl,
    pendingUrl: null,
    setupIds: new Set(), // unbestätigte Befehle aus der Einrichtung nach dem Verbinden
    stylesheets: new Map(), // requestId -> { url, loaderId, timer }
    startsBlank: false, // zeigt noch die leere Startseite
    dropBlankEntry: false, // Startseite steht noch im Verlauf
    retryTimer: null,
    retriedUrl: null, // Adresse, die wegen fehlendem CSS schon einmal neu geladen wurde
    touched: false, // Klick oder Taste seit dem letzten Seitenwechsel
  };
  tabs.set(tabId, tab);
  currentUrl = nextUrl;
  if (tab.incognito) {
    ensureIncognitoContextThenCreate(tab);
  } else {
    createTabTarget(tab);
  }
}

function closeTab(tabId) {
  if (typeof tabId !== "string" || !tabId) return;
  const tab = tabs.get(tabId);
  if (!tab) return;
  tabs.delete(tabId);
  forgetStylesheets(tab);
  if (tab.sessionId) stopScreencast(tab.sessionId);
  if (tab.targetId) {
    sendCdp("Target.closeTarget", { targetId: tab.targetId }, null);
  }
  if (activeTabId === tabId) {
    activeTabId = null;
    currentUrl = "about:blank";
  }
  maybeDisposeIncognitoContext();
}

function resetIncognito(reopenTabId, reopenUrl) {
  const toClose = [];
  for (const tab of tabs.values()) {
    if (tab.incognito) toClose.push(tab);
  }
  for (const tab of toClose) {
    tabs.delete(tab.tabId);
    forgetStylesheets(tab);
    if (tab.sessionId) stopScreencast(tab.sessionId);
    if (tab.targetId) {
      sendCdp("Target.closeTarget", { targetId: tab.targetId }, null);
    }
    if (activeTabId === tab.tabId) {
      activeTabId = null;
      currentUrl = "about:blank";
    }
  }
  pendingIncognitoQueue = [];
  if (incognitoContextId) {
    const ctxId = incognitoContextId;
    incognitoContextId = null;
    sendCdp("Target.disposeBrowserContext", { browserContextId: ctxId }, null);
  }
  if (typeof reopenTabId === "string" && reopenTabId && typeof reopenUrl === "string") {
    activateTab({
      tabId: reopenTabId,
      url: reopenUrl,
      incognito: true,
      force: true,
    });
  }
}

const WINDOWS_VK = {
  Enter: 13,
  Backspace: 8,
  Tab: 9,
  Escape: 27,
  Delete: 46,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Home: 36,
  End: 35,
  PageUp: 33,
  PageDown: 34,
  " ": 32,
};

function handleCommand(cmd) {
  if (!cmd || typeof cmd !== "object" || typeof cmd.type !== "string") return;
  if (cmd.type === "close") {
    setTimeout(() => cleanupAndExit(0), 20);
    return;
  }
  switch (cmd.type) {
    case "activate":
      activateTab({
        tabId: cmd.tabId,
        url: cmd.url,
        incognito: Boolean(cmd.incognito),
        force: Boolean(cmd.force),
      });
      return;
    case "close-tab":
      closeTab(cmd.tabId);
      return;
    case "reset-incognito":
      resetIncognito(cmd.tabId, cmd.url);
      return;
    default:
      break;
  }

  const targetTab = (cmd.tabId && tabs.get(cmd.tabId)) || getActiveTab();
  const sid = targetTab?.sessionId ?? null;
  if (!sid) {
    // Das Panel meldet seine Grösse nur einmal, oft bevor der Tab verbunden ist: merken,
    // `Target.attachedToTarget` wendet sie an.
    if (cmd.type === "resize") {
      viewportWidth = clampDim(cmd.width, viewportWidth);
      viewportHeight = clampDim(cmd.height, viewportHeight);
    }
    if (cmd.type === "navigate" && targetTab && typeof cmd.url === "string" && /^https?:\/\//i.test(cmd.url)) {
      navigate(targetTab, cmd.url);
      if (targetTab.tabId === activeTabId) currentUrl = cmd.url;
    }
    return;
  }

  if (["navigate", "reload", "back", "forward"].includes(cmd.type)) {
    resume(targetTab);
    targetTab.retriedUrl = null;
  }
  if (cmd.type === "click" || cmd.type === "key") targetTab.touched = true;
  switch (cmd.type) {
    case "navigate":
      if (typeof cmd.url === "string" && /^https?:\/\//i.test(cmd.url)) {
        if (targetTab.tabId === activeTabId) currentUrl = cmd.url;
        navigate(targetTab, cmd.url);
      }
      break;
    case "reload":
      sendCdp("Page.reload", {}, sid);
      break;
    case "back":
      sendCdp("Runtime.evaluate", { expression: "history.back()" }, sid);
      break;
    case "forward":
      sendCdp("Runtime.evaluate", { expression: "history.forward()" }, sid);
      break;
    case "resize": {
      const nextW = clampDim(cmd.width, viewportWidth);
      const nextH = clampDim(cmd.height, viewportHeight);
      if (nextW === viewportWidth && nextH === viewportHeight) break;
      viewportWidth = nextW;
      viewportHeight = nextH;
      sendCdp(
        "Emulation.setDeviceMetricsOverride",
        {
          width: viewportWidth,
          height: viewportHeight,
          deviceScaleFactor: 1,
          mobile: false,
        },
        sid,
      );
      if (!paused) {
        stopScreencast(sid);
        startScreencast(sid);
      }
      break;
    }
    case "pause":
      paused = true;
      stopScreencast(sid);
      break;
    case "resume":
      paused = false;
      startScreencast(sid);
      break;
    case "click": {
      const x = Math.max(0, Math.min(viewportWidth, Math.round(Number(cmd.x) || 0)));
      const y = Math.max(0, Math.min(viewportHeight, Math.round(Number(cmd.y) || 0)));
      const button = cmd.button === "right" ? "right" : cmd.button === "middle" ? "middle" : "left";
      const clickCount = Math.max(1, Math.min(3, Math.round(Number(cmd.clickCount) || 1)));
      sendCdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" }, sid);
      sendCdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount }, sid);
      sendCdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount }, sid);
      break;
    }
    case "wheel": {
      const x = Math.max(0, Math.min(viewportWidth, Math.round(Number(cmd.x) || 0)));
      const y = Math.max(0, Math.min(viewportHeight, Math.round(Number(cmd.y) || 0)));
      const deltaX = Number(cmd.deltaX) || 0;
      const deltaY = Number(cmd.deltaY) || 0;
      sendCdp(
        "Input.dispatchMouseEvent",
        {
          type: "mouseWheel",
          x,
          y,
          deltaX,
          deltaY,
        },
        sid,
      );
      break;
    }
    case "key": {
      const key = typeof cmd.key === "string" ? cmd.key : "";
      const text = typeof cmd.text === "string" ? cmd.text : undefined;
      const vk = WINDOWS_VK[key];
      const downParams = {
        type: text ? "keyDown" : "rawKeyDown",
        key: key || undefined,
        text,
        unmodifiedText: text,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
      };
      sendCdp("Input.dispatchKeyEvent", downParams, sid);
      sendCdp(
        "Input.dispatchKeyEvent",
        {
          type: "keyUp",
          key: key || undefined,
          windowsVirtualKeyCode: vk,
          nativeVirtualKeyCode: vk,
        },
        sid,
      );
      break;
    }
    default:
      break;
  }
}

cdpOut.on("data", (chunk) => {
  cdpBuffer += chunk.toString("utf8");
  let idx;
  while ((idx = cdpBuffer.indexOf("\0")) >= 0) {
    const raw = cdpBuffer.slice(0, idx);
    cdpBuffer = cdpBuffer.slice(idx + 1);
    if (!raw) continue;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      continue;
    }

    if (msg.id && msg.id === versionRequestId) {
      ready = true;
      continue;
    }

    if (msg.id && msg.id === pendingCreateContextId) {
      pendingCreateContextId = null;
      const ctxId = msg.result?.browserContextId ?? null;
      const queue = pendingIncognitoQueue;
      pendingIncognitoQueue = [];
      if (ctxId) {
        incognitoContextId = ctxId;
        for (const tab of queue) {
          if (tabs.has(tab.tabId)) createTabTarget(tab);
        }
      }
      continue;
    }

    if (msg.id && pendingCreateTargets.has(msg.id)) {
      const tabId = pendingCreateTargets.get(msg.id);
      pendingCreateTargets.delete(msg.id);
      const tab = tabs.get(tabId);
      const targetId = msg.result?.targetId ?? null;
      if (targetId && tab) {
        tab.targetId = targetId;
        sendCdp("Target.attachToTarget", { targetId, flatten: true }, null);
      } else if (targetId && !tab) {
        sendCdp("Target.closeTarget", { targetId }, null);
      }
      continue;
    }

    // Erst nach allen Bestätigungen navigieren: wechselt Chromium vorher den Prozess, meldet
    // die neue Seite weder ihre Adresse noch ihre Requests.
    const setupTab = msg.id && msg.sessionId ? findTabBySessionId(msg.sessionId) : null;
    if (setupTab?.setupIds.delete(msg.id)) {
      if (setupTab.setupIds.size === 0 && /^https?:\/\//i.test(setupTab.pendingUrl ?? "")) {
        setupTab.startsBlank = true;
        navigate(setupTab, setupTab.pendingUrl);
      }
      continue;
    }

    if (msg.method === "Target.attachedToTarget" && msg.params?.sessionId) {
      const targetId = msg.params.targetInfo?.targetId;
      const sid = msg.params.sessionId;
      const tab = targetId ? findTabByTargetId(targetId) : null;
      if (!tab) continue;
      tab.sessionId = sid;
      const metrics = { width: viewportWidth, height: viewportHeight, deviceScaleFactor: 1, mobile: false };
      tab.setupIds = new Set([
        sendCdp("Page.enable", {}, sid),
        sendCdp("Network.enable", {}, sid),
        sendCdp("Emulation.setDeviceMetricsOverride", metrics, sid),
      ]);
      if (tab.tabId === activeTabId && !paused) startScreencast(sid);
      continue;
    }

    if (msg.method === "Page.screencastFrame" && msg.params?.data) {
      const sid = msg.sessionId;
      const tab = sid ? findTabBySessionId(sid) : null;
      if (tab && tab.tabId === activeTabId) {
        const nextSeq = seq + 1;
        const fileName = `browser-frame-${nextSeq}.jpg`;
        const absPath = path.join(CACHE_DIR, fileName);
        const tmpPath = `${absPath}.tmp`;
        try {
          fs.writeFileSync(tmpPath, Buffer.from(msg.params.data, "base64"));
          fs.renameSync(tmpPath, absPath);
          seq = nextSeq;
          latestFrameRel = `data/hw-viewer/${fileName}`;
          if (nextSeq > 4) {
            fs.rmSync(path.join(CACHE_DIR, `browser-frame-${nextSeq - 4}.jpg`), { force: true });
          }
        } catch {}
      }
      sendCdp("Page.screencastFrameAck", { sessionId: msg.params.sessionId }, sid);
      continue;
    }

    if (msg.method === "Network.requestWillBeSent") {
      const tab = msg.sessionId ? findTabBySessionId(msg.sessionId) : null;
      if (tab) trackRequest(tab, msg.params);
      continue;
    }

    if (msg.method === "Network.loadingFinished" || msg.method === "Network.loadingFailed") {
      const tab = msg.sessionId ? findTabBySessionId(msg.sessionId) : null;
      if (tab) settleRequest(tab, msg.params, msg.method === "Network.loadingFailed");
      continue;
    }

    if (msg.method === "Network.responseReceived") {
      const { type, frameId, loaderId, response } = msg.params ?? {};
      const tab = type === "Document" && msg.sessionId ? findTabBySessionId(msg.sessionId) : null;
      // Die ID des Haupt-Frames ist die des Targets.
      if (!tab || frameId !== tab.targetId) continue;
      const header = Object.entries(response?.headers ?? {}).find(([k]) => k.toLowerCase() === "cf-mitigated");
      if (header && String(header[1]).toLowerCase() === "challenge") {
        tab.challengeLoader = loaderId;
        stopIfBlocked(tab);
      }
      continue;
    }

    if (msg.method === "Page.frameNavigated" && msg.params?.frame?.parentId == null) {
      const tab = msg.sessionId ? findTabBySessionId(msg.sessionId) : null;
      if (tab) {
        tab.loaderId = msg.params.frame.loaderId;
        tab.touched = false;
        stopIfBlocked(tab);
      }
      if (typeof msg.params.frame.url === "string" && /^https?:\/\//i.test(msg.params.frame.url)) {
        if (tab) tab.url = msg.params.frame.url;
        if (tab?.startsBlank) {
          tab.startsBlank = false;
          tab.dropBlankEntry = true;
        }
        if (tab && tab.tabId === activeTabId) currentUrl = msg.params.frame.url;
      }
      continue;
    }

    // „Zurück“ soll nicht auf der leeren Startseite landen. Direkt bei `Page.frameNavigated`
    // lehnt Chromium das manchmal ab („Not attached to an active page“).
    if (msg.method === "Page.domContentEventFired") {
      const tab = msg.sessionId ? findTabBySessionId(msg.sessionId) : null;
      if (tab?.dropBlankEntry) {
        tab.dropBlankEntry = false;
        sendCdp("Page.resetNavigationHistory", {}, tab.sessionId);
      }
      continue;
    }

    if (msg.method === "Page.navigatedWithinDocument") {
      const tab = msg.sessionId ? findTabBySessionId(msg.sessionId) : null;
      if (typeof msg.params?.url === "string" && /^https?:\/\//i.test(msg.params.url)) {
        if (tab) tab.url = msg.params.url;
        if (tab && tab.tabId === activeTabId) currentUrl = msg.params.url;
      }
    }
  }
});

process.on("SIGTERM", () => cleanupAndExit(0));
process.on("SIGINT", () => cleanupAndExit(0));
child.on("exit", () => cleanupAndExit(0));

function readJsonBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => {
      body += c.toString("utf8");
      if (body.length > 65536) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

server = http.createServer(async (req, res) => {
  const auth = req.headers.authorization || "";
  if (auth !== `Bearer ${token}`) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end('{"error":"unauthorized"}');
    return;
  }
  resetIdleTimer();

  if (req.method === "GET" && req.url === "/state") {
    const active = getActiveTab();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ready,
        version: SIDECAR_VERSION,
        seq,
        frame: latestFrameRel,
        url: active?.url || currentUrl,
        tabId: activeTabId,
        incognito: Boolean(active?.incognito),
        blocked: isBlocked(active),
        width: viewportWidth,
        height: viewportHeight,
      }),
    );
    return;
  }

  if (req.method === "POST" && req.url === "/cmd") {
    const cmd = await readJsonBody(req);
    if (!cmd) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end('{"error":"bad_json"}');
      return;
    }
    handleCommand(cmd);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"ok":true}');
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end('{"error":"not_found"}');
});

server.listen(0, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const tmpState = `${STATE_FILE}.tmp`;
  fs.writeFileSync(
    tmpState,
    JSON.stringify({ port, token, pid: process.pid, version: SIDECAR_VERSION }),
    { mode: 0o600 },
  );
  fs.renameSync(tmpState, STATE_FILE);
  resetIdleTimer();
  versionRequestId = sendCdp("Browser.getVersion", {}, null);
});
