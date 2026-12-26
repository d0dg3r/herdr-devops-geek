import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const MODS_DIR = path.join(REPO_ROOT, "mods");
const KEYS_PATH = path.join(REPO_ROOT, "keys", "devops-geek.json");

const FORBIDDEN_LOGIC_IMPORTS = new Set([
  "gpui-kit",
  "gpui-base",
  "gpui",
  "gpui-fps",
  "herdr",
]);

const SIDE_EFFECT_PATTERNS = [
  /\bexec\s*\(/,
  /\bhc\s*\(/,
  /\bsetShared\s*\(/,
  /\bwriteTextFile\s*\(/,
  /\bsetAgentOrder\s*\(/,
  /\blocalStorage\.setItem\s*\(/,
];

function listHwModDirs() {
  if (!fs.existsSync(MODS_DIR)) return [];
  return fs
    .readdirSync(MODS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("hw-"))
    .map((entry) => path.join(MODS_DIR, entry.name))
    .sort();
}

function listJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      results.push(full);
    }
  }
  return results.sort();
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function extractImportSpecifiers(source) {
  const clean = stripComments(source);
  const specifiers = [];
  const staticImport = /\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'`]([^"'`]+)["'`]/g;
  const dynamicImport = /\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g;
  for (const match of clean.matchAll(staticImport)) specifiers.push(match[1]);
  for (const match of clean.matchAll(dynamicImport)) specifiers.push(match[1]);
  return specifiers;
}

describe("hw-* mod hygiene contracts", () => {
  const modDirs = listHwModDirs();

  it("finds at least one hw-* mod and validates each mod.json", () => {
    assert.ok(modDirs.length > 0, "expected at least one mods/hw-* directory");
    for (const modDir of modDirs) {
      const modName = path.basename(modDir);
      const manifestPath = path.join(modDir, "mod.json");
      assert.ok(fs.existsSync(manifestPath), `${modName} is missing mod.json`);
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      assert.equal(typeof manifest.title, "string", `${modName}/mod.json must declare a string title`);
      assert.ok(manifest.title.trim().length > 0, `${modName}/mod.json title must be non-empty`);
    }
  });

  it("forbids cross-mod relative imports escaping a mod directory", () => {
    for (const modDir of modDirs) {
      for (const file of listJsFiles(modDir)) {
        const rel = path.relative(REPO_ROOT, file);
        const source = fs.readFileSync(file, "utf8");
        for (const spec of extractImportSpecifiers(source)) {
          if (!spec.startsWith(".")) continue;
          const resolved = path.resolve(path.dirname(file), spec);
          const insideMod =
            resolved === modDir || resolved.startsWith(modDir + path.sep);
          assert.ok(
            insideMod,
            `${rel} imports "${spec}" outside its mod directory (${path.basename(modDir)})`,
          );
        }
      }
    }
  });

  it("forbids setTimeout and setInterval in hw-* mods", () => {
    for (const modDir of modDirs) {
      for (const file of listJsFiles(modDir)) {
        const rel = path.relative(REPO_ROOT, file);
        const clean = stripComments(fs.readFileSync(file, "utf8"));
        assert.doesNotMatch(
          clean,
          /\b(?:setTimeout|setInterval)\s*\(/,
          `${rel} must use cx.timer.after/every instead of setTimeout/setInterval`,
        );
      }
    }
  });

  it("keeps logic modules free of gpui-* and herdr imports", () => {
    for (const modDir of modDirs) {
      for (const file of listJsFiles(modDir)) {
        const base = path.basename(file);
        if (base === "main.js") continue;
        const rel = path.relative(REPO_ROOT, file);
        const source = fs.readFileSync(file, "utf8");
        const forbidden =
          base === "link.js"
            ? new Set(["gpui-kit", "gpui-base", "gpui", "gpui-fps"])
            : FORBIDDEN_LOGIC_IMPORTS;
        for (const spec of extractImportSpecifiers(source)) {
          assert.ok(
            !forbidden.has(spec),
            `${rel} must stay pure and must not import "${spec}"`,
          );
        }
      }
    }
  });

  it("guards side effects with checking() and defines close() when using cx.spawn/cx.timer", () => {
    for (const modDir of modDirs) {
      const mainPath = path.join(modDir, "main.js");
      assert.ok(fs.existsSync(mainPath), `${path.basename(modDir)} is missing main.js`);
      const rel = path.relative(REPO_ROOT, mainPath);
      const clean = stripComments(fs.readFileSync(mainPath, "utf8"));

      const hasSideEffects = SIDE_EFFECT_PATTERNS.some((pattern) => pattern.test(clean));
      if (hasSideEffects) {
        assert.match(
          clean,
          /\bchecking\s*\(/,
          `${rel} performs side effects and must guard them with checking()`,
        );
      }

      const usesAsyncLifecycle = /\bcx\.(?:spawn\s*\(|timer\.)/.test(clean);
      if (usesAsyncLifecycle) {
        assert.match(
          clean,
          /\b(?:async\s+)?close\s*\(/,
          `${rel} uses cx.spawn or cx.timer and must define close() for lifecycle cleanup`,
        );
      }
    }
  });

  it("wires every hw-<mod>.<cmd> keybinding to a mod main.js handling nextCommand()", () => {
    const keys = JSON.parse(fs.readFileSync(KEYS_PATH, "utf8"));
    for (const [section, bindings] of Object.entries(keys)) {
      if (!bindings || typeof bindings !== "object") continue;
      for (const [combo, action] of Object.entries(bindings)) {
        if (typeof action !== "string") continue;
        const match = action.match(/^(hw-[a-z0-9-]+)\./);
        if (!match) continue;
        const modName = match[1];
        const mainPath = path.join(MODS_DIR, modName, "main.js");
        assert.ok(
          fs.existsSync(mainPath),
          `${section}[${combo}] -> "${action}" references missing ${modName}/main.js`,
        );
        const clean = stripComments(fs.readFileSync(mainPath, "utf8"));
        assert.match(
          clean,
          /\bnextCommand\s*\(/,
          `${section}[${combo}] -> "${action}" targets ${modName}/main.js without nextCommand() handler`,
        );
      }
    }
  });
});
