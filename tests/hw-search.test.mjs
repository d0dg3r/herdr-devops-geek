import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSearchCommand,
  createGenerationTracker,
  isMissingBinaryError,
  parseGitGrepOutput,
  parseRgJsonOutput,
  resolveSearchTarget,
  toggleSearchCommands,
} from "../mods/hw-search/model.js";

describe("hw-search resolveSearchTarget", () => {
  it("prefers the focused pane cwd and resolves remote machine name", () => {
    const target = resolveSearchTarget({
      focused: { space: "remote-a/s1", tab: "remote-a/t1", pane: "remote-a/p2", cwd: "/fallback" },
      panes: [
        { pane: "remote-a/p1", tab: "remote-a/t1", cwd: "/srv/other" },
        { pane: "remote-a/p2", tab: "remote-a/t1", cwd: "/Users/alice/app" },
      ],
      spaces: [
        { id: "local-1", name: "local", machine: null, active: false, folder: "/home/alice/x", tabs: [] },
        { id: "remote-a/s1", name: "app", machine: "remote-a", active: true, folder: "/Users/alice", tabs: [{ id: "remote-a/t1" }] },
      ],
    });

    assert.deepEqual(target, {
      cwd: "/Users/alice/app",
      on: "remote-a",
      label: "remote-a · app",
    });
  });

  it("falls back to focused.cwd, then first pane of active space, then space folder, else null", () => {
    const fromFocusedCwd = resolveSearchTarget({
      focused: { space: "s1", pane: null, cwd: "/home/alice/work" },
      panes: [],
      spaces: [{ id: "s1", name: "work", machine: null, active: true, folder: "/home/alice/other", tabs: [] }],
    });
    assert.deepEqual(fromFocusedCwd, { cwd: "/home/alice/work", on: null, label: "work" });

    const fromActiveSpacePane = resolveSearchTarget({
      focused: null,
      panes: [
        { pane: "p1", tab: "t-other", cwd: "/tmp/ignored" },
        { pane: "p2", tab: "remote-b/t1", cwd: "/home/alice/remote-b-repo" },
      ],
      spaces: [
        { id: "remote-b/s1", name: "remote-b-repo", machine: "remote-b", active: true, folder: "/home/alice", tabs: [{ id: "remote-b/t1" }] },
      ],
    });
    assert.deepEqual(fromActiveSpacePane, { cwd: "/home/alice/remote-b-repo", on: "remote-b", label: "remote-b · remote-b-repo" });

    const fromActiveFolder = resolveSearchTarget({
      focused: null,
      panes: [],
      spaces: [{ id: "s2", name: "empty-space", machine: null, active: true, folder: "/home/alice/empty", tabs: [] }],
    });
    assert.deepEqual(fromActiveFolder, { cwd: "/home/alice/empty", on: null, label: "empty-space" });

    const none = resolveSearchTarget({ focused: null, panes: [], spaces: [] });
    assert.deepEqual(none, { cwd: null, on: null, label: null });
  });
});

describe("hw-search buildSearchCommand", () => {
  it("builds rg commands with smart-case, ignore-case, case-sensitive, and literal/regex flags", () => {
    assert.deepEqual(
      buildSearchCommand({ query: "foo.bar", caseSensitive: false, regex: false, tool: "rg" }),
      {
        command: "rg",
        args: ["--json", "--no-heading", "--line-number", "--column", "--color", "never", "-i", "-F", "--", "foo.bar"],
      },
    );

    assert.deepEqual(
      buildSearchCommand({ query: "Foo.*Bar", caseSensitive: true, regex: true, tool: "rg" }),
      {
        command: "rg",
        args: ["--json", "--no-heading", "--line-number", "--column", "--color", "never", "-s", "--", "Foo.*Bar"],
      },
    );

    assert.deepEqual(
      buildSearchCommand({ query: "autoCase", regex: true, tool: "rg" }),
      {
        command: "rg",
        args: ["--json", "--no-heading", "--line-number", "--column", "--color", "never", "-S", "--", "autoCase"],
      },
    );
  });

  it("builds git grep fallback commands with -i and -E/-F", () => {
    assert.deepEqual(
      buildSearchCommand({ query: "hello", caseSensitive: false, regex: false, tool: "git-grep" }),
      {
        command: "git",
        args: ["grep", "-n", "-I", "--no-color", "-i", "-F", "--", "hello"],
      },
    );

    assert.deepEqual(
      buildSearchCommand({ query: "foo|bar", caseSensitive: true, regex: true, tool: "git grep" }),
      {
        command: "git",
        args: ["grep", "-n", "-I", "--no-color", "-E", "--", "foo|bar"],
      },
    );
  });
});

