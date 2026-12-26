// Fork-Erkennung für die Space-Karten: lokal über das Git-Remote `upstream`, ohne Netzabfrage.
import { canonicalRepoKey } from "./discovery.js";
import { normalizeGitRemoteUrl } from "./unified.js";

export const FORK_TTL_MS = 10 * 60 * 1000;

export function forkCacheKey(machine, cwd) {
  return canonicalRepoKey(machine, cwd);
}

export function buildForkLookupCommand(cwd) {
  return { command: "git", args: ["-C", cwd, "remote", "-v"] };
}

/** Liefert `owner/repo` des Originals, wenn `upstream` auf ein anderes Repo zeigt als `origin`. */
export function parseForkParent(remotesOutput) {
  const urls = new Map();
  for (const line of String(remotesOutput ?? "").split("\n")) {
    const [name, url, kind] = line.trim().split(/\s+/);
    if (kind === "(fetch)") urls.set(name, normalizeGitRemoteUrl(url));
  }
  const upstream = urls.get("upstream");
  if (!upstream || upstream === urls.get("origin")) return null;
  return upstream.split("/").slice(1).join("/") || null;
}
