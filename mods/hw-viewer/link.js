// Link handler entry point for hw-viewer (registered via layout root link_handlers).
import { checking, exec, notify, openOverlay, run, setShared, shared } from "herdr";
import {
  VIEWER_LINK_MODE_KEY,
  VIEWER_OPEN_KEY,
  buildRemoteFileProbe,
  isUnresolvedRemoteFile,
  parseLinkMode,
  remoteFileCandidates,
  resolveLinkAction,
  resolveRemoteFileClick,
} from "./model.js";

async function resolveRemoteFile(click) {
  const machine = click.source.machine;
  const candidates = remoteFileCandidates(click);
  if (candidates.length === 0) return null;
  const probe = buildRemoteFileProbe(candidates);
  try {
    const res = await exec(probe.command, probe.args, { on: machine, timeout: 10000 });
    const resolved = res.code === 0 ? resolveRemoteFileClick(click, candidates, res.stdout) : null;
    if (!resolved) {
      notify({ title: `No file found on ${machine}`, body: click.link.raw, level: "warning" });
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
