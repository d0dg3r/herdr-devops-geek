// Pure parsing of a blocked agent's screen into a question and its answer options for hw-sidebar
// (no gpui-* or herdr imports).

export const QUESTION_MAX_LINES = 8;
export const QUESTION_RETRY_MS = 1500;
export const QUESTION_WAKE_MS = 200;

const SIDE_CHARS = "│┃║╎╏┆┇┊┋▏▕";
const RULE_CHARS = "╭╮╰╯┌┐└┘├┤┬┴┼─━═╔╗╚╝╟╢╠╣╤╧╪╫▔▁";
const BOX_CHARS = SIDE_CHARS + RULE_CHARS;
const BOX_EDGES = new RegExp(`^[\\s${BOX_CHARS}]+|[\\s${BOX_CHARS}]+$`, "gu");
const SIDES_ONLY = new RegExp(`^[\\s${SIDE_CHARS}]*$`, "u");
const RULE_ONLY = new RegExp(`^[\\s${BOX_CHARS}-]*[${RULE_CHARS}][\\s${BOX_CHARS}-]*$`, "u");
const MARKER = "(?:[❯›>▶▸→●◉○◯☐☑✓✔]\\s*)?";
const PROMPT_ONLY = /^[❯›>$%#]$/u;
const KEY_HINT = "(esc|enter|tab|shift\\+tab|[a-z0-9])";
const NUMBERED = new RegExp(`^${MARKER}(\\d{1,2})[.)]\\s+(.+)$`, "iu");
const TRAILING_HINT = new RegExp(`\\s*\\(${KEY_HINT}(?:\\s+or\\s+[a-z0-9]+)?\\)\\s*$`, "iu");
const HINTED = new RegExp(`^${MARKER}(.+?)\\s*\\(${KEY_HINT}(?:\\s+or\\s+[a-z0-9]+)?\\)$`, "iu");
const RADIO = new RegExp(`^${MARKER}([0-9a-z])\\s+[(\\[][\\s○●◉◯•*xX✓✔]?[)\\]]\\s+(.+)$`, "u");
const KEY_COLUMN = new RegExp(`^${MARKER}(.+?)\\s{3,}([a-z0-9])$`, "iu");
const LEADING_SIDE = new RegExp(`^\\s*[${SIDE_CHARS}]`, "u");
// The row that asks for a typed answer; the text field covers it.
const FREE_TEXT_ROW = /^type (?:your answer|something)\b/i;
const FOOTER_KEY = /^(?:enter|esc|tab|shift|ctrl|alt|cmd|option|space|return|backspace|\^|↑|↓|←|→|⏎)/i;
const FOOTER_SENTENCE = /^(?:press|use|hit)\s.*\bto\s+(?:confirm|cancel|select|navigate|submit)\b/i;
const HINTED_MAX_LEN = 60;
// Options are only current when the dialog sits at the bottom; older ones stay in the scrollback.
const OPTIONS_MAX_TRAILING_LINES = 1;

const KIND_LABELS = {
  permission: "Permission",
  question: "Question",
  auth: "Sign-in needed",
};

export function questionKindLabel(kind) {
  return KIND_LABELS[kind] ?? "Needs you";
}

/** Changes whenever the agent blocks again, so a new question is read fresh. */
export function questionKey(agent) {
  return `${agent?.address ?? ""}@${agent?.since ?? ""}`;
}

export function buildReadArgs(address) {
  return ["read", address, "--json"];
}

export function buildKeysArgs(address, key) {
  return ["keys", address, key];
}

/** `--force` types into a blocked program, which is the point: it answers the dialog. */
export function buildSendArgs(address, text) {
  return ["send", "--force", address, text];
}

/** `hc read --json` stdout to screen text; plain text passes through. */
export function parseReadOutput(stdout) {
  const raw = String(stdout ?? "");
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.text === "string") return parsed.text;
  } catch {}
  return raw;
}

