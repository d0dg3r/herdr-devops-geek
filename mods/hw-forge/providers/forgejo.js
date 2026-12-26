// Pure Forgejo REST v1 adapter for hw-forge (no gpui-* or herdr imports).

export const FORGEJO_CAPABILITIES = {
  graphql: false,
  etag: false,
  ciRollup: false,
  notifications: true,
  markRead: true,
};

export const DEFAULT_FORGEJO_LIMIT = 30;

function encodeRepoPath(owner, repo) {
  return `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function clampLimit(limit, serverMax = 50) {
  const max = Number.isFinite(serverMax) && serverMax > 0 ? serverMax : 50;
  return Math.max(1, Math.min(max, Math.floor(Number(limit) || DEFAULT_FORGEJO_LIMIT)));
}

export function buildForgejoRepoPrsUrl({ apiBase, owner, repo, page = 1, limit = 30, serverMax = 50 }) {
  const cap = clampLimit(limit, serverMax);
  return `${apiBase}/repos/${encodeRepoPath(owner, repo)}/pulls?state=open&page=${page}&limit=${cap}`;
}

export function buildForgejoRepoIssuesUrl({ apiBase, owner, repo, page = 1, limit = 30, serverMax = 50 }) {
  const cap = clampLimit(limit, serverMax);
  return `${apiBase}/repos/${encodeRepoPath(owner, repo)}/issues?state=open&type=issues&page=${page}&limit=${cap}`;
}

export function buildForgejoMyItemsUrl({ apiBase, kind = "pr", page = 1, limit = 30, serverMax = 50 }) {
  const cap = clampLimit(limit, serverMax);
  const typeParam = kind === "pr" ? "pulls" : "issues";
  return `${apiBase}/repos/issues/search?state=open&type=${typeParam}&assigned=true&page=${page}&limit=${cap}`;
}

export function buildForgejoNotificationsUrl({ apiBase, since = null, limit = 30, serverMax = 50 }) {
  const cap = clampLimit(limit, serverMax);
  const base = `${apiBase}/notifications?status-types=unread&limit=${cap}`;
  return since ? `${base}&since=${encodeURIComponent(since)}` : base;
}

export function buildForgejoMarkReadUrl({ apiBase, threadId = null }) {
  return threadId
    ? `${apiBase}/notifications/threads/${encodeURIComponent(threadId)}`
    : `${apiBase}/notifications`;
}

export function buildForgejoRepoInfoUrl({ apiBase, owner, repo }) {
  return `${apiBase}/repos/${encodeRepoPath(owner, repo)}`;
}

export function extractForgejoUpstreamUrl(repoJson) {
  if (!repoJson || typeof repoJson !== "object") return null;
  const candidate =
    repoJson.parent?.html_url ||
    repoJson.parent?.clone_url ||
    repoJson.original_url ||
    "";
  const trimmed = String(candidate).trim();
  if (!trimmed) return null;
  if (/^(?:https?:\/\/|ssh:\/\/|git@)/i.test(trimmed)) return trimmed;
  return null;
}

export function buildForgejoCommitStatusUrl({ apiBase, owner, repo, ref }) {
  return `${apiBase}/repos/${encodeRepoPath(owner, repo)}/commits/${encodeURIComponent(ref)}/status`;
}

/**
 * Builds secret-free shell command to fetch a token from OS keyring (`secret-tool`)
 * or environment variable reference (`env:VAR_NAME`), never placing tokens in argv.
 */
export function buildAuthLookupSpec(forge) {
  if (!forge) return null;
  if (typeof forge.authMode === "string" && forge.authMode.startsWith("env:")) {
    const varName = forge.authMode.slice(4).trim();
    if (!/^[A-Z_][A-Z0-9_]*$/i.test(varName)) return null;
    return { kind: "env", varName };
  }
  if (forge.authMode === "keyring" && forge.keyringService) {
    const args = ["lookup", "service", forge.keyringService];
    if (forge.keyringAccount) args.push("account", forge.keyringAccount);
    return { kind: "secret-tool", command: "secret-tool", args };
  }
  return null;
}

/**
 * Builds a curl config string fed via stdin (`curl -K -`) so Authorization headers
 * never appear in process `argv` (`ps`).
 */
export function buildCurlStdinConfig({ url, method = "GET", token = null }) {
  const lines = [
    `url = "${String(url).replace(/"/g, '\\"')}"`,
    `request = "${method}"`,
    'header = "Accept: application/json"',
    "silent",
    "show-error",
  ];
  if (token) {
    lines.push(`header = "Authorization: token ${String(token).replace(/"/g, "")}"`);
  }
  return `${lines.join("\n")}\n`;
}

export function normalizeForgejoPrs(json, { forgeId, fullName }) {
  const rows = Array.isArray(json) ? json : [];
  return rows.map((row) => ({
    id: `${forgeId}:${fullName}#${row.number}`,
    forgeId,
    provider: "forgejo",
    kind: "pr",
    repo: fullName,
    number: row.number,
    title: row.title ?? "",
    url: row.html_url ?? "",
    state: row.draft ? "draft" : String(row.state ?? "open").toLowerCase(),
    author: row.user?.login ?? null,
    authorAssociation: "NONE", // conservative hygiene until repo membership verified
    branch: row.head?.ref ?? null,
    headSha: row.head?.sha ?? null,
    reviewDecision: null, // lazy-fetched to avoid N+1
    ciStatus: null, // lazy-fetched via commits/{ref}/status
    updatedAt: row.updated_at ?? null,
    body: row.body ?? "",
  }));
}

export function normalizeForgejoIssues(json, { forgeId, fullName }) {
  const rows = Array.isArray(json) ? json : [];
  return rows.map((row) => ({
    id: `${forgeId}:${fullName}#${row.number}`,
    forgeId,
    provider: "forgejo",
    kind: "issue",
    repo: row.repository?.full_name ?? fullName,
    number: row.number,
    title: row.title ?? "",
    url: row.html_url ?? "",
    state: String(row.state ?? "open").toLowerCase(),
    author: row.user?.login ?? null,
    authorAssociation: "NONE",
    labels: Array.isArray(row.labels) ? row.labels.map((l) => l?.name).filter(Boolean) : [],
    updatedAt: row.updated_at ?? null,
    body: row.body ?? "",
  }));
}

export function normalizeForgejoNotifications(json, { forgeId }) {
  const rows = Array.isArray(json) ? json : [];
  return rows.map((row) => ({
    id: `${forgeId}:n:${row.id}`,
    threadId: String(row.id),
    forgeId,
    provider: "forgejo",
    repo: row.repository?.full_name ?? "",
    kind: String(row.subject?.type ?? "").toLowerCase().includes("pull") ? "pr" : "issue",
    title: row.subject?.title ?? "",
    reason: row.subject?.state ?? "",
    unread: Boolean(row.unread),
    url: row.subject?.html_url ?? row.repository?.html_url ?? "",
    updatedAt: row.updated_at ?? null,
  }));
}
