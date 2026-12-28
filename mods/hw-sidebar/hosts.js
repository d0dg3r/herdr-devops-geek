// Reine Logik der Rechner-Tabs in hw-sidebar (keine gpui-* oder herdr Importe).
// `null` steht überall für „All“, sonst gilt der Schlüssel aus machineKey() ("local" oder Name).

import { machineKey, urgency } from "./model.js";
import { DOT, SPACE } from "./style.js";

export const HOST_TAB_KEY = "hw.sidebar.hostTab";
export const HOST_LIST_KEY = "hw.sidebar.hosts";

// Mittlere Zeichenbreite der Tab-Schrift (meta, medium), leicht aufgerundet.
const TAB_CHAR_PX = 6.6;

/**
 * Gespeicherte Auswahl gegen die bekannten Rechner prüfen. Unbekannte Rechner fallen auf „All“
 * zurück, ohne den Speicher zu ändern: Beim Start fehlt die Rechnerliste kurz.
 */
export function resolveHostTab(stored, groups) {
  const list = Array.isArray(groups) ? groups : [];
  if (typeof stored !== "string" || list.length < 2) return null;
  return list.some((group) => group?.key === stored) ? stored : null;
}

/** Rechnerliste für den geteilten Speicher: nur, was die Tabs brauchen. */
export function hostListForShare(coreMachines) {
  return (Array.isArray(coreMachines) ? coreMachines : [])
    .filter((machine) => machine?.name)
    .map(({ name, state, temporary }) => ({ name, state: state ?? null, temporary: Boolean(temporary) }));
}

/**
 * Passen die Tabs in eine Zeile mit `width` Pixeln? Für jeden Rechner ist der Status-Punkt
 * eingerechnet, damit die Tabs nicht springen, sobald ein Agent wartet.
 */
export function hostTabsFit(tabs, width) {
  const needed = tabs.reduce((sum, tab) => {
    const dot = tab.key === null || tab.active ? 0 : SPACE.xs + DOT.sm;
    return sum + [...tab.label].length * TAB_CHAR_PX + 2 * SPACE.sm + dot;
  }, SPACE.xs * Math.max(0, tabs.length - 1));
  return needed <= width;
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
