// Pure logic for hw-search (no gpui-* or herdr imports).

export const DEFAULT_MAX_MATCHES = 200;

function nonEmpty(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function spaceLabel(space, cwd) {
  const on = nonEmpty(space?.machine);
  const name = nonEmpty(space?.name);
  if (name) return on ? `${on} · ${name}` : name;
  if (cwd) {
    const trimmed = cwd.replace(/\/+$/, "");
    const base = trimmed.slice(trimmed.lastIndexOf("/") + 1) || cwd;
    return on ? `${on} · ${base}` : base;
  }
  return on;
}

/**
 * Resolves the search directory, remote machine (`on`), and short display label.
 * Priority: focused pane cwd -> focused.cwd -> first pane of active space -> active space folder -> null.
 */
export function resolveSearchTarget({ focused = null, panes = [], spaces = [] } = {}) {
  const paneList = Array.isArray(panes) ? panes : [];
  const spaceList = Array.isArray(spaces) ? spaces : [];

  const findSpaceByTab = (tabId) =>
    tabId ? spaceList.find((s) => Array.isArray(s?.tabs) && s.tabs.some((t) => t?.id === tabId)) ?? null : null;

  const focusedSpace = focused?.space ? spaceList.find((s) => s?.id === focused.space) ?? null : null;
  const activeSpace = spaceList.find((s) => s?.active) ?? null;

  if (focused?.pane) {
    const pane = paneList.find((p) => p?.pane === focused.pane);
    const cwd = nonEmpty(pane?.cwd);
    if (cwd) {
      const space = focusedSpace ?? findSpaceByTab(pane.tab) ?? activeSpace;
      return { cwd, on: nonEmpty(space?.machine), label: spaceLabel(space, cwd) };
    }
  }

  const focusedCwd = nonEmpty(focused?.cwd);
  if (focusedCwd) {
    const space = focusedSpace ?? activeSpace;
    return { cwd: focusedCwd, on: nonEmpty(space?.machine), label: spaceLabel(space, focusedCwd) };
  }

  if (activeSpace) {
    const tabIds = new Set(Array.isArray(activeSpace.tabs) ? activeSpace.tabs.map((t) => t?.id).filter(Boolean) : []);
    const firstPane = paneList.find((p) => tabIds.has(p?.tab) && nonEmpty(p?.cwd));
    const cwd = nonEmpty(firstPane?.cwd) ?? nonEmpty(activeSpace.folder);
    return { cwd, on: nonEmpty(activeSpace.machine), label: spaceLabel(activeSpace, cwd) };
  }

  return { cwd: null, on: null, label: null };
}

/**
 * Builds `{ command, args }` for `rg` (default) or `git grep` fallback.
 * Global capping happens during parsing.
 */
export function buildSearchCommand({
  query = "",
  caseSensitive,
  regex = false,
  tool = "rg",
} = {}) {
  if (tool === "git-grep" || tool === "git grep" || tool === "git") {
    const args = ["grep", "-n", "-I", "--no-color"];
    if (!caseSensitive) args.push("-i");
    args.push(regex ? "-E" : "-F", "--", String(query));
    return { command: "git", args };
  }

  const args = ["--json", "--no-heading", "--line-number", "--column", "--color", "never"];
  if (caseSensitive === true) args.push("-s");
  else if (caseSensitive === false) args.push("-i");
  else args.push("-S");
  if (!regex) args.push("-F");
  args.push("--", String(query));
  return { command: "rg", args };
}

function normalizeLimit(maxMatches) {
  if (typeof maxMatches !== "number" || !Number.isFinite(maxMatches) || maxMatches <= 0) {
    return DEFAULT_MAX_MATCHES;
  }
  return Math.floor(maxMatches);
}

function utf8ByteOffsetToColumn(text, byteOffset) {
  if (typeof byteOffset !== "number" || !Number.isFinite(byteOffset) || byteOffset <= 0) return 1;
  let bytes = 0;
  let chars = 0;
  let i = 0;
  while (i < text.length && bytes < byteOffset) {
    const code = text.codePointAt(i);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    i += code > 0xffff ? 2 : 1;
    chars += 1;
  }
  return chars + 1;
}

function createCollector(maxMatches) {
  const limit = normalizeLimit(maxMatches);
  const byFile = new Map();
  let total = 0;
  let truncated = false;

  return {
    add(file, line, column, text) {
      if (total >= limit) {
        truncated = true;
        return false;
      }
      let group = byFile.get(file);
      if (!group) {
        group = { file, matches: [] };
        byFile.set(file, group);
      }
      group.matches.push({
        line,
        column,
        text: String(text ?? "").replace(/\r?\n$/, ""),
        loc: `${file}:${line}`,
      });
      total += 1;
      return true;
    },
    result() {
      return { groups: [...byFile.values()], total, truncated };
    },
  };
}

/**
 * Parses `rg --json` stdout into grouped matches `{ groups, total, truncated }`.
 */
export function parseRgJsonOutput(stdout, maxMatches = DEFAULT_MAX_MATCHES) {
  const collector = createCollector(maxMatches);
  for (const raw of String(stdout ?? "").split("\n")) {
    if (!raw || raw[0] !== "{") continue;
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      continue;
    }
    if (event?.type !== "match") continue;
    const data = event.data;
    const file = data?.path?.text;
    const lineText = data?.lines?.text;
    const line = Number(data?.line_number);
    if (typeof file !== "string" || typeof lineText !== "string" || !Number.isInteger(line) || line < 1) {
      continue;
    }
    const startByte = data?.submatches?.[0]?.start;
    const column = utf8ByteOffsetToColumn(lineText, startByte);
    if (!collector.add(file, line, column, lineText)) break;
  }
  return collector.result();
}

