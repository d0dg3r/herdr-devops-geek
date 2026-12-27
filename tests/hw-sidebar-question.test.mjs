import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  QUESTION_MAX_LINES,
  buildKeysArgs,
  buildReadArgs,
  buildSendArgs,
  parseQuestionScreen,
  parseReadOutput,
  questionKey,
  questionKindLabel,
} from "../mods/hw-sidebar/question.js";

const CLAUDE_PERMISSION = [
  "⏺ I'll clean the build folder first.",
  "",
  "╭──────────────────────────────────────────────────────────────╮",
  "│ Bash command                                                 │",
  "│                                                              │",
  "│   rm -rf build                                               │",
  "│   Remove the old build output                                │",
  "│                                                              │",
  "│ Do you want to proceed?                                      │",
  "│ ❯ 1. Yes                                                     │",
  "│   2. Yes, and don't ask again for rm commands                │",
  "│   3. No, and tell Claude what to do differently (esc)        │",
  "╰──────────────────────────────────────────────────────────────╯",
  "   Esc to cancel · Tab to amend",
].join("\n");

const CODEX_APPROVAL = [
  "  Would you like to run the following command?",
  "",
  "  $ npm test",
  "",
  "› 1. Yes, proceed (y)",
  "  2. Yes, and don't ask again for this command (a)",
  "  3. No, and tell Codex what to do differently (esc)",
  "",
  "  Press enter to confirm or esc to cancel",
].join("\n");

const CURSOR_APPROVAL = [
  "  Run this command?",
  "  git push origin main",
  "  → Run (once) (y)",
  "    Skip (esc or n)",
].join("\n");

const GROK_QUESTION = [
  "  /t/h/home/demo-app                     81k / 256k │ [Dashboard]",
  "     ❯ Use the AskQuestion tool right now to ask me     2:25 PM",
  "     ◆ Ask Which color?",
  "   ◆ Waiting for answers: Which color?…        6.4s ⇣81.5k [stop]",
  "  ┃",
  "  ┃  Which color?",
  "  ┃",
  "  ┃",
  "  ┃  1 (○) Red",
  "  ┃  2 (●) Green",
  "  ┃  3 (○) Blue",
  "  ┃  z (○) Type your answer here",
  "  ┃",
  "  ┃  ↑/↓ navigate · y copy                       Enter:submit",
  "  ┃",
  "  Tab:next answer  │  Esc:scrollback                    [unified]",
].join("\n");

const GROK_TRUST = [
  "           Do you trust the contents of this directory?",
  "                    /tmp/demo-app",
  "     Grok Build may run or modify contents in this directory,",
  "                      posing security risks.",
  "                   Yes, proceed                 y",
  "                   No, quit                     n",
  "                                     Grok Build  2.0.25 [unified]",
].join("\n");

