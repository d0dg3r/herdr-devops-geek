import { View, div, svg } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  agents,
  checking,
  exec,
  focused,
  nextCommand,
  panes,
  props,
  run,
  setShared,
  shared,
  spaces,
  theme,
  window,
} from "herdr";
import {
  FORGES_KEY,
  FORGE_CACHE_KEY,
  FORGE_MODE_KEY,
  FORGE_OPEN_KEY,
  FORGE_REPO_UNREAD_KEY,
  FORGE_RETRY_MS,
  FORGE_SUMMARY_KEY,
  FORGE_UNREAD_KEY,
  FORGE_VIEWER_OPEN_KEY,
  NOTIFICATION_POLL_MS,
  REPO_FRESH_MS,
  REPO_INFO_TTL_MS,
  REPO_ITEM_LIMIT,
  REPO_POLL_MS,
  SUMMARY_FRESH_MS,
  appendUpstreamTarget,
  buildSpaceForgeSummary,
  checkCacheSizeWithinLimit,
  countUnreadByRepo,
  filterNotificationsForTargets,
  forgeCacheKey,
  formatItemForAgent,
  formatReferenceText,
  isCacheFresh,
  mergeForkItems,
  mergeSpaceSummaries,
  parseForgesConfig,
  parseGitRemoteParts,
  parseGitRemotesOutput,
  notificationsCapped,
  previousNotifications,
  resolveGitRepoTargets,
  selectActiveRemote,
  upsertForgeConfig,
} from "./model.js";
import {
  buildAuthLookupSpec,
  buildCurlStdinConfig,
  buildForgejoMarkReadUrl,
  buildForgejoMyItemsUrl,
  buildForgejoNotificationsUrl,
  buildForgejoRepoInfoUrl,
  buildForgejoRepoIssuesUrl,
  buildForgejoRepoPrsUrl,
  extractForgejoUpstreamUrl,
  normalizeForgejoIssues,
  normalizeForgejoNotifications,
  normalizeForgejoPrs,
} from "./providers/forgejo.js";
import {
  buildGitHubMarkReadCommand,
  buildGitHubMyItemsCommand,
  buildGitHubNotificationsCommand,
  buildGitHubRepoInfoCommand,
  buildGitHubRepoIssuesCommand,
  buildGitHubRepoPrsCommand,
  extractGitHubUpstreamUrl,
  normalizeGitHubIssues,
  normalizeGitHubNotifications,
  normalizeGitHubPrs,
} from "./providers/github.js";
import { ICON, RADIUS, ROW, SPACE, text } from "./style.js";

const TARGET_CACHE_TTL_MS = 10 * 60 * 1000;
const TARGET_CACHE_MAX = 64;