const GIT_GREP_LINE_RE = /^((?:[^:]|:(?!\d+:))+):(\d+):(.*)$/;

/**
 * Parses `git grep -n -I --no-color` stdout into grouped matches `{ groups, total, truncated }`.
 * Handles paths containing spaces, colons, and Unicode characters, plus colons in matched text.
 * Also accepts NUL-delimited `file\0line\0text` records when `\0` is present.
 */
export function parseGitGrepOutput(stdout, maxMatches = DEFAULT_MAX_MATCHES) {
  const collector = createCollector(maxMatches);
  for (const raw of String(stdout ?? "").split("\n")) {
    if (!raw) continue;
    let file;
    let lineRaw;
    let text;

    if (raw.includes("\0")) {
      const first = raw.indexOf("\0");
      const second = raw.indexOf("\0", first + 1);
      if (first <= 0 || second <= first + 1) continue;
      file = raw.slice(0, first);
      lineRaw = raw.slice(first + 1, second);
      text = raw.slice(second + 1);
    } else {
      const match = GIT_GREP_LINE_RE.exec(raw);
      if (!match) continue;
      [, file, lineRaw, text] = match;
    }

    const line = Number(lineRaw);
    if (!file || !Number.isInteger(line) || line < 1) continue;
    if (!collector.add(file, line, 1, text)) break;
  }
  return collector.result();
}

const MISSING_BINARY_RE = /ENOENT|not found|No such file or directory|cannot find/i;

/**
 * Returns true when an exec error or result indicates the requested binary (`rg`) is missing.
 */
export function isMissingBinaryError(err) {
  if (!err) return false;
  if (typeof err === "string") return MISSING_BINARY_RE.test(err);
  if (err.code === "ENOENT" || err.code === 127) return true;
  const detail = [err.message, err.stderr].filter((part) => typeof part === "string").join("\n");
  return detail.length > 0 && MISSING_BINARY_RE.test(detail);
}

/**
 * Monotonic generation counter to discard stale async search responses.
 */
export function createGenerationTracker() {
  let current = 0;
  return {
    next() {
      current += 1;
      return current;
    },
    isCurrent(gen) {
      return gen > 0 && gen === current;
    },
  };
}

function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findNode(child, id);
      if (found) return found;
    }
  }
  if (Array.isArray(node.floating)) {
    for (const child of node.floating) {
      const found = findNode(child, id);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Computes commands for `hw-search.toggle`.
 * Hides `panel` when it is visible and `panel-body.active === "search"`;
 * otherwise selects `search`, shows `panel`, and asks the view to focus its input.
 */
export function toggleSearchCommands(layout) {
  const panel = findNode(layout, "panel");
  const body = findNode(layout, "panel-body");
  if (panel && !panel.hidden && body?.active === "search") {
    return {
      commands: [{ name: "layout.hide", args: { id: "panel" } }],
      focus: false,
    };
  }
  return {
    commands: [
      { name: "layout.select", args: { stack: "panel-body", child: "search" } },
      { name: "layout.show", args: { id: "panel" } },
    ],
    focus: true,
  };
}