describe("hw-sidebar question parsing", () => {
  it("reads a Grok question: only the boxed text, radio options, no free-text row", () => {
    assert.deepEqual(parseQuestionScreen(GROK_QUESTION), {
      lines: ["Which color?"],
      options: [
        { number: 1, label: "Red", key: "1" },
        { number: 2, label: "Green", key: "2" },
        { number: 3, label: "Blue", key: "3" },
      ],
    });
  });

  it("reads options whose key sits in a column to their right (Grok trust dialog)", () => {
    const parsed = parseQuestionScreen(GROK_TRUST);
    assert.deepEqual(parsed.options, [
      { number: null, label: "Yes, proceed", key: "y" },
      { number: null, label: "No, quit", key: "n" },
    ]);
    assert.equal(parsed.lines.at(-1), "posing security risks.");
  });

  it("reads a Claude Code permission dialog: question above, numbered options with keys", () => {
    const q = parseQuestionScreen(CLAUDE_PERMISSION);
    assert.deepEqual(q.lines, ["Bash command", "rm -rf build", "Remove the old build output", "Do you want to proceed?"]);
    assert.deepEqual(q.options, [
      { number: 1, label: "Yes", key: "1" },
      { number: 2, label: "Yes, and don't ask again for rm commands", key: "2" },
      { number: 3, label: "No, and tell Claude what to do differently", key: "esc" },
    ]);
  });

  it("prefers the shortcut a Codex option names over its number", () => {
    const q = parseQuestionScreen(CODEX_APPROVAL);
    assert.deepEqual(q.options.map((o) => o.key), ["y", "a", "esc"]);
    assert.equal(q.options[0].label, "Yes, proceed");
    assert.deepEqual(q.lines, ["Would you like to run the following command?", "$ npm test"]);
  });

  it("reads unnumbered options that end in a key hint (Cursor)", () => {
    const q = parseQuestionScreen(CURSOR_APPROVAL);
    assert.deepEqual(q.options, [
      { number: null, label: "Run (once)", key: "y" },
      { number: null, label: "Skip", key: "esc" },
    ]);
    assert.deepEqual(q.lines, ["Run this command?", "git push origin main"]);
  });

  it("falls back to the last screen lines without options and drops key-hint footers", () => {
    const screen = [
      "Earlier output",
      ...Array.from({ length: 12 }, (_, i) => `line ${i + 1}`),
      "Which database should I use for the cache?",
      "",
      "╭────────────────────────╮",
      "│ ❯                      │",
      "╰────────────────────────╯",
      "  Enter:send  │  Shift+Enter:newline  │  Ctrl+.:shortcuts",
    ].join("\n");
    const q = parseQuestionScreen(screen);
    assert.equal(q.options.length, 0);
    assert.equal(q.lines.length, QUESTION_MAX_LINES);
    assert.ok(q.lines.includes("Which database should I use for the cache?"));
    assert.ok(!q.lines.some((l) => l.includes("Enter:send")));
  });

  it("ignores a lone numbered line and a repeated option key", () => {
    const q = parseQuestionScreen(["Pick one", "1. Fixed the parser", "2. Added tests", "1. maybe"].join("\n"));
    assert.deepEqual(q.options.map((o) => o.label), ["Fixed the parser", "Added tests"]);
    assert.equal(parseQuestionScreen("Proceed?\n1. Yes").options.length, 0);
  });

  it("drops options that an answered dialog left higher up the screen", () => {
    const screen = [
      "Do you want to proceed?",
      "❯ 1. Yes",
      "  2. No",
      "",
      "GOT KEY: 1",
      "Which database should the cache use?",
      "  Enter to confirm · Esc to cancel",
    ].join("\n");
    const q = parseQuestionScreen(screen);
    assert.equal(q.options.length, 0);
    assert.ok(q.lines.includes("Which database should the cache use?"));
    assert.ok(!q.lines.some((l) => l.includes("Esc to cancel")));
  });

  it("stops the free-form question at the answered dialog's border", () => {
    const screen = [
      "╭──────────────────────────╮",
      "│ Do you want to proceed?  │",
      "│ ❯ 1. Yes                 │",
      "│   2. No                  │",
      "╰──────────────────────────╯",
      "   Esc to cancel · Tab to amend",
      "GOT KEY: 1",
      "Which database should the cache use?",
    ].join("\n");
    assert.deepEqual(parseQuestionScreen(screen), {
      lines: ["GOT KEY: 1", "Which database should the cache use?"],
      options: [],
    });
  });

  it("handles empty or missing screens", () => {
    assert.deepEqual(parseQuestionScreen(""), { lines: [], options: [] });
    assert.deepEqual(parseQuestionScreen(null), { lines: [], options: [] });
  });
});

describe("hw-sidebar question plumbing", () => {
  it("reads hc read --json output and passes plain text through", () => {
    assert.equal(parseReadOutput(JSON.stringify({ text: "hello", complete: true })), "hello");
    assert.equal(parseReadOutput("plain screen"), "plain screen");
    assert.equal(parseReadOutput(undefined), "");
  });

  it("builds hc arguments for reading, pressing keys and typing an answer", () => {
    assert.deepEqual(buildReadArgs("base/t40"), ["read", "base/t40", "--json"]);
    assert.deepEqual(buildKeysArgs("t7", "esc"), ["keys", "t7", "esc"]);
    assert.deepEqual(buildSendArgs("t7", "use redis"), ["send", "--force", "t7", "use redis"]);
  });

  it("keys a question by agent and the moment it blocked", () => {
    assert.equal(questionKey({ address: "t7", since: 42 }), "t7@42");
    assert.notEqual(questionKey({ address: "t7", since: 42 }), questionKey({ address: "t7", since: 43 }));
    assert.equal(questionKey({ address: "t7", since: null }), "t7@");
  });

  it("labels the kinds herdr-core reports", () => {
    assert.equal(questionKindLabel("permission"), "Permission");
    assert.equal(questionKindLabel("question"), "Question");
    assert.equal(questionKindLabel("auth"), "Sign-in needed");
    assert.equal(questionKindLabel(undefined), "Needs you");
  });
});
