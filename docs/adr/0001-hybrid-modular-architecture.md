---
status: accepted
---

# Hybrid-Architektur mit fokussierten Einzel-Mods und optionalen Hub Views

Das eigene Window (`herdr-window`) wird als eigenständiger, Work-first-orientierter Kern aus unveränderten Shipped-Mods (`sheet-tabs`, `sheet-pane`, `files`, `changes`) und vier fokussierten Einzel-Mods im Repo (`hw-sidebar`, `hw-status`, `hw-panel-bar`, `hw-search`) aufgebaut. Aus dem externen `mods/cockpit/`-Paket werden gezielt nur drei optionale Hub Views angedockt (`show`, `review` im Side Panel sowie `queue` als Floating-Drawer); fremde Community-Mods (`herdr-powertools`, `t3`, `over9k`) werden nicht referenziert.

## Considered Options

- **Komplett autark ohne Cockpit-Hub:** Maximale Unabhängigkeit, verliert aber MCP-`show`-Visualisierungen, Agent-Code-`review` und die Prompt Queue.
- **Fork/Monolith auf Basis von `mods/cockpit/`:** Übernimmt alle 39 Views inkl. Neben-Apps (`mail`, `meetings`, `routines`, `todo`, `monitor`) und enger Kopplung an `front.js`/`person.js`/`ui.js`.
- **Hybrid mit fokussierten `hw-*`-Mods (gewählt):** Volle Nutzbarkeit ohne laufenden Hub, schlanke Wartbarkeit pro Verantwortlichkeit und dennoch Zugang zu den wertvollsten Cockpit-Hub-Views.

## Consequences

- Jeder `hw-*`-Mod trennt reine Logik strikt von der GPUI-View, sodass Unit-Tests (`node --test`) unabhängig von `herdr-app` laufen.
- Fällt der lokale Cockpit-Hub aus oder fehlt `mods/cockpit/`, bleibt der gesamte Work-Kern (Spaces, Agents, Terminals, Files, Changes, Search, Status Bar) uneingeschränkt benutzbar.
