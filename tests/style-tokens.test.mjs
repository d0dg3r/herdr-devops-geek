import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { DOT, FONT, HIT, ICON, RADIUS, ROW, SPACE, TYPE, iconFor, text } from "../style/tokens.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const MODS_DIR = path.join(REPO_ROOT, "mods");
const SOURCE = path.join(REPO_ROOT, "style", "tokens.js");
const ICON_SOURCE = path.join(REPO_ROOT, "style", "icons");

const HAIRLINE_MAX = 3;

const LITERAL_RULES = [
  { name: "text_size", pattern: /\.text_size\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, hint: "use .map(text(step))" },
  { name: "rounded", pattern: /\.rounded\(([^()]*)\)/g, hint: "use RADIUS.* or rounded_full()" },
  { name: "gap", pattern: /\.gap(?:_x|_y)?\(([^()]*)\)/g, hint: "use SPACE.*" },
  { name: "padding", pattern: /\.p[xytblr]?\(([^()]*)\)/g, hint: "use SPACE.*" },
  { name: "size", pattern: /\.size\(([^()]*)\)/g, hint: "use ICON.*, DOT.* or ROW.*" },
];

function listHwModDirs() {
  return fs
    .readdirSync(MODS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("hw-"))
    .map((entry) => path.join(MODS_DIR, entry.name))
    .sort();
}

function listJsFiles(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return listJsFiles(full);
      return entry.isFile() && entry.name.endsWith(".js") && entry.name !== "style.js" ? [full] : [];
    })
    .sort();
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function hasNumericLiteral(args) {
  return /(^|[^\w.$])(?!0(?![\d.]))\d/.test(args);
}

function literalViolations(source) {
  const clean = stripComments(source);
  const found = [];
  for (const rule of LITERAL_RULES) {
    for (const match of clean.matchAll(rule.pattern)) {
      if (hasNumericLiteral(match[1])) found.push(`${match[0]} (${rule.hint})`);
    }
  }
  for (const match of clean.matchAll(/\.h\(([^()]*)\)/g)) {
    const value = Number(match[1].trim());
    const hairline = Number.isFinite(value) && value <= HAIRLINE_MAX;
    if (!hairline && hasNumericLiteral(match[1])) found.push(`${match[0]} (use ROW.* or a named layout constant)`);
  }
  for (const match of clean.matchAll(/\.font_(?:bold\(\)|weight\([^()]*\))/g)) {
    found.push(`${match[0]} (use font_medium() or font_semibold())`);
  }
  return found;
}

// Pfeile, Formen, Dingbats und Rechenzeichen, die als Icon gemeint sind.
// Tastensymbole (⌃ ⌥ ⇧ ⌘) sind Text und bleiben erlaubt.
const ICON_GLYPH = /[\u2190-\u21FF\u22EE\u2300-\u23FF\u25A0-\u27BF\u2900-\u297F\u2B00-\u2BFF×+−]/u;
const KEY_GLYPHS = new Set(["⌃", "⌥", "⇧", "⌘"]);

function glyphViolations(source) {
  const clean = stripComments(source);
  const found = [];
  for (const match of clean.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const value = match[2].trim();
    const chars = [...value];
    if (chars.length === 0 || KEY_GLYPHS.has(value)) continue;
    const onlyGlyphs = chars.every((ch) => ICON_GLYPH.test(ch));
    const glyphLabel = ICON_GLYPH.test(chars[0]) && /^\S+\s+\p{L}/u.test(value);
    if (onlyGlyphs || glyphLabel) found.push(`${match[0]} (use an SVG icon at ICON.*)`);
  }
  return found;
}

function iconRefs(source) {
  return [...stripComments(source).matchAll(/mods\/([\w-]+)\/icons\/([a-z0-9-]+)\.svg/g)].map((m) => ({
    mod: m[1],
    name: m[2],
  }));
}

