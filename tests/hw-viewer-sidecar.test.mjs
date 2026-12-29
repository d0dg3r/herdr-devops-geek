// Zweck: Prüft den Browser-Sidecar mit echtem Chromium gegen einen lokalen Testserver
//        (Panelgrösse beim Start, einmaliges Neuladen bei fehlendem CSS).
//        Ohne Chromium im PATH werden die Tests übersprungen.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SIDECAR = fileURLToPath(new URL("../mods/hw-viewer/sidecar.mjs", import.meta.url));
const hasChromium = ["chromium", "google-chrome", "google-chrome-stable", "chromium-browser"].some(
  (name) => spawnSync("which", [name]).status === 0,
);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, what, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`Timeout: ${what}`);
}

/** Startet Testserver und Sidecar; `css(res, loads)` beantwortet die CSS-Datei. */
async function withSidecar(css, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hw-sidecar-"));
  const loads = [];
  const left = []; // Seiten, die der Browser wieder verlassen hat
  const site = http.createServer((req, res) => {
    if (req.url.startsWith("/style.css")) return css(res, loads.length);
    if (req.url === "/left") {
      left.push(req.url);
      return res.writeHead(204).end();
    }
    if (!req.url.startsWith("/page")) return res.writeHead(404).end();
    loads.push(req.method);
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
    res.end('<!doctype html><link rel="stylesheet" href="/style.css?token=geheim"><p>Test</p><script>addEventListener("pagehide", () => navigator.sendBeacon("/left"))</script>');
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const child = spawn(process.execPath, [SIDECAR, dir], {
    stdio: "ignore",
    env: { ...process.env, HW_SIDECAR_CSS_TIMEOUT_MS: "1000" },
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  try {
    const info = await until(() => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, "sidecar.json"), "utf8"));
      } catch {
        return null;
      }
    }, "sidecar.json");
    const headers = { Authorization: `Bearer ${info.token}` };
    const base = `http://127.0.0.1:${info.port}`;
    const state = async () => (await fetch(`${base}/state`, { headers })).json();
    const send = (cmd) => fetch(`${base}/cmd`, { method: "POST", headers, body: JSON.stringify(cmd) });
    await until(async () => (await state()).ready, "Chromium bereit");
    const log = () => {
      try {
        return fs.readFileSync(path.join(dir, "sidecar.log"), "utf8");
      } catch {
        return "";
      }
    };
    await run({ dir, origin, loads, left, state, send, log });
  } finally {
    child.kill("SIGTERM");
    await exited;
    site.closeAllConnections();
    site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const okCss = (res) => res.writeHead(200, { "Content-Type": "text/css" }).end("p{color:red}");

describe("hw-viewer browser sidecar", { skip: !hasChromium && "Chromium fehlt", concurrency: 3 }, () => {
  it("renders the first page in the panel size reported before the tab is connected", () =>
    withSidecar(okCss, async ({ dir, origin, loads, left, state, send }) => {
      await send({ type: "activate", tabId: "a", url: `${origin}/page`, force: true });
      await send({ type: "resize", width: 562, height: 1220 });
      const st = await until(async () => {
        const s = await state();
        return loads.length > 0 && s.frame ? s : null;
      }, "erstes Bild");
      assert.deepEqual([st.width, st.height], [562, 1220]);
      await until(async () => {
        const { frame } = await state();
        return jpegSize(path.join(dir, path.basename(frame)))?.join("x") === "562x1220";
      }, "Bild in Panelgrösse");
      await sleep(1500);
      assert.equal(loads.length, 1, "vollständige Seiten werden nicht neu geladen");
      await send({ type: "back" });
      await sleep(1000);
      assert.equal(left.length, 0, "Zurück führt nicht auf die leere Startseite");
    }));

  it("reloads once when a stylesheet fails, and logs it without the query", () =>
    withSidecar((res, n) => (n < 2 ? res.destroy() : okCss(res)), async ({ origin, loads, send, log }) => {
      await send({ type: "activate", tabId: "a", url: `${origin}/page` });
      await until(() => loads.length === 2, "Neuladen");
      await sleep(1500);
      assert.equal(loads.length, 2);
      assert.match(log(), /CSS fehlt \(net::ERR_\w+\): \S+\/style\.css auf /);
      assert.doesNotMatch(log(), /geheim/);
    }));

  it("reloads only once when a stylesheet never answers", () =>
    withSidecar(() => {}, async ({ origin, loads, send, log }) => {
      await send({ type: "activate", tabId: "a", url: `${origin}/page` });
      await until(() => log().split("keine Antwort").length > 2, "zweiter Ausfall");
      await sleep(1000);
      assert.equal(loads.length, 2);
    }));

  it("keeps the page after a click and never logs incognito addresses", () =>
    withSidecar(() => {}, async ({ origin, loads, send, log }) => {
      await send({ type: "activate", tabId: "a", url: `${origin}/page`, incognito: true });
      await until(() => loads.length === 1, "Seite");
      await sleep(400);
      await send({ type: "click", x: 5, y: 5 });
      await sleep(2200);
      assert.equal(loads.length, 1);
      assert.equal(log(), "");
    }));

  it("never sends a submitted form again", () =>
    withSidecar((res, n) => (n < 2 ? okCss(res) : res.destroy()), async ({ origin, loads, send, log }) => {
      const form = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(`<form method="post" action="${origin}/page"></form><script>document.forms[0].submit()</script>`);
      });
      await new Promise((resolve) => form.listen(0, "127.0.0.1", resolve));
      try {
        loads.push("Platzhalter"); // die POST-Seite ist damit Aufruf 2, ihr CSS fällt aus
        await send({ type: "activate", tabId: "a", url: `http://127.0.0.1:${form.address().port}/` });
        await until(() => log().includes("CSS fehlt"), "Ausfall");
        await sleep(1500);
        assert.deepEqual(loads, ["Platzhalter", "POST"]);
      } finally {
        form.closeAllConnections();
        form.close();
      }
    }));
});

/** Breite und Höhe aus dem SOF-Segment eines JPEG. */
function jpegSize(file) {
  let data;
  try {
    data = fs.readFileSync(file);
  } catch {
    return null;
  }
  for (let i = 2; i + 9 < data.length; i += 2 + data.readUInt16BE(i + 2)) {
    if (data[i] !== 0xff) return null;
    if (data[i + 1] >= 0xc0 && data[i + 1] <= 0xc2) return [data.readUInt16BE(i + 7), data.readUInt16BE(i + 5)];
  }
  return null;
}
