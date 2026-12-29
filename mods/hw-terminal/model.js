// Pure logic for the terminal context menu and the middle-click paste relay.

/** Label a program's `wl-paste` stand-in (bin/wl-paste) sets on its terminal to ask for the text. */
export const PASTE_LABEL = "herdr.paste";

// Only files the stand-in makes itself: a label may come from any program on that machine.
const ANSWER_PATH = /^(?:\/run\/user\/\d+|\/tmp)\/herdr-paste-\d+\/[0-9a-f]{16}$/;

/**
 * The request the active window has to answer, or null. Only the terminal the person is in may ask:
 * a program in the background must not get at the selected text.
 */
export function pasteRequest({ terminals, focused, window, last }) {
  if (!window?.active) return null;
  const address = focused?.shown ?? focused?.terminal;
  if (!address) return null;
  const path = (terminals ?? []).find((t) => t?.address === address)?.labels?.[PASTE_LABEL];
  if (typeof path !== "string" || path === last || !ANSWER_PATH.test(path)) return null;
  const slash = address.lastIndexOf("/");
  return { path, machine: slash > 0 ? address.slice(0, slash) : null };
}

/**
 * Sends the selection (else the clipboard) of this computer to the waiting program. Piped, so the
 * text shows up in no process list; the last line tells the reader that all of it has arrived.
 */
export function answerCommand({ path, machine }) {
  // The short name `hc` is missing where another program already has it.
  const script = `core=$(command -v herdr-core || command -v hc) || exit 127
  { env -u HC_TERMINAL_ID wl-paste --primary --no-newline --type text 2>/dev/null ||
  env -u HC_TERMINAL_ID wl-paste --no-newline --type text 2>/dev/null; printf '\\nend'; } |
  if [ -n "$2" ]; then "$core" file write --on "$2" "$1"; else "$core" file write "$1"; fi`;
  return { command: "sh", args: ["-c", script, "sh", path, machine ?? ""] };
}

/** Menu entries for a right-clicked terminal; `null` is a separator. */
export function menuItems({ target, terminals, panes }) {
  const all = terminals ?? [];
  const term = all.find((t) => t?.address === target?.terminal);
  const parent = term?.parent ? all.find((t) => t.address === term.parent) : null;
  const terminal = term?.address;
  const pane = target?.pane;
  // A terminal shown outside a tab has no pane to split, zoom or close.
  const inTab = (panes ?? []).some((p) => p.pane === pane);
  const toProgram = term?.labels?.["herdr.right-click"] === "program";
  const groups = [
    term
      ? [
          { label: "Copy", icon: "copy", command: "terminal.copy", focus: terminal },
          { label: "Paste", icon: "clipboard-paste", command: "terminal.paste", focus: terminal },
          { label: "Select all", icon: "text-select", command: "terminal.select_all", args: { terminal } },
          { label: "Find…", icon: "search", command: "terminal.search", focus: terminal },
        ]
      : [],
    inTab
      ? [
          { label: "Split right", icon: "panel-right", command: "pane.split", args: { direction: "right", pane } },
          { label: "Split down", icon: "panel-bottom", command: "pane.split", args: { direction: "down", pane } },
          { label: "Zoom", icon: "square", command: "pane.zoom", args: { pane } },
          { label: "Rename", icon: "square-pen", command: "pane.rename", args: { pane } },
        ]
      : [],
    term
      ? [
          {
            label: toProgram ? "Use Herdr right-click menu" : "Send right-clicks to program",
            icon: "terminal",
            command: "terminal.right_click",
            args: { terminal, to: toProgram ? "menu" : "program" },
          },
          ...(parent
            ? [{ label: `Send back to ${parent.name || parent.address}`, icon: "layers", command: "terminal.park", args: { terminal } }]
            : []),
        ]
      : [],
    inTab ? [{ label: "Close pane", icon: "x", command: "pane.close", args: { pane } }] : [],
  ].filter((group) => group.length > 0);
  return groups.flatMap((group, i) => (i > 0 ? [null, ...group] : group));
}

/** Next selectable row from `at`, skipping separators and wrapping around. */
export function step(items, at, by) {
  const n = items.length;
  for (let k = 1; k <= n; k++) {
    const next = (((at + by * k) % n) + n) % n;
    if (items[next]) return next;
  }
  return at;
}

/** "ctrl-shift-c" → "Ctrl Shift C"; the first binding of a command, "" without one. */
export function keyHint(bindings, item) {
  const values = Object.values(item?.args ?? {});
  const names = [item?.command, ...values.map((v) => `${item?.command}:${v}`)];
  const keys = (bindings ?? []).find((b) => names.includes(b?.action))?.keys;
  if (!keys) return "";
  return keys
    .split(" ")[0]
    .split("-")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}