function readCache() {
  try {
    const raw = localStorage.getItem(FORGE_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(cache) {
  if (checking()) return;
  if (!checkCacheSizeWithinLimit(cache)) return;
  try {
    localStorage.setItem(FORGE_CACHE_KEY, JSON.stringify(cache));
  } catch {}
}

/** Render asks for refreshes too, and starting a process inside it costs most of Herdr's ~50 ms limit. */
function spawnAfterRender(cx, job) {
  cx.timer.after(0, (timerCx) => timerCx.spawn(job));
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function resolveActiveContext(preferredSpaceId = null, preferredCwd = null) {
  const spaceList = spaces();
  const paneList = panes();
  const f = focused();
  const preferredSpace = preferredSpaceId
    ? spaceList.find((s) => s?.id === preferredSpaceId) ?? null
    : null;
  const activeSpace =
    preferredSpace ??
    (f?.space ? spaceList.find((s) => s?.id === f.space) : null) ??
    spaceList.find((s) => s?.active) ??
    null;
  const focusedPane =
    !preferredSpace && f?.pane
      ? paneList.find((p) => p?.pane === f.pane) ?? null
      : !preferredSpace
        ? paneList.find((p) => p?.focused) ?? null
        : null;
  const cwd = preferredCwd || focusedPane?.cwd || (!preferredSpace ? f?.cwd : null) || activeSpace?.folder || null;
  const machine =
    typeof activeSpace?.machine === "string" && activeSpace.machine.length > 0
      ? activeSpace.machine
      : null;
  return { cwd, machine };
}

export default class HwForge extends View {
  init(_props, cx) {
    const opts = props() ?? {};
    this.alive = true;
    this.headless = Boolean(opts.headless);
    this.mode = shared(FORGE_MODE_KEY) === "inbox" ? "inbox" : "repo"; // "repo" | "inbox"
    this.repoTab = "prs"; // "prs" | "issues"
    this.inboxTab = "notifications"; // "notifications" | "prs" | "issues"
    this.providerFilter = "all";
    this.remotes = [];
    this.selectedRemote = "origin";
    this.items = [];
    this.forkItems = [];
    this.upstreamItems = [];
    this.repoTargets = [];
    this.forkScope = "all"; // "all" | "fork" | "upstream"
    this.notifications = [];
    this.markingAllRead = false;
    this.error = null;
    this.loading = false;
    this.copiedId = null;
    this.lastRepoKey = null;
    this.lastCtxKey = null;
    this.repoGen = 0;
    this.targetCache = new Map();
    this.activeRepoFullName = null;
    this.activeRepoName = null;
    this.activeSpaceId = null;
    this.lastOpenNonce = null;
    this.summaryPolling = false;
    this.forgeRetryAt = new Map();
    this.unmatchedHost = null;
    this.showAddForge = false;
    this.addProvider = "forgejo";
    this.addAuthMode = "keyring";
    this.forgeHostInput = InputState.new({ value: "", placeholder: "git.example.com" });
    this.forgeKeyringServiceInput = InputState.new({ value: "herdr-forgejo", placeholder: "herdr-forgejo" });
    this.forgeKeyringAccountInput = InputState.new({ value: "", placeholder: "username" });
    this.forgeEnvVarInput = InputState.new({ value: "FORGEJO_TOKEN", placeholder: "FORGEJO_TOKEN" });
    this.cache = readCache();
    this.scroll = ScrollHandle.new();

    if (checking()) return;
    if (this.headless) {
      this.listenCommands(cx);
      cx.timer.after(0, (timerCx) => this.pollAllActiveSummary(timerCx));
      cx.timer.every(NOTIFICATION_POLL_MS, (timerCx) => {
        if (!this.alive || checking() || window()?.visible === false) return;
        this.pollAllActiveSummary(timerCx);
      });
    } else {
      this.refreshRepo(cx);
      cx.timer.every(REPO_POLL_MS, (timerCx) => {
        if (!this.alive || checking() || window()?.visible === false) return;
        if (this.mode === "repo") this.refreshRepo(timerCx, { force: true });
      });
    }
  }

  close() {
    this.alive = false;
  }

  listenCommands(cx) {
    cx.spawn(async (innerCx) => {
      for (;;) {
        let cmd;
        try {
          cmd = await nextCommand();
        } catch {
          return;
        }
        if (!this.alive) return;
        if (cmd === "open-inbox") {
          setShared(FORGE_MODE_KEY, "inbox");
          run("layout.select", { stack: "panel-body", child: "forge" });
          run("layout.show", { id: "panel" });
          innerCx.notify();
        }
      }
    });
  }

  async resolveForgeToken(forge, machine) {
    const spec = buildAuthLookupSpec(forge);
    if (!spec) return null;
    if (spec.kind === "env") {
      const res = await exec("sh", ["-c", `printf "%s" "\${${spec.varName}:-}"`], {
        on: machine ?? undefined,
        timeout: 5000,
      }).catch(() => null);
      const val = res?.code === 0 ? String(res.stdout ?? "").trim() : "";
      return val || null;
    }
    if (spec.kind === "secret-tool") {
      const res = await exec(spec.command, spec.args, {
        on: machine ?? undefined,
        timeout: 5000,
      }).catch(() => null);
      const val = res?.code === 0 ? String(res.stdout ?? "").trim() : "";
      return val || null;
    }
    return null;
  }

  async forgejoRequest({ forge, url, method = "GET", machine = null }) {
    const token = await this.resolveForgeToken(forge, machine);
    const stdinCfg = buildCurlStdinConfig({ url, method, token });
    const res = await exec(
      "sh",
      ["-c", `curl -K - <<'__HW_CURL__'\n${stdinCfg}__HW_CURL__`],
      { on: machine ?? undefined, timeout: 15000 },
    );
    if (res.code !== 0) throw new Error("Forgejo request failed.");
    const text = String(res.stdout ?? "").trim();
    return text ? JSON.parse(text) : null;
  }

  getSharedNotifications() {
    if (this.notifications.length > 0) return this.notifications;
    const summary = shared(FORGE_SUMMARY_KEY);
    return Array.isArray(summary?.notifications) ? summary.notifications : [];
  }

  async fetchAllNotifications() {
    const forges = parseForgesConfig(shared(FORGES_KEY));
    if (forges.length === 0) {
      forges.push({
        id: "github:github.com",
        provider: "github",
        host: "github.com",
        apiBase: "https://api.github.com",
        authMode: "gh",
      });
    }
    const collected = [];
    const last = shared(FORGE_SUMMARY_KEY);
    for (const forge of forges) {
      if (this.headless && Date.now() < (this.forgeRetryAt.get(forge.id) ?? 0)) {
        collected.push(...previousNotifications(last, forge.id));
        continue;
      }
      try {
        if (forge.provider === "github") {
          const cmd = buildGitHubNotificationsCommand({ host: forge.host });
          const res = await exec(cmd.command, cmd.args, { timeout: 15000 });
          if (res.code !== 0) throw new Error("GitHub request failed.");
          collected.push(...normalizeGitHubNotifications(JSON.parse(res.stdout || "[]"), { forgeId: forge.id }));
        } else if (forge.provider === "forgejo") {
          const url = buildForgejoNotificationsUrl({ apiBase: forge.apiBase });
          const json = await this.forgejoRequest({ forge, url });
          collected.push(...normalizeForgejoNotifications(json, { forgeId: forge.id }));
        }
        this.forgeRetryAt.delete(forge.id);
      } catch {
        // Ein stiller Forge stört die anderen nicht und setzt den Zähler nicht auf 0.
        this.forgeRetryAt.set(forge.id, Date.now() + FORGE_RETRY_MS);
        collected.push(...previousNotifications(last, forge.id));
      }
    }
    return collected;
  }

  async fetchRepoUpstreamUrl(target, machine = null) {
    const infoKey = forgeCacheKey({
      machine,
      forgeId: target.forge.id,
      fullName: target.fullName,
      scope: "repo-info",
    });
    if (isCacheFresh(this.cache[infoKey], REPO_INFO_TTL_MS)) {
      return this.cache[infoKey].upstreamUrl ?? null;
    }
    let upstreamUrl = null;
    try {
      if (target.forge.provider === "github") {
        const cmd = buildGitHubRepoInfoCommand({
          host: target.forge.host,
          owner: target.owner,
          repo: target.repo,
        });
        const res = await exec(cmd.command, cmd.args, { on: machine ?? undefined, timeout: 10000 });
        if (res.code === 0 && res.stdout) {
          upstreamUrl = extractGitHubUpstreamUrl(JSON.parse(res.stdout));
        }
      } else if (target.forge.provider === "forgejo") {
        const url = buildForgejoRepoInfoUrl({
          apiBase: target.forge.apiBase,
          owner: target.owner,
          repo: target.repo,
        });
        const json = await this.forgejoRequest({ forge: target.forge, url, machine });
        upstreamUrl = extractForgejoUpstreamUrl(json);
      }
      this.cache[infoKey] = { at: Date.now(), error: false, upstreamUrl };
      writeCache(this.cache);
    } catch {
      this.cache[infoKey] = { at: Date.now(), error: true, upstreamUrl: null };
    }
    return upstreamUrl;
  }

  contextKey(ctx) {
    if (!ctx?.cwd) return null;
    return `${ctx.machine ?? "local"}::${String(ctx.cwd).replace(/\/+$/, "")}`;
  }

  async resolveTargetsForContext(ctx, { force = false } = {}) {
    const key = this.contextKey(ctx);
    const hit = key ? this.targetCache.get(key) : null;
    if (!force && hit && Date.now() - hit.at < TARGET_CACHE_TTL_MS) {
      return {
        targets: hit.targets,
        remotes: hit.remotes,
        unmatchedHost: hit.unmatchedHost,
      };
    }
    const remRes = await exec("git", ["-C", ctx.cwd, "remote", "-v"], {
      on: ctx.machine ?? undefined,
      timeout: 8000,
    });
    const remotes = remRes.code === 0 ? parseGitRemotesOutput(remRes.stdout) : [];
    const forgesConfig = shared(FORGES_KEY);
    let targets = resolveGitRepoTargets(remotes, forgesConfig);
    let unmatchedHost = null;

    if (targets.length === 0) {
      const activeRemote = selectActiveRemote(remotes, this.selectedRemote);
      if (activeRemote) {
        unmatchedHost = parseGitRemoteParts(activeRemote.url)?.host ?? null;
      }
    } else if (targets.length === 1) {
      const upstreamUrl = await this.fetchRepoUpstreamUrl(targets[0], ctx.machine);
      if (upstreamUrl) {
        targets = appendUpstreamTarget(targets, upstreamUrl, forgesConfig);
      }
    }
    if (key) {
      if (this.targetCache.size >= TARGET_CACHE_MAX) {
        const oldestKey = this.targetCache.keys().next().value;
        if (oldestKey !== undefined) this.targetCache.delete(oldestKey);
      }
      this.targetCache.set(key, { at: Date.now(), targets, remotes, unmatchedHost });
    }
    return { targets, remotes, unmatchedHost };
  }

  hydrateRepoFromCache(ctx, spaceId) {
    const key = this.contextKey(ctx);
    const hit = key ? this.targetCache.get(key) : null;
    if (!hit) {
      // Seed targets from headless summary so repo-scoped notifications switch immediately.
      const summaryTargets = spaceId ? shared(FORGE_SUMMARY_KEY)?.bySpace?.[spaceId]?.targets : null;
      if (Array.isArray(summaryTargets) && summaryTargets.length > 0) {
        const forges = parseForgesConfig(shared(FORGES_KEY));
        this.repoTargets = summaryTargets.map((tgt) => {
          const forge =
            forges.find((f) => f.id === tgt.forgeId) ??
            { id: tgt.forgeId, provider: tgt.provider, host: tgt.provider === "github" ? "github.com" : "" };
          const parts = String(tgt.fullName ?? "").split("/");
          return {
            role: tgt.role || "origin",
            fullName: tgt.fullName || "",
            owner: parts[0] || "",
            repo: parts[1] || parts[0] || "",
            forge,
          };
        });
        const primary = this.repoTargets.find((t) => t.role !== "upstream") ?? this.repoTargets[0];
        this.activeRepoFullName = primary.fullName || null;
        this.activeRepoName = primary.repo || this.activeRepoName;
      } else {
        this.repoTargets = [];
        this.activeRepoFullName = null;
      }
      this.forkItems = [];
      this.upstreamItems = [];
      this.unmatchedHost = null;
      this.error = null;
      return { hydrated: false, allFresh: false };
    }

    this.remotes = hit.remotes;
    this.repoTargets = hit.targets;
    this.unmatchedHost = hit.unmatchedHost;
    this.error = null;
    if (hit.targets.length === 0) {
      this.activeRepoFullName = null;
      this.forkItems = [];
      this.upstreamItems = [];
      if (hit.unmatchedHost) {
        this.error = "No Forge provider configured for this remote.";
      }
      return { hydrated: true, allFresh: Date.now() - hit.at < TARGET_CACHE_TTL_MS };
    }

    const primaryTarget = hit.targets.find((t) => t.role !== "upstream") ?? hit.targets[0];
    const upstreamTarget = hit.targets.find((t) => t.role === "upstream") ?? null;
    this.activeRepoFullName = primaryTarget.fullName;
    this.activeRepoName = primaryTarget.repo;
    this.lastRepoKey = forgeCacheKey({
      machine: ctx.machine,
      forgeId: primaryTarget.forge.id,
      fullName: primaryTarget.fullName,
      scope: this.repoTab,
    });

    if (this.repoTab === "notifications") {
      return { hydrated: true, allFresh: Date.now() - hit.at < TARGET_CACHE_TTL_MS };
    }

    const scope = this.repoTab === "issues" ? "issues" : "prs";
    const forkKey = forgeCacheKey({
      machine: ctx.machine,
      forgeId: primaryTarget.forge.id,
      fullName: primaryTarget.fullName,
      scope,
    });
    const forkCacheEntry = this.cache[forkKey];
    const upCacheEntry = upstreamTarget
      ? this.cache[
          forgeCacheKey({
            machine: ctx.machine,
            forgeId: upstreamTarget.forge.id,
            fullName: upstreamTarget.fullName,
            scope,
          })
        ]
      : null;

    this.forkItems = Array.isArray(forkCacheEntry?.items) ? forkCacheEntry.items : [];
    this.upstreamItems = Array.isArray(upCacheEntry?.items) ? upCacheEntry.items : [];

    const hasAnyCache = Boolean(forkCacheEntry) && (!upstreamTarget || Boolean(upCacheEntry));
    const allFresh =
      Date.now() - hit.at < TARGET_CACHE_TTL_MS &&
      isCacheFresh(forkCacheEntry, REPO_FRESH_MS) &&
      (!upstreamTarget || isCacheFresh(upCacheEntry, REPO_FRESH_MS));
    return { hydrated: hasAnyCache, allFresh };
  }

  async fetchTargetItems(target, tabKind, machine, { force = false, maxAge = REPO_FRESH_MS } = {}) {
    const scope = tabKind === "issues" ? "issues" : "prs";
    const key = forgeCacheKey({
      machine,
      forgeId: target.forge.id,
      fullName: target.fullName,
      scope,
    });
    if (!force && isCacheFresh(this.cache[key], maxAge)) {
      return this.cache[key].items ?? [];
    }
    let normalized = [];
    if (target.forge.provider === "github") {
      const cmd =
        scope === "prs"
          ? buildGitHubRepoPrsCommand({
              host: target.forge.host,
              owner: target.owner,
              repo: target.repo,
              limit: REPO_ITEM_LIMIT,
            })
          : buildGitHubRepoIssuesCommand({
              host: target.forge.host,
              owner: target.owner,
              repo: target.repo,
              limit: REPO_ITEM_LIMIT,
            });
      const res = await exec(cmd.command, cmd.args, {
        on: machine ?? undefined,
        timeout: 20000,
      });
      if (res.code !== 0) throw new Error(`GitHub request failed (${target.fullName}).`);
      const json = JSON.parse(res.stdout || "[]");
      normalized =
        scope === "prs"
          ? normalizeGitHubPrs(json, { forgeId: target.forge.id, fullName: target.fullName })
          : normalizeGitHubIssues(json, { forgeId: target.forge.id, fullName: target.fullName });
    } else if (target.forge.provider === "forgejo") {
      const url =
        scope === "prs"
          ? buildForgejoRepoPrsUrl({
              apiBase: target.forge.apiBase,
              owner: target.owner,
              repo: target.repo,
              limit: REPO_ITEM_LIMIT,
            })
          : buildForgejoRepoIssuesUrl({
              apiBase: target.forge.apiBase,
              owner: target.owner,
              repo: target.repo,
              limit: REPO_ITEM_LIMIT,
            });
      const json = await this.forgejoRequest({ forge: target.forge, url, machine });
      normalized =
        scope === "prs"
          ? normalizeForgejoPrs(json, { forgeId: target.forge.id, fullName: target.fullName })
          : normalizeForgejoIssues(json, { forgeId: target.forge.id, fullName: target.fullName });
    }
    this.cache[key] = { at: Date.now(), error: false, items: normalized };
    writeCache(this.cache);
    return normalized;
  }

  publishSummary(notifications, bySpace = null) {
    if (checking() || !this.alive) return;
    const prev = shared(FORGE_SUMMARY_KEY);
    const mergedBySpace = bySpace ?? (prev && typeof prev.bySpace === "object" ? prev.bySpace : {});
    const compactNotifs = (Array.isArray(notifications) ? notifications : []).slice(0, 100);
    const unread = compactNotifs.filter((n) => n.unread).length;
    setShared(FORGE_UNREAD_KEY, unread);
    setShared(FORGE_REPO_UNREAD_KEY, countUnreadByRepo(compactNotifs));
    setShared(FORGE_SUMMARY_KEY, {
      at: Date.now(),
      notifications: compactNotifs,
      capped: notificationsCapped(notifications),
      bySpace: mergedBySpace,
    });
  }

  pollNotifications(cx) {
    if (checking() || !this.alive) return;
    spawnAfterRender(cx, async (innerCx) => {
      const collected = await this.fetchAllNotifications();
      if (!this.alive || checking()) return;
      this.notifications = collected;
      this.publishSummary(collected);
      innerCx.notify();
    });
  }

  pollAllActiveSummary(cx) {
    if (checking() || !this.alive || this.summaryPolling) return;
    this.summaryPolling = true;
    cx.spawn(async (innerCx) => {
      try {
        const collectedNotifs = await this.fetchAllNotifications();
        if (!this.alive || checking()) return;
        this.notifications = collectedNotifs;

        const allSpaces = spaces();
        const allAgents = agents();
        const agentSpaceIds = new Set(allAgents.map((a) => a?.space).filter(Boolean));
        // Der Ordner, in dem der Agent gerade arbeitet; der des Space ist oft veraltet.
        const paneCwd = new Map(panes().map((p) => [p?.pane, p?.cwd]));
        const cwdOf = (space) =>
          allAgents.filter((a) => a?.space === space.id).map((a) => paneCwd.get(a.pane)).find(Boolean) || space.folder;
        const activeSpaces = allSpaces
          .filter((s) => s?.id && agentSpaceIds.has(s.id) && cwdOf(s))
          .slice(0, 10);
        const slow = { maxAge: SUMMARY_FRESH_MS };

        const bySpace = {};
        for (const sp of activeSpaces) {
          if (!this.alive || checking()) return;
          const machine =
            typeof sp.machine === "string" && sp.machine.length > 0 ? sp.machine : null;
          try {
            const { targets } = await this.resolveTargetsForContext({ cwd: cwdOf(sp), machine });
            if (targets.length === 0) continue;
            const primaryTarget = targets.find((t) => t.role !== "upstream") ?? targets[0];
            const upstreamTarget = targets.find((t) => t.role === "upstream") ?? null;
            const [forkPrs, forkIssues, upstreamPrs, upstreamIssues] = await Promise.all([
              this.fetchTargetItems(primaryTarget, "prs", machine, slow).catch(() => []),
              this.fetchTargetItems(primaryTarget, "issues", machine, slow).catch(() => []),
              upstreamTarget ? this.fetchTargetItems(upstreamTarget, "prs", machine, slow).catch(() => []) : Promise.resolve([]),
              upstreamTarget ? this.fetchTargetItems(upstreamTarget, "issues", machine, slow).catch(() => []) : Promise.resolve([]),
            ]);
            bySpace[sp.id] = buildSpaceForgeSummary({
              targets,
              forkPrs,
              upstreamPrs,
              forkIssues,
              upstreamIssues,
              notifications: collectedNotifs,
              limit: REPO_ITEM_LIMIT,
            });
          } catch {}
        }

        if (!this.alive || checking()) return;
        this.publishSummary(
          collectedNotifs,
          mergeSpaceSummaries(shared(FORGE_SUMMARY_KEY)?.bySpace, bySpace, allSpaces.map((s) => s?.id)),
        );
        innerCx.notify();
      } finally {
        this.summaryPolling = false;
      }
    });
  }

  refreshRepo(cx, { force = false, spaceId = null, cwd = null } = {}) {
    if (checking() || !this.alive) return;
    const ctx = resolveActiveContext(spaceId, cwd);
    if (!ctx.cwd) return;
    const key = this.contextKey(ctx);
    const resolvedSpace =
      (spaceId ? spaces().find((s) => s?.id === spaceId) : null) ??
      spaces().find((s) => s?.active) ??
      null;
    this.lastCtxKey = key;
    this.activeSpaceId = resolvedSpace?.id ?? spaceId ?? null;
    this.activeRepoName = ctx.cwd.replace(/\/+$/, "").split("/").pop() || null;
    const gen = ++this.repoGen;
    const { hydrated, allFresh } = this.hydrateRepoFromCache(ctx, this.activeSpaceId);
    if (!force && hydrated && allFresh) {
      this.loading = false;
      return;
    }
    this.loading = !hydrated;
    spawnAfterRender(cx, async (innerCx) => {
      try {
        const { targets, remotes, unmatchedHost } = await this.resolveTargetsForContext(ctx, { force });
        if (!this.alive || gen !== this.repoGen) return;
        this.remotes = remotes;
        this.repoTargets = targets;
        if (targets.length === 0) {
          this.activeRepoFullName = null;
          this.unmatchedHost = unmatchedHost;
          this.forkItems = [];
          this.upstreamItems = [];
          this.items = [];
          this.loading = false;
          if (unmatchedHost) {
            this.error = "No Forge provider configured for this remote.";
          }
          innerCx.notify();
          return;
        }
        const primaryTarget = targets.find((t) => t.role !== "upstream") ?? targets[0];
        const upstreamTarget = targets.find((t) => t.role === "upstream") ?? null;
        this.unmatchedHost = null;
        this.activeRepoFullName = primaryTarget.fullName;
        this.activeRepoName = primaryTarget.repo;
        this.lastRepoKey = forgeCacheKey({
          machine: ctx.machine,
          forgeId: primaryTarget.forge.id,
          fullName: primaryTarget.fullName,
          scope: this.repoTab,
        });

        if (this.repoTab === "notifications") {
          this.loading = false;
          innerCx.notify();
          return;
        }

        const [forkRes, upstreamRes] = await Promise.allSettled([
          this.fetchTargetItems(primaryTarget, this.repoTab, ctx.machine, { force }),
          upstreamTarget
            ? this.fetchTargetItems(upstreamTarget, this.repoTab, ctx.machine, { force })
            : Promise.resolve([]),
        ]);

        if (!this.alive || gen !== this.repoGen) return;
        this.forkItems = forkRes.status === "fulfilled" ? forkRes.value : [];
        this.upstreamItems = upstreamRes.status === "fulfilled" ? upstreamRes.value : [];
        if (forkRes.status === "rejected" && upstreamRes.status === "rejected") {
          throw forkRes.reason;
        }
        if (this.activeSpaceId && !checking()) {
          const prev = shared(FORGE_SUMMARY_KEY);
          const prevSpace = prev?.bySpace?.[this.activeSpaceId] ?? null;
          const notifs = this.getSharedNotifications();
          const prFork = this.repoTab === "prs" ? this.forkItems : new Array(prevSpace?.prs?.fork ?? 0);
          const prUp = this.repoTab === "prs" ? this.upstreamItems : new Array(prevSpace?.prs?.upstream ?? 0);
          const isFork = this.repoTab === "issues" ? this.forkItems : new Array(prevSpace?.issues?.fork ?? 0);
          const isUp = this.repoTab === "issues" ? this.upstreamItems : new Array(prevSpace?.issues?.upstream ?? 0);
          const nextBySpace = {
            ...(prev && typeof prev.bySpace === "object" ? prev.bySpace : {}),
            [this.activeSpaceId]: buildSpaceForgeSummary({
              targets,
              forkPrs: prFork,
              upstreamPrs: prUp,
              forkIssues: isFork,
              upstreamIssues: isUp,
              notifications: notifs,
              limit: REPO_ITEM_LIMIT,
            }),
          };
          this.publishSummary(notifs, nextBySpace);
        }
        this.loading = false;
        innerCx.notify();
      } catch (err) {
        if (!this.alive || gen !== this.repoGen) return;
        this.loading = false;
        this.error = String(err?.message || err || "Failed to load.");
        innerCx.notify();
      }
    });
  }

  refreshInbox(cx) {
    if (checking() || !this.alive) return;
    if (this.inboxTab === "notifications") {
      this.pollNotifications(cx);
      return;
    }
    const forges = parseForgesConfig(shared(FORGES_KEY));
    if (forges.length === 0) {
      forges.push({
        id: "github:github.com",
        provider: "github",
        host: "github.com",
        apiBase: "https://api.github.com",
        authMode: "gh",
      });
    }
    const kind = this.inboxTab === "prs" ? "pr" : "issue";
    this.loading = true;
    this.error = null;
    spawnAfterRender(cx, async (innerCx) => {
      const results = [];
      for (const forge of forges) {
        try {
          if (forge.provider === "github") {
            const cmd = buildGitHubMyItemsCommand({ host: forge.host, kind });
            const res = await exec(cmd.command, cmd.args, { timeout: 20000 });
            if (res.code === 0 && res.stdout) {
              const rows = JSON.parse(res.stdout);
              for (const row of Array.isArray(rows) ? rows : []) {
                results.push({
                  id: `${forge.id}:my:${row.repository?.nameWithOwner ?? ""}#${row.number}`,
                  forgeId: forge.id,
                  provider: "github",
                  kind,
                  repo: row.repository?.nameWithOwner ?? "",
                  number: row.number,
                  title: row.title ?? "",
                  url: row.url ?? "",
                  state: String(row.state ?? "open").toLowerCase(),
                  authorAssociation: "NONE",
                  body: "",
                });
              }
            }
          } else if (forge.provider === "forgejo") {
            const url = buildForgejoMyItemsUrl({ apiBase: forge.apiBase, kind });
            const json = await this.forgejoRequest({ forge, url });
            results.push(
              ...(kind === "pr"
                ? normalizeForgejoPrs(json, { forgeId: forge.id, fullName: "" })
                : normalizeForgejoIssues(json, { forgeId: forge.id, fullName: "" })),
            );
          }
        } catch {}
      }
      if (!this.alive) return;
      this.items = results;
      this.loading = false;
      innerCx.notify();
    });
  }

  openInBrowser(url) {
    if (checking() || !url) return;
    setShared(FORGE_VIEWER_OPEN_KEY, {
      kind: "browser",
      target: url,
      machine: null,
      keep: true,
      line: null,
      nonce: Date.now(),
    });
    run("layout.select", { stack: "panel-body", child: "viewer" });
    run("layout.show", { id: "panel" });
  }

  startAgentOnItem(item) {
    if (checking() || !item) return;
    const prompt = formatItemForAgent(item);
    run("tab.new", {
      name: formatReferenceText(item),
      task: prompt,
    });
  }

  copyRef(item, cx) {
    if (checking() || !item) return;
    const text = item.url || formatReferenceText(item);
    exec("sh", ["-c", `printf "%s" ${shellQuote(text)} | (wl-copy 2>/dev/null || xclip -selection clipboard 2>/dev/null || true)`], {
      timeout: 5000,
    }).catch(() => {});
    this.copiedId = item.id;
    cx.timer.after(1200, (innerCx) => {
      if (!this.alive) return;
      if (this.copiedId === item.id) {
        this.copiedId = null;
        innerCx.notify();
      }
    });
  }

  resolveForgeForNotif(notif, forges) {
    if (!notif) return null;
    return (
      forges.find((f) => f.id === notif.forgeId) ??
      (notif.provider === "github"
        ? { id: notif.forgeId, provider: "github", host: "github.com", authMode: "gh" }
        : null)
    );
  }

  markRead(notif, cx) {
    if (checking() || !notif) return;
    const forges = parseForgesConfig(shared(FORGES_KEY));
    const forge = this.resolveForgeForNotif(notif, forges);
    if (!forge) return;
    cx.spawn(async (innerCx) => {
      try {
        if (forge.provider === "github") {
          const cmd = buildGitHubMarkReadCommand({ host: forge.host, threadId: notif.threadId });
          await exec(cmd.command, cmd.args, { timeout: 10000 });
        } else if (forge.provider === "forgejo") {
          const url = buildForgejoMarkReadUrl({ apiBase: forge.apiBase, threadId: notif.threadId });
          await this.forgejoRequest({ forge, url, method: "PATCH" });
        }
        if (!this.alive) return;
        const baseNotifs = this.getSharedNotifications();
        this.notifications = baseNotifs.filter((n) => n.id !== notif.id);
        this.publishSummary(this.notifications);
        innerCx.notify();
      } catch {}
    });
  }

  markAllRead(items, { scopeAll = false } = {}, cx) {
    if (checking() || !this.alive || this.markingAllRead) return;
    const targets = (Array.isArray(items) ? items : []).filter(Boolean);
    if (targets.length === 0) return;
    const forges = parseForgesConfig(shared(FORGES_KEY));
    this.markingAllRead = true;
    cx.notify();
    cx.spawn(async (innerCx) => {
      try {
        if (scopeAll) {
          const uniqueForges = new Map();
          for (const notif of targets) {
            const forge = this.resolveForgeForNotif(notif, forges);
            if (forge && !uniqueForges.has(forge.id)) uniqueForges.set(forge.id, forge);
          }
          await Promise.allSettled(
            [...uniqueForges.values()].map(async (forge) => {
              if (forge.provider === "github") {
                const cmd = buildGitHubMarkReadCommand({ host: forge.host, threadId: null });
                await exec(cmd.command, cmd.args, { timeout: 15000 });
              } else if (forge.provider === "forgejo") {
                const url = buildForgejoMarkReadUrl({ apiBase: forge.apiBase, threadId: null });
                await this.forgejoRequest({ forge, url, method: "PUT" });
              }
            }),
          );
        } else {
          const BATCH = 5;
          for (let i = 0; i < targets.length; i += BATCH) {
            const chunk = targets.slice(i, i + BATCH);
            await Promise.allSettled(
              chunk.map(async (notif) => {
                const forge = this.resolveForgeForNotif(notif, forges);
                if (!forge) return;
                if (forge.provider === "github") {
                  const cmd = buildGitHubMarkReadCommand({ host: forge.host, threadId: notif.threadId });
                  await exec(cmd.command, cmd.args, { timeout: 10000 });
                } else if (forge.provider === "forgejo") {
                  const url = buildForgejoMarkReadUrl({ apiBase: forge.apiBase, threadId: notif.threadId });
                  await this.forgejoRequest({ forge, url, method: "PATCH" });
                }
              }),
            );
          }
        }
        if (!this.alive) return;
        const doneIds = new Set(targets.map((n) => n.id));
        const baseNotifs = this.getSharedNotifications();
        this.notifications = baseNotifs.filter((n) => !doneIds.has(n.id));
        this.publishSummary(this.notifications);
      } catch {
      } finally {
        this.markingAllRead = false;
        if (this.alive) innerCx.notify();
      }
    });
  }

  renderItemRow(t, item, isNotification, cx) {
    const prov = item.provider === "forgejo" ? "FJ" : "GH";
    const roleTag =
      item.sourceRole === "fork"
        ? "Fork"
        : item.sourceRole === "upstream"
          ? "Upstream"
          : null;
    const badge = roleTag ? `${prov} · ${roleTag}` : prov;
    const badgeColor = item.sourceRole === "upstream" ? t.muted : t.accent;
    return v_flex()
      .id(`hw-forge-item-${item.id}`)
      .p(SPACE.md)
      .gap(SPACE.xs)
      .rounded(RADIUS.lg)
      .bg(t.surface ?? t.chrome)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .gap(SPACE.sm)
          .items_center()
          .child(
            div()
              .px(SPACE.xs)
              .rounded(RADIUS.sm)
              .flex_none()
              .bg(t.hover)
              .map(text("caption"))
              .font_medium()
              .text_color(badgeColor)
              .child(badge),
          )
          .when(Boolean(item.repo), (el) =>
            el.child(div().map(text("meta")).text_color(t.muted).truncate().child(item.repo)),
          )
          .when(Boolean(item.number), (el) =>
            el.child(div().map(text("meta")).text_color(t.muted).child(`#${item.number}`)),
          )
          .when(Boolean(item.ciStatus), (el) =>
            el.child(
              div()
                .map(text("caption"))
                .text_color(
                  item.ciStatus === "failure"
                    ? t.blocked
                    : item.ciStatus === "success"
                      ? t.done
                      : t.working,
                )
                .child(item.ciStatus),
            ),
          ),
      )
      .child(div().map(text("title")).font_medium().text_color(t.foreground).child(item.title))
      .child(
        h_flex()
          .gap(SPACE.sm)
          .pt(SPACE.xxs)
          .map(text("body"))
          .text_color(t.muted)
          .when(Boolean(item.url), (el) =>
            el.child(
              div()
                .id(`hw-forge-open-${item.id}`)
                .px(SPACE.sm)
                .py(SPACE.xxs)
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .bg(t.hover)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => this.openInBrowser(item.url))
                .child("Browser"),
            ),
          )
          .child(
            div()
              .id(`hw-forge-agent-${item.id}`)
              .px(SPACE.sm)
              .py(SPACE.xxs)
              .rounded(RADIUS.sm)
              .cursor_pointer()
              .bg(t.hover)
              .hover((s) => s.text_color(t.foreground))
              .on_click(() => this.startAgentOnItem(item))
              .child("Agent"),
          )
          .child(
            div()
              .id(`hw-forge-copy-${item.id}`)
              .px(SPACE.sm)
              .py(SPACE.xxs)
              .rounded(RADIUS.sm)
              .cursor_pointer()
              .bg(t.hover)
              .hover((s) => s.text_color(t.foreground))
              .on_click((_e, evCx) => this.copyRef(item, evCx))
              .child(this.copiedId === item.id ? "Kopiert" : "Copy"),
          )
          .when(isNotification, (el) =>
            el.child(
              div()
                .id(`hw-forge-read-${item.id}`)
                .px(SPACE.sm)
                .py(SPACE.xxs)
                .rounded(RADIUS.sm)
                .cursor_pointer()
                .bg(t.hover)
                .hover((s) => s.text_color(t.foreground))
                .on_click((_e, evCx) => this.markRead(item, evCx))
                .child("Read"),
            ),
          ),
      );
  }

  consumeIncomingOpen(cx) {
    if (checking() || this.headless) return;
    const req = shared(FORGE_OPEN_KEY);
    if (!req || typeof req !== "object" || !req.nonce || req.nonce === this.lastOpenNonce) return;
    this.lastOpenNonce = req.nonce;
    if (req.mode === "inbox") {
      this.mode = "inbox";
      this.inboxTab = req.tab === "prs" || req.tab === "issues" ? req.tab : "notifications";
      setShared(FORGE_MODE_KEY, "inbox");
      this.refreshInbox(cx);
    } else {
      this.mode = "repo";
      this.repoTab =
        req.tab === "issues" || req.tab === "notifications" ? req.tab : "prs";
      setShared(FORGE_MODE_KEY, "repo");
      this.refreshRepo(cx, { force: true, spaceId: req.spaceId ?? null, cwd: req.cwd ?? null });
      if (this.repoTab === "notifications") this.pollNotifications(cx);
    }
  }

  openAddForgeForm(host = null) {
    this.showAddForge = true;
    const cleanHost = typeof host === "string" ? host.trim().toLowerCase() : "";
    this.addProvider = cleanHost.includes("github") ? "github" : "forgejo";
    this.addAuthMode = "keyring";
    if (cleanHost && typeof this.forgeHostInput?.set_value === "function") {
      this.forgeHostInput.set_value(cleanHost);
    }
    if (typeof this.forgeHostInput?.focus === "function") {
      this.forgeHostInput.focus();
    }
  }

  saveAddForge(cx) {
    if (checking()) return;
    const host = String(this.forgeHostInput?.value?.() ?? "").trim().toLowerCase();
    if (!host) return;
    let entry;
    if (this.addProvider === "github") {
      entry = { provider: "github", host, authMode: "gh" };
    } else if (this.addAuthMode === "env") {
      const envVar = String(this.forgeEnvVarInput?.value?.() ?? "").trim() || "FORGEJO_TOKEN";
      entry = { provider: "forgejo", host, authMode: `env:${envVar}` };
    } else {
      const svc = String(this.forgeKeyringServiceInput?.value?.() ?? "").trim() || "herdr-forgejo";
      const acct = String(this.forgeKeyringAccountInput?.value?.() ?? "").trim() || "default";
      entry = {
        provider: "forgejo",
        host,
        authMode: "keyring",
        keyringService: svc,
        keyringAccount: acct,
      };
    }
    setShared(FORGES_KEY, upsertForgeConfig(shared(FORGES_KEY), entry));
    this.showAddForge = false;
    this.error = null;
    this.unmatchedHost = null;
    this.refreshRepo(cx, { force: true });
    this.pollNotifications(cx);
    cx.notify();
  }

  renderAddForgeForm(t) {
    const pill = (id, label, active, onClick) =>
      div()
        .id(id)
        .h(ROW.sm)
        .px(SPACE.md)
        .flex()
        .items_center()
        .rounded(RADIUS.md)
        .cursor_pointer()
        .map(text("caption"))
        .bg(active ? t.selected : t.hover)
        .text_color(active ? t.foreground : t.muted)
        .hover((s) => s.text_color(t.foreground))
        .on_click(onClick)
        .child(label);

    const inputBox = (state) =>
      Input.new(state)
        .w_full()
        .h(ROW.md)
        .px(SPACE.md)
        .rounded(RADIUS.md)
        .border_1()
        .border_color(t.input)
        .bg(t.background)
        .map(text("body"))
        .text_color(t.foreground);

    const svcHint = String(this.forgeKeyringServiceInput?.value?.() ?? "").trim() || "herdr-forgejo";
    const acctHint = String(this.forgeKeyringAccountInput?.value?.() ?? "").trim() || "default";

    return v_flex()
      .id("hw-forge-add-form")
      .flex_none()
      .m(SPACE.md)
      .p(SPACE.lg)
      .gap(SPACE.sm)
      .rounded(RADIUS.lg)
      .bg(t.raised ?? t.chrome)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .items_center()
          .gap(SPACE.xs)
          .child(div().flex_1().map(text("title")).font_semibold().text_color(t.foreground).child("Add Forge host"))
          .child(
            pill("hw-forge-add-prov-fj", "Forgejo", this.addProvider === "forgejo", (_e, evCx) => {
              this.addProvider = "forgejo";
              evCx.notify();
            }),
          )
          .child(
            pill("hw-forge-add-prov-gh", "GitHub", this.addProvider === "github", (_e, evCx) => {
              this.addProvider = "github";
              evCx.notify();
            }),
          ),
      )
      .child(div().map(text("meta")).text_color(t.muted).child("Host"))
      .child(inputBox(this.forgeHostInput))
      .when(this.addProvider === "forgejo", (el) =>
        el
          .child(
            h_flex()
              .pt(SPACE.xxs)
              .gap(SPACE.xs)
              .items_center()
              .child(div().flex_1().map(text("meta")).text_color(t.muted).child("Auth"))
              .child(
                pill("hw-forge-auth-keyring", "Keyring", this.addAuthMode === "keyring", (_e, evCx) => {
                  this.addAuthMode = "keyring";
                  evCx.notify();
                }),
              )
              .child(
                pill("hw-forge-auth-env", "Env-Var", this.addAuthMode === "env", (_e, evCx) => {
                  this.addAuthMode = "env";
                  evCx.notify();
                }),
              ),
          )
          .when(this.addAuthMode === "keyring", (kEl) =>
            kEl
              .child(
                h_flex()
                  .gap(SPACE.sm)
                  .child(
                    v_flex()
                      .flex_1()
                      .gap(SPACE.xxs)
                      .child(div().map(text("meta")).text_color(t.muted).child("Service"))
                      .child(inputBox(this.forgeKeyringServiceInput)),
                  )
                  .child(
                    v_flex()
                      .flex_1()
                      .gap(SPACE.xxs)
                      .child(div().map(text("meta")).text_color(t.muted).child("Account"))
                      .child(inputBox(this.forgeKeyringAccountInput)),
                  ),
              )
              .child(
                div()
                  .map(text("meta"))
                  .text_color(t.muted)
                  .child(`Store the token once: secret-tool store --label="Herdr Forgejo" service ${svcHint} account ${acctHint}`),
              ),
          )
          .when(this.addAuthMode === "env", (eEl) =>
            eEl
              .child(div().map(text("meta")).text_color(t.muted).child("Environment variable"))
              .child(inputBox(this.forgeEnvVarInput)),
          ),
      )
      .child(
        h_flex()
          .pt(SPACE.xs)
          .gap(SPACE.sm)
          .justify_end()
          .child(
            div()
              .id("hw-forge-add-cancel")
              .h(ROW.sm)
              .px(SPACE.md)
              .flex()
              .items_center()
              .rounded(RADIUS.md)
              .bg(t.hover)
              .map(text("body"))
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.text_color(t.foreground))
              .on_click((_e, evCx) => {
                this.showAddForge = false;
                evCx.notify();
              })
              .child("Cancel"),
          )
          .child(
            div()
              .id("hw-forge-add-save")
              .h(ROW.sm)
              .px(SPACE.lg)
              .flex()
              .items_center()
              .rounded(RADIUS.md)
              .bg(t.solid)
              .map(text("body"))
              .font_medium()
              .text_color(t.solid_foreground)
              .cursor_pointer()
              .hover((s) => s.opacity(0.9))
              .on_click((_e, evCx) => this.saveAddForge(evCx))
              .child("Save"),
          ),
      );
  }

  render(cx) {
    if (this.headless) return div();
    const t = theme();
    this.consumeIncomingOpen(cx);
    const sharedMode = shared(FORGE_MODE_KEY);
    if (sharedMode === "inbox" && this.mode !== "inbox") {
      this.mode = "inbox";
      this.refreshInbox(cx);
    }
    if (!checking() && this.mode === "repo") {
      const activeCtx = resolveActiveContext();
      const nextKey = this.contextKey(activeCtx);
      if (nextKey && nextKey !== this.lastCtxKey) {
        this.refreshRepo(cx);
      }
    }

    const modeBtn = (id, label, active, onClick) =>
      div()
        .id(id)
        .h(ROW.sm)
        .px(SPACE.md)
        .flex()
        .items_center()
        .rounded(RADIUS.md)
        .cursor_pointer()
        .map(text("body"))
        .bg(active ? t.selected : t.chrome)
        .text_color(active ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(onClick)
        .child(label);

    const sharedNotifs = this.getSharedNotifications();
    const isForkRepo = this.mode === "repo" && this.repoTargets.length > 1;
    const isRepoNotifView = this.mode === "repo" && this.repoTab === "notifications";
    const isNotifView = (this.mode === "inbox" && this.inboxTab === "notifications") || isRepoNotifView;
    const rawList = isRepoNotifView
      ? filterNotificationsForTargets(sharedNotifs, this.repoTargets, {
          scope: isForkRepo ? this.forkScope : "all",
          fallbackRepoName: this.activeRepoName,
        })
      : this.mode === "repo"
        ? mergeForkItems(this.forkItems, this.upstreamItems, {
            scope: isForkRepo ? this.forkScope : "all",
            isFork: isForkRepo,
          })
        : isNotifView
          ? sharedNotifs
          : this.items;
    const filteredList =
      this.providerFilter === "all"
        ? rawList
        : rawList.filter((item) => item.provider === this.providerFilter);

    return v_flex()
      .id("hw-forge")
      .size_full()
      .min_h(0)
      .bg(t.background)
      .map(text("body"))
      .child(
        h_flex()
          .h(ROW.xl)
          .px(SPACE.md)
          .gap(SPACE.xs)
          .flex_none()
          .items_center()
          .bg(t.chrome)
          .border_b_1()
          .border_color(t.border)
          .child(
            modeBtn("hw-forge-mode-repo", "This Repo", this.mode === "repo", (_e, evCx) => {
              this.mode = "repo";
              setShared(FORGE_MODE_KEY, "repo");
              this.refreshRepo(evCx);
            }),
          )
          .child(
            modeBtn("hw-forge-mode-inbox", "My inbox", this.mode === "inbox", (_e, evCx) => {
              this.mode = "inbox";
              setShared(FORGE_MODE_KEY, "inbox");
              this.refreshInbox(evCx);
            }),
          )
          .child(div().flex_1())
          .child(
            div()
              .id("hw-forge-add-btn")
              .size(ROW.sm)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(RADIUS.sm)
              .cursor_pointer()
              .text_color(this.showAddForge ? t.foreground : t.muted)
              .when(this.showAddForge, (el) => el.bg(t.selected))
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip("Add Forge host")
              .on_click((_e, evCx) => {
                if (this.showAddForge) this.showAddForge = false;
                else this.openAddForgeForm(this.unmatchedHost);
                evCx.notify();
              })
              .child(svg("mods/workspace-chrome/plus.svg").size(ICON.md).flex_none()),
          )
          .child(
            div()
              .id("hw-forge-refresh")
              .size(ROW.sm)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(RADIUS.sm)
              .cursor_pointer()
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, evCx) => {
                if (this.mode === "repo") this.refreshRepo(evCx, { force: true });
                else this.refreshInbox(evCx);
              })
              .child(svg("mods/hw-forge/icons/rotate-cw.svg").size(ICON.md).flex_none()),
          ),
      )
      .child(
        h_flex()
          .h(ROW.lg)
          .px(SPACE.md)
          .gap(SPACE.xs)
          .flex_none()
          .items_center()
          .border_b_1()
          .border_color(t.border)
          .when(this.mode === "repo", (el) =>
            el
              .child(
                modeBtn("hw-forge-tab-prs", "PRs", this.repoTab === "prs", (_e, evCx) => {
                  this.repoTab = "prs";
                  this.refreshRepo(evCx);
                }),
              )
              .child(
                modeBtn("hw-forge-tab-issues", "Issues", this.repoTab === "issues", (_e, evCx) => {
                  this.repoTab = "issues";
                  this.refreshRepo(evCx);
                }),
              )
              .child(
                modeBtn(
                  "hw-forge-tab-notif",
                  "Notifications",
                  this.repoTab === "notifications",
                  (_e, evCx) => {
                    this.repoTab = "notifications";
                    this.refreshRepo(evCx);
                    this.pollNotifications(evCx);
                  },
                ),
              ),
          )
          .when(this.mode === "inbox", (el) =>
            el
              .child(
                modeBtn(
                  "hw-forge-in-notif",
                  "Notifications",
                  this.inboxTab === "notifications",
                  (_e, evCx) => {
                    this.inboxTab = "notifications";
                    this.refreshInbox(evCx);
                  },
                ),
              )
              .child(
                modeBtn("hw-forge-in-prs", "My PRs", this.inboxTab === "prs", (_e, evCx) => {
                  this.inboxTab = "prs";
                  this.refreshInbox(evCx);
                }),
              )
              .child(
                modeBtn("hw-forge-in-issues", "My Issues", this.inboxTab === "issues", (_e, evCx) => {
                  this.inboxTab = "issues";
                  this.refreshInbox(evCx);
                }),
              ),
          )
          .child(div().flex_1())
          .when(isNotifView && filteredList.length > 0, (el) =>
            el.child(
              h_flex()
                .id("hw-forge-mark-all-read")
                .size(ROW.sm)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(RADIUS.md)
                .text_color(this.markingAllRead ? t.dim : t.muted)
                .accessibility_label("Mark all read")
                .when(!this.markingAllRead, (btn) =>
                  btn
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover).text_color(t.foreground))
                    .on_click((_e, evCx) => {
                      this.markAllRead(filteredList, { scopeAll: this.mode === "inbox" }, evCx);
                    }),
                )
                .tooltip(
                  this.mode === "inbox"
                    ? "Mark all unread notifications as read"
                    : "Mark all notifications of this Repo as read",
                )
                .child(
                  this.markingAllRead
                    ? svg("mods/workspace-chrome/spinner.svg").size(ICON.md).spin(900)
                    : svg("mods/workspace-chrome/circle-check.svg").size(ICON.md),
                ),
            ),
          ),
      )
      .when(isForkRepo, (el) =>
        el.child(
          h_flex()
            .id("hw-forge-fork-scope")
            .h(ROW.md)
            .px(SPACE.md)
            .gap(SPACE.xs)
            .flex_none()
            .items_center()
            .border_b_1()
            .border_color(t.border)
            .child(
              modeBtn("hw-forge-scope-all", "All", this.forkScope === "all", (_e, evCx) => {
                this.forkScope = "all";
                evCx.notify();
              }),
            )
            .child(
              modeBtn("hw-forge-scope-fork", "Fork", this.forkScope === "fork", (_e, evCx) => {
                this.forkScope = "fork";
                evCx.notify();
              }),
            )
            .child(
              modeBtn("hw-forge-scope-up", "Upstream", this.forkScope === "upstream", (_e, evCx) => {
                this.forkScope = "upstream";
                evCx.notify();
              }),
            ),
        ),
      )
      .when(Boolean(this.error), (el) =>
        el.child(
          v_flex()
            .px(SPACE.lg)
            .py(SPACE.sm)
            .gap(SPACE.sm)
            .child(div().map(text("meta")).text_color(t.blocked).child(this.error))
            .when(Boolean(this.unmatchedHost) && !this.showAddForge, (bEl) =>
              bEl.child(
                h_flex().child(
                  div()
                    .id("hw-forge-add-unmatched")
                    .h(ROW.sm)
                    .px(SPACE.lg)
                    .flex()
                    .items_center()
                    .rounded(RADIUS.md)
                    .bg(t.solid)
                    .map(text("body"))
                    .font_medium()
                    .text_color(t.solid_foreground)
                    .cursor_pointer()
                    .hover((s) => s.opacity(0.9))
                    .on_click((_e, evCx) => {
                      this.openAddForgeForm(this.unmatchedHost);
                      evCx.notify();
                    })
                    .child(`Add “${this.unmatchedHost}”`),
                ),
              ),
            ),
        ),
      )
      .when(this.showAddForge, (el) => el.child(this.renderAddForgeForm(t)))
      .child(
        v_flex()
          .id("hw-forge-list")
          .flex_1()
          .min_h(0)
          .p(SPACE.md)
          .gap(SPACE.sm)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(this.loading && filteredList.length === 0, (el) =>
            el.child(div().map(text("meta")).text_color(t.dim).child("Loading…")),
          )
          .when(!this.loading && filteredList.length === 0 && !this.error, (el) =>
            el.child(div().map(text("meta")).text_color(t.dim).child("No entries.")),
          )
          .children(filteredList.map((item) => this.renderItemRow(t, item, isNotifView, cx))),
      );
  }
}
