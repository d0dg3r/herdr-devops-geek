// Pure metadata-only session resume logic for hw-sessions (no gpui-* or herdr imports).

export const SESSIONS_RESTORABLE_KEY = "hw.sessions.restorableCount";
export const SESSIONS_INDEX_REL_PATH = "data/hw-sessions/index.json";
export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const ALLOWED_AGENTS = new Set(["claude", "grok", "opencode", "agent", "cursor", "agy"]);

function normalizeMachine(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : null;
}

export function normalizeAgentKey(programKeyOrApp) {
  const raw = String(programKeyOrApp ?? "").toLowerCase();
  if (raw.includes("claude")) return "claude";
  if (raw.includes("opencode")) return "opencode";
  if (raw.includes("grok")) return "grok";
  if (raw.includes("agy") || raw.includes("antigravity")) return "agy";
  if (raw.includes("cursor") || raw === "agent") return "agent";
  return raw || "agent";
}

export function createEmptyIndex() {
  return { version: 1, sessions: [] };
}

/**
 * Parses and cleans the metadata-only session index (never stores prompts/transcripts/secrets).
 */
export function parseSessionIndex(raw, now = Date.now()) {
  const list = Array.isArray(raw?.sessions) ? raw.sessions : [];
  const sessions = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id) continue;
    if (seen.has(item.id)) continue;
    const lastSeenAt = Number(item.lastSeenAt) || 0;
    if (lastSeenAt > 0 && now - lastSeenAt > RETENTION_MS) continue;
    seen.add(item.id);
    sessions.push({
      id: item.id,
      machine: normalizeMachine(item.machine),
      spaceId: item.spaceId ?? null,
      tabId: item.tabId ?? null,
      terminalAddress: item.terminalAddress ?? null,
      pid: Number.isFinite(item.pid) ? item.pid : null,
      agent: normalizeAgentKey(item.agent),
      sessionId: typeof item.sessionId === "string" && item.sessionId ? item.sessionId : null,
      cwd: typeof item.cwd === "string" && item.cwd ? item.cwd : null,
      title: String(item.title ?? "").slice(0, 120),
      startedAt: Number(item.startedAt) || lastSeenAt || now,
      lastSeenAt: lastSeenAt || now,
      resumeConfidence: item.resumeConfidence || (item.sessionId ? "exact" : "cwd_only"),
      dismissed: Boolean(item.dismissed),
    });
  }
  return { version: 1, sessions };
}

export function pruneOldSessions(index, now = Date.now()) {
  return parseSessionIndex(index, now);
}

/** Unbenannte Tabs heißen wie ihre Position; das sagt über die Sitzung nichts. */
function givenTabName(name) {
  return typeof name === "string" && !/^\d*$/.test(name.trim()) ? name.trim() : null;
}

/** `lastSeenAt` und Titel laufender Agenten ändern sich ständig; das allein lohnt kein Schreiben. */
export function needsSave(previous, next) {
  const hour = 60 * 60 * 1000;
  const key = (index) =>
    JSON.stringify(
      index.sessions.map(({ title: _title, lastSeenAt, ...rest }) => [rest, Math.floor(lastSeenAt / hour)]),
    );
  return key(previous) !== key(next);
}

/**
 * Stage 1/2: Updates session index from live `agents()`/`terminals()`/`spaces()` snapshots.
 * Reads optional `hw.session` terminal label (e.g. from Claude SessionStart hook).
 */
export function recordLiveSessions(
  index,
  { agents = [], terminals = [], spaces = [], now = Date.now() } = {},
) {
  const current = parseSessionIndex(index, now);
  const byId = new Map(current.sessions.map((s) => [s.id, s]));
  const spaceById = new Map((Array.isArray(spaces) ? spaces : []).map((s) => [s.id, s]));
  const termByAddr = new Map((Array.isArray(terminals) ? terminals : []).map((t) => [t.address, t]));

  for (const agent of Array.isArray(agents) ? agents : []) {
    if (!agent?.address) continue;
    const term = termByAddr.get(agent.address);
    const space = spaceById.get(agent.space);
    const machine = normalizeMachine(space?.machine);
    const agentKey = normalizeAgentKey(agent.program?.key ?? agent.app);
    if (!ALLOWED_AGENTS.has(agentKey)) continue;

    const labelSession =
      term?.labels && typeof term.labels["hw.session"] === "string"
        ? term.labels["hw.session"].trim()
        : null;
    const id = `${machine ?? "local"}::${agent.address}`;
    const existing = byId.get(id);
    const sessionId = labelSession || existing?.sessionId || null;

    byId.set(id, {
      id,
      machine,
      spaceId: agent.space ?? existing?.spaceId ?? null,
      tabId: agent.tab ?? existing?.tabId ?? null,
      terminalAddress: agent.address,
      pid: Number.isFinite(term?.pid) ? term.pid : null,
      agent: agentKey,
      sessionId,
      cwd: term?.cwd ?? space?.folder ?? existing?.cwd ?? null,
      title: String(givenTabName(agent.tab_name) || agent.title || existing?.title || agentKey).slice(0, 120),
      startedAt: existing?.startedAt ?? now,
      lastSeenAt: now,
      resumeConfidence: sessionId ? "exact" : agentKey === "agy" ? "picker" : "cwd_only",
      dismissed: false,
    });
  }

  return parseSessionIndex({ version: 1, sessions: [...byId.values()] }, now);
}