// Liest die Methodenkette hinter jedem Input.new(...), mit geschachtelten Klammern.
function inputChains(source) {
  const clean = stripComments(source);
  const chains = [];
  const skipParens = (i) => {
    let depth = 0;
    for (; i < clean.length; i++) {
      if (clean[i] === "(") depth++;
      else if (clean[i] === ")" && --depth === 0) return i + 1;
    }
    return i;
  };
  for (const match of clean.matchAll(/Input\.new\(/g)) {
    let i = skipParens(match.index + "Input.new".length);
    const start = i;
    for (;;) {
      const next = /^\s*\.\w+\(/.exec(clean.slice(i));
      if (!next) break;
      i = skipParens(i + next[0].length - 1);
    }
    chains.push(clean.slice(start, i));
  }
  return chains;
}

describe("style tokens", () => {
  it("keeps the scale on the agreed grid", () => {
    assert.deepEqual(
      Object.values(TYPE).map((step) => step.size),
      [11, 12, 13, 14, 16],
    );
    assert.ok(Object.values(TYPE).every((step) => step.line % 4 === 0 && step.line > step.size));
    assert.deepEqual(Object.values(ICON), [14, 16, 18]);
    assert.deepEqual(Object.values(DOT), [6, 8]);
    assert.deepEqual(Object.values(ROW), [20, 24, 28, 32, 40]);
    assert.deepEqual(Object.values(SPACE), [2, 4, 6, 8, 12, 16, 24]);
    assert.deepEqual(Object.values(RADIUS), [4, 6, 8]);
    assert.equal(HIT, 24);
    assert.equal(FONT.mono, "Geist Mono");
  });

  it("pairs icons with their text step", () => {
    assert.equal(iconFor("caption"), ICON.sm);
    assert.equal(iconFor("meta"), ICON.sm);
    assert.equal(iconFor("body"), ICON.md);
    assert.equal(iconFor("title"), ICON.md);
  });

  it("applies text size and a pixel line height", () => {
    const calls = [];
    const el = {
      text_size(value) {
        calls.push(["text_size", value]);
        return this;
      },
      line_height(value) {
        calls.push(["line_height", value]);
        return this;
      },
    };
    assert.equal(text("body")(el), el);
    assert.deepEqual(calls, [
      ["text_size", 13],
      ["line_height", "20px"],
    ]);
    assert.throws(() => text("huge"), /unknown TYPE step/);
  });

  it("ships an identical style.js copy in every hw-* mod", () => {
    const source = fs.readFileSync(SOURCE);
    for (const modDir of listHwModDirs()) {
      const copy = path.join(modDir, "style.js");
      const rel = path.relative(REPO_ROOT, copy);
      assert.ok(fs.existsSync(copy), `${rel} is missing (run ./scripts/sync-style.sh)`);
      assert.ok(source.equals(fs.readFileSync(copy)), `${rel} differs from style/tokens.js (run ./scripts/sync-style.sh)`);
    }
  });

  it("forbids free pixel values in hw-* mods", () => {
    for (const modDir of listHwModDirs()) {
      for (const file of listJsFiles(modDir)) {
        const violations = literalViolations(fs.readFileSync(file, "utf8"));
        assert.deepEqual(violations, [], `${path.relative(REPO_ROOT, file)} uses free values`);
      }
    }
  });

  it("detects free values and accepts tokens", () => {
    assert.deepEqual(literalViolations("div().map(text('meta')).gap(SPACE.sm).rounded(RADIUS.md).h(ROW.md).h(1)"), []);
    assert.deepEqual(literalViolations("svg(x).size(ICON.md).px(SPACE.md).text_size(TYPE.body.size)"), []);
    assert.deepEqual(literalViolations("div().px(0).px(narrow ? 0 : SPACE.sm)"), []);
    assert.equal(literalViolations("div().px(0.5)").length, 1);
    assert.equal(literalViolations("div().text_size(11.5)").length, 1);
    assert.equal(literalViolations("div().text_size(compact ? 14 : 13)").length, 1);
    assert.equal(literalViolations("div().rounded(7).gap(3).px(5).size(13).h(26)").length, 5);
    assert.equal(literalViolations("div().font_bold().font_weight(700)").length, 2);
  });

  it("draws icons as SVG, never as text glyphs", () => {
    for (const modDir of listHwModDirs()) {
      for (const file of listJsFiles(modDir)) {
        const violations = glyphViolations(fs.readFileSync(file, "utf8"));
        assert.deepEqual(violations, [], `${path.relative(REPO_ROOT, file)} uses text glyphs as icons`);
      }
    }
  });

  it("detects glyph icons and accepts text", () => {
    assert.equal(glyphViolations('div().child("×").child("↻ Refresh").child("⋮⋮")').length, 3);
    assert.equal(glyphViolations("const items = [{ glyph: '★' }, { glyph: \"+\" }];").length, 2);
    assert.deepEqual(glyphViolations('div().child("Ctrl+C").child("a — b").child("└").child("⌘")'), []);
    assert.deepEqual(glyphViolations("div().child(`×${count}`).child(`→ ${label}`).child(`⚡${watts}W`)"), []);
  });

it("gives every Input a text step", () => {
    for (const modDir of listHwModDirs()) {
      for (const file of listJsFiles(modDir)) {
        for (const chain of inputChains(fs.readFileSync(file, "utf8"))) {
          assert.match(chain, /\.map\(text\(/, `${path.relative(REPO_ROOT, file)}: Input.new(...)${chain.slice(0, 60)} has no .map(text(step))`);
        }
      }
    }
  });

  it("reads Input chains across lines", () => {
    assert.deepEqual(inputChains("x.child(Input.new(this.a).w_full())"), [".w_full()"]);
    assert.deepEqual(inputChains("Input.new(s)\n  .h(ROW.sm)\n  .map(text(\"body\")),"), ['\n  .h(ROW.sm)\n  .map(text("body"))']);
  });

  it("references only synced icons from the mod's own folder", () => {
    for (const modDir of listHwModDirs()) {
      const mod = path.basename(modDir);
      for (const file of listJsFiles(modDir)) {
        const rel = path.relative(REPO_ROOT, file);
        for (const ref of iconRefs(fs.readFileSync(file, "utf8"))) {
          assert.equal(ref.mod, mod, `${rel} uses icons/${ref.name}.svg from ${ref.mod}`);
          assert.ok(
            fs.existsSync(path.join(ICON_SOURCE, `${ref.name}.svg`)),
            `${rel}: style/icons/${ref.name}.svg is missing`,
          );
        }
      }
      const iconDir = path.join(modDir, "icons");
      if (!fs.existsSync(iconDir)) continue;
      for (const entry of fs.readdirSync(iconDir)) {
        const source = path.join(ICON_SOURCE, entry);
        const copy = path.join(iconDir, entry);
        const copyRel = path.relative(REPO_ROOT, copy);
        assert.ok(fs.existsSync(source), `${copyRel} has no source in style/icons/`);
        assert.ok(
          fs.readFileSync(source).equals(fs.readFileSync(copy)),
          `${copyRel} differs from style/icons/ (run ./scripts/sync-style.sh)`,
        );
      }
    }
  });
});
