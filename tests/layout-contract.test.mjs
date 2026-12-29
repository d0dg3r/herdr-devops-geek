import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layoutPath = path.join(repoRoot, "layouts", "devops-geek.json");

function loadLayout() {
  const raw = readFileSync(layoutPath, "utf8");
  return JSON.parse(raw);
}

function collectNodes(node, out = []) {
  if (!node || typeof node !== "object") return out;
  out.push(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectNodes(child, out);
  }
  if (Array.isArray(node.floating)) {
    for (const floatNode of node.floating) collectNodes(floatNode, out);
  }
  return out;
}

function collectReferencedMods(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (typeof node.content?.mod === "string") out.push(node.content.mod);
  if (typeof node.content?.pane?.header?.content?.mod === "string") {
    out.push(node.content.pane.header.content.mod);
  }
  if (typeof node.header?.mod === "string") out.push(node.header.mod);
  if (typeof node.terminal_menu === "string") out.push(node.terminal_menu);
  if (typeof node.toast === "string") out.push(node.toast);
  if (Array.isArray(node.link_handlers)) {
    for (const handler of node.link_handlers) {
      if (typeof handler === "string") out.push(handler);
    }
  }
  return out;
}

function findThemeFields(value, trail = "root", out = []) {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    value.forEach((item, index) => findThemeFields(item, `${trail}[${index}]`, out));
    return out;
  }
  for (const [key, entry] of Object.entries(value)) {
    const nextTrail = `${trail}.${key}`;
    if (key === "theme") out.push(nextTrail);
    findThemeFields(entry, nextTrail, out);
  }
  return out;
}

