// Reine Logik der Rechner-Tabs in hw-sidebar (keine gpui-* oder herdr Importe).
// `null` steht überall für „All“, sonst gilt der Schlüssel aus machineKey() ("local" oder Name).

import { machineKey, urgency } from "./model.js";

export const HOST_TAB_KEY = "hw.sidebar.hostTab";

/**
 * Gespeicherte Auswahl gegen die bekannten Rechner prüfen. Unbekannte Rechner fallen auf „All“
 * zurück, ohne den Speicher zu ändern: Beim Start fehlt die Rechnerliste kurz.
 */
export function resolveHostTab(stored, groups) {
  const list = Array.isArray(groups) ? groups : [];
  if (typeof stored !== "string" || list.length < 2) return null;
  return list.some((group) => group?.key === stored) ? stored : null;
}

/**
 * Tabs für die Leiste, leer solange es nur einen Rechner gibt. `status` meldet einen wartenden
 * oder fertigen Agent auf einem Rechner, den die Auswahl gerade ausblendet.
 */
export function buildHostTabs({ groups = [], selected = null, spaces = [], agents = [] } = {}) {
  const list = Array.isArray(groups) ? groups : [];
  if (list.length < 2) return [];
  const statusByHost = new Map();
  if (selected !== null) {
    for (const { key, agent } of agentsWithHost(agents, spaces)) {
      if (key === selected || (agent.status !== "blocked" && agent.status !== "done")) continue;
      if (urgency(agent.status) > urgency(statusByHost.get(key))) statusByHost.set(key, agent.status);
    }
  }
  return [
    { key: null, name: null, label: "All", active: selected === null, connected: true, state: null, status: null },
    ...list.map((group) => ({
      key: group.key,
      name: group.name,
      label: group.isLocal ? "Local" : group.label,
      active: group.key === selected,
      connected: group.connected,
      state: group.state,
      status: statusByHost.get(group.key) ?? null,
    })),
  ];
}

function agentsWithHost(agents, spaces) {
  const hostBySpace = new Map();
  for (const space of Array.isArray(spaces) ? spaces : []) {
    if (space?.id) hostBySpace.set(space.id, machineKey(space.machine));
  }
  return (Array.isArray(agents) ? agents : [])
    .filter((agent) => hostBySpace.has(agent?.space))
    .map((agent) => ({ agent, key: hostBySpace.get(agent.space) }));
}

/** Alles, was die Leiste zeigt, auf einen Rechner einschränken. `null` lässt es unverändert. */
export function filterByHost(host, { groups = [], spaces = [], agents = [], discoveryConfig = null } = {}) {
  if (host === null) return { groups, spaces, agents, discoveryConfig };
  return {
    groups: groups.filter((group) => group.key === host).map((group) => ({ ...group, folded: false })),
    spaces: spaces.filter((space) => machineKey(space?.machine) === host),
    agents: agentsWithHost(agents, spaces)
      .filter(({ key }) => key === host)
      .map(({ agent }) => agent),
    discoveryConfig: discoveryConfig && {
      ...discoveryConfig,
      roots: (discoveryConfig.roots ?? []).filter((root) => machineKey(root?.machine) === host),
    },
  };
}

/** Rechner für neue Spaces und Ordner: der gewählte Tab, sonst der des aktiven Space. */
export function targetMachine(host, activeMachine = null) {
  if (host === null) return activeMachine;
  return host === "local" ? null : host;
}
