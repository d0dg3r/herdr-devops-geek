import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  CACHE_LIMIT_BYTES,
  REMOTE_BINARY_LIMIT_BYTES,
  buildCacheFileName,
  buildRelativeCachePath,
  formatBytes,
  isWithinRemoteBinaryLimit,
  parseCksum,
  planLruEviction,
  touchCacheEntry,
} from "../mods/hw-viewer/cache.js";
import {
  LINK_MODES,
  LINK_MODE_LABELS,
  MAX_TABS,
  VIEWER_LINK_MODE_KEY,
  buildRemoteFileProbe,
  closeViewerTab,
  createInitialViewerState,
  cycleLinkMode,
  isUnresolvedRemoteFile,
  openViewerTab,
  parseLinkClickToRequest,
  parseLinkMode,
  promoteViewerTab,
  remoteFileCandidates,
  resolveLinkAction,
  resolveRemoteFileClick,
  stepPdfPage,
  tabKey,
} from "../mods/hw-viewer/model.js";

describe("hw-viewer tab state machine", () => {
  it("replaces preview tabs, promotes on keep, deduplicates, and caps at MAX_TABS", () => {
    let state = createInitialViewerState();
    state = openViewerTab(state, { target: "/a.js", keep: false });
    assert.equal(state.tabs.length, 1);
    assert.equal(state.tabs[0].keep, false);

    // Opening another preview replaces /a.js
    state = openViewerTab(state, { target: "/b.png", keep: false });
    assert.equal(state.tabs.length, 1);
    assert.equal(state.tabs[0].kind, "image");
    assert.equal(state.tabs[0].target, "/b.png");

    // Promote and deduplicate
    state = promoteViewerTab(state, state.activeId);
    assert.equal(state.tabs[0].keep, true);
    state = openViewerTab(state, { target: "/b.png", keep: false });
    assert.equal(state.tabs.length, 1);
    assert.equal(state.tabs[0].keep, true);

    // Fill past MAX_TABS
    for (let i = 0; i < MAX_TABS + 4; i += 1) {
      state = openViewerTab(state, { target: `/file-${i}.md`, keep: true });
    }
    assert.equal(state.tabs.length, MAX_TABS);

    // Close active selects neighbor cleanly
    const before = state.activeId;
    state = closeViewerTab(state, before);
    assert.equal(state.tabs.length, MAX_TABS - 1);
    assert.notEqual(state.activeId, before);
  });

  it("handles PDF page stepping and terminal link routing", () => {
    assert.equal(stepPdfPage({ pdfPage: 1, pdfPages: 5 }, -1), 1);
    assert.equal(stepPdfPage({ pdfPage: 1, pdfPages: 5 }, 2), 3);
    assert.equal(stepPdfPage({ pdfPage: 5, pdfPages: 5 }, 1), 5);

    const fileReq = parseLinkClickToRequest({
      link: { kind: "file", raw: "/repo/a.js:42", path: "/repo/a.js", line: 42 },
      source: { machine: "remote-a" },
    });
    assert.deepEqual(fileReq, {
      kind: "code",
      target: "/repo/a.js",
      machine: "remote-a",
      keep: false,
      line: 42,
    });

    const urlReq = parseLinkClickToRequest({
      link: { kind: "url", raw: "https://example.com", url: "https://example.com" },
      source: { machine: null },
    });
    assert.deepEqual(urlReq, {
      kind: "browser",
      target: "https://example.com",
      machine: null,
      keep: true,
      line: null,
    });
  });

  it("routes links according to linkMode and keeps file links internal", () => {
    assert.equal(VIEWER_LINK_MODE_KEY, "hw.viewer.linkMode");
    assert.deepEqual(LINK_MODES, ["ask", "internal", "external"]);
    assert.deepEqual(LINK_MODE_LABELS, {
      ask: "Links: Ask",
      internal: "Links: Internal",
      external: "Links: External",
    });

    assert.equal(parseLinkMode(undefined), "ask");
    assert.equal(parseLinkMode("bogus"), "ask");
    assert.equal(parseLinkMode("internal"), "internal");
    assert.equal(cycleLinkMode("ask"), "internal");
    assert.equal(cycleLinkMode("internal"), "external");
    assert.equal(cycleLinkMode("external"), "ask");

    const urlClick = {
      link: { kind: "url", raw: "https://github.com/org/repo", url: "https://github.com/org/repo" },
      source: { machine: null },
    };
    assert.deepEqual(resolveLinkAction(urlClick, "ask"), {
      action: "ask",
      url: "https://github.com/org/repo",
    });
    assert.deepEqual(resolveLinkAction(urlClick, "internal"), {
      action: "internal",
      req: {
        kind: "browser",
        target: "https://github.com/org/repo",
        machine: null,
        keep: true,
        line: null,
      },
    });
    assert.deepEqual(resolveLinkAction(urlClick, "external"), { action: "pass" });

    // Raw fallback when link.url is omitted
    const rawOnlyClick = {
      link: { kind: "url", raw: "https://example.org/docs" },
      source: { machine: null },
    };
    assert.deepEqual(resolveLinkAction(rawOnlyClick, "ask"), {
      action: "ask",
      url: "https://example.org/docs",
    });

    // File links always open internally regardless of URL linkMode
    const fileClick = {
      link: { kind: "file", raw: "/repo/a.js:12", path: "/repo/a.js", line: 12 },
      source: { machine: "remote-b" },
    };
    assert.deepEqual(resolveLinkAction(fileClick, "external"), {
      action: "internal",
      req: { kind: "code", target: "/repo/a.js", machine: "remote-b", keep: false, line: 12 },
    });
    assert.deepEqual(resolveLinkAction({ link: { kind: "other" } }, "ask"), { action: "pass" });
  });

  it("allows normal and incognito browser tabs for the same URL to coexist", () => {
    const url = "https://github.com";
    assert.equal(tabKey({ kind: "browser", target: url, incognito: false }), "browser::local::https://github.com");
    assert.equal(tabKey({ kind: "browser", target: url, incognito: true }), "browser-incognito::local::https://github.com");

    let state = createInitialViewerState();
    state = openViewerTab(state, { kind: "browser", target: url, keep: true, incognito: false });
    state = openViewerTab(state, { kind: "browser", target: url, keep: true, incognito: true });
    assert.equal(state.tabs.length, 2);
    assert.equal(state.tabs[0].incognito, false);
    assert.equal(state.tabs[1].incognito, true);
    assert.notEqual(state.tabs[0].id, state.tabs[1].id);
  });
});

