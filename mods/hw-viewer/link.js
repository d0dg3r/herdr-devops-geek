// Link handler entry point for hw-viewer (registered via layout root link_handlers).
import { checking, exec, notify, openOverlay, run, setShared, shared, terminalRows } from "herdr";
import {
  VIEWER_LINK_MODE_KEY,
  VIEWER_OPEN_KEY,
  buildRemoteFileProbe,
  isUnresolvedRemoteFile,
  parseLinkMode,
  remoteFileCandidates,
  resolveLinkAction,
  resolveRemoteFileClick,
  terminalLinesFromRows,
} from "./model.js";

const TERMINAL_READ_ROWS = 400;

function readAttachedTerminalText(terminal) {
  if (!terminal) return "";
  try {
    const head = terminalRows(terminal, 0, 1);
    if (!head || !Number.isInteger(head.total) || head.total <= 0) return "";
    const from = Math.max(0, head.total - TERMINAL_READ_ROWS);
    const rows = [];
    for (let at = from; at < head.total; at += 128) {
      const chunk = terminalRows(terminal, at, Math.min(128, head.total - at));
      if (!chunk) break;
      rows.push(...(chunk.rows ?? []));
    }
    return terminalLinesFromRows(rows).join("\n");
  } catch {
    return "";
  }
}

async function readClickedTerminalText(terminal) {
  const attached = readAttachedTerminalText(terminal);
  if (attached) return attached;
  if (!terminal) return "";
  try {
    const res = await exec("hc", ["read", terminal, "--lines", String(TERMINAL_READ_ROWS)], { timeout: 8000 });
    return res.code === 0 ? String(res.stdout ?? "") : "";
  } catch {
    return "";
  }
}

async function resolveRemoteFile(click) {
  const machine = click.source.machine;
  const terminalText = await readClickedTerminalText(click.source?.terminal);
  const candidates = remoteFileCandidates(click, terminalText);
  if (candidates.length === 0) return null;
  const probe = buildRemoteFileProbe(candidates, click.source?.cwd ?? "", terminalText);
  try {
    const res = await exec(probe.command, probe.args, { on: machine, timeout: 10000 });
    const resolved = res.code === 0 ? resolveRemoteFileClick(click, candidates, res.stdout) : null;
    if (!resolved) {
      notify({
        title: `No file found on ${machine}`,
        body: candidates[0]?.path ?? click.link.raw,
        level: "warning",
      });
    }
    return resolved;
  } catch (err) {
    notify({ title: `Could not reach ${machine}`, body: String(err?.message || err), level: "error" });
    return null;
  }
}

export async function handleLink(click) {
  if (checking()) return "pass";
  if (isUnresolvedRemoteFile(click)) {
    // Remote-Dateien haben keinen nativen Opener, daher selbst auflösen.
    click = await resolveRemoteFile(click);
    if (!click) return "pass";
  }
  const mode = parseLinkMode(shared(VIEWER_LINK_MODE_KEY));
  const decision = resolveLinkAction(click, mode);
  if (decision.action === "pass") return "pass";

  if (decision.action === "ask") {
    openOverlay({
      mod: "hw-viewer",
      kind: "popup",
      at: "pointer",
      width: 270,
      height: 224,
      props: {
        menu: "link-chooser",
        url: decision.url,
      },
    });
    return "handled";
  }

  setShared(VIEWER_OPEN_KEY, {
    ...decision.req,
    nonce: Date.now(),
  });
  run("layout.select", { stack: "panel-body", child: "viewer" });
  run("layout.show", { id: "panel" });
  return "handled";
}
