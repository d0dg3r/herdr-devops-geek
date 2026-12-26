# Baseline-Research: `herdr-app`, `cockpit`-Layout & Referenzmuster

> **Zweck:** Faktische, durch Primärquellen belegte Arbeitsgrundlage für `/grill-with-docs` zum Entwurf und Bau eines eigenen, maßgeschneiderten `herdr-app`-Windows in diesem Repo (`herdr-window`), ausgehend vom aktuell laufenden `cockpit`-Layout.
>
> **Stand & Methodik:** Alle Aussagen basieren direkt auf den gelesenen Dateien unter `~/.config/herdr-app/` und im Repo. Für nicht gelesene Teile (z. B. den Großteil der ~22.384 Zeilen langen `gpui-kit.d.ts`, oder Unterverzeichnisse ohne `ls`-Zugriff) sind Grenzen explizit ausgewiesen. Es wurden keinerlei Secret-Werte oder Tokens übernommen.

---

## 1. Kurzfassung (Executive Summary)

1. **`cockpit` ist ein Monolith aus 1 Mod (`mods/cockpit/`) mit 39 View-Keys**, aber **ohne eigene Layout-`options`**. Das Layout [cockpit.json](file:///home/alice/.config/herdr-app/layouts/cockpit.json) referenziert 20-mal `mod: "cockpit"` mit unterschiedlichen `props.app`-Rollen und nutzt daneben nur drei Shipped-Mods (`workspace-chrome`, `tabs`, `files`/`changes`).
2. **Starke Abhängigkeit vom lokalen Cockpit-Hub (`v1.10.9`):** Fast alle „Business“-Views (Inbox, Runbook, To-do, Meetings, Monitor, Routines, Mail, Show, Review, Recap, Usage, Start, Queue, Needs, Chat) laufen über TCP-JSON-Lines gegen `~/.cache/cockpit/hub.json` (siehe [hub.js](file:///home/alice/.config/herdr-app/mods/cockpit/hub.js) und [cockpit.json](file:///home/alice/.config/herdr-app/cockpit.json)). Von den 39 `VIEWS`-Keys sind **8 rein lokal / über `herdr`-API** nutzbar (`activity`, `files`, `changes`, `search`, `goto`, `reader`, `menu`, `kit`), **8 Hybrid** (`pane`, `code`, `palette`, `sidebar`, `status`, `agent-head`, `chat-top`, `side-peek`) und **23 Hub-abhängig**.
3. **Ebenfalls stark gekoppelte Infrastruktur in `mods/cockpit/`:** `main.js` orchestriert Instanzen über `globalThis.cockpitCopies` ([front.js](file:///home/alice/.config/herdr-app/mods/cockpit/front.js)), schützt Klick-/Menü-Aktionen mit Einmal-Tokens (`~<32-hex>`, [person.js](file:///home/alice/.config/herdr-app/mods/cockpit/person.js)), und bündelt geteilte Hub-Subscriptions über `globalThis.cockpitFeeds` ([feed.js](file:///home/alice/.config/herdr-app/mods/cockpit/feed.js)).
4. **Shipped-vs-Clone-Disziplin:** `herdr-app` überschreibt Shipped-Layouts (`main`, `terminals`, `win98`), Shipped-Mods (`sheet-side`, `sheet-tabs`, `sheet-pane`, `spaces`, `agents`, `tabs`, `pane`, `workspace-chrome`, `workspace-status`, `files`, `changes`, etc.), `AGENTS.md`, `herdr.d.ts` und `gpui-kit.d.ts` bei jedem Start ([AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md)). Eigene Layouts dürfen Shipped-Mods wiederverwenden, für geänderten Code müssen Mods geklont (`mod.clone`) oder neu geschrieben werden.
5. **Plattform-Features in `main` & `herdr-powertools`, die `cockpit` (noch) nicht nutzt:** `cockpit.json` nutzt weder deklarative Layout-`options`/`set` (z. B. `pane_gaps`, `sidebar_button`, `space_marks`, `agents`-Platzierung), noch `corners` (kontinuierliches Abrunden gegen `outside: "chrome"`), noch `program_background: true` im Pane-Header, noch `veil` für inaktive Panes, noch `terminal_menu` oder `toast`-Austausch.
6. **Multi-Machine & Agent-Ökosystem (aus `shared.json`):** Produktiv im Einsatz sind drei Maschinen — lokal (`""`), `remote-a` und `remote-b`. Installierte Agents unterscheiden sich je Maschine (lokal: `claude`, `opencode`, `cursor`/`agent`, `grok`, `agy`; `remote-a`: `cursor`; `remote-b`: `claude`, `cursor`, `agy`). Außerdem existieren im `shared.json` hierarchische `space.folders` (`Fremd Projekte`, `Projects`, `Applications`, `Websites`) aus `herdr-powertools`/`spaces-sidebar`.
7. **Lücken in `scripts/link.sh`:** [link.sh](file:///home/alice/Development/devops-geek/products/herdr-window/scripts/link.sh) verlinkt aktuell ausschließlich `layouts/` und `mods/`. Eigene `themes/*.json`, `icons/`/`fonts/`, `programs.json`, `keys.json`-Snippets (muss gemergt werden, nicht blind überschrieben!) und ggf. `preview`-Assets außerhalb von `layouts/`/`mods/` werden derzeit nicht abgedeckt.
8. **Veraltete/überlappende Altlasten in `keys.json` & `shared.json`:** In [keys.json](file:///home/alice/.config/herdr-app/keys.json) liegen `global`-Bindings für fremde Mods (`tabs-names`, `project-search`, `mark-agents-unread`, `file-explorer`, `hide-names`, `go-to`, `quick-actions`, `agent-usage`, `picker`) sowie Sections für `herdr-mide`, `herdr-t3` und `over9k`. `layout:cockpit` enthält sowohl `cmd-*` (macOS) als auch `ctrl-*`/`alt-shift-*` (Linux/PC)-Bindings und überschreibt u. a. `alt-shift-f`, `ctrl-shift-p`, `ctrl-?` und `ctrl-shift-/`.

---

## 2. Herdr-App Plattform & Mod-Runtime

Primärquellen: [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md), [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts), [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L1-L250) (nur Kopf/Übersicht gelesen).

### 2.1 Zwei Programme
- **`herdr-app`**: Das Fenster (Spaces, Tabs, Layouts, Panels, Overlays, Themes, Keys).
- **`herdr-core` (`hc`)**: Führt alle Terminals und Agents persistent aus (überleben Schließen/Update des Fensters). `herdr-app` ist ein Client davon.

### 2.2 Konfigurationsdateien unter `~/.config/herdr-app/`
| Datei/Ordner | Zweck | Live-Reload / Besitz |
|---|---|---|
| `layouts/<name>.json` | Gesamtes Fenster als Node-Tree (Blocks, Look, Options, Floating, Link-Handlers, Menu, Toast) | Live; Shipped-Layouts read-only |
| `mods/<name>/` | Panels/Views (`main.js`, `mod.json`, optional `link.js`, Assets, `fonts/`) | Hot-Reload (ohne `jsconfig.json`, `.d.ts`, Hidden, `node_modules`) |
| `keys.json` | Tastenkürzel (`global`, `layout:<name>`, `terminal`, `mod:<name>`) | Live; jede manuelle Änderung friert Auto-Upgrade der Defaults ein |
| `settings.json` | Nutzer-Präferenzen (`zoom`, `sounds`, `updates`, `font*`, `theme`, `layouts.<name>.<opt>`) | Live (außer `core`/`wsl` beim Start) |
| `themes/<name>.json` | Eigene Farbthemes (`background`, `foreground`, `selection`, `ansi[16]`, `colors?`); Theme mit Layout-Namen gilt nur dort | Live |
| `programs.json` | Erweiterung/Überschreibung der 124 eingebauten Programme/Agents (`icon`, `tint`, `tile`, `match`, `run`) | Live; Fehler in `programs.error` |
| `AGENTS.md`, `herdr.d.ts`, `gpui-kit.d.ts`, `frame/`, `icons/` | Von `herdr-app` bei jedem Start überschrieben | **Nicht editieren** |
| `AGENTS.local.md` | Persönliche Notizen für Agents | Wird nie überschrieben (existiert aktuell **nicht**) |
| `shared.json` | Persistenter Mod-Zustand (`shared()`/`setShared()`), von Herdr atomar geschrieben | Korruptes JSON → `shared.json.corrupt-<time>` |
| `layouts/.state/` | Persistierte Klicks (Größen, Sichtbarkeit, aktiver Stack, Floating-Position, Theme-Picks) | Nicht manuell editieren; explizite Layout-File-Edits überschreiben Klicks |

### 2.3 Layout-JSON-Features (Node-Tree)
- **Vier Knotentypen:** `block`, `row`, `column`, `stack` (`active` + optionales `header`).
- **Block-Content-Typen:**
  - `{ "mod": "<folder>", "props": {...} }`
  - `{ "terminal": "<addr>" }`
  - `{ "tab": "active", "pane": { gap, radius, corners, background, border, focus, focus_lone, veil, lone, header: { content, height, position, reveal, program_background } } }`
  - `{ "agent": "focused" }` (zeigt ein einzelnes Terminal in voller Größe, gesteuert durch `agent.focus`/`select`/`next`/`prev`, sonst fokussierten Agent oder ersten in Navigationsreihenfolge)
- **Root-spezifische Felder:** `title`, `preview`, `titlebar: "none"`, `traffic_lights: [x, y]`, `window_blur: true`, `movable: false` (vererbt für Drag-Grip), `terminal_menu: "<mod>"`, `link_handlers: ["<mod>", ...]`, `toast: "<mod>"`, `options: { ... }`, `cloned_from: { name, version }`.
- **Look-Kaskade (heute praktisch Root):** `theme` (String oder `{light, dark}`), `colors`, `font`, `font_size`, `font_weight`, `font_weight_bold`, `ui_font`, `terminal_padding`, `terminal_line_height`, `terminal_cell_width`, `terminal_scroll_speed`, `terminal_opacity`.
  - Mitgelieferte Fonts: `JetBrains Mono`, `Geist Mono`, `Geist`. Eigene `.ttf`/`.otf` in `mods/<name>/fonts/` oder `~/.config/herdr-app/fonts/`.
  - `corners: { radii: [tl, tr, br, bl], outside: "<opaque color>" }` (Radius max. 13 vor Zoom; schneidet abgerundete Ecken gegen den Hintergrund, hat aber strenge Deaktivierungsbedingungen bei `radius`, `shadow`, `window_blur`, translucenten Farben oder verschachtelten Rundungen).
- **Deklarative Layout-`options` + `set`:**
  - Unterstützte Kinds: `switch` (`on`/`off`) und `choice` (2–6 Werte).
  - Keys: `^[a-z_][a-z0-9_]*$` (`__proto__` reserviert).
  - Lesen in Mods über `layoutOptions()` (re-rendert live ohne Mod-Reload).
  - Mit `set` können Options bestehende Nodes per `id` patchen (Sichtbarkeit, Größen, `gap`, `padding`, `divider`, `background`, `border`, `focus`, `shadow`, `radius`, `corners`, `content.pane`, Font-/Terminal-Metriken). Gesperrte Felder können nicht gleichzeitig durch `layout.toggle`/`resize` oder Drag verändert werden.
- **Floating-Blocks:** `floating: [{ id, content, edge, align, peek? }]`. Mit `peek` (seitliche Edges) entsteht ein Hover-Drawer. Positionierung per Drag-and-Drop wird gespeichert. Mods lesen `placement()`.
- **Overlays & Windows:** `openOverlay({ mod | layout, props, kind: "dialog" | "popup" | "window", modal?, frame?: "none", key?, keep?, width?, height?, at? })`. `kind: "window"` mit `key` + `keep: true` merkt sich Position und öffnet sich beim nächsten Start wieder.
- **Link-Handlers:** `mod.json` deklariert `link_handlers` (Rust-Regex auf `file` oder `url`); `link.js` exportiert `handleLink(click)` und gibt `"handled"` oder `"pass"` zurück (30 s Timeout).
- **Palette-Einträge:** `mod.json` kann `"palette": [{ title, command, args?, group?, words? }]` beisteuern.
- **Fokussierbarkeit:** `"focusable": true` in `mod.json` erlaubt `pane.go` den Fokus-Übergang in eine Mod-View (empfängt `"focus"` via `nextCommand()`).

### 2.4 `herdr`-Runtime-API-Oberfläche ([herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts))
| Bereich | Funktionen |
|---|---|
| **Live-State (reaktiv)** | `spaces()`, `machines()`, `agents()`, `panes()`, `terminals()`, `focused()`, `layout()`, `layoutOptions()`, `layouts()`, `commands()`, `window()`, `placement()`, `theme()`, `themes()`, `fonts()`, `settings()`, `keys()`, `updates()`, `telemetry()` |
| **Terminal-Lesen** | `terminalRows(terminal, from, count)` (max. 128 Zeilen, nicht-reaktiv), `TerminalSelectionState` auf `terminals()`/`focused()` |
| **Aktionen & Navigation** | `run(command, args)`, `setAgentOrder(addresses)`, `openOverlay(spec)`, `closeOverlay(id)`, `notify(n)`, `setWindowTitle(title)`, `setBadge(text)`, `playSound(sound)` |
| **Maschine & Dateien** | `exec(cmd, args, { cwd?, on?, timeout? })` (Default 30 s, Max 600 s, 8 MiB Output), `hc(args)`, `home()`, `appHome()`, `checking()`, `readTextFile(path, { on? })` (max. 1 MiB), `writeTextFile(path, text, expected)` (atomar/optimistisches Locking, nur lokal), `watchFolder(dir)` (nur lokal; Linux: max. 4096 nicht-ignorierte Ordner, max. 64 aktive Watches gesamt), `knownAgents({ on? })`, `pickFolder()`, `pickFiles()` |
| **Mod-Kommunikation** | `props()`, `shared(key)`, `setShared(key, value)`, `nextCommand()` |
| **Built-ins außerhalb `herdr`** | `localStorage` (geteilt pro Mod + Props), `console.log`, `fetch`, `import * as fs from "fs/promises"` (Lesen in `home`, Schreiben unter `appHome()`), `net` (TCP-Sockets, genutzt in `hub.js`) |

> **Wichtige Mod-Einschränkungen:**
> - **Kein HTML/CSS/WebView, keine Node-APIs, kein `setTimeout`/`setInterval`, kein Top-Level-`await`.** Stattdessen `cx.timer.after/every` und `cx.spawn`.
> - **`cx` nie zwischenspeichern** — jeder Callback bringt seinen eigenen `cx`.
> - **Animationen nativ** (`.frames()`, `svg().spin()`, `.loop()`, `.transition()`), niemals mit hochfrequenten Timern.
> - **Hintergrund-Timer laufen weiter**, auch wenn das Fenster verdeckt ist → `window()?.visible` prüfen!
> - **Modul-Top-Level läuft einmal pro Quellversion** und wird zwischen Kopien geteilt → Instanzzustand in Constructor/`init()`, nicht auf Modulebene (`globalThis` sparsam/diszipliniert).
> - **Cleanup:** optionales `async close(cx)` hat max. 250 ms beim Beenden.
> - **`herdr-app check`:** `init()` läuft dabei **echt**! Daher `if (checking()) return;` vor Side-Effects (`exec`, `hc`, `writeTextFile`, TCP).

### 2.5 `gpui-kit`-Constraints ([gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L1-L250) & [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md))
- Version im Header: **`gpui-shell 0.7.1`** (Datei: 22.384 Zeilen, hier nur Zeilen 1–250 geprüft).
- Vier eingebaute Module:
  - `"gpui-kit"` (GPUI-Elemente, `View`, `div`, `svg`, `image`, `list`, `uniform_list`, `PathBuilder`, `Background`, Window/Storage/Scheduling)
  - `"gpui"` (Kompatibilitätsalias für `"gpui-kit"`)
  - `"gpui-base"` (`v_flex`, `h_flex`, `v_virtual_list`, `h_virtual_list`, `ScrollHandle`, `VirtualListScrollHandle`, `Scrollbar`, `Button`, `Checkbox`, `Switch`, `InputState`/`Input`, `TextareaState`/`Textarea`, `EditorState`/`Editor`, `TextView.markdown`, `HoverCard`, `h_resizable`/`resizable_panel`)
  - `"gpui-fps"` (Performance-Overlay)
- **Konkrete Laufzeit-Fallen (belegt durch `AGENTS.md` & `mods/cockpit/`):**
  - Farb-Tokens aus `theme()` sind konkrete `#rgb`/`#rrggbb`/`#rrggbbaa`-Strings — bare Token-Namen werden von GPUI-Stylern abgelehnt ([gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L60-L65)).
  - `list`, `uniform_list`, `v_virtual_list`, `h_virtual_list` brauchen eine **definite Höhe** vom Container; ein `flex_1()`-Stack ohne explizites `h(n)` rendert 0 px.
  - `Event`-Positionen und `on_size_change` sind **Fenster-px** (für Mischung mit `ScrollHandle`-px durch `settings().zoom` teilen).
  - Ältere Herdr-Builds fehlten teils `ScrollHandle`, `Textarea`/`TextareaState`, `drag_paths` oder `on_window_mouse_move` (sichtbar an den Feature-Guards in `ui.js`, `code.js`, `chat.js`, `routines.js`).
  - `TextDecoder` und `Buffer` können laut [hub.js](file:///home/alice/.config/herdr-app/mods/cockpit/hub.js#L294-L320) fehlen/leer sein (deshalb eigene `utf8Text()`-Implementierung in `hub.js`).
  - `herdr-app`-Socket-Reads werfen bei Leerlauf `"would block"` / `os error 35|11`, was man abfangen muss ([hub.js](file:///home/alice/.config/herdr-app/mods/cockpit/hub.js#L322-L326)).

### 2.6 Verifikations-Workflow: `check`, `shot`, Escape Hatch
- **`herdr-app check <mod folder>`**: Lädt die Mod einmal, prüft initiale Beschreibung, eager Elemente, virtuelle Listen, Motion, `link_handlers` und dass `link.js` `handleLink` exportiert. Führt `init()` aus (daher `checking()`!). Prüft **nicht** Layout-Größen, deferred Rows oder spätere async-Zustände.
- **`herdr-app shot [file.png]`**: Speichert das aktuelle App-Frame in physischer Fensterauflösung als PNG (funktioniert auch verdeckt/minimiert, ohne Screen-Recording-Permission). Achtet auf `HERDR_APP_HOME`.
- **Escape Hatch:** `ctrl-alt-shift-escape` (unüberschreibbar) legt Layout + `keys.json` als `*.reset-<time>` beiseite und springt auf `main`.
- **Shipped vs. Clone:**
  - `herdr-app do layout.clone '{"name":"main","as":"my-layout"}'` — kopiert Layout, Klicks, gespeicherte Options, setzt `cloned_from: { name, version }`, behält Mod-Referenzen.
  - `herdr-app do mod.clone '{"name":"files","as":"my-files"}'` — kopiert Mod-Ordner, schreibt eigene `mods/<name>/`-Asset-Pfade und selbst öffnende Overlay-Namen um.
  - Unbefugte Edits an Shipped-Dateien werden beim nächsten Start nach `<name>-edited` verschoben und durch die Originalversion ersetzt.

### 2.7 Abgleich mit `scripts/link.sh` in diesem Repo
Aktuell verlinkt [link.sh](file:///home/alice/Development/devops-geek/products/herdr-window/scripts/link.sh#L118-L135) **nur** die zwei Verzeichnisse:
- `layouts/*` → `~/.config/herdr-app/layouts/*`
- `mods/*` → `~/.config/herdr-app/mods/*`

(Ohne `.gitkeep`/versteckte Dateien; bestehende Ziele werden übersprungen; `--unlink` entfernt nur eigene Symlinks.)

**Lücken für ein vollwertiges eigenes Window:**
1. **`themes/`:** Eigene Themes (wie `cockpit-chat.json` / `cockpit-chat-light.json`) werden von `link.sh` nicht verlinkt.
2. **`fonts/` / `icons/`:** Layout-eigene Fonts können alternativ in `mods/<name>/fonts/` liegen (reist mit dem Mod mit — empfohlen in `AGENTS.md`). Falls globale Icons (`programs.json`) oder `~/.config/herdr-app/fonts/` genutzt werden, fehlen sie in `link.sh`.
3. **`keys.json`:** Darf **nicht** blind als Symlink ersetzt werden, da sie alle Layouts + User-Shortcuts hält (`layout:<name>`, `global`, `terminal`, `mod:*`). Braucht stattdessen ein Merge-Skript oder dokumentierte Snippets (wie bei `AGENTS.md` für geteilte Mods).
4. **`programs.json`:** Wird nicht verlinkt (optional, falls eigene Agent-Einträge/Icons definiert werden).
5. **Preview-Assets:** `preview: "layouts/<name>.svg"` funktioniert heute bereits, wenn die SVG direkt neben `<name>.json` in `layouts/` liegt (wie bei `cockpit.svg`). Alternative Pfade wie `mods/<name>/layout-preview.svg` (vgl. `herdr-powertools`) funktionieren ebenfalls über `mods/`.
6. **`settings.json`:** Wird von `herdr-app` live verwaltet — nicht symlinken, sondern höchstens über Doku/Options-Defaults steuern.

---

## 3. Anatomie des laufenden `cockpit`-Layouts

Primärquellen: [cockpit.json](file:///home/alice/.config/herdr-app/layouts/cockpit.json), [cockpit-chat.json](file:///home/alice/.config/herdr-app/layouts/cockpit-chat.json), [cockpit.svg](file:///home/alice/.config/herdr-app/layouts/cockpit.svg#L1-L40), [keys.json](file:///home/alice/.config/herdr-app/keys.json), [themes/cockpit-chat.json](file:///home/alice/.config/herdr-app/themes/cockpit-chat.json), [themes/cockpit-chat-light.json](file:///home/alice/.config/herdr-app/themes/cockpit-chat-light.json).

### 3.1 Root-Konfiguration von `cockpit.json`
- `titlebar: "none"`, `traffic_lights: [12, 16]` (macOS-Koordinaten, unter Linux ohne Wirkung)
- `background: "canvas"`, `terminal_padding: [14, 12]`, `divider: { width: 1, color: "border" }`
- **Kein eigenes `theme`, keine `colors`, keine `fonts`, keine `options`, kein `terminal_menu`, kein `toast`.** (Es erbt Theme/Fonts aus `settings.json` bzw. Herdr-Defaults.)
- `preview: "layouts/cockpit.svg"` (vorhanden)
- `link_handlers: ["cockpit"]` (URL-Regel `(?i)^https?://` in [mod.json](file:///home/alice/.config/herdr-app/mods/cockpit/mod.json#L5))
- **Floating-Block:**
  - `queue` (`edge: "right"`, `align: "center"`, `peek: 44`) → `cockpit` `{ app: "queue" }`

### 3.2 Node-Tree von `cockpit.json`
```text
root (row, bg: canvas, divider: 1px border, floating: [queue])
├── sidebar (column, px: 268, min: 44, max: 480, bg: chrome, resizable: false)
│   ├── brand (block, px: 46, window_drag: true)         → [SHIPPED] workspace-chrome
│   ├── cockpit-sidebar (block, weight: 1, min: 120)     → cockpit { app: "sidebar" }
│   └── sidebar-footer (block, px: 69)                   → [SHIPPED] workspace-chrome { footer: true }
└── main-area (column, resizable: false)
    ├── topbar (row, px: 42, resizable: false)
    │   ├── tabs (block, window_drag: true)              → [SHIPPED] tabs
    │   └── bell (block, px: 52, window_drag: true)      → cockpit { app: "bell" }
    ├── center (stack, active: "home", padding: 8)
    │   ├── home (row, gap: 8)
    │   │   ├── home-board (block, card: r10/b1/bg/sm)   → cockpit { app: "home" }
    │   │   └── home-agent (column, hidden: true, px: 600, min: 360, max: 1100)
    │   │       └── home-agent-card (column, card: r10/b1/bg/sm)
    │   │           ├── home-agent-head (block, px: 34)  → cockpit { app: "agent-head", place: "home" }
    │   │           └── home-agent-term (block)          → { agent: "focused" }
    │   ├── work (row, gap: 8, padding: 0)
    │   │   ├── view (stack, active: "main")
    │   │   │   ├── main (block)                         → { tab: "active", pane: { gap: 8, radius: 10, bg: background, lone: true, border: border, focus: solid, header: cockpit{app:"pane"} h30 top always } }
    │   │   │   └── agent (column, card: r10/b1/bg/sm)
    │   │   │       ├── agent-head (block, px: 34)       → cockpit { app: "agent-head", place: "work" }
    │   │   │       └── agent-term (block)               → { agent: "focused" }
    │   │   └── panel (row, hidden: true, px: 420, min: 280, max: 900, card: r10/b1/bg/sm, resizable: false)
    │   │       ├── panel-body (stack, active: "show")
    │   │       │   ├── show                             → cockpit { app: "show" }
    │   │       │   ├── review                           → cockpit { app: "review" }
    │   │       │   ├── runbook-panel                    → cockpit { app: "runbook", scope: "focused" }
    │   │       │   ├── files                            → [SHIPPED] files
    │   │       │   ├── changes                          → [SHIPPED] changes
    │   │       │   ├── project-files                    → cockpit { app: "files" }
    │   │       │   ├── project-changes                  → cockpit { app: "changes" }
    │   │       │   ├── search                           → cockpit { app: "search" }
    │   │       │   └── web                              → cockpit { app: "web" }
    │   │       └── activity (block, px: 44)             → cockpit { app: "activity", stack: "panel-body" }
    │   ├── inbox (block, card)                          → cockpit { app: "inbox" }
    │   ├── runbook (block, card)                        → cockpit { app: "runbook" }
    │   ├── todo (block, card)                           → cockpit { app: "todo" }
    │   ├── meetings (block, card)                       → cockpit { app: "meetings" }
    │   ├── monitor (block, card)                        → cockpit { app: "monitor" }
    │   ├── routines (block, card)                       → cockpit { app: "routines" }
    │   └── mail (block, card)                           → cockpit { app: "mail" }
    └── status (block, px: 34)                           → cockpit { app: "status" }
```

**Genutzte Shipped-Mods in `cockpit.json`:**
- `workspace-chrome` (2×: Header `brand` + Footer `sidebar-footer`)
- `tabs` (1×: `topbar`)
- `files` (1×: im `panel-body`-Stack neben `project-files`)
- `changes` (1×: im `panel-body`-Stack neben `project-changes`)

> **Hinweis zu `workspace.panels`:** [activity.js](file:///home/alice/.config/herdr-app/mods/cockpit/activity.js#L35-L49) schreibt beim Start Cockpit-eigene Panel-IDs in `shared("workspace.panels")` und entfernt sie in `close()` wieder. Aktuell enthält `shared.json` noch `["files","changes","show","review","runbook-panel","search","project-files","project-changes"]`.

### 3.3 Relevante Unterschiede zu `cockpit-chat.json`
| Aspekt | `cockpit.json` | `cockpit-chat.json` |
|---|---|---|
| **Theme** | Kein eigenes (erbt Settings/Default) | `{ light: "cockpit-chat-light", dark: "cockpit-chat" }` (beide in `themes/`) |
| **Root-Layout** | Kantenlos (`divider: 1px border`) | `padding: 8`, `gap: 8`; `sidebar` als abgerundete Card (`r10/b1/sm`, `min: 220`) |
| **Topbar** | `tabs` (shipped) + `bell` (`h42`) | Ein Block `chat-top` (`h56`) mit Tab-Pills & Overflow `+N` |
| **Primär-Stack** | `center` (active: `home`) | `screen` (active: `work`) |
| **Work-Ansicht** | `view`-Stack: `main` (Tab-Panes) vs. `agent` (`{agent: "focused"}`) | `view`-Stack: `chat` (Konversations-UI) vs. `tab` (Tab-Panes) |
| **Zusätzliche Screens** | — | `needs` (eigener Screen für offene Fragen) |
| **Panel-Stack** | 9 Einträge (`show`..`web`) | 11 Einträge: zusätzlich `code` (`{app: "code", panel: true}`) und `browser` (`{tab: "active"}`!) |
| **Statusleiste** | `status` (`px: 34`) als Command-Runner | Keine Statusleiste; `chat-top` übernimmt den Command-Runner (`commands.js`) |
| **Floating** | 1 Drawer: `queue` (`right`, `peek: 44`) | 2 Drawers: `side-peek` (`left`, `peek: 10`) + `panel-peek` (`right`, `peek: 10`) |
| **Pane-Resizing** | `work` ohne explizites `divider` | `work` mit `resizable: true` und unsichtbarem Hover-Divider (`#00000000` → `border`/`accent`) |

### 3.4 `layout:cockpit`-Keybindings aus [keys.json](file:///home/alice/.config/herdr-app/keys.json)
`layout:cockpit` definiert sowohl macOS- als auch Linux/PC-Tastenkürzel:

| Kategorie | PC/Linux-Binding | macOS-Binding | Aktion |
|---|---|---|---|
| **Navigation Screens** | `ctrl-alt-0` | `cmd-alt-0` | `cockpit.home` |
| | `ctrl-alt-1..7` | `cmd-alt-1..7` | `cockpit.go:inbox`, `runbook`, `todo`, `meetings`, `monitor`, `routines`, `mail` |
| **Panel-Steuerung** | `alt-shift-b` | `cmd-alt-b` | `cockpit.panel` (Toggle) |
| | `ctrl-shift-f1..f6` | `ctrl-cmd-1..6` | `cockpit.panel:show`, `review`, `runbook`, `files`, `changes`, `search` |
| **Agenten & Fokus** | `alt-shift-a` | `cmd-alt-a` | `cockpit.agent-view` |
| | `ctrl-shift-j` | `cmd-j` | `cockpit.next-waiting` |
| | `ctrl-shift-h` | `cmd-shift-j` | `cockpit.next:blocked` |
| | `ctrl-shift-u` | `cmd-shift-u` | `cockpit.next:done` |
| | `ctrl-shift-r` | `cmd-r` | `cockpit.recap` |
| | `alt-shift-r` | `cmd-alt-r` | `cockpit.resume` |
| | `alt-shift-q` | `cmd-alt-q` | `cockpit.queue` |
| **Aktionen & Suche** | `ctrl-shift-p` | `cmd-shift-p` | `cockpit.palette` *(überschreibt global `app.palette`)* |
| | `ctrl-?` / `ctrl-shift-/` | `cmd-/` | `cockpit.keys` *(überschreibt global `app.help`)* |
| | `ctrl-shift-g` | `cmd-p` | `cockpit.goto` |
| | `alt-shift-f` | `cmd-shift-f` | `cockpit.search` *(überschreibt global `project-search.toggle`)* |
| | `alt-shift-g` | `cmd-g` | `cockpit.pr` |
| | `ctrl-shift-i` | `cmd-l` | `cockpit.ticket` |
| **Pane-Resize** | `alt-shift-<dir>` & `ctrl-alt-<dir>` | — | `pane.resize:up/down/left/right` |

> **Auffälligkeit in `global`:** `keys.json` enthält globale Bindings für fremde Mods (`tabs-names`, `project-search`, `mark-agents-unread`, `file-explorer`, `hide-names`, `go-to`, `quick-actions`, `agent-usage`, `picker`). Bei einem eigenen Layout muss geprüft werden, welche `global`-Keys gewollt sind vs. aus früheren Layout-Tests (`herdr-powertools` etc.) stammen.

---

## 4. Architektur & Abhängigkeiten von `mods/cockpit/`

### 4.1 Single-Mod / Multi-View-Pattern
- **[main.js](file:///home/alice/.config/herdr-app/mods/cockpit/main.js):** Einziger `View`-Einstiegspunkt. Liest `props().app`, wählt die Implementierung aus `VIEWS` ([views.js](file:///home/alice/.config/herdr-app/mods/cockpit/views.js)) — Fallback: `APP` aus [mod.js](file:///home/alice/.config/herdr-app/mods/cockpit/mod.js) (bei Einzel-Packages) bzw. [placeholder.js](file:///home/alice/.config/herdr-app/mods/cockpit/placeholder.js).
- **Lebenszyklus & Taktung (`main.js#L26-L41`):** Jede Kopie registriert sich über `enter()`/`leave()` in [front.js](file:///home/alice/.config/herdr-app/mods/cockpit/front.js) (`globalThis.cockpitCopies`) und besitzt genau **einen** 1-Sekunden-Timer (`beat` + optional `view.tick(cx, now)`). So erkennen andere Kopien verworfene Instanzen nach einem Layout-Wechsel (`ALIVE_MS = 3000`).
- **Command-Routing & Einmal-Tokens ([person.js](file:///home/alice/.config/herdr-app/mods/cockpit/person.js)):** `nextCommand()` liefert `<command>~<32-hex-key>` für Klicks/Menüs/Palette; externe Shell-Aufrufe (`herdr-app do`) tragen keinen Token und dürfen laut `person.js` nur navigieren, nicht destruktiv handeln. `cockpit.key:<stroke>` ist nur bei `COCKPIT_SANDBOX` + `COCKPIT_TEST_KEYS=1` aktiv.
- **Command-Runner-Kopplung ([commands.js](file:///home/alice/.config/herdr-app/mods/cockpit/commands.js#L22-L23)):** Eine immer sichtbare View führt die Layout-weiten `cockpit.*`-Commands aus (`RUNNER = { cockpit: "status", "cockpit-chat": "chat-top" }`).
- **Shared Subscriptions ([feed.js](file:///home/alice/.config/herdr-app/mods/cockpit/feed.js)):** `sharing(hub.subscribe)` dedupliziert Hub-Subscriptions (`agents`, `home`, `queue`) über `globalThis.cockpitFeeds` innerhalb desselben Fensters; eine Copy hält den Socket und gibt Werte an alle anderen weiter.
- **Design-System ([ui.js](file:///home/alice/.config/herdr-app/mods/cockpit/ui.js)):** 1.884 Zeilen shadcn-inspirierte Primitives (`RADIUS`, `TEXT`, `tokens()`, `Button`, `Badge`, `Card`, `Tabs`, `Table`, `ListRow`, `HoverCard`, `Command`, `AlertDialog`, `Toaster`, `Flashes`, `AgentLogo`, `SourceChips`, etc.). Abstrahiert zusätzlich Mac- vs. PC-Keycaps (`keyStyle()`) anhand von `cockpit`'s `config.json` oder `window().platform`.
- **Layout-Erkennung ([screens.js](file:///home/alice/.config/herdr-app/mods/cockpit/screens.js#L20-L56)):** Kennt `cockpit` (`stack: "center"`) und `cockpit-chat` (`stack: "screen"` mit innerem `view`-Stack). Klone (`cloned_from` oder Prefix `cockpit-*`/`cockpit-chat-*`) erben die jeweilige Basis-Zuordnung.

### 4.2 Analyse von [hub.js](file:///home/alice/.config/herdr-app/mods/cockpit/hub.js)
- **Installations-Descriptor:** Liest `${appHome()}/cockpit.json` (3 s Cache). Vorliegende Installation: [cockpit.json](file:///home/alice/.config/herdr-app/cockpit.json) → lokales Binary (`~/.local/share/cockpit/herdr/bin/cockpit`), `cache: ~/.cache/cockpit`, `home: ~`, `version: "1.10.9"`, `env: {}` (kein Remote-Runner).
- **Protokoll:** TCP-Verbindung (via `import net from "net"`) zu `host:port` aus `${cache}/hub.json` (Token-Authentifizierung, **zeilenbasiertes JSON**). Eine Anfrage pro Connection für `request(op, fields)` (`ping`, `act`, `view`, `search`, `go`, `fetch`, `events`, `history`), langlebige Socket-Verbindung mit Keepalive (30 s) für `subscribe(cx, { views, docs, notify, focus })`.
- **Auto-Start & Stop-Guard:** Wenn `hub.json` fehlt oder der Ping scheitert, startet `startHub()` `cockpit hub start` über `env` (mit `HOME`, `HERDR_APP_HOME`, `COCKPIT_FRONTEND=app`). Respektiert `${cache}/hub.stopped` (durch `cockpit hub stop` gesetzt) — dann startet nichts automatisch neu. Bei Fehlschlag 30 s Cooldown.
- **Watchdog & Reload-Hygiene:** Jede Load zählt über `globalThis.cockpitHubLoads`. Ein Watchdog pingt alle 12 s (bzw. 3 s bei Fehler), parkt Subscriptions verstorbener Copies (`GONE_MS = 10 s`), schließt Sockets alter Loads (`STRAY_MS = 90 s`) und reconnected bei Hub-Neustarts mit Backoff (250 ms → 5 s).
- **`herdr-app check`-Schutz:** Alle Aufrufe prüfen `checking()` und lehnen mit Hinweis ab, damit beim Check nichts gestartet wird.
- **Remote-Client-Modus:** Falls `cockpit.json` `machine` + `host` setzt, erlaubt `hub.js` nur `REMOTE_READS` (`ping`, `view`, `search`, `fetch`, `events`, `history`, `shown`), lokale Fokus-Navigation sowie ausgewählte `RUNNER_ACTS` (`review`: `send`/`walkthrough`/`stop_walkthrough`; `runbook`: `done`/`set`/`add`/`undo`/`run_step`).
- **Spezialfall `open_url`:** Wird nicht an den Hub delegiert, sondern direkt über `open`/`rundll32`/`xdg-open` im Fenster ausgeführt (damit macOS den Browser in den Vordergrund bringt).
- **Bug-/Install-Handling:** `isNotInstalled()` prüft die Fehlermeldung für `NOT_INSTALLED`; Einzel-Packages rendern dann `installPanel()`. Sonstige Ausfälle landen in `globalThis.cockpitHubFailure` (10 min sichtbar in `Status`/`HubDown`).

### 4.3 Vollständige Klassifikation aller 39 Views aus [views.js](file:///home/alice/.config/herdr-app/mods/cockpit/views.js)

Legende:
- **Lokal / Herdr-API** — ohne laufenden Cockpit-Hub voll funktionsfähig (ggf. mit `git`/`rg`/`sh`/Dateisystem).
- **Hybrid** — Grundfunktion lokal/über `herdr`, erweiterte Funktionen über Hub oder `cockpit`-Config.
- **Hub-abhängig** — benötigt TCP-Hub (`hub.js`), Hub-Views, MCP oder `cockpit`-CLI zwingend.

| View-Key (`props.app`) | Datei | Klassifikation | Zentrale Imports / Abhängigkeiten | Begründung |
|---|---|---|---|---|
| `activity` | [activity.js](file:///home/alice/.config/herdr-app/mods/cockpit/activity.js) | **Lokal / Herdr-API** | `herdr` (`layout`, `shared`, `panes`, `focused`), `browser.js`, `web.js`, `status.js` | Reine Icon-Leiste für `panel-body`-Stack + `badge.*` aus `shared()`. |
| `pane` | [pane.js](file:///home/alice/.config/herdr-app/mods/cockpit/pane.js) | **Hybrid** | `herdr` (`panes`, `spaces`, `run`), `editor.js`, `hub.js` (nur `fork`) | Header, Split/Zoom/Close/Rename & Open-in-Editor sind lokal; nur „Fork session“ ruft `hub.act("agents", "fork")`. |
| `files` | [files.js](file:///home/alice/.config/herdr-app/mods/cockpit/files.js) | **Lokal / Herdr-API** | `herdr` (`exec`, `watchFolder`, `shared`), `hub.tool` (nur OS-Pfad-Helper), `projects.js`, `goto.js` | Listet Dateien via `sh`, Git-Markierungen via `git`, Watch via `watchFolder()`. |
| `changes` | [git.js](file:///home/alice/.config/herdr-app/mods/cockpit/git.js) | **Lokal / Herdr-API** | `herdr` (`exec`, `readTextFile`, `shared`), `projects.js`, `gitlog.js`, `diff.js`, `hub.openUrl` | Komplettes Git-Panel (Work, Hunks, Commit, History-Lanes, Refs, Stashes) über lokales `git`. |
| `search` | [search.js](file:///home/alice/.config/herdr-app/mods/cockpit/search.js) | **Lokal / Herdr-API** | `herdr` (`exec`, `readTextFile`, `writeTextFile`, `shared`), `grep.js`, `diff.js` | Projekt-Suche & Replace-Preview mit `rg` (Fallback: `git grep`). |
| `goto` | [goto.js](file:///home/alice/.config/herdr-app/mods/cockpit/goto.js) | **Lokal / Herdr-API** | `herdr` (`exec`, `openOverlay`, `shared`), `hub.tool`, `match.js`, `projects.js` | Fuzzy-Dateifinder via `git ls-files` (Fallback: `find`), 60 s Cache. |
| `code` | [code.js](file:///home/alice/.config/herdr-app/mods/cockpit/code.js) | **Hybrid** | `gpui-base` (`Editor`/`EditorState`/`TextView`), `herdr` (`exec`, `readTextFile`, `writeTextFile`, `watchFolder`), `hub.js` | Editor + Markdown-Preview lokal; „Ask the agent“ / Hub-Integration nutzt `hub.js`. |
| `reader` | [reader.js](file:///home/alice/.config/herdr-app/mods/cockpit/reader.js) | **Lokal / Herdr-API** | `herdr` (`readTextFile`, `openOverlay`, `closeOverlay`), `ui.js` (`Markdown`) | Liest Datei/Text als Overlay-Fenster mit Copy-Button. |
| `menu` | [menu.js](file:///home/alice/.config/herdr-app/mods/cockpit/menu.js) | **Lokal / Herdr-API** | `herdr` (`props`, `run`, `closeOverlay`), `ui.js` | Generisches Kontextmenü, dispatches `cockpit.<command>`. |
| `kit` | [kit.js](file:///home/alice/.config/herdr-app/mods/cockpit/kit.js) | **Lokal / Herdr-API** | `herdr` (`props`, `closeOverlay`), `ui.js` | UI-Design-Kit-Galerie auf Sample-Daten. |
| `palette` | [palette.js](file:///home/alice/.config/herdr-app/mods/cockpit/palette.js) | **Hybrid** | `herdr` (`commands`, `layouts`, `keys`, `spaces`, `agents`, `terminals`, `run`), `hub.js` (`search`) | Herdr-Commands, Spaces, Keys & Agents sind lokal; übergreifende Cockpit-Suche (`FOUND`) braucht Hub. |
| `sidebar` | [sidebar.js](file:///home/alice/.config/herdr-app/mods/cockpit/sidebar.js) | **Hybrid** (stark Hub-lastig) | `herdr` (`spaces`, `agents`, `machines`, `hc`, `panes`, `terminals`, `setAgentOrder`), `hub.js`, `agentsui.js`, `notify.js` | Spaces/Tabs/Machines sind lokal; App-Badges (`todo`, `inbox`, `monitor`, `routines`, `meetings`, `mail`), Fragen, Quotas, Recap & System-Toasts kommen vom Hub. |
| `status` | [status.js](file:///home/alice/.config/herdr-app/mods/cockpit/status.js) | **Hybrid** (Hub-lastig) | `herdr` (`run`, `notify`), `hub.js`, `feed.js`, `commands.js` | Runner für `cockpit.*`-Commands; Stage-Counts, PR/Ticket-Links, Queue & Lost-Agents kommen vom Hub (`agents`, `home`, `queue`). |
| `bell` | [bell.js](file:///home/alice/.config/herdr-app/mods/cockpit/bell.js) | **Hub-abhängig** | `hub.js`, `feed.js` (`agents`, `home`), `fleet.js` | Wartende Agents inkl. Fragen & `waits.text` über Hub-Feed. |
| `agent-head` | [agent-head.js](file:///home/alice/.config/herdr-app/mods/cockpit/agent-head.js) | **Hybrid** (Hub-lastig) | `herdr` (`focused`, `run`, `closeOverlay`), `hub.js`, `feed.js`, `fleet.js` (`agentAct("interrupt")`) | Grundheader/Zurück-Button lokal; Interrupt, PR/Ticket-Chips, Recaps & Stage-Daten über Hub. |
| `home` | [home.js](file:///home/alice/.config/herdr-app/mods/cockpit/home.js) | **Hub-abhängig** | `hub.js`, `feed.js` (`agents`, `home`, `queue`), `start.js`, `usage.js`, `doctor.js` | Dashboard, Overview-Karten, Next-Move-Fragen, 4+1-Spalten-Board, Lost-Agents & Spend-Tile. |
| `queue` | [queue.js](file:///home/alice/.config/herdr-app/mods/cockpit/queue.js) | **Hub-abhängig** | `herdr` (`placement`, `focused`, `shared`), `hub.js`, `feed.js` (`agents`, `home`, `queue`) | Prompt-Queue (speichert/sendet Follow-ups über `hub.act("queue", ...)`). |
| `review` | [review.js](file:///home/alice/.config/herdr-app/mods/cockpit/review.js) | **Hub-abhängig** | `hub.js`, `feed.js`, `diff.js`, `sendto.js`, `code.js` | Branch/PR-Diffs, Kommentare an Agenten & „Walkthrough“ via Headless-Agent im Hub. |
| `show` | [show.js](file:///home/alice/.config/herdr-app/mods/cockpit/show.js) | **Hub-abhängig** | `hub.js`, `plot.js`, `diagram.js`, `diff.js`, `codeblock.js` | Rendert MCP-`show`-Blöcke (Charts, Mermaid/Flow, Tabellen, CI, Fragen, Blueprint) über den Hub. |
| `inbox` | [inbox.js](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js) | **Hub-abhängig** | `hub.js`, `feed.js`, `start.js`, `startform.js` | GitHub-PRs, Reviews, Linear-Tickets, Alerts, Worktrees via Hub-Push (`inbox`). |
| `runbook` | [runbook.js](file:///home/alice/.config/herdr-app/mods/cockpit/runbook.js) | **Hub-abhängig** | `hub.js`, `feed.js`, `ui.js` (`Markdown`) | Runbooks & Schritt-Ausführung (`run_step`, `done`, `set`, `add`) via Hub. |
| `todo` | [todo.js](file:///home/alice/.config/herdr-app/mods/cockpit/todo.js) | **Hub-abhängig** | `hub.js` (`subscribe` auf `todo`) | To-do-Liste mit Drag-Reorder, Undo, Ticket-/URL-Erkennung via Hub. |
| `meetings` | [meetings.js](file:///home/alice/.config/herdr-app/mods/cockpit/meetings.js) | **Hub-abhängig** | `hub.js` (`subscribe` auf `meetings`), `gpui-base` (`TextView`) | Kalender-Events, Briefings & Join-Links via Hub. |
| `monitor` | [monitor.js](file:///home/alice/.config/herdr-app/mods/cockpit/monitor.js) | **Hub-abhängig** | `hub.js` (`act`), `herdr` (`openOverlay`) | Prod-Monitore, Alerts, Error-/p95-Verläufe, Rollback/Fix via Hub. |
| `monitor-window` | [monitor.js](file:///home/alice/.config/herdr-app/mods/cockpit/monitor.js) | **Hub-abhängig** | wie `monitor` (`keep: true` Window) | Abgekoppeltes Release-Fenster aus `monitor.js`. |
| `routines` | [routines.js](file:///home/alice/.config/herdr-app/mods/cockpit/routines.js) | **Hub-abhängig** | `hub.js`, `reader.js`, `models.js` | Geplante/eventgetriggerte Agent-Routinen, Kosten & Run-Historie via Hub. |
| `mail` | [mail.js](file:///home/alice/.config/herdr-app/mods/cockpit/mail.js) | **Hub-abhängig** | `hub.js` (`mail`, `mail-thread`), `gpui-base` (`TextView`) | Postfach mit sanitisiertem HTML-Thread, Reply-Drafts via Agent & Archive über Hub. |
| `recap` | [recap.js](file:///home/alice/.config/herdr-app/mods/cockpit/recap.js) | **Hub-abhängig** | `agentsui.js` (`AgentsModel`), `usage.js` | Popup mit Agent-Recaps, Stage-Tabs & Wochen-Zeitkonto (Ledger) vom Hub. |
| `usage` | [usage.js](file:///home/alice/.config/herdr-app/mods/cockpit/usage.js) | **Hub-abhängig** | `hub.js` (`usage`), `pace.js` | Quotas, Pace-Prognose, Token- & Kostenschätzung vom Hub. |
| `needs` | [needs.js](file:///home/alice/.config/herdr-app/mods/cockpit/needs.js) | **Hub-abhängig** | `agentsui.js`, `hub.js` (auch Routines) | Eigener Screen für wartende Agent-Fragen & Routine-Fehler (`cockpit-chat`). |
| `chat` | [chat.js](file:///home/alice/.config/herdr-app/mods/cockpit/chat.js) | **Hub-abhängig** | `hub.js`, `agentsui.js`, `chatstart.js`, `picks.js`, `paste.js`, `next-steps.js` | 3.544 Zeilen: Konversations-Frontend (getriebene/lesbare Agent-Sessions, Bilder, Modi). |
| `chat-top` | [chat-top.js](file:///home/alice/.config/herdr-app/mods/cockpit/chat-top.js) | **Hybrid** | `herdr` (`spaces`, `agents`, `focused`, `layout`), `hub.js`, `commands.js`, `browser.js` | Tab-Pills & Command-Runner für `cockpit-chat`; Browser-/Session-Sync über Hub. |
| `side-peek` | [side-peek.js](file:///home/alice/.config/herdr-app/mods/cockpit/side-peek.js) | **Hybrid** (Hub-lastig) | `herdr` (`shared`, `focused`, `spaces`), `hub.js`, `feed.js`, `agentsui.js`, `usage.js` | Linker Edge-Drawer (`cockpit-chat`); nutzt Hub-Stages, Quotas & Settings-Link. |
| `panel-peek` | [panel-peek.js](file:///home/alice/.config/herdr-app/mods/cockpit/panel-peek.js) | **Hub-abhängig** | `show.js`, `hub.js`, `commands.js` | Rechter Edge-Drawer (`cockpit-chat`); kapselt `Show` bei geschlossenem Panel. |
| `start` | [start.js](file:///home/alice/.config/herdr-app/mods/cockpit/start.js) | **Hub-abhängig** | `hub.js` (`fetch start_work`, view `start`), `startform.js`, `picks.js` | Dialog zum Planen & Starten von Worktree + Space + Agent via Hub. |
| `settings` | [doctor.js](file:///home/alice/.config/herdr-app/mods/cockpit/doctor.js) | **Hub-abhängig** | `hub.cockpit(["doctor", "--json"])`, `hub.act("options"\|"doctor")`, `update.js` | Cockpit-`config.json`, `doctor`-Checks + Fixes, Agent-Capabilities, Update-Check. |
| `diagnostics` | [doctor.js](file:///home/alice/.config/herdr-app/mods/cockpit/doctor.js) | **Hub-abhängig** | wie `settings` | Alias auf `Settings` ([views.js](file:///home/alice/.config/herdr-app/mods/cockpit/views.js#L42)). |
| `web` | [web.js](file:///home/alice/.config/herdr-app/mods/cockpit/web.js) | **Hub-abhängig** | `hub.js`, `slot.js`, `herdr` (`layout`, `shared`, `focused`) | Slot-Koordinaten für externes Chromium-Seitenfenster, gesteuert über Hub (`cockpit.web.model`). |
| `update` | [update.js](file:///home/alice/.config/herdr-app/mods/cockpit/update.js) | **Hub-abhängig** | `hub.js`, `readTextFile(${cache}/update.json)` | Self-Update-Dialog & Release-Notes für `quaresc/cockpit`. |

> **Zählung:** 39 Keys in `VIEWS` (38 eigene Implementierungen + Alias `diagnostics → settings`): **8 rein lokal / Herdr-API** (`activity`, `files`, `changes`, `search`, `goto`, `reader`, `menu`, `kit`), **8 Hybrid** (`pane`, `code`, `palette`, `sidebar`, `status`, `agent-head`, `chat-top`, `side-peek`) und **23 Hub-abhängig**.

*(Nicht als eigenständiger Mod-Eintrag geprüft: `cockpit`'s interne Hilfsmodule wie `diff.js`, `plot.js`, `diagram.js`, `codeblock.js`, `gitlog.js`, `grep.js`, `match.js`, `editing.js`, `models.js`, `pace.js`, `picks.js`, `startform.js`, `sendto.js`, `fresh.js`, `browser.js`, `slot.js`, `textlinks.js`, `paste.js`, `next-steps.js`, `chatstart.js`.)*

---

## 5. Relevante Muster aus `main`, `herdr-powertools` & Systemzustand

Primärquellen: [main.json](file:///home/alice/.config/herdr-app/layouts/main.json), [herdr-powertools.json](file:///home/alice/.config/herdr-app/layouts/herdr-powertools.json), [settings.json](file:///home/alice/.config/herdr-app/settings.json), [shared.json](file:///home/alice/.config/herdr-app/shared.json).

### 5.1 Deklarative `options` + `set` & `corners` ([main.json](file:///home/alice/.config/herdr-app/layouts/main.json#L4-L162), [herdr-powertools.json](file:///home/alice/.config/herdr-app/layouts/herdr-powertools.json#L10-L202))
- **Standard-`main`-Pattern:** Ein `sheet`-Container (`background: "background"`, `corners: { radii: [11, 11, 11, 11], outside: "chrome" }`) liegt eingerückt in `work-body` mit `sheet-right-margin` (`8px`) und `work-bottom` (`8px`). So entsteht die charakteristische „Blatt auf Chrome“-Optik.
- **`pane_gaps`-Option (`off | 4 | 8 | 12`):** Patcht über `set` gleichzeitig:
  - `sheet`: entfernt `corners`, setzt `background: "chrome"`, `gap: N`, `divider: null`
  - `main`: setzt `background: "chrome"`, `content.pane.gap: N`, `border: 1px border`, `corners: [11,11,11,11] outside: "chrome"`
  - `panel`: bekommt eigene `corners: [11,11,11,11] outside: "chrome"`, `padding: 0`
- **Weitere `main`-Optionen:** `sidebar_button` (`rail | hide`), `space_marks` (`color | letter`), `helpers` (`show | folded`).
- **`herdr-powertools`-Erweiterung:** Fügt zusätzlich die Option **`agents`** (`list | spaces`) hinzu — schaltet `agents`-Block auf `size: { px: 0 }, min: 0` und entfernt `sidebar-lists.divider`, wenn Agents direkt unter ihren Spaces angezeigt werden.
- **Pane-Header-Muster:** `main.json` und `herdr-powertools.json` nutzen `program_background: true`, `focus_lone: false`, `veil: 0.15` (`main`) bzw. `0.3` (`herdr-powertools`), `height: 32` (`sheet-pane` / `pane-names`). Das lässt alternative Fullscreen-Programme (nvim, htop etc.) bis in den Header fließen und dimmt inaktive Split-Panes sanft ab.

### 5.2 Architekturmuster aus `herdr-powertools.json`
- **Headless-Blocks (`size: { px: 0 }`) für Hintergrundlogik & Hotkeys:**
  - `machine-stats` (`props: { headless: true }`, `hidden: true`)
  - `search-keys` (`mod: "project-search"`, `props: { keys: true, show: { stack, child, panel } }`)
  - `holiday-goodies` (`props: { headless: true }`)
  - *(Saubere Technik, um globale Tasten/Background-Polling von sichtbaren UI-Blöcken zu trennen.)*
- **Kompakte Statusleiste (`px: 28`):** `status` (`hide-names` als Feature-Toggle) + optionale Mini-Widgets (`spotify-mini` hidden, `back-and-forward` `76px`, `quick-actions` `34px`).
- **Root-Hooks vollständig genutzt:** `title: "Power Tools"`, `preview: "mods/powertools-settings/layout-preview.svg"`, `cloned_from: { name: "main", version: "0.1.19" }`, `link_handlers: ["editor-links"]`, `toast: "toast-names"`, `terminal_menu: "pane-menu"`.
- **Modulare Trennung statt Monolith:** Im Gegensatz zu `cockpit` (1 großer Mod) teilt `herdr-powertools` seine Features in fokussierte Einzel-Mods (`spaces-sidebar`, `mark-agents-unread`, `file-explorer`, `git-panel`, `database-explorer`, `project-search`, `issues`, `agent-usage`, `back-and-forward`, `quick-actions`, `side-names`, `tabs-names`, `pane-names`, `hide-names`, `toast-names`, `pane-menu`).
- **Optionale versteckte Blöcke:** `usage-side`, `database`, `issues`, `spotify-status` starten `hidden: true` und lassen sich bei Bedarf einblenden (in Herdr-App laut `AGENTS.md` auch fehlertolerant, falls ein optionales Mod fehlt).

### 5.3 Beobachtungen aus [settings.json](file:///home/alice/.config/herdr-app/settings.json)
```json
{
  "zoom": 1,
  "sounds": { "enabled": true },
  "font_ligatures": false,
  "minimum_contrast": 1,
  "updates": "off",
  "layouts": {
    "herdr-powertools": {
      "sidebar_button": "rail",
      "space_marks": "letter",
      "agents": "spaces"
    }
  }
}
```
- **Kein globales `theme`/`font`/`font_size`** gesetzt → `cockpit` läuft aktuell mit Herdr-Defaults (System-Appearance + `graphite`/`paper`, `JetBrains Mono` 14 px, `Geist`).
- **`updates: "off"`** — bewusste Entscheidung, App-Updates manuell zu steuern.
- **`minimum_contrast: 1`**, **`font_ligatures: false`**, **`zoom: 1`**, **`sounds.enabled: true`**.
- Nur für `herdr-powertools` existieren gespeicherte Layout-Options (`rail`, `letter`, `agents: "spaces"`). Das liefert einen klaren Hinweis auf persönliche Präferenzen (kompakter Rail-Toggle, Buchstaben-/Emoji-Space-Marks, Agents unter ihren Spaces).

### 5.4 Beobachtungen aus [shared.json](file:///home/alice/.config/herdr-app/shared.json) (strukturell, ohne Secrets)
- **Aktives Layout:** `"layout": "cockpit"`.
- **Multi-Machine-Fleet:** Drei aktive Maschinen:
  - Lokal (`""`, Linux)
  - `remote-a` (macOS, Pfad-Muster `/Users/alice/...`)
  - `remote-b` (Linux, Pfad-Muster `/home/alice/...`)
- **Installierte Agents je Maschine (`new-menu.agents`, 19 bekannte Agents insgesamt):**
  | Maschine | Installierte Agents (`installed: true`) |
  |---|---|
  | Lokal (`""`) | `claude` (Claude Code), `opencode` (OpenCode), `cursor` (`agent`), `grok` (Grok), `antigravity` (`agy`) |
  | `remote-a` | `cursor` (`agent`) |
  | `remote-b` | `claude` (Claude Code), `cursor` (`agent`), `antigravity` (`agy`) |
- **Space-Organisation (`space.folders`):** Hierarchische Ordnerstruktur aus `spaces-sidebar`:
  - `Fremd Projekte` (1 Space)
  - `Projects` (1 Space)
  - `Applications` (2 Spaces, z. B. Produkt-Repos)
  - `Websites` (6 Spaces, `folded: true`, Kunden- & eigene Hugo-Seiten)
  - Plus ungruppierte Root-Spaces inkl. `remote-a/...` und `remote-b/...`.
- **Cockpit-Zustand:** `cockpit.app: "work"`, `cockpit.agents.group: "ticket"`, `cockpit.chat.sidebar: true`, `cockpit.web.model.enabled: false` (Side-Browser deaktiviert/nicht installiert), `cockpit.pins: []`, 9 Spaces in `cockpit.spaces.folded`.
- **Historie/Ausprobierte Layouts (Spuren in `shared.json`):** `win98.*`, `powertools.features`, `holiday-goodies`, `agent-usage.pollSources`, `quick-actions.*`, `skillshare.*`, `t3.*`/`t3-tabs.*`, `over9k.*` — die Installation dient klar als aktives Testfeld mehrerer Community-Layouts.

---

## 6. Offene Architektur- & Design-Fragen für `/grill-with-docs`

Konkrete Entscheidungsachsen auf Basis der Faktenlage (ohne Entscheidungen vorwegzunehmen):

1. **Verhältnis zum Cockpit-Hub (`v1.10.9`):**
   - Soll das eigene Window **komplett ohne Cockpit-Hub** laufen (nur `herdr`-API + lokale CLIs wie `git`, `rg`, `hc`), **optional/hybrid** mit Hub-Views andocken, oder **fest auf Cockpit aufsetzen**?
   - Davon hängt direkt ab, welche der 23 Hub-abhängigen Views (`home`, `inbox`, `runbook`, `todo`, `meetings`, `monitor`, `routines`, `mail`, `show`, `review`, `queue`, `recap`, `usage`, `chat`, `needs`, `start`, etc.) überhaupt Teil des Zielbilds sind.
2. **Mod-Architektur (Monolith vs. Einzel-Mods vs. Shipped-Reuse):**
   - Welche Teile übernehmen wir unverändert von **Shipped-Mods** (`sheet-side`, `sheet-tabs`, `sheet-pane`, `workspace-chrome`, `tabs`, `files`, `changes`)?
   - Sollen eigene Erweiterungen als **fokussierte Einzel-Mods** (Muster `herdr-powertools`, z. B. `my-sidebar`, `my-pane`, `my-status`) oder als **Multi-View-Mod** (Muster `cockpit`) gebaut werden?
   - Soll `cockpit`'s bestehendes `mods/cockpit/` nur über `props.app` referenziert werden (Achtung: Abhängigkeit von externem Paket/Updates), oder sollen benötigte Teile (`files`, `git`, `search`, `goto`, `code`) geklont/neu gebaut werden?
3. **Informationsarchitektur & Primär-Workflow:**
   - Startbildschirm / Default-Screen: Direkt **Work/Terminal** (wie `main`/`herdr-powertools`), ein **Agent-Board/Home** (wie `cockpit`), oder eine **Chat/Reading-View** (wie `cockpit-chat`)?
   - **Agents-Platzierung in der Sidebar:** Eigene Liste vs. unter ihren Spaces (vgl. `settings.json` bei `herdr-powertools`: `agents: "spaces"`) — oder als deklarative Option umschaltbar?
   - **Space-Ordnerstruktur (`space.folders`):** Sollen die bestehenden Gruppierungen (`Fremd Projekte`, `Projects`, `Applications`, `Websites`) und Multi-Machine-Sektionen (`local`, `remote-a`, `remote-b`) direkt unterstützt werden?
   - **Topbar & Statusbar:** Shipped `tabs` + `bell` oder kompakte eigene Topbar? Braucht es eine Statusleiste (`28–34 px`) für schnelle Toggles, Agent-Counts, Branch/Links oder Command-Runner?
4. **Seitenpanel, Editor & Interaktion:**
   - Welche Panels gehören in den `panel-body`-Stack (z. B. `files`, `changes`/`git`, `search`, `show`, `review`, `code`, `runbook`)?
   - Braucht es ein eigenes `terminal_menu`, `link_handlers` (z. B. Datei:Zeile im Editor öffnen statt URLs im Seitenbrowser) oder ein eigenes `toast`-Mod?
   - Sollen Floating-Drawers (`peek` wie `queue`/`side-peek`/`panel-peek`) oder `keep: true`-Windows genutzt werden?
5. **Optik, Theme, `corners` & Layout-`options`:**
   - Klassische Karten-Optik (`cockpit`: `r10`, `border: 1px`, `shadow: sm` auf `canvas`) vs. „Blatt auf Chrome“ (`main`: `corners`, `veil`, `program_background: true`, `focus_lone: false`)?
   - Eigenes Theme (`themes/<name>.json`, light + dark) oder bewusst offen lassen, sodass `settings.json`/Theme-Picker regeln?
   - Welche Laufzeit-Optionen sollen unter *Settings → Look* als `options`/`set` konfigurierbar sein (z. B. `pane_gaps`, `sidebar_button`, `space_marks`, `agents`, `helpers`)?
6. **Tastenkürzel & Plattform-Scope:**
   - Nur Linux/PC-Bindings oder Cross-Platform (macOS `remote-a` + Linux lokal/`remote-b`)?
   - Wie gehen wir mit der bestehenden `keys.json` um (Altlasten in `global` vs. Konflikte mit `layout:cockpit` wie `alt-shift-f`, `ctrl-shift-p`, `ctrl-?`)?
7. **Repository- & Deployment-Konvention (`scripts/link.sh`):**
   - Wie werden `themes/`, ggf. `programs.json`, `fonts/` (lieber in `mods/<name>/fonts/` bündeln?), Preview-SVGs und `keys.json`-Snippets versioniert und installiert, ohne die Live-`keys.json`/`settings.json` zu überschreiben?
   - Wie verankern wir `herdr-app check` + `herdr-app shot` als Qualitäts-Gate für Änderungen?
8. **Agent-Integration (`claude`, `opencode`, `cursor`/`agent`, `grok`, `agy`):**
   - Braucht das eigene Window spezielle Darstellung/Shortcuts für die konkret genutzten Agents (inkl. Status-Mapping, `pinned`, Sub-Agents/Helpers)?
   - Sollen `mcp`-/`show`-Daten (z. B. `cockpit_show`) weiterhin im Seitenpanel anzeigbar sein, oder werden Artefakte/Pläne rein dateibasiert (`code`/`reader`/`files`) konsumiert?

---

## Anhang: Primärquellen-Verzeichnis

| Datei | Gelesen | Bemerkung |
|---|---|---|
| [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md) | vollständig (Zeilen 1–1516, in 4 Chunks) | Laufzeit-Doku der installierten `herdr-app` |
| [AGENTS.local.md](file:///home/alice/.config/herdr-app/AGENTS.local.md) | geprüft | Existiert aktuell nicht |
| [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts) | vollständig (Zeilen 1–564) | Exakte TS-Signaturen der `herdr`-API |
| [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L1-L250) | Kopf/Überblick (Zeilen 1–250 von 22.384) | `gpui-shell 0.7.1`, Modul-Übersicht & Grundtypen |
| [cockpit.json (Layout)](file:///home/alice/.config/herdr-app/layouts/cockpit.json) | vollständig (Zeilen 1–156) | Aktives Layout |
| [cockpit-chat.json](file:///home/alice/.config/herdr-app/layouts/cockpit-chat.json) | vollständig (Zeilen 1–432) | Alternatives Cockpit-Layout |
| [cockpit.svg](file:///home/alice/.config/herdr-app/layouts/cockpit.svg#L1-L40) | Zeilen 1–40 von 66 | Preview-Asset vorhanden |
| [main.json](file:///home/alice/.config/herdr-app/layouts/main.json) | vollständig (Zeilen 1–441) | Shipped Default-Layout |
| [herdr-powertools.json](file:///home/alice/.config/herdr-app/layouts/herdr-powertools.json) | vollständig (Zeilen 1–611) | Referenz für `options`/`set`, Headless-Blocks, Statusbar |
| [keys.json](file:///home/alice/.config/herdr-app/keys.json) | vollständig (1 Zeile, minifiziert) | Alle global/layout/mod/terminal-Bindings |
| [settings.json](file:///home/alice/.config/herdr-app/settings.json) | vollständig (Zeilen 1–16) | Nutzer-Einstellungen & Powertools-Options |
| [shared.json](file:///home/alice/.config/herdr-app/shared.json) | vollständig (1 Zeile, strukturell ausgewertet) | Keine Secrets/Tokens übernommen |
| [cockpit.json (Install)](file:///home/alice/.config/herdr-app/cockpit.json) | vollständig (1 Zeile) | `version: "1.10.9"`, lokaler Hub |
| [themes/cockpit-chat.json](file:///home/alice/.config/herdr-app/themes/cockpit-chat.json) & [light](file:///home/alice/.config/herdr-app/themes/cockpit-chat-light.json) | vollständig (je 31 Zeilen) | Theme-Struktur für eigene Layouts |
| `mods/cockpit/` (Kern & Views) | `mod.json`, `mod.js`, `main.js`, `views.js`, `hub.js`, `front.js`, `person.js`, `link.js`, `placeholder.js`, `config.js`, `editor.js`, `keymap.js`, `notify.js` vollständig; `ui.js` (Z. 1–800), `feed.js` (Z. 1–100), `screens.js`/`fleet.js`/`projects.js`/`commands.js`/`agentsui.js` (Z. 1–80); View-Dateien (`sidebar`, `home`, `pane`, `status`, `bell`, `queue`, `activity`, `agent-head`, `palette`, `show`, `review`, `files`, `git`, `search`, `inbox`, `runbook`, `todo`, `meetings`, `monitor`, `routines`, `mail`, `usage`, `code`, `reader`, `menu`, `kit`, `recap`, `chat`, `chat-top`, `side-peek`, `panel-peek`, `needs`, `start`, `doctor`, `web`, `goto`, `update`) jeweils Kopf/Imports (Z. 1–60 bis 1–100) | Basis für Architektur- & View-Klassifikation |
| [scripts/link.sh](file:///home/alice/Development/devops-geek/products/herdr-window/scripts/link.sh) | vollständig (Zeilen 1–137) | Symlink-Skript dieses Repos |
| [README.md](file:///home/alice/Development/devops-geek/products/herdr-window/README.md) | vollständig (Zeilen 1–45) | Projektstruktur & Nutzung |
| [docs/requirements.md](file:///home/alice/Development/devops-geek/products/herdr-window/docs/requirements.md) | vollständig (Zeilen 1–32) | Leere Anforderungsvorlage |