describe("hw-viewer remote file links", () => {
  const remote = (raw, extra = {}, cwd = "/repo/app") => ({
    link: { kind: "file", raw, path: null, ...extra },
    source: { machine: "remote-a", cwd },
  });
  const paths = (click) => remoteFileCandidates(click).map((c) => c.path);

  it("only resolves unresolved file links from remote terminals", () => {
    assert.equal(isUnresolvedRemoteFile(remote("/a.png")), true);
    assert.equal(isUnresolvedRemoteFile(remote("/a.png", { path: "/a.png" })), false);
    assert.equal(
      isUnresolvedRemoteFile({ link: { kind: "file", raw: "/a.png", path: null }, source: { machine: null } }),
      false,
    );
  });

  it("builds candidate paths from file URIs and plain paths", () => {
    assert.deepEqual(paths(remote("file:///tmp/my%20shot.png")), ["/tmp/my shot.png"]);
    assert.deepEqual(paths(remote("file://host/tmp/a.png")), ["/tmp/a.png"]);
    assert.deepEqual(remoteFileCandidates(remote("file:///tmp/a.md#L7")), [{ path: "/tmp/a.md", line: 7 }]);
    assert.deepEqual(paths(remote("./docs/../a.md")), ["/repo/app/a.md"]);
    assert.deepEqual(paths(remote("../a.md")), ["/repo/a.md"]);
    assert.deepEqual(paths(remote("~/pics/a.png")), ["~/pics/a.png"]);
    assert.deepEqual(paths(remote("./a.md", {}, null)), []);
  });

  it("offers the path without its line suffix", () => {
    for (const suffix of [":3", ":3:9", ":3-8", "#L3", "#L3-L8", "#L3-8"]) {
      assert.deepEqual(remoteFileCandidates(remote(`/r/a.md${suffix}`, { line: 3 })), [
        { path: `/r/a.md${suffix}`, line: null },
        { path: "/r/a.md", line: 3 },
      ]);
    }
  });

  it("picks the first existing file through the probe script", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hw-viewer-"));
    try {
      fs.writeFileSync(path.join(dir, "notes.md"), "x");
      const probe = (click) => {
        const candidates = remoteFileCandidates(click);
        const { command, args } = buildRemoteFileProbe(candidates);
        const res = spawnSync(command, args, { encoding: "utf8", env: { ...process.env, HOME: dir } });
        return res.status === 0 ? resolveRemoteFileClick(click, candidates, res.stdout) : null;
      };

      const resolved = probe(remote("./notes.md:3", { line: 3 }, dir));
      assert.deepEqual(parseLinkClickToRequest(resolved), {
        kind: "markdown",
        target: `${dir}/notes.md`,
        machine: "remote-a",
        keep: false,
        line: 3,
      });
      assert.equal(probe(remote("~/notes.md")).link.path, `${dir}/notes.md`);
      assert.equal(probe(remote("./missing.md", {}, dir)), null);
      assert.equal(probe(remote(dir)), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("hw-viewer cache and LRU eviction", () => {
  it("gives changed content a new cache name and keeps the extension", () => {
    const a = parseCksum("1234 2048 /tmp/x\n");
    assert.deepEqual(a, { version: "1234-2048", size: 2048 });
    assert.equal(parseCksum(""), null);
    const one = buildCacheFileName({ machine: "m", path: "/a.png", version: a.version });
    const two = buildCacheFileName({ machine: "m", path: "/a.png", version: "99-2048" });
    assert.match(one, /^[0-9a-f]{16}\.png$/);
    assert.notEqual(one, two);
  });

  it("builds appHome-relative paths, checks 5 MiB remote cap, and evicts oldest entries above 100 MiB", () => {
    const name = buildCacheFileName({ machine: "remote-b", path: "/repo/shot.png" });
    assert.match(name, /^[0-9a-f]{16}\.png$/);
    assert.equal(buildRelativeCachePath(name), `data/hw-viewer/${name}`);

    assert.equal(isWithinRemoteBinaryLimit(REMOTE_BINARY_LIMIT_BYTES), true);
    assert.equal(isWithinRemoteBinaryLimit(REMOTE_BINARY_LIMIT_BYTES + 1), false);
    assert.equal(formatBytes(2048), "2.0 KiB");

    let entries = [];
    entries = touchCacheEntry(entries, { key: "a", size: 40 * 1024 * 1024, lastUsedAt: 10 });
    entries = touchCacheEntry(entries, { key: "b", size: 40 * 1024 * 1024, lastUsedAt: 20 });
    entries = touchCacheEntry(entries, { key: "c", size: 40 * 1024 * 1024, lastUsedAt: 30 });

    const plan = planLruEviction(entries, CACHE_LIMIT_BYTES);
    assert.deepEqual(plan.evict.map((e) => e.key), ["a"]);
    assert.deepEqual(plan.keep.map((e) => e.key), ["b", "c"]);
    assert.equal(plan.totalBytes, 80 * 1024 * 1024);
  });
});