describe("hw-search parseRgJsonOutput", () => {
  it("groups matches by file and preserves spaces, colons, and unicode in paths and text", () => {
    const stdout = [
      JSON.stringify({ type: "begin", data: { path: { text: "docs/my folder:1/café 日本語.md" } } }),
      JSON.stringify({
        type: "match",
        data: {
          path: { text: "docs/my folder:1/café 日本語.md" },
          lines: { text: "Grüß Gott: search hit\n" },
          line_number: 12,
          // "Grüß " is 7 UTF-8 bytes (G=1, r=1, ü=2, ß=2, ' '=1)
          submatches: [{ match: { text: "Gott" }, start: 7, end: 11 }],
        },
      }),
      JSON.stringify({
        type: "match",
        data: {
          path: { text: "docs/my folder:1/café 日本語.md" },
          lines: { text: "second: hit\r\n" },
          line_number: 18,
          submatches: [{ match: { text: "hit" }, start: 8, end: 11 }],
        },
      }),
      "{broken json line",
      JSON.stringify({
        type: "match",
        data: {
          path: { text: "src/app.js" },
          lines: { text: "const x = 'hit';\n" },
          line_number: 4,
          submatches: [],
        },
      }),
      JSON.stringify({ type: "summary", data: {} }),
    ].join("\n");

    const parsed = parseRgJsonOutput(stdout);
    assert.deepEqual(parsed, {
      groups: [
        {
          file: "docs/my folder:1/café 日本語.md",
          matches: [
            { line: 12, column: 6, text: "Grüß Gott: search hit", loc: "docs/my folder:1/café 日本語.md:12" },
            { line: 18, column: 9, text: "second: hit", loc: "docs/my folder:1/café 日本語.md:18" },
          ],
        },
        {
          file: "src/app.js",
          matches: [{ line: 4, column: 1, text: "const x = 'hit';", loc: "src/app.js:4" }],
        },
      ],
      total: 3,
      truncated: false,
    });
  });

  it("caps matches at maxMatches (default 200) and flags truncated", () => {
    const lines = [];
    for (let i = 1; i <= 205; i += 1) {
      lines.push(
        JSON.stringify({
          type: "match",
          data: {
            path: { text: `src/file-${i % 3}.js` },
            lines: { text: `hit ${i}\n` },
            line_number: i,
            submatches: [{ match: { text: "hit" }, start: 0, end: 3 }],
          },
        }),
      );
    }

    const parsed = parseRgJsonOutput(lines.join("\n"));
    assert.equal(parsed.total, 200);
    assert.equal(parsed.truncated, true);
    assert.equal(
      parsed.groups.reduce((sum, group) => sum + group.matches.length, 0),
      200,
    );
  });
});

describe("hw-search parseGitGrepOutput", () => {
  it("parses paths with spaces, colons, unicode, and colons inside match text", () => {
    const stdout = [
      "docs/my folder:1/café 日本語.md:12:Grüß Gott: search hit",
      "docs/my folder:1/café 日本語.md:18:url = http://localhost:8080/x",
      'src/übung/clock.js:7:const time = "12:34:56";',
      "Binary file assets/logo.png matches",
      "invalid-line-without-separator",
    ].join("\n");

    const parsed = parseGitGrepOutput(stdout);
    assert.deepEqual(parsed, {
      groups: [
        {
          file: "docs/my folder:1/café 日本語.md",
          matches: [
            { line: 12, column: 1, text: "Grüß Gott: search hit", loc: "docs/my folder:1/café 日本語.md:12" },
            { line: 18, column: 1, text: "url = http://localhost:8080/x", loc: "docs/my folder:1/café 日本語.md:18" },
          ],
        },
        {
          file: "src/übung/clock.js",
          matches: [
            { line: 7, column: 1, text: 'const time = "12:34:56";', loc: "src/übung/clock.js:7" },
          ],
        },
      ],
      total: 3,
      truncated: false,
    });
  });

  it("caps matches at maxMatches and flags truncated", () => {
    const lines = [];
    for (let i = 1; i <= 203; i += 1) {
      lines.push(`src/a file:${i % 2}.js:${i}:match ${i}`);
    }

    const parsed = parseGitGrepOutput(lines.join("\n"));
    assert.equal(parsed.total, 200);
    assert.equal(parsed.truncated, true);
    assert.equal(parsed.groups.length, 2);
  });
});

describe("hw-search fallback, cancellation, and toggle helpers", () => {
  it("detects missing rg binary errors without treating normal non-matches as missing", () => {
    assert.equal(isMissingBinaryError({ code: "ENOENT", message: "spawn rg ENOENT" }), true);
    assert.equal(isMissingBinaryError({ code: 127, stderr: "rg: command not found" }), true);
    assert.equal(isMissingBinaryError(new Error("No such file or directory: rg")), true);
    assert.equal(isMissingBinaryError("exec failed: rg: not found"), true);

    assert.equal(isMissingBinaryError({ code: 1, stderr: "" }), false);
    assert.equal(isMissingBinaryError({ code: 2, stderr: "rg: regex parse error" }), false);
    assert.equal(isMissingBinaryError(null), false);
  });

  it("tracks monotonic generations so stale search results are discarded", () => {
    const tracker = createGenerationTracker();
    assert.equal(tracker.isCurrent(0), false);

    const g1 = tracker.next();
    assert.equal(g1, 1);
    assert.equal(tracker.isCurrent(g1), true);

    const g2 = tracker.next();
    assert.equal(g2, 2);
    assert.equal(tracker.isCurrent(g1), false);
    assert.equal(tracker.isCurrent(g2), true);
  });

  it("computes toggle commands to show+focus search or hide panel when search is already active", () => {
    const makeLayout = (hidden, active) => ({
      id: "root",
      children: [
        {
          id: "panel",
          hidden,
          children: [{ id: "panel-body", type: "stack", active, children: [{ id: "search" }] }],
        },
      ],
    });

    assert.deepEqual(toggleSearchCommands(makeLayout(false, "search")), {
      commands: [{ name: "layout.hide", args: { id: "panel" } }],
      focus: false,
    });

    assert.deepEqual(toggleSearchCommands(makeLayout(false, "files")), {
      commands: [
        { name: "layout.select", args: { stack: "panel-body", child: "search" } },
        { name: "layout.show", args: { id: "panel" } },
      ],
      focus: true,
    });

    assert.deepEqual(toggleSearchCommands(makeLayout(true, "search")), {
      commands: [
        { name: "layout.select", args: { stack: "panel-body", child: "search" } },
        { name: "layout.show", args: { id: "panel" } },
      ],
      focus: true,
    });
  });
});
