import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  browserFrameRelPath,
  externalBrowserUrl,
  isAllowedBrowserUrl,
  mapElementPointer,
  mapKeyEventToSidecarCommand,
  mapPointerToViewport,
  normalizeBrowserUrl,
  parseSidecarEvent,
  serializeSidecarCommand,
  shouldPauseBrowser,
  transitionBrowserState,
} from "../mods/hw-viewer/browser.js";

describe("hw-viewer embedded browser protocol & validation", () => {
  it("normalizes and validates browser URLs safely", () => {
    assert.equal(normalizeBrowserUrl("https://example.com/a"), "https://example.com/a");
    assert.equal(normalizeBrowserUrl("localhost:3000/test"), "http://localhost:3000/test");
    assert.equal(normalizeBrowserUrl("127.0.0.1:8080"), "http://127.0.0.1:8080");
    assert.equal(normalizeBrowserUrl("git.example.com/org/repo"), "https://git.example.com/org/repo");
    assert.equal(normalizeBrowserUrl("javascript:alert(1)"), null);
    assert.equal(isAllowedBrowserUrl("http://localhost:3000"), true);
    assert.equal(isAllowedBrowserUrl("file:///etc/passwd"), false);
  });

  it("drops Cloudflare's one-time tokens from the address for the system browser", () => {
    assert.equal(externalBrowserUrl("https://a.dev/x?__cf_chl_rt_tk=abc"), "https://a.dev/x");
    assert.equal(externalBrowserUrl("https://a.dev/x?q=1&__cf_chl_tk=abc&r=a%20b#top"), "https://a.dev/x?q=1&r=a%20b#top");
    assert.equal(externalBrowserUrl("https://a.dev/x#top"), "https://a.dev/x#top");
  });

  it("serializes commands and parses JSON-line sidecar events safely", () => {
    const line = serializeSidecarCommand({ type: "navigate", url: "https://example.com" });
    assert.equal(line.endsWith("\n"), true);
    assert.deepEqual(parseSidecarEvent(line), { type: "navigate", url: "https://example.com" });
    assert.equal(parseSidecarEvent("not json"), null);
    assert.equal(parseSidecarEvent(""), null);
  });

  it("maps pointer coordinates accounting for zoom and clamps to viewport", () => {
    assert.deepEqual(
      mapPointerToViewport({ x: 200, y: 100, zoom: 2, viewportWidth: 900, viewportHeight: 640 }),
      { x: 100, y: 50 },
    );
    assert.deepEqual(
      mapPointerToViewport({ x: -10, y: 5000, zoom: 1, viewportWidth: 900, viewportHeight: 640 }),
      { x: 0, y: 640 },
    );
  });

  it("tracks lifecycle states and pause rules accurately", () => {
    let s = "idle";
    s = transitionBrowserState(s, { type: "start" });
    assert.equal(s, "starting");
    s = transitionBrowserState(s, { type: "ready" });
    assert.equal(s, "ready");
    s = transitionBrowserState(s, { type: "pause" });
    assert.equal(s, "paused");
    s = transitionBrowserState(s, { type: "resume" });
    assert.equal(s, "ready");
    s = transitionBrowserState(s, { type: "unavailable" });
    assert.equal(s, "unavailable");

    assert.equal(shouldPauseBrowser({ windowVisible: false, tabActive: true, panelVisible: true }), true);
    assert.equal(shouldPauseBrowser({ windowVisible: true, tabActive: false, panelVisible: true }), true);
    assert.equal(shouldPauseBrowser({ windowVisible: true, tabActive: true, panelVisible: false }), true);
    assert.equal(shouldPauseBrowser({ windowVisible: true, tabActive: true, panelVisible: true }), false);
    assert.equal(browserFrameRelPath("tab_1"), "data/hw-viewer/browser-tab_1.png");
  });

  it("scales element-relative pointer events to browser viewport and maps key events", () => {
    assert.deepEqual(
      mapElementPointer({
        localPosition: { x: 225, y: 160 },
        bounds: { width: 450, height: 320 },
        viewportWidth: 900,
        viewportHeight: 640,
      }),
      { x: 450, y: 320 },
    );
    assert.deepEqual(
      mapElementPointer({
        localPosition: { x: -5, y: 999 },
        bounds: { width: 400, height: 300 },
        viewportWidth: 800,
        viewportHeight: 600,
      }),
      { x: 0, y: 600 },
    );

    assert.equal(mapKeyEventToSidecarCommand({ key: "shift", modifiers: {} }), null);
    assert.equal(mapKeyEventToSidecarCommand({ key: "a", key_char: "a", modifiers: { control: true } }), null);
    assert.deepEqual(
      mapKeyEventToSidecarCommand({ key: "enter", modifiers: {} }),
      { type: "key", key: "Enter", text: "\r", modifiers: {} },
    );
    assert.deepEqual(
      mapKeyEventToSidecarCommand({ key: "backspace", modifiers: {} }),
      { type: "key", key: "Backspace", text: undefined, modifiers: {} },
    );
    assert.deepEqual(
      mapKeyEventToSidecarCommand({ key: "h", key_char: "H", modifiers: { shift: true } }),
      { type: "key", key: "H", text: "H", modifiers: { shift: true } },
    );
  });
});