/**
 * Parses `opencode session list --format json` output for runtime ID matching.
 */
export function parseOpenCodeSessionListJson(raw) {
  const rows = Array.isArray(raw) ? raw : Array.isArray(raw?.sessions) ? raw.sessions : [];
  return rows
    .filter((r) => r && typeof r.id === "string" && r.id.startsWith("ses_"))
    .map((r) => ({
      sessionId: r.id,
      cwd: r.directory || r.cwd || null,
      title: r.title || r.id,
      updatedAt: Number(r.updated ?? r.time_updated ?? 0),
    }));
}

/**
 * Findet unterbrochene Sitzungen. Verliert der Core ein Terminal (Absturz, Neustart des
 * Rechners, Abmelden), öffnet er unter derselben Adresse eine Shell mit neuer Prozessnummer.
 * Hat der Nutzer den Agenten selbst beendet, ist die Nummer dieselbe oder das Terminal zu.
 * Terminals getrennter Rechner sind nicht live, ihre Sitzungen bleiben also unangetastet.
 */
export function findRestorableSessions({ index, liveAgents = [], liveTerminals = [], machines = [] } = {}) {
  const parsed = parseSessionIndex(index);
  const agentAddresses = new Set((Array.isArray(liveAgents) ? liveAgents : []).map((a) => a?.address));
  const live = (Array.isArray(liveTerminals) ? liveTerminals : []).filter((t) => t?.address && t.state === "live");
  const terminalByAddress = new Map(live.map((t) => [t.address, t]));
  const liveSessionIds = new Set(live.map((t) => t.labels?.["hw.session"]).filter(Boolean));
  const unavailable = new Set(
    (Array.isArray(machines) ? machines : []).filter((m) => m?.name && m.layout === "unavailable").map((m) => m.name),
  );

  return parsed.sessions
    .filter((s) => {
      if (s.dismissed || s.pid === null || unavailable.has(s.machine)) return false;
      const term = terminalByAddress.get(s.terminalAddress);
      if (!term || !Number.isFinite(term.pid) || term.pid === s.pid) return false;
      // Schon wieder ein Programm darin, etwa vom Core selbst fortgesetzt (OSC 7577).
      if (agentAddresses.has(s.terminalAddress) || term.program?.shell === false) return false;
      return !(s.sessionId && liveSessionIds.has(s.sessionId));
    })
    .sort((x, y) => y.lastSeenAt - x.lastSeenAt);
}

/**
 * Builds native CLI resume argv for each supported agent CLI.
 */
export function buildResumeArgv(session) {
  const agent = normalizeAgentKey(session?.agent);
  const sid = session?.sessionId;
  switch (agent) {
    case "claude":
      return sid ? ["claude", "--resume", sid] : ["claude", "--continue"];
    case "grok":
      return sid ? ["grok", "-r", sid] : ["grok", "-c"];
    case "opencode":
      return sid ? ["opencode", "-s", sid] : ["opencode", "--continue"];
    case "agent":
    case "cursor":
      return sid ? ["agent", "--resume", sid] : ["agent", "--continue"];
    case "agy":
      return sid ? ["agy", "-r", sid] : ["agy", "--continue"];
    default:
      return null;
  }
}

export function buildFreshAgentArgv(agentKey) {
  const agent = normalizeAgentKey(agentKey);
  if (agent === "cursor") return ["agent"];
  return [agent];
}

export function buildPreAssignArgv(agentKey, generatedId) {
  const agent = normalizeAgentKey(agentKey);
  switch (agent) {
    case "claude":
      return ["claude", "--session-id", generatedId];
    case "grok":
      return ["grok", "-s", generatedId];
    case "opencode":
      return ["opencode", "-s", generatedId.startsWith("ses_") ? generatedId : `ses_${generatedId}`];
    case "agent":
    case "cursor":
      return ["agent", "--resume", generatedId];
    default:
      // agy has no pre-assign flag
      return [agent];
  }
}

export function buildRestoreCommand(session, { fresh = false } = {}) {
  const argv = fresh ? buildFreshAgentArgv(session.agent) : buildResumeArgv(session);
  if (!argv) return null;
  const args = {
    name: session.title || session.agent,
    argv,
  };
  if (session.cwd) args.folder = session.cwd;
  // Der Space bestimmt auch den Rechner; ohne ihn landete der Tab im gerade gezeigten.
  if (session.spaceId) args.space = session.spaceId;
  return { name: "tab.new", args };
}

export function dismissSession(index, id) {
  const parsed = parseSessionIndex(index);
  return {
    version: 1,
    sessions: parsed.sessions.map((s) => (s.id === id ? { ...s, dismissed: true } : s)),
  };
}

export function needsLinuxLingerHint(sessions) {
  return (Array.isArray(sessions) ? sessions : []).some(
    (s) => Boolean(s.machine) && !String(s.cwd ?? "").startsWith("/Users/"),
  );
}