function classifyLine(raw) {
  const line = String(raw ?? "").replace(/\t/g, " ");
  if (SIDES_ONLY.test(line)) return { kind: "blank" };
  if (RULE_ONLY.test(line)) return { kind: "rule" };
  const wide = line.replace(BOX_EDGES, "").trim();
  const text = wide.replace(/\s{2,}/g, " ");
  if (PROMPT_ONLY.test(text)) return { kind: "blank" };
  return text ? { kind: "text", text, wide, side: LEADING_SIDE.test(line) } : { kind: "rule" };
}

function isFooter(text) {
  if (FOOTER_SENTENCE.test(text)) return true;
  const segments = text.split(/\s+[│·|]\s+|\s{2,}/).map((s) => s.trim()).filter(Boolean);
  if (segments.length < 2) return false;
  const keyed = segments.filter((s) => FOOTER_KEY.test(s)).length;
  return keyed >= Math.ceil(segments.length / 2);
}

function parseOption({ text, wide }) {
  const numbered = text.match(NUMBERED);
  if (numbered) {
    const body = numbered[2];
    const hint = body.match(TRAILING_HINT);
    return {
      number: Number(numbered[1]),
      label: (hint ? body.slice(0, hint.index) : body).trim(),
      key: hint ? hint[1].toLowerCase() : numbered[1],
    };
  }
  const radio = text.match(RADIO);
  if (radio) {
    const key = radio[1].toLowerCase();
    return { number: /^\d$/.test(key) ? Number(key) : null, label: radio[2].trim(), key };
  }
  if (text.length > HINTED_MAX_LEN) return null;
  const hinted = text.match(HINTED);
  if (hinted && hinted[1].trim()) {
    return { number: null, label: hinted[1].trim(), key: hinted[2].toLowerCase() };
  }
  const column = wide.match(KEY_COLUMN);
  if (column && column[1].trim()) {
    return { number: null, label: column[1].trim(), key: column[2].toLowerCase() };
  }
  return null;
}

/** The last run of at least two consecutive option lines, as indices into `lines`. */
function findOptionRun(lines) {
  let best = null;
  let run = [];
  const close = () => {
    if (run.length >= 2) best = run;
    run = [];
  };
  lines.forEach((line, index) => {
    const option = line.kind === "text" ? parseOption(line) : null;
    if (option) run.push({ index, option });
    else close();
  });
  close();
  return best;
}

/**
 * Up to QUESTION_MAX_LINES text lines ending at `start`, stopping at the box border above them or
 * where a box with only a left edge ends.
 */
function collectAbove(lines, start) {
  const picked = [];
  let side = null;
  for (let i = start; i >= 0 && picked.length < QUESTION_MAX_LINES; i -= 1) {
    const line = lines[i];
    if (line.kind === "rule") {
      if (picked.length > 0) break;
      continue;
    }
    if (line.kind !== "text" || isFooter(line.text)) continue;
    if (side === null) side = line.side;
    else if (line.side !== side) break;
    picked.unshift(line.text);
  }
  return picked;
}

/**
 * Reads the question an agent shows on its screen: the lines above its answer options (or the
 * last lines when it offers none) and each option with the key that picks it.
 */
export function parseQuestionScreen(screenText) {
  const lines = String(screenText ?? "").split(/\r?\n/).map(classifyLine);
  const found = findOptionRun(lines);
  const trailing = found
    ? lines.slice(found[found.length - 1].index + 1).filter((l) => l.kind === "text" && !isFooter(l.text)).length
    : 0;
  const run = found && trailing <= OPTIONS_MAX_TRAILING_LINES ? found : null;
  if (!run) {
    return { lines: collectAbove(lines, lines.length - 1), options: [] };
  }
  const seen = new Set();
  const options = run
    .map((r) => r.option)
    .filter((o) => {
      if (seen.has(o.key) || FREE_TEXT_ROW.test(o.label)) return false;
      seen.add(o.key);
      return true;
    });
  return { lines: collectAbove(lines, run[0].index - 1), options };
}
