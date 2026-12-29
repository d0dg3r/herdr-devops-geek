import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LINK_SCRIPT = path.join(REPO_ROOT, "scripts", "link.sh");
const KEYS_FILE = path.join(REPO_ROOT, "keys", "devops-geek.json");

const tempDirs = [];

function makeTempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFixtureRepo() {
  const repoDir = makeTempDir("hw-repo-");
  const scriptsDir = path.join(repoDir, "scripts");
  mkdirSync(scriptsDir, { recursive: true });
  const scriptPath = path.join(scriptsDir, "link.sh");
  copyFileSync(LINK_SCRIPT, scriptPath);
  chmodSync(scriptPath, 0o755);
  return { repoDir, scriptPath };
}

function runLink(scriptPath, configDir, args = [], extraEnv = {}) {
  return spawnSync("bash", [scriptPath, ...args], {
    env: {
      ...process.env,
      HERDR_CONFIG_DIR: configDir,
      ...extraEnv,
    },
    encoding: "utf8",
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

const EXPECTED_PANELS = ["files", "changes", "search", "viewer", "forge"];

function isValidHerdrAction(value) {
  if (typeof value === "string" && value.length > 0) {
    return true;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    const allowed = keys.every((k) => k === "command" || k === "args");
    const validCommand = typeof value.command === "string" && value.command.length > 0;
    const validArgs =
      value.args === undefined ||
      (value.args !== null && typeof value.args === "object" && !Array.isArray(value.args));
    return allowed && validCommand && validArgs;
  }
  return false;
}

describe("keys/devops-geek.json contract", () => {
  it("contains only layout:devops-geek and mod:hw-* sections without global or macOS cmd-* bindings", () => {
    const raw = readFileSync(KEYS_FILE, "utf8");
    const data = JSON.parse(raw);

    assert.equal(typeof data, "object");
    assert.ok(data !== null && !Array.isArray(data));

    const sections = Object.keys(data);
    assert.ok(sections.includes("layout:devops-geek"), "missing layout:devops-geek section");
    assert.ok(!sections.includes("global"), "must not define a global section");

    for (const section of sections) {
      assert.match(
        section,
        /^(layout:devops-geek|mod:hw-[a-z0-9-]+)$/,
        `unexpected section name: ${section}`,
      );
      const bindings = data[section];
      assert.ok(
        bindings && typeof bindings === "object" && !Array.isArray(bindings),
        `section ${section} must be an object`,
      );
      for (const [shortcut, action] of Object.entries(bindings)) {
        assert.ok(
          !/(^|-)cmd(-|$)/i.test(shortcut),
          `macOS cmd-* shortcut not allowed: ${shortcut}`,
        );
        assert.ok(
          isValidHerdrAction(action),
          `invalid Herdr action for ${section} -> ${shortcut}: ${JSON.stringify(action)}`,
        );
      }
    }
  });

  it("defines required Linux bindings for panels, hw-search, attention, and sidebar", () => {
    const data = JSON.parse(readFileSync(KEYS_FILE, "utf8"));
    assert.equal(Object.hasOwn(data, "mod:hw-search"), false, "redundant mod:hw-search section must be omitted");
    const layoutBindings = data["layout:devops-geek"];
    const actions = Object.values(layoutBindings);

    for (const panelId of EXPECTED_PANELS) {
      assert.ok(
        actions.includes(`hw-panel-bar.toggle:${panelId}`),
        `missing panel toggle binding for ${panelId}`,
      );
    }

    assert.ok(
      actions.includes("hw-search.toggle"),
      "missing hw-search.toggle binding",
    );
    assert.ok(
      actions.includes("hw-status.next-attention"),
      "missing hw-status.next-attention binding",
    );
    assert.ok(
      actions.includes("hw-queue.compose"),
      "missing hw-queue.compose binding",
    );
    assert.ok(
      actions.includes("hw-sidebar.toggle"),
      "missing sidebar toggle binding",
    );
    for (const expectedAction of [
      "hw-sidebar.toggle-view",
      "hw-forge.open-inbox",
      "hw-quota.toggle",
      "hw-sessions.open",
    ]) {
      assert.ok(
        actions.includes(expectedAction),
        `missing v2 binding action ${expectedAction}`,
      );
    }
  });

  it("does not conflict with plain ctrl+<letter> terminal keys or global ctrl-shift-f/p/t/w/x/z", () => {
    const data = JSON.parse(readFileSync(KEYS_FILE, "utf8"));
    const layoutBindings = data["layout:devops-geek"];
    const reserved = new Set([
      "ctrl-a", "ctrl-c", "ctrl-d", "ctrl-e", "ctrl-k", "ctrl-l",
      "ctrl-r", "ctrl-u", "ctrl-w", "ctrl-z", "ctrl-[",
      "ctrl-shift-f", "ctrl-shift-p", "ctrl-shift-t", "ctrl-shift-w",
      "ctrl-shift-x", "ctrl-shift-z", "ctrl-shift-/", "ctrl-?",
    ]);

    for (const shortcut of Object.keys(layoutBindings)) {
      assert.ok(
        !reserved.has(shortcut),
        `shortcut conflicts with reserved terminal/global binding: ${shortcut}`,
      );
    }
  });
});

describe("scripts/link.sh symlinking and themes support", () => {
  it("links layouts, mods, and themes while skipping .gitkeep and protecting conflicting files/symlinks", () => {
    const { repoDir, scriptPath } = createFixtureRepo();
    const configDir = makeTempDir("hw-cfg-");

    mkdirSync(path.join(repoDir, "layouts"), { recursive: true });
    mkdirSync(path.join(repoDir, "mods", "hw-demo"), { recursive: true });
    mkdirSync(path.join(repoDir, "themes"), { recursive: true });

    writeFileSync(path.join(repoDir, "layouts", ".gitkeep"), "");
    writeFileSync(path.join(repoDir, "layouts", "devops-geek.json"), "{}");
    writeFileSync(path.join(repoDir, "layouts", "conflict.json"), "{\"repo\":true}");
    writeFileSync(path.join(repoDir, "mods", "hw-demo", "main.js"), "");
    writeFileSync(path.join(repoDir, "themes", "hw-theme.json"), "{}");
    writeFileSync(path.join(repoDir, "themes", "foreign.json"), "{\"repo\":true}");

    // Pre-existing conflicting regular file and foreign symlink
    mkdirSync(path.join(configDir, "layouts"), { recursive: true });
    writeFileSync(path.join(configDir, "layouts", "conflict.json"), "{\"user\":true}");
    mkdirSync(path.join(configDir, "themes"), { recursive: true });
    const foreignTarget = path.join(makeTempDir("hw-foreign-"), "foreign.json");
    writeFileSync(foreignTarget, "{\"foreign\":true}");
    symlinkSync(foreignTarget, path.join(configDir, "themes", "foreign.json"));

    const result = runLink(scriptPath, configDir);
    assert.equal(result.status, 0, result.stderr);

    // .gitkeep is skipped
    assert.equal(existsSync(path.join(configDir, "layouts", ".gitkeep")), false);

    // Valid entries are linked across layouts/, mods/, themes/
    assert.equal(
      readlinkSync(path.join(configDir, "layouts", "devops-geek.json")),
      path.join(repoDir, "layouts", "devops-geek.json"),
    );
    assert.equal(
      readlinkSync(path.join(configDir, "mods", "hw-demo")),
      path.join(repoDir, "mods", "hw-demo"),
    );
    assert.equal(
      readlinkSync(path.join(configDir, "themes", "hw-theme.json")),
      path.join(repoDir, "themes", "hw-theme.json"),
    );

    // Conflicts are preserved with warnings
    assert.equal(lstatSync(path.join(configDir, "layouts", "conflict.json")).isSymbolicLink(), false);
    assert.equal(
      readFileSync(path.join(configDir, "layouts", "conflict.json"), "utf8"),
      "{\"user\":true}",
    );
    assert.equal(readlinkSync(path.join(configDir, "themes", "foreign.json")), foreignTarget);
    assert.match(result.stderr, /conflict\.json/);
    assert.match(result.stderr, /foreign\.json/);
  });

  it("performs a lossless, idempotent jq merge of keys/*.json without touching foreign sections", () => {
    const { repoDir, scriptPath } = createFixtureRepo();
    const configDir = makeTempDir("hw-cfg-");

    mkdirSync(path.join(repoDir, "keys"), { recursive: true });
    writeFileSync(path.join(repoDir, "keys", ".gitkeep"), "");
    writeFileSync(
      path.join(repoDir, "keys", "devops-geek.json"),
      JSON.stringify({
        "layout:devops-geek": {
          "ctrl-shift-b": "layout.toggle:sidebar",
          "alt-shift-f": "hw-search.toggle",
        },
        "mod:hw-search": {
          "alt-shift-f": "hw-search.toggle",
        },
      }),
    );

    const existingKeys = {
      global: { "ctrl-shift-p": "app.palette", "alt-1": "space.select:1" },
      "layout:cockpit": { "alt-shift-b": "cockpit.panel" },
      terminal: { "ctrl-shift-c": "terminal.copy" },
      "layout:devops-geek": { "ctrl-alt-z": "stale.old" },
    };
    const keysTarget = path.join(configDir, "keys.json");
    writeFileSync(keysTarget, JSON.stringify(existingKeys, null, 2));

    const first = runLink(scriptPath, configDir);
    assert.equal(first.status, 0, first.stderr);
    const afterFirstRaw = readFileSync(keysTarget, "utf8");
    const afterFirst = JSON.parse(afterFirstRaw);

    assert.deepEqual(afterFirst.global, existingKeys.global);
    assert.deepEqual(afterFirst["layout:cockpit"], existingKeys["layout:cockpit"]);
    assert.deepEqual(afterFirst.terminal, existingKeys.terminal);
    assert.deepEqual(afterFirst["layout:devops-geek"], {
      "ctrl-shift-b": "layout.toggle:sidebar",
      "alt-shift-f": "hw-search.toggle",
    });
    assert.deepEqual(afterFirst["mod:hw-search"], {
      "alt-shift-f": "hw-search.toggle",
    });

    // Idempotent second run
    const second = runLink(scriptPath, configDir);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(readFileSync(keysTarget, "utf8"), afterFirstRaw);
  });

  it("changes nothing until Herdr has written its default keys", () => {
    const configDir = makeTempDir("hw-cfg-fresh-");
    for (const args of [[], ["--dry-run"]]) {
      const run = runLink(LINK_SCRIPT, configDir, args);
      assert.equal(run.status, 1);
      assert.match(run.stderr, /Herdr einmal starten/);
      assert.deepEqual(readdirSync(configDir), []);
    }
  });

  it("warns when the default keys are gone from keys.json", () => {
    const configDir = makeTempDir("hw-cfg-lost-");
    writeFileSync(path.join(configDir, "keys.json"), '{"layout:devops-geek":{}}');
    const run = runLink(LINK_SCRIPT, configDir);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /fehlen Herdrs Standardkürzel/);
  });

  it("respects --dry-run without filesystem changes", () => {
    const configDir = makeTempDir("hw-cfg-dry-");
    const defaults = { global: { "ctrl-shift-p": "app.palette" } };
    writeFileSync(path.join(configDir, "keys.json"), JSON.stringify(defaults));
    const dryRun = runLink(LINK_SCRIPT, configDir, ["--dry-run"]);
    assert.equal(dryRun.status, 0, dryRun.stderr);
    assert.deepEqual(JSON.parse(readFileSync(path.join(configDir, "keys.json"), "utf8")), defaults);
    assert.equal(existsSync(path.join(configDir, "layouts")), false);
    assert.equal(existsSync(path.join(configDir, "mods")), false);
    assert.equal(existsSync(path.join(configDir, "themes")), false);
    assert.match(dryRun.stdout, /\[dry-run\]/);

    const realRun = runLink(LINK_SCRIPT, configDir);
    assert.equal(realRun.status, 0, realRun.stderr);
    const merged = JSON.parse(readFileSync(path.join(configDir, "keys.json"), "utf8"));
    const expected = JSON.parse(readFileSync(KEYS_FILE, "utf8"));
    assert.deepEqual(merged, { ...defaults, ...expected });
    assert.equal(realRun.stderr, "");
  });

  it("fails with a clear error when jq is missing and keys/*.json exist", () => {
    const configDir = makeTempDir("hw-cfg-nojq-");
    const emptyBin = makeTempDir("hw-nojq-bin-");
    const bashPath = spawnSync("bash", ["-lc", "command -v bash"], { encoding: "utf8" }).stdout.trim();
    // Symlink only core tools (no jq) into a clean PATH
    for (const tool of ["bash", "dirname", "basename", "readlink", "mkdir", "ln", "rm", "mktemp", "mv", "cat"]) {
      const resolved = spawnSync(bashPath, ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
      if (resolved && existsSync(resolved)) {
        symlinkSync(resolved, path.join(emptyBin, tool));
      }
    }

    const keysTarget = path.join(configDir, "keys.json");
    const original = "{\"global\":{\"ctrl-shift-p\":\"app.palette\"}}\n";
    writeFileSync(keysTarget, original);

    const result = runLink(LINK_SCRIPT, configDir, [], { PATH: emptyBin });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /jq/i);
    assert.equal(readFileSync(keysTarget, "utf8"), original);
  });

  it("--unlink removes only repo symlinks and repo key sections while respecting --dry-run", () => {
    const { repoDir, scriptPath } = createFixtureRepo();
    const configDir = makeTempDir("hw-cfg-unlink-");

    mkdirSync(path.join(repoDir, "layouts"), { recursive: true });
    mkdirSync(path.join(repoDir, "mods", "hw-demo"), { recursive: true });
    mkdirSync(path.join(repoDir, "themes"), { recursive: true });
    mkdirSync(path.join(repoDir, "keys"), { recursive: true });

    writeFileSync(path.join(repoDir, "layouts", "devops-geek.json"), "{}");
    writeFileSync(path.join(repoDir, "mods", "hw-demo", "main.js"), "");
    writeFileSync(path.join(repoDir, "themes", "hw-theme.json"), "{}");
    writeFileSync(
      path.join(repoDir, "keys", "devops-geek.json"),
      JSON.stringify({
        "layout:devops-geek": { "ctrl-shift-b": "layout.toggle:sidebar" },
        "mod:hw-search": { "alt-shift-f": "hw-search.toggle" },
      }),
    );

    const existingKeys = {
      global: { "ctrl-shift-p": "app.palette" },
      "layout:cockpit": { "alt-shift-b": "cockpit.panel" },
      terminal: { "ctrl-shift-c": "terminal.copy" },
    };
    const keysTarget = path.join(configDir, "keys.json");
    writeFileSync(keysTarget, JSON.stringify(existingKeys, null, 2));

    // Add foreign symlink & regular file alongside repo links
    mkdirSync(path.join(configDir, "themes"), { recursive: true });
    const foreignTheme = path.join(makeTempDir("hw-foreign-"), "other.json");
    writeFileSync(foreignTheme, "{\"other\":true}");
    symlinkSync(foreignTheme, path.join(configDir, "themes", "other.json"));
    mkdirSync(path.join(configDir, "layouts"), { recursive: true });
    writeFileSync(path.join(configDir, "layouts", "user.json"), "{\"user\":true}");

    // Link first
    assert.equal(runLink(scriptPath, configDir).status, 0);

    // Dry-run unlink must change nothing
    const dryUnlink = runLink(scriptPath, configDir, ["--unlink", "--dry-run"]);
    assert.equal(dryUnlink.status, 0, dryUnlink.stderr);
    assert.match(dryUnlink.stdout, /\[dry-run\]/);
    assert.equal(existsSync(path.join(configDir, "layouts", "devops-geek.json")), true);
    assert.equal(existsSync(path.join(configDir, "mods", "hw-demo")), true);
    assert.equal(existsSync(path.join(configDir, "themes", "hw-theme.json")), true);
    const afterDry = JSON.parse(readFileSync(keysTarget, "utf8"));
    assert.ok("layout:devops-geek" in afterDry);
    assert.ok("mod:hw-search" in afterDry);

    // Real unlink removes only repo symlinks and repo key sections
    const unlink = runLink(scriptPath, configDir, ["--unlink"]);
    assert.equal(unlink.status, 0, unlink.stderr);
    assert.equal(existsSync(path.join(configDir, "layouts", "devops-geek.json")), false);
    assert.equal(existsSync(path.join(configDir, "mods", "hw-demo")), false);
    assert.equal(existsSync(path.join(configDir, "themes", "hw-theme.json")), false);

    // Foreign entries untouched
    assert.equal(readlinkSync(path.join(configDir, "themes", "other.json")), foreignTheme);
    assert.equal(readFileSync(path.join(configDir, "layouts", "user.json"), "utf8"), "{\"user\":true}");
    assert.deepEqual(JSON.parse(readFileSync(keysTarget, "utf8")), existingKeys);
  });

  it("--unlink leaves missing keys.json absent and preserves malformed keys.json on error", () => {
    const configMissing = makeTempDir("hw-cfg-missing-");
    const resMissing = runLink(LINK_SCRIPT, configMissing, ["--unlink"]);
    assert.equal(resMissing.status, 0, resMissing.stderr);
    assert.equal(existsSync(path.join(configMissing, "keys.json")), false);

    const configBad = makeTempDir("hw-cfg-bad-");
    const badPath = path.join(configBad, "keys.json");
    writeFileSync(badPath, "{invalid json");
    const resBad = runLink(LINK_SCRIPT, configBad, ["--unlink"]);
    assert.notEqual(resBad.status, 0);
    assert.equal(readFileSync(badPath, "utf8"), "{invalid json");
  });
});
