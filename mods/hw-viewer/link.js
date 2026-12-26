// Link handler entry point for hw-viewer (registered via layout root link_handlers).
import { checking, openOverlay, run, setShared, shared } from "herdr";
import {
  VIEWER_LINK_MODE_KEY,
  VIEWER_OPEN_KEY,
  parseLinkMode,
  resolveLinkAction,
} from "./model.js";

export async function handleLink(click) {
  if (checking()) return "pass";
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
