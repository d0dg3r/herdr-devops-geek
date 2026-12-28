---
status: accepted
---

# Tabbed Side-Panel-Viewer (`hw-viewer`), eigenes `hw-files` und Chromium-CDP-Sidecar

In v2 wird Shipped `files` im bestehenden `panel-body`-Slot `id: "files"` durch ein eigenes `hw-files`-Mod abgelöst und der Side-Panel-Stack um einen einheitlichen Tab-Host `viewer` (`hw-viewer`) erweitert (Fortschreibung von ADR-0001 bei voller Wahrung von ADR-0002). Da `gpui-kit` kein natives WebView und keinen PDF-Viewer bietet und externe Koordinaten-Overlays (`cockpit/web.js`) unter Linux/Wayland nicht portabel sind, rendert `hw-viewer` Bilder und `pdftoppm`-PDF-Seiten über einen LRU-begrenzten Cache unter `~/.config/herdr-app/data/hw-viewer/` nativ per `image()` sowie eingebettete Browser-Tabs über einen eigenen leichtgewichtigen Chromium-CDP-Screencast-Sidecar (`--remote-debugging-pipe`, `xdg-open`-Fallback).

## Considered Options

- **Shipped `files` behalten + externes Browser-Overlay (`cockpit/web.js`):** Unmöglich für Bild-/PDF-Klicks (keine Hooks, `"Binary file"`) und auf Wayland technisch blockiert.
- **Externes Plugin (`MattJColes/herdr-web-browser` / `terminal-browser`) als separates Terminal-Pane:** Gute Browser-Interaktivität, aber getrenntes Pane-Modell außerhalb des einheitlichen Side-Panel-Tab-Strips und externe Abhängigkeit.
- **Eigenes `hw-files` + einheitlicher `hw-viewer`-Tab-Host mit nativer Datei-/PDF-Pipeline & Chromium-CDP-Sidecar (gewählt):** 100 % Wayland-tauglich, gemeinsamer Tab-Strip für Dateien und Browser, kein Browser-Overhead für PDFs/Bilder, volle Kompatibilität zu ADR-0002 (`panel`, `panel-body`, `workspace.panels`).

## Consequences

- `ADR-0001` wird gezielt geöffnet: `hw-files` ersetzt Shipped `files`, und `hw-viewer` bringt einen optionalen lokalen Chromium-Sidecar-Lifecycle (gesteuert über `checking()` und sauberes Cleanup).
- `layouts/herdr-window.json` registriert `link_handlers: ["hw-viewer"]` für Terminal-Klicks auf Dateipfade (`:line`) und URLs.
- `ADR-0002` bleibt vollständig stabil, da die Node-IDs (`files`, `panel`, `panel-body`) und `workspace.panels` unverändert erhalten bleiben. (Seit ADR-0005 heißt der Knoten `files` `hw-files`.)