describe("devops-geek layout contract", () => {
  it("loads layouts/devops-geek.json as valid JSON with expected root metadata", () => {
    assert.equal(existsSync(layoutPath), true, "layouts/devops-geek.json must exist");
    const layout = loadLayout();

    assert.equal(layout.id, "root");
    assert.equal(layout.type, "row");
    assert.equal(layout.title, "DevOps Geek");
    assert.equal(layout.preview, "layouts/devops-geek.svg");
    assert.equal(layout.titlebar, "none");
    assert.deepEqual(layout.traffic_lights, [12, 16]);
    assert.equal(layout.background, "chrome");
    assert.deepEqual(layout.link_handlers, ["hw-viewer"]);
    assert.equal(layout.terminal_menu, "hw-terminal");
    assert.deepEqual(layout.terminal_padding, [6, 18]);
  });

  it("includes unique ADR-0002 node IDs and work-first Sheet-on-Chrome blocks", () => {
    const layout = loadLayout();
    const nodes = collectNodes(layout);
    const idCounts = new Map();
    for (const node of nodes) {
      if (typeof node.id === "string") {
        idCounts.set(node.id, (idCounts.get(node.id) ?? 0) + 1);
      }
    }

    for (const [id, count] of idCounts) {
      assert.equal(count, 1, `node id "${id}" must be unique`);
    }

    const byId = new Map(nodes.filter((n) => typeof n.id === "string").map((n) => [n.id, n]));
    const requiredIds = [
      "sidebar",
      "sheet-left-margin",
      "sheet",
      "main",
      "panel",
      "panel-body",
      "sidebar-lists",
      "agents",
      "status",
      "quota-poller",
      "sessions-tracker",
      "forge-poller",
      "terminal-paste",
      "queue",
    ];
    for (const id of requiredIds) {
      assert.equal(byId.has(id), true, `required ADR-0002 node "${id}" missing`);
    }

    const sheet = byId.get("sheet");
    assert.equal(sheet.background, "background");
    assert.deepEqual(sheet.corners, { radii: [11, 11, 11, 11], outside: "chrome" });

    const main = byId.get("main");
    assert.equal(main.content?.tab, "active");
    assert.equal(main.content?.pane?.veil, 0.2);
    assert.equal(main.content?.pane?.focus_lone, false);
    assert.equal(main.content?.pane?.lone, true);
    assert.equal(main.content?.pane?.header?.content?.mod, "sheet-pane");
    assert.equal(main.content?.pane?.header?.height, 32);
    assert.equal(main.content?.pane?.header?.program_background, true);

    // Ein einziger Panel Switcher, rechts neben den Tabs (ADR-0005).
    const topbar = byId.get("topbar");
    assert.equal(topbar?.type, "row");
    assert.deepEqual(topbar?.size, { px: 46 });
    assert.deepEqual(topbar.children.map((child) => child.id), ["tabs", "panel-bar"]);
    assert.equal(byId.get("tabs")?.content?.mod, "sheet-tabs");
    assert.equal(byId.get("panel-bar")?.content?.mod, "hw-panel-bar");
    assert.equal(nodes.filter((n) => n.content?.mod === "hw-panel-bar").length, 1);
    for (const child of topbar.children) assert.equal(child.window_drag, true);

    const panel = byId.get("panel");
    assert.deepEqual(panel.children.map((child) => child.id), ["panel-body"]);

    const panelBody = byId.get("panel-body");
    assert.equal(panelBody.type, "stack");
    assert.equal(panelBody.active, "hw-files");
    assert.deepEqual(
      panelBody.children.map((child) => child.id),
      ["hw-files", "hw-changes", "search", "viewer", "forge", "usage"],
    );

    const files = byId.get("hw-files");
    const changes = byId.get("hw-changes");
    const search = byId.get("search");
    const viewer = byId.get("viewer");
    const forge = byId.get("forge");
    assert.equal(files?.content?.mod, "hw-files");
    assert.equal(changes?.content?.mod, "changes");
    assert.equal(changes?.content?.props?.bare, true);
    assert.equal(search?.content?.mod, "hw-search");
    assert.equal(viewer?.content?.mod, "hw-viewer");
    assert.equal(forge?.content?.mod, "hw-forge");
    assert.equal(byId.get("usage")?.content?.mod, "hw-quota");

    for (const [id, mod] of [
      ["quota-poller", "hw-quota"],
      ["sessions-tracker", "hw-sessions"],
      ["forge-poller", "hw-forge"],
      ["terminal-paste", "hw-terminal"],
    ]) {
      const node = byId.get(id);
      assert.equal(node?.type, "block");
      assert.deepEqual(node?.size, { px: 0 });
      // Herdr startet eine Kopie erst, wenn ihr Block einmal sichtbar war: Mit `hidden`
      // liefe die Abfrage nie, Höhe 0 blendet sie genauso aus.
      assert.equal(node?.hidden, undefined);
      assert.equal(node?.content?.mod, mod);
      assert.deepEqual(node?.content?.props, { headless: true });
    }

    const sideParts = nodes
      .filter((n) => n.content?.mod === "hw-sidebar")
      .map((n) => n.content?.props?.part)
      .sort();
    assert.deepEqual(sideParts, ["agents", "foot", "spaces", "top"]);

    const status = byId.get("status");
    assert.equal(status?.type, "block");
    assert.deepEqual(status?.size, { px: 32 });
    assert.equal(status?.content?.mod, "hw-status");

    assert.equal(Array.isArray(layout.floating), true, "layout must declare root floating array");
    const queue = layout.floating.find((item) => item?.id === "queue");
    assert.ok(queue, "floating must contain queue drawer");
    assert.equal(queue.edge, "right");
    assert.equal(queue.align, "center");
    assert.equal(queue.peek, 44);
    assert.equal(queue.content?.mod, "hw-queue");
  });

  it("sets no hardcoded theme and references no forbidden community mods", () => {
    const layout = loadLayout();
    assert.deepEqual(findThemeFields(layout), [], "layout must not define any theme field");

    const nodes = collectNodes(layout);
    const mods = nodes.flatMap((node) => collectReferencedMods(node));
    const forbidden = ["herdr-powertools", "t3", "over9k", "cockpit"];
    for (const mod of mods) {
      for (const token of forbidden) {
        assert.equal(
          mod.toLowerCase().includes(token),
          false,
          `mod reference "${mod}" must not reference forbidden community mod "${token}"`,
        );
      }
    }
  });

  it("references an existing preview SVG asset", () => {
    const layout = loadLayout();
    const previewPath = path.join(repoRoot, layout.preview);
    assert.equal(existsSync(previewPath), true, `preview asset must exist at ${layout.preview}`);
    const svg = readFileSync(previewPath, "utf8");
    assert.match(svg, /<svg[\s>]/, "preview asset must be a valid SVG root");
    assert.match(svg, /<\/svg>\s*$/, "preview asset must close </svg>");
  });

  it("declares valid Herdr layout options and set-patches targeting existing nodes", () => {
    const layout = loadLayout();
    assert.equal(typeof layout.options, "object", "layout must declare options");
    assert.notEqual(layout.options, null);

    const nodes = collectNodes(layout);
    const nodeIds = new Set(nodes.map((n) => n.id).filter((id) => typeof id === "string"));
    const keyPattern = /^[a-z_][a-z0-9_]*$/;

    for (const [key, opt] of Object.entries(layout.options)) {
      assert.match(key, keyPattern, `option key "${key}" must match Herdr naming rules`);
      assert.notEqual(key, "__proto__", "option key __proto__ is reserved");
      assert.equal(typeof opt.label, "string", `option "${key}" must have a string label`);
      assert.equal(opt.label.trim().length > 0, true, `option "${key}" label must be nonempty`);

      let allowedSetValues;
      if (opt.kind === "switch") {
        assert.equal(typeof opt.default, "boolean", `switch "${key}" default must be boolean`);
        allowedSetValues = new Set(["on", "off"]);
      } else if (opt.kind === "choice") {
        assert.equal(Array.isArray(opt.choices), true, `choice "${key}" must define choices array`);
        assert.equal(
          opt.choices.length >= 2 && opt.choices.length <= 6,
          true,
          `choice "${key}" must have 2..6 choices`,
        );
        const values = new Set();
        for (const choice of opt.choices) {
          assert.equal(typeof choice.value, "string", `choice value in "${key}" must be string`);
          assert.equal(choice.value.length > 0, true, `choice value in "${key}" must be nonempty`);
          assert.equal(values.has(choice.value), false, `duplicate choice value "${choice.value}" in "${key}"`);
          assert.equal(typeof choice.label, "string", `choice label in "${key}" must be string`);
          assert.equal(choice.label.trim().length > 0, true, `choice label in "${key}" must be nonempty`);
          values.add(choice.value);
        }
        assert.equal(values.has(opt.default), true, `choice "${key}" default "${opt.default}" must be declared`);
        allowedSetValues = values;
      } else {
        assert.fail(`unsupported option kind "${opt.kind}" for "${key}"`);
      }

      if (opt.set !== undefined) {
        assert.equal(typeof opt.set, "object", `option "${key}".set must be an object`);
        assert.notEqual(opt.set, null);
        for (const [value, patches] of Object.entries(opt.set)) {
          assert.equal(
            allowedSetValues.has(value),
            true,
            `option "${key}".set references undeclared value "${value}"`,
          );
          assert.equal(typeof patches, "object");
          assert.notEqual(patches, null);
          for (const [targetId, patch] of Object.entries(patches)) {
            assert.equal(
              nodeIds.has(targetId),
              true,
              `option "${key}".set.${value} targets unknown node "${targetId}"`,
            );
            assert.deepEqual(
              findThemeFields(patch, `options.${key}.set.${value}.${targetId}`),
              [],
              `option "${key}".set.${value}.${targetId} must not change theme`,
            );
          }
        }
      }
    }

    const expectedChoices = {
      pane_gaps: { values: ["off", "4", "8", "12"], default: "off" },
      sidebar_button: { values: ["rail", "hide"], default: "rail" },
      space_marks: { values: ["color", "letter"], default: "letter" },
      agents: { values: ["spaces", "list"], default: "spaces" },
      helpers: { values: ["show", "folded"], default: "show" },
    };

    for (const [key, expected] of Object.entries(expectedChoices)) {
      const opt = layout.options[key];
      assert.ok(opt, `missing required base option "${key}"`);
      assert.equal(opt.kind, "choice");
      assert.equal(opt.default, expected.default);
      assert.deepEqual(
        opt.choices.map((c) => c.value),
        expected.values,
      );
    }

    for (const gapValue of ["4", "8", "12"]) {
      const patch = layout.options.pane_gaps.set?.[gapValue];
      assert.ok(patch?.sheet, `pane_gaps "${gapValue}" must patch sheet`);
      assert.ok(patch?.main, `pane_gaps "${gapValue}" must patch main`);
      assert.ok(patch?.panel, `pane_gaps "${gapValue}" must patch panel`);
    }

    const agentsSpacesPatch = layout.options.agents.set?.spaces;
    assert.ok(agentsSpacesPatch?.agents, 'agents "spaces" must patch agents');
    assert.ok(agentsSpacesPatch?.["sidebar-lists"], 'agents "spaces" must patch sidebar-lists');

    const statusBarOpt = layout.options.status_bar;
    assert.ok(statusBarOpt, 'missing required option "status_bar"');
    assert.equal(statusBarOpt.kind, "switch");
    assert.equal(statusBarOpt.default, true);
    assert.equal(statusBarOpt.set?.off?.status?.hidden, true);

    const promptQueueOpt = layout.options.prompt_queue;
    assert.ok(promptQueueOpt, 'missing required option "prompt_queue"');
    assert.equal(promptQueueOpt.kind, "switch");
    assert.equal(promptQueueOpt.default, true);

    for (const optKey of ["machine_colors", "quota_indicator"]) {
      const opt = layout.options[optKey];
      assert.ok(opt, `missing required v2 option "${optKey}"`);
      assert.equal(opt.kind, "switch");
      assert.equal(opt.default, true);
    }
  });
});
