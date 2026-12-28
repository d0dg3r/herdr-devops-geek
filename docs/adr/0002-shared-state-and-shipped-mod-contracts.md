---
status: accepted
---

# Kompatibilität zu `shared("space.folders")` und Shipped-Mod-Verträgen

`herdr-window` übernimmt das bestehende `shared("space.folders")`-Datenformat in `shared.json` unverändert und hält die Node-IDs sowie Layout-Options-Verträge von `main.json` (`sidebar`, `sheet-left-margin`, `panel`, `panel-body`, `workspace.panels`, `sidebar_button`, `pane_gaps`) strikt ein. Dadurch bleiben bestehende Space-Ordner (*Projects*, *Applications*, *Websites*, *Fremd Projekte*) ohne Migration erhalten und Shipped `sheet-tabs` synchronisiert Sidebar-Breite, Left-Margin und aktive Panels pro Space automatisch mit.

## Considered Options

- **Eigenes Ordner-Schema unter `hw.folders`:** Sauber getrennt, würde aber alle bestehenden Ordner-Zuordnungen der Maschine duplizieren oder verlieren.
- **Eigene Tabbar statt Shipped `sheet-tabs`:** Volle Kontrolle über Panel-Buttons und Sidebar-Sync, aber unnötiger Wartungsaufwand für Scrolling, Overflow-Popups, `program_background`-Blending und Fenster-Buttons.
- **Vertragskompatibilität zu `space.folders` und `sheet-tabs` (gewählt):** Sofortige Nutzbarkeit der bestehenden Daten und nahtlose Zusammenarbeit mit Shipped-Mods.

## Consequences

- `hw-panel-bar` muss alle aktiven Side-Panel-IDs (seit ADR-0005 `hw-files` und `hw-changes` statt `files` und `changes`) in `shared("workspace.panels")` pflegen, damit `sheet-tabs` beim Space-Wechsel keine gewählten Panels verwirft.
- Änderungen am Node-Tree dürfen die IDs `sidebar`, `sheet-left-margin`, `panel` und `panel-body` nicht umbenennen, solange Shipped `sheet-tabs` eingebunden bleibt.
