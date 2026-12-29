import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { answerCommand, keyHint, menuItems, pasteRequest, step } from "../mods/hw-terminal/model.js";

const RELAY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bin/wl-paste");
const ASK = "/run/user/1000/herdr-paste-1000/0123456789abcdef";
const asking = [{ address: "base/t4", labels: { "herdr.paste": ASK } }];

describe("hw-terminal paste requests", () => {
  it("answers only the terminal the person is in, in the active window, once", () => {
    const ask = (over) =>
      pasteRequest({ terminals: asking, focused: { terminal: "base/t4" }, window: { active: true }, last: null, ...over });
    assert.deepEqual(ask(), { path: ASK, machine: "base" });
    assert.equal(ask({ window: { active: false } }), null);
    assert.equal(ask({ focused: { terminal: "base/t5" } }), null);
    assert.equal(ask({ last: ASK }), null);
    assert.equal(ask({ focused: null }), null);
  });

  it("refuses paths the stand-in would never ask for", () => {
    for (const bad of ["/home/joe/.bashrc", `${ASK}/../../x`, "$(id)", `${ASK}\n`, ""]) {
      const terminals = [{ address: "t4", labels: { "herdr.paste": bad } }];
      assert.equal(pasteRequest({ terminals, focused: { terminal: "t4" }, window: { active: true } }), null, bad);
    }
  });

  it("sends local answers without a machine and keeps the text off the command line", () => {
    assert.deepEqual(answerCommand({ path: ASK, machine: null }).args.slice(2), ["sh", ASK, ""]);
    assert.deepEqual(answerCommand({ path: ASK, machine: "base" }).args.slice(2), ["sh", ASK, "base"]);
  });
});

// Linux only, like the command it stands in for; link.sh does not install it elsewhere.
describe("bin/wl-paste", { skip: process.platform !== "linux" }, () => {
  /** A PATH with a stand-in hc and an original wl-paste; `answer` is what the window would send. */
  function sandbox(answer) {
    const dir = mkdtempSync(path.join(tmpdir(), "hw-paste-"));
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    const script = (name, body) => {
      writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(path.join(bin, name), 0o755);
    };
    script("wl-paste", 'printf "original %s" "$*"');
    if (answer !== null) writeFileSync(path.join(dir, "answer"), answer);
    script("herdr-core", `echo "$*" >> "${dir}/hc.log"
f="\${3#herdr.paste=}"
[ -n "$f" ] && [ -e "${dir}/answer" ] && { sleep 0.1; cat "${dir}/answer"; printf '\\nend'; } > "$f"
exit 0`);
    const env = { PATH: `${path.dirname(RELAY)}:${bin}:/usr/bin:/bin`, XDG_RUNTIME_DIR: dir, HC_TERMINAL_ID: "t4" };
    return { dir, env, run: (args, extra = {}) => spawnSync(RELAY, args, { env: { ...env, ...extra }, encoding: "utf8" }) };
  }

  it("prints the window's selection byte for byte and leaves nothing behind", () => {
    const answer = "zwei\nZeilen – ä \\ $(id) end\n\n";
    const box = sandbox(answer);
    assert.equal(box.run(["--primary", "--no-newline"]).stdout, answer);
    const left = readdirSync(box.dir).filter((n) => n.startsWith("herdr-paste-"));
    assert.deepEqual(left.flatMap((n) => readdirSync(path.join(box.dir, n))), []);
    assert.equal(readFileSync(path.join(box.dir, "hc.log"), "utf8").trim().split("\n").at(-1), "label t4 herdr.paste=");
    rmSync(box.dir, { recursive: true });
  });

  it("falls back to the original when no window answers or it has nothing", () => {
    for (const answer of [null, ""]) {
      const box = sandbox(answer);
      assert.equal(box.run(["--primary"]).stdout, "original --primary");
      rmSync(box.dir, { recursive: true });
    }
  });

  it("leaves everything else to the original without asking", () => {
    const box = sandbox("window");
    assert.equal(box.run(["--no-newline"]).stdout, "original --no-newline");
    assert.equal(box.run(["--primary", "--watch", "cat"]).stdout, "original --primary --watch cat");
    assert.equal(box.run(["--primary"], { HC_TERMINAL_ID: "" }).stdout, "original --primary");
    assert.equal(existsSync(path.join(box.dir, "hc.log")), false);
    rmSync(box.dir, { recursive: true });
  });
});

describe("hw-terminal menu", () => {
  const target = { pane: "p1", terminal: "base/t4" };
  const labels = (items) => items.map((item) => item?.label ?? null);

  it("offers copy and paste first, then pane actions, closing last", () => {
    const items = menuItems({ target, terminals: [{ address: "base/t4" }], panes: [{ pane: "p1" }] });
    assert.deepEqual(labels(items), [
      "Copy", "Paste", "Select all", "Find…", null,
      "Split right", "Split down", "Zoom", "Rename", null,
      "Send right-clicks to program", null, "Close pane",
    ]);
    assert.equal(items[1].focus, "base/t4");
  });

  it("leaves out pane actions outside a tab and terminal actions without a terminal", () => {
    assert.equal(labels(menuItems({ target, terminals: [{ address: "base/t4" }], panes: [] })).includes("Zoom"), false);
    assert.deepEqual(labels(menuItems({ target, terminals: [], panes: [] })), []);
  });

  it("steps over separators and wraps", () => {
    const items = [{}, null, {}];
    assert.equal(step(items, 0, 1), 2);
    assert.equal(step(items, 2, 1), 0);
    assert.equal(step(items, 0, -1), 2);
  });

  it("shows the bound keys", () => {
    const bindings = [{ action: "terminal.copy", keys: "ctrl-shift-c" }, { action: "pane.split:right", keys: "alt-d" }];
    assert.equal(keyHint(bindings, { command: "terminal.copy" }), "Ctrl Shift C");
    assert.equal(keyHint(bindings, { command: "pane.split", args: { direction: "right", pane: "p1" } }), "Alt D");
    assert.equal(keyHint(bindings, { command: "pane.zoom" }), "");
  });
});
