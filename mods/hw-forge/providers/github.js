// Pure GitHub adapter (via `gh` CLI) for hw-forge (no gpui-* or herdr imports).

export const GITHUB_CAPABILITIES = {
  graphql: true,
  etag: true,
  ciRollup: true,
  notifications: true,
  markRead: true,
};

export function buildGitHubRepoPrsCommand({ host, owner, repo, limit = 30 }) {
  const args = [
    "pr",
    "list",
    "--repo",
    `${owner}/${repo}`,
    "--state",
    "open",
    "--limit",
    String(limit),
    "--json",
    "number,title,url,state,isDraft,author,updatedAt,headRefName,reviewDecision,statusCheckRollup,body",
  ];
  if (host && host !== "github.com") {
    args.push("--hostname", host);
  }
  return { command: "gh", args };
}

export function buildGitHubRepoIssuesCommand({ host, owner, repo, limit = 30 }) {
  const args = [
    "issue",
    "list",
    "--repo",
    `${owner}/${repo}`,
    "--state",
    "open",
    "--limit",
    String(limit),
    "--json",
    "number,title,url,state,author,updatedAt,labels,body",
  ];
  if (host && host !== "github.com") {
    args.push("--hostname", host);
  }
  return { command: "gh", args };
}

export function buildGitHubNotificationsCommand({ host, since = null } = {}) {
  const args = ["api", "--method", "GET"];
  if (host && host !== "github.com") args.push("--hostname", host);
  const endpoint = since ? `/notifications?since=${encodeURIComponent(since)}` : "/notifications";
  args.push(endpoint);
  return { command: "gh", args };
}

export function buildGitHubMarkReadCommand({ host, threadId } = {}) {
  const args = ["api", "--method", threadId ? "PATCH" : "PUT"];
  if (host && host !== "github.com") args.push("--hostname", host);
  args.push(threadId ? `/notifications/threads/${encodeURIComponent(threadId)}` : "/notifications");
  return { command: "gh", args };
}

export function buildGitHubMyItemsCommand({ host, kind = "pr", limit = 25 } = {}) {
  const args = [
    "search",
    kind === "pr" ? "prs" : "issues",
    "--state",
    "open",
    "--involves",
    "@me",
    "--limit",
    String(limit),
    "--json",
    "number,title,url,state,repository,updatedAt,author",
  ];
  if (host && host !== "github.com") args.push("--hostname", host);
  return { command: "gh", args };
}

function summarizeCi(rollup) {
  if (!Array.isArray(rollup) || rollup.length === 0) return null;
  let failed = false;
  let pending = false;
  for (const item of rollup) {
    const conclusion = String(item?.conclusion ?? item?.state ?? "").toUpperCase();
    if (conclusion === "FAILURE" || conclusion === "ERROR" || conclusion === "TIMED_OUT") {
      failed = true;
    } else if (conclusion === "PENDING" || conclusion === "IN_PROGRESS" || conclusion === "QUEUED") {
      pending = true;
    }
  }
  return failed ? "failure" : pending ? "pending" : "success";
}

export function normalizeGitHubPrs(json, { forgeId, fullName }) {
  const rows = Array.isArray(json) ? json : [];
  return rows.map((row) => ({
    id: `${forgeId}:${fullName}#${row.number}`,
    forgeId,
    provider: "github",
    kind: "pr",
    repo: fullName,
    number: row.number,
    title: row.title ?? "",
    url: row.url ?? "",
    state: row.isDraft ? "draft" : String(row.state ?? "open").toLowerCase(),
    author: row.author?.login ?? null,
    authorAssociation: row.author?.association ?? row.authorAssociation ?? "NONE",
    branch: row.headRefName ?? null,
    reviewDecision: row.reviewDecision ?? null,
    ciStatus: summarizeCi(row.statusCheckRollup),
    updatedAt: row.updatedAt ?? null,
    body: row.body ?? "",
  }));
}

export function normalizeGitHubIssues(json, { forgeId, fullName }) {
  const rows = Array.isArray(json) ? json : [];
  return rows.map((row) => ({
    id: `${forgeId}:${fullName}#${row.number}`,
    forgeId,
    provider: "github",
    kind: "issue",
    repo: fullName,
    number: row.number,
    title: row.title ?? "",
    url: row.url ?? "",
    state: String(row.state ?? "open").toLowerCase(),
    author: row.author?.login ?? null,
    authorAssociation: row.author?.association ?? row.authorAssociation ?? "NONE",
    labels: Array.isArray(row.labels) ? row.labels.map((l) => l?.name).filter(Boolean) : [],
    updatedAt: row.updatedAt ?? null,
    body: row.body ?? "",
  }));
}

export function buildGitHubRepoInfoCommand({ host, owner, repo }) {
  const args = ["api", "--method", "GET"];
  if (host && host !== "github.com") args.push("--hostname", host);
  args.push(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  return { command: "gh", args };
}

export function extractGitHubUpstreamUrl(repoJson) {
  if (!repoJson || typeof repoJson !== "object") return null;
  if (repoJson.fork && typeof repoJson.parent?.html_url === "string" && repoJson.parent.html_url.trim()) {
    return repoJson.parent.html_url.trim();
  }
  return null;
}

export function normalizeGitHubNotifications(json, { forgeId }) {
  const rows = Array.isArray(json) ? json : [];
  return rows.map((row) => ({
    id: `${forgeId}:n:${row.id}`,
    threadId: String(row.id),
    forgeId,
    provider: "github",
    repo: row.repository?.full_name ?? "",
    kind: String(row.subject?.type ?? "").toLowerCase().includes("pull") ? "pr" : "issue",
    title: row.subject?.title ?? "",
    reason: row.reason ?? "",
    unread: Boolean(row.unread),
    url: row.subject?.url
      ? String(row.subject.url)
          .replace("https://api.github.com/repos/", "https://github.com/")
          .replace("/pulls/", "/pull/")
      : row.repository?.html_url ?? "",
    updatedAt: row.updated_at ?? null,
  }));
}
