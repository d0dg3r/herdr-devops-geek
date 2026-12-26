# Research: Plattform-Fähigkeiten für Tabbed Viewer & Embedded Browser (`herdr-window` v2)

> **Zweck:** Primärquellen-basierte Entscheidungsgrundlage für Ticket 01 ([`01-research-viewer-browser-capabilities.md`](file:///home/alice/Development/devops-geek/products/herdr-window/.scratch/herdr-window-v2/issues/01-research-viewer-browser-capabilities.md)) und nachgelagert Ticket 08 ([`08-grilling-side-panel-viewer-and-browser-architecture.md`](file:///home/alice/Development/devops-geek/products/herdr-window/.scratch/herdr-window-v2/issues/08-grilling-side-panel-viewer-and-browser-architecture.md)).
>
> **Methodik & Grenzen:** Alle Aussagen sind durch gelesene lokale Primärdateien unter `~/.config/herdr-app/` und im Repo, lesende CLI-Checks oder öffentliche Web-Suchtreffer belegt. Da die Sandbox Shell-Zugriff auf `~/.config/herdr-app/` blockiert (`No such file or directory`), wurden `~/.config/herdr-app/`-Dateien direkt per `read_file` gelesen (`gpui-kit.d.ts` zielgerichtet nach Zeilenbereichen). Nicht zugängliche Inhalte (insb. der nicht öffentliche/nicht auffindbare Pfad `danieldaeschle/herdr-web-browser` sowie vollständiger Quellcode von `MattJColes/herdr-web-browser`) sind ausdrücklich als unverifiziert markiert. Es wurden keinerlei Secret-Werte, Tokens oder Cookies gelesen oder übernommen.

---

## 1. Kurzfassung (Executive Summary)

1. **`danieldaeschle/herdr-web-browser` existiert nicht als öffentliches Repo — die tatsächliche Quelle ist `MattJColes/herdr-web-browser`.** Daniel Däschle (`danieldaeschle`) taucht dort laut öffentlichen Suchtreffern als Contributor auf. Das Plugin bindet eine isolierte Chrome-Instanz (*Chrome for Testing*, Linux x86-64 / macOS / Windows x64) als Browser-Pane neben dem Agenten ein; automatischer Login-Import aus Chrome funktioniert laut Repo-Doku nicht. Details zur internen Wayland-/X11-Embedding-Technik und zum IPC-Protokoll von `MattJColes/herdr-web-browser` waren über die Suchauszüge allein **nicht** im Quellcode verifizierbar.
2. **`herdr-app` / `gpui-kit` (`gpui-shell 0.7.1`) hat keinen nativen WebView und keinen nativen PDF-Viewer.** `AGENTS.md` schließt HTML, CSS und WebViews ausdrücklich aus. In `gpui-kit.d.ts` erscheinen `"web_view"`, `"pdf_root"` und `"pdf_actionable_highlight"` ausschließlich als ARIA-Rollennamen in `type Role`, nicht als renderbare Komponenten.
3. **Nativ verfügbar sind Bild, SVG, Code-Editor und Markdown-`TextView` — mit einer kritischen Pfad-Grenze:** `image(path)` (Vollfarbe: SVG, PNG, JPEG u. a.) und `svg(path)` (theme-getönt) lösen **relativ zum Application Root (`~/.config/herdr-app/`)** auf. Lokale Bilder aus Repos oder per `pdftoppm` gerenderte PDF-Seiten müssen daher über einen Cache unter `~/.config/herdr-app/` (z. B. `data/<mod>/...`) bereitgestellt werden.
4. **Shipped `files` ist ein reiner, statischer Text-Browser ohne Tabs, ohne Dateityp-Weiche und ohne Hooks.** Jeder Dateiklick ruft `readTextFile()` (max. 1 MiB UTF-8) und einen read-only `Editor` (abgeschnitten bei 400.000 Zeichen) auf. Bilder und PDFs enden als `"Binary file · no text preview"`, Markdown wird nur als Rohtext gezeigt. Weil `files` ein schreibgeschütztes Shipped Mod ist, kann es nicht angepasst oder als Klick-Router nach außen genutzt werden.
5. **Wayland blockiert das `cockpit/web.js`-Overlay-Muster.** Das in `mods/cockpit/web.js` + `slot.js` genutzte Verfahren (separates Electron-Fenster pixelgenau über Panel-Koordinaten legen) ist auf Wayland prinzipbedingt nicht portabel. Linux-/Wayland-taugliche Alternativen sind **Offscreen-Rendering + Kitty Graphics** im Terminal-Pane (Muster `terminal-browser` / `cockpit/browser.js`) oder ein **CDP-Screencast-/Frame-Sidecar** in einem eigenen `hw-viewer`-Mod via `image()`.
6. **Die Workstation bringt die nötigen System-CLIs bereits mit:** `/usr/sbin/pdftoppm`, `/usr/sbin/pdftotext`, `/usr/sbin/gs`, `/usr/sbin/chromium`, `/usr/local/bin/google-chrome`, `/usr/sbin/firefox` und `/usr/sbin/xdg-open` sind installiert (`mutool` nicht).
7. **ADR-0001/0002-Folge:** Ein Tabbed Viewer für Bilder, PDFs und weitere Dateien erfordert faktisch eine Öffnung von `ADR-0001` (Ablösung/Ergänzung von Shipped `files` durch ein eigenes `hw-files` plus `hw-viewer` / optionalen Sidecar). `ADR-0002` (`sidebar`, `sheet-left-margin`, `panel`, `panel-body`, `workspace.panels`) bleibt kompatibel, solange `panel` und `panel-body` als Top-Level-Vertrag zu Shipped `sheet-tabs` erhalten bleiben.

---

## 2. Architektur & Linux-Tauglichkeit von `danieldaeschle/herdr-web-browser`

### 2.1 Quellenlage & Repository-Klärung

- Der im Ticket genannte Pfad **`https://github.com/danieldaeschle/herdr-web-browser`** existiert laut Websuche **nicht** (bzw. ist nicht öffentlich zugänglich). `danieldaeschle` (Daniel Däschle, bekannt für `upstream-org/chat-app`) ist laut `checkmygit.com` / GitHub-Suchergebnissen stattdessen **Contributor** am öffentlichen Repository **`https://github.com/MattJColes/herdr-web-browser`**.
- **Unverifiziert / nicht direkt abrufbar:** Im Sandbox-Umfeld stand kein direkter HTTP-Fetch zur Verfügung; `search_web` lieferte nur indexierte Ausschnitte der GitHub-Seite, Reddit-Ankündigung und Drittquellen. Insbesondere die konkreten Quelldateien (`Cargo.toml`, `README.md`-Volltext, IPC-Nachrichtenformat, Tab-State-Modell, explizite Wayland-/X11-Flags) von `MattJColes/herdr-web-browser` konnten **nicht zeilenweise verifiziert** werden und sind unten entsprechend gekennzeichnet.

### 2.2 Verifizierte Fakten zu `MattJColes/herdr-web-browser`

| Aspekt | Befund aus öffentlichen Suchauszügen | Verifikationsgrad |
|---|---|---|
| **Implementierung & Installation** | Open-Source-Plugin in **Rust**; Installation über `herdr plugin install MattJColes/herdr-web-browser`; Agent-Einrichtung via `herdr-web-browser install-agents` (unterstützt u. a. Claude Code, Codex, OpenCode, Pi). | Verifiziert (GitHub-/Reddit-Auszüge) |
| **Browser-Engine & Abhängigkeiten** | Nutzt eine **isolierte Chrome-Instanz** (*Chrome for Testing*, automatisch heruntergeladen auf unterstützten Plattformen) mit eigenem Profil; auf nicht unterstützten Plattformen (z. B. Windows ARM) Fallback auf lokal installiertes Chrome, Chromium, Edge oder Brave. | Verifiziert (GitHub-Auszug) |
| **Plattform-Support** | **macOS** (Apple Silicon & Intel), **Linux (x86-64)**, **Windows (x64)**. | Verifiziert (GitHub-Auszug) |
| **Desktop vs. Terminal-App** | In Herdr Desktop grafische Live-Ansicht mit interaktiven Tabs; in reinen Text-Terminals (z. B. Windows Terminal) Fallback auf Block-Zeichen (sofern nicht gezoomt/extern geöffnet). | Verifiziert (GitHub-Auszug) |
| **Funktionsumfang** | Split-Pane neben dem Agenten; Agent kann Seiten öffnen, klicken, tippen, Screenshots erstellen, **Console-Logs** (inkl. Stack Traces) und **fehlgeschlagene Network-Requests** inspizieren; `Ctrl-click` auf `localhost`/LAN-Links in Terminals öffnet im Browser-Pane. | Verifiziert (GitHub-/Reddit-Auszüge) |
| **IPC / CDP-Mechanismus** | Laut GitHub-Auszug kommuniziert Chrome **ohne offene Debugging-Ports** über eine lokale Pipe/Socket-Verbindung mit dem Plugin (agentenseitig per Shell-CLI). Exaktes Wire-Protokoll und genaue CDP-Endpunkte: **unverifiziert** (Quellcode nicht direkt lesbar). | Teilweise verifiziert |
| **Rendering / Embedding unter Linux (Wayland vs. X11)** | Explizite Angaben zu Wayland-Subsurfaces, X11-Reparenting, Offscreen Rendering oder `Page.startScreencast` wurden in den zugänglichen Ausschnitten von `MattJColes/herdr-web-browser` **nicht gefunden** → **unverifiziert**. | **Unverifiziert** |
| **Tab-Konzept** | Erwähnt „interactive tabs“ in Herdr Desktop; genaue Limits, Tab-Persistenz und Zuordnung pro Space/Terminal: **unverifiziert**. | Teilweise verifiziert |
| **Bekannte Limits / Caveats** | **Kein automatischer Login-Import aus Chrome** (Nutzer müssen sich im eingebetteten Browser manuell anmelden); isoliertes Profil teilt keinen Zustand mit dem Standard-Browser. | Verifiziert (GitHub-Auszug) |

### 2.3 Einordnung: Drei reale Browser-Embedding-Muster im Herdr-Ökosystem

Da die interne Linux-Embedding-Technik von `MattJColes/herdr-web-browser` nicht im Quellcode geprüft werden konnte, liefert der Vergleich mit den übrigen Primärquellen des Herdr-Ökosystems die technisch belastbaren Architekturmuster für Linux:

| Ansatz / Referenz | Rendering-Technik | IPC / Steuerung | Linux Wayland-Tauglichkeit | Zentrale Einschränkung |
|---|---|---|---|---|
| **A. `terminal-browser` (Zenbu Labs)** *(Nachfolger des deprecated `ogulcancelik/herdr-browser`; direkt genutzt in `cockpit/browser.js`)* | Gepatchtes Electron **Offscreen Rendering (OSR)** → Pixel-Stream via **Kitty Graphics Protocol** direkt im Terminal-Pane | File-backed Frame-API / CDP (u. a. für Playwright/Agenten) | **Hoch** — kein externes Fenster-Positionieren nötig; `herdr-app` unterstützt Kitty Graphics nativ (`AGENTS.md`). | Eigene gepatchte Electron-Abhängigkeit; läuft als Terminal-Pane (Fokus-/Zoom-Logik wie in `cockpit/browser.js` nötig). |
| **B. Externes Overlay-Fenster** *(`cockpit/web.js` + `cockpit/slot.js`, sowie `harshagowda/herdr-web`)* | Separates Electron-/Chromium-Fenster, pixelgenau über die Slot-Koordinaten des Host-Fensters gelegt; bei Verdeckung Fallback auf letztes Frame-PNG (`image()`) | TCP-Hub (`hub.act("browser", "slot", ...)`) mit laufenden `rect`/`viewport`/`cover`-Reports | **Gering / blockiert** — Wayland verbietet Clients das freie Positionieren fremder Fenster über Koordinaten (`harshagowda/herdr-web` ist explizit „macOS only for now“). | Starke Kopplung an Window-Manager, Insets und Overlay-Erkennung (`covered()`). |
| **C. CDP-Screencast-/Headless-Sidecar → `image()` in GPUI-Mod** *(eigenes Muster auf Basis `herdr-app`-APIs)* | Lokales Chromium/Chrome (auf Workstation installiert) rendert offscreen; Frames (`PNG`/`JPEG`) werden unter `~/.config/herdr-app/data/<mod>/` geschrieben und im Mod über `image()` gezeichnet | Lokale CLI/Sidecar-Pipe oder `net`/`websocket`-Socket + CDP (`Page.startScreencast`, `Input.dispatchMouseEvent` etc.) | **Hoch** — 100 % Wayland-/X11-agnostisch, da GPUI selbst im Side Panel zeichnet. | Eigener Aufwand für Input-Mapping (Maus/Scroll/Tastatur), Latenz/FPS, Textauswahl und sauberes Cache-Cleanup. |

> **Prüfpunkt vor Übernahme eines Dritt-Plugins:** Vor einem etwaigen Einsatz von `MattJColes/herdr-web-browser` muss lokal geprüft werden, ob es ein `herdr-app`-**Mod** (`mods/<name>/mod.json` + `main.js`) oder ein separates **`herdr`-CLI/TUI-Plugin** ist und wie es sich auf Linux/Wayland verhält (der hier geprüfte Such-Auszug trennt „Herdr Desktop“ vs. Terminal-App).

---

## 3. Native Viewer-, Media-, Link-Handler- & Mod-Fähigkeiten in `herdr-app` / `gpui-kit`

Primärquellen: [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md), [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts), [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts) (`gpui-shell 0.7.1`, 22.384 Zeilen; gezielt geprüfte Bereiche siehe Primärquellen-Verzeichnis).

### 3.1 Explizite Ausschlüsse (WebView, HTML/CSS, PDF)

- **[AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L38-L41):**
  > *"You can't: use HTML, CSS, a web view, Node APIs or `setTimeout`; draw outside your block except through overlays; change how a terminal itself draws text; read or change other mods' code at run time."*
- **[gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L198-L201) & Element-/Komponenten-Exporte ([Z. 20296–22384](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L20296-L22384)):**
  - In `type Role` existieren die ARIA-Rollennamen `"web_view"`, `"pdf_root"` und `"pdf_actionable_highlight"` — sie sind **nur Accessibility-Metadaten**, keine UI-Komponenten.
  - Es gibt in `"gpui-kit"` und `"gpui-base"` **keinen** Export für `Pdf`, `PdfView`, `WebView` oder `Browser`.

### 3.2 Verfügbare native Media-, Text- und Layout-Bausteine

| Fähigkeit | API / Modul | Exakte Quelle | Wichtige Grenzen & Details |
|---|---|---|---|
| **Vollfarb-Bilder** | `image(path: string)` (`"gpui-kit"`) | [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L20320-L20329) | Unterstützt SVG, PNG, JPEG und weitere GPUI-Bildformate in Originalfarbe. **Pfad löst relativ zu `appHome()` (`~/.config/herdr-app/`) auf!** Absolute Pfade außerhalb von `appHome()` funktionieren nicht direkt. |
| **Theme-getönte Icons** | `svg(path: string)` (`"gpui-kit"`) | [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L20312-L20319) | Wie `image()` relativ zu `appHome()`; erbt umgebende Textfarbe (Maske). |
| **Code- / Text-Viewer & Editor** | `EditorState.new(...)` + `Editor.new(state)` (`"gpui-base"`) | [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L21585-L21636), [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L1275-L1285) | Syntax-Highlighting (inkl. Markdown-Keys `heading`, `strong`, `emphasis`, `code`, `quote`, `list`, `link`), Zeilennummern, Folding, `readonly`, `soft_wrap`, `tab_size` (1–16), `hard_tabs`, `set_selected_range`. Built-in-Farben sind auf Dark-Palette ausgelegt → konkrete Hex-Farben aus `theme()` übergeben. |
| **Markdown & einfaches HTML** | `TextView.markdown(id, md)` / `TextView.html(id, html)` (`"gpui-base"`) | [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L20809-L20842) | **`CSS in HTML is not supported.`** Unterstützt `.on_link_click(url => ...)`, `.selectable(true)`, `.on_selection_change(...)`, `.highlight_range(start, end, color)`, `.raw_html(false)`, `.scrollable(true)`. |
| **Tabs, Split, Scroll, Pagination** | `Tabs`/`Tab`, `h_resizable`/`v_resizable`, `ScrollHandle`, `Scrollbar`, `Pagination`/`pagination_items`, `DockArea` (`"gpui-base"`) | [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L20849-L22030) | Hinweis zu `Tab`: aktuell **pointer-only** (kein compound Keyboard-Behavior, [Z. 1094](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L1094)). `DockArea` ermöglicht persistentes internes Andocken/Tabben in einer Mod-View. `Pagination` berechnet Seitenzahlen (`pagination_items`) für mehrseitige Viewer (z. B. PDF). |
| **Eingebaute I/O-Module** | `fs/promises`, `net`, `websocket`, `fetch`, `zlib`, `crypto`, `buffer` | [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts#L22186-L22384), [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L1486-L1487) | `fs/promises`: Lesen in `home()`, **Schreiben nur unter `~/.config/herdr-app/`**. `net` für TCP (wie `cockpit/hub.js`), `websocket` ist capability-gated. |
| **Kitty Graphics in Terminals** | Nativ im Terminal-Renderer von `herdr-app` | [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L884-L885) | *"Terminals display Kitty graphics, including Unicode placeholder images used by programs such as yazi; partial images and scrolling follow the placeholder cells."* |

> **Wichtige Datei-/Exec-Grenzen aus [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts#L14-L31) & [Z. 545–564](file:///home/alice/.config/herdr-app/herdr.d.ts#L545-L564):**
> - `readTextFile(path, { on? })`: **max. 1 MiB UTF-8** (funktioniert auch remote auf `remote-a`/`remote-b`). Es gibt **kein** `readBinaryFile`.
> - `writeTextFile(path, text, expected)`: atomar/optimistisches Locking, **nur lokal**.
> - `exec(cmd, args, { cwd?, on?, timeout? })`: **max. 8 MiB Output**, Default-Timeout 30 s, Max 600 s; funktioniert auch remote über `on`.
> - `watchFolder(dir)`: **nur lokal** (Linux: überspringt Git-ignorierte Ordner; bricht bei > 4096 nicht-ignorierten Ordnern ab; max. 64 aktive Watches gesamt).
> - `pickFiles({ prompt?, multiple? })` / `pickFolder({ prompt? })`: **nur lokal**.

### 3.3 Overlays, Windows, `tab.new {mod}` & Mod-Lebenszyklus

- **Mod als eigener Tab:** `tab.new { name?, space?, mod, props?, focus? }` ([herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts#L64-L66)) öffnet einen Tab, dessen einziges Pane eine Mod ist.
- **Mod als Split-Pane:** `pane.split { direction: "right" | "down", pane?, mod, props? }` ([AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L131-L135), [L804-L805](file:///home/alice/.config/herdr-app/AGENTS.md#L804-L805)) — teilt, zoomt, schließt und speichert `props` mit dem Tab.
- **Overlays & schwebende Fenster:** `openOverlay({ mod | layout, props, kind: "dialog" | "popup" | "window", modal?, frame?: "none", key?, keep?, width?, height?, at? })` ([herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts#L455-L490)). `kind: "window"` mit `key` + `keep: true` merkt sich Position und öffnet sich beim nächsten App-Start wieder. Auch Terminals dürfen im `layout` eines Windows sitzen.
- **Lebenszyklus & Persistenz ([AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L1120-L1135), [L1200-L1215](file:///home/alice/.config/herdr-app/AGENTS.md#L1200-L1215)):**
  - Eine Mod-Kopie startet beim ersten Anzeigen und **bleibt danach aktiv**, auch wenn ihr Stack-Child, Tab oder Block ausgeblendet wird (State bleibt erhalten; Timer laufen weiter!).
  - **`<mod>.<command>`** über `nextCommand()` erreicht **nur aktuell sichtbare** Kopien.
  - **`async close(cx)`** hat beim App-Quit **maximal 250 ms** Budget (geteilt über alle Kopien) — lange Sidecar-Shutdowns müssen daher schnell sein oder über separate Lifecycle-Signale/PID-Checks abgesichert werden.
  - **Mod-Beschränkungen:** Keine DOM-/Node-APIs, kein `setTimeout`/`setInterval`, kein Top-Level-`await`, `cx` niemals zwischenspeichern, kein Zugriff auf Code anderer Mods zur Laufzeit.

### 3.4 Terminal-Link-Handlers (`link_handlers`)

Primärquellen: [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L337-L339), [L1150-L1185](file:///home/alice/.config/herdr-app/AGENTS.md#L1150-L1185); [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts#L502-L526).

- **Aktivierung im Layout-Root:** `"link_handlers": ["mod-a", "mod-b"]` (Reihenfolge der Prüfung).
- **Deklaration in `mods/<name>/mod.json`:**
  ```json
  { "place": "none", "link_handlers": [{ "kind": "file", "pattern": "(?i)\\.png$" }] }
  ```
  (Rust-Regex; `file`-Regeln matchen dekodierte `file:`-Pfade bzw. erkannte Plain-Pfade, `url`-Regeln matchen die komplette URI.)
- **Handler in `mods/<name>/link.js`:** `export async function handleLink(click)` erhält `{ link, source }` und antwortet mit `"handled"` oder `"pass"` (**30 s Timeout**). Ein Fehler stoppt den Klick und zeigt einen Toast.
- **Wichtige Eigenschaften von `LinkClick`:**
  - `link.kind === "file"`: enthält `raw`, `path: string | null` sowie optional 1-basierte `line` und `column` (auch Ranges `:5-12`, `#L5-L12`, `#L5`).
  - **Remote-Lücke:** **`link.path` ist `null` für Remote-, unaufgelöste oder Non-UTF-8-Pfade.** Ein gematchter Datei-Link in einem Remote-Terminal (`remote-a`, `remote-b`) hat außerdem **kein** natives Opener-Target (`AGENTS.md`, Z. 1179).
  - `link.js` läuft **ohne** geöffnete View und teilt `localStorage` mit View-Instanzen derselben Mod mit `props === null`.

### 3.5 Verfügbare lokale System-Werkzeuge (Linux-Workstation)

Per `which` in der Sandbox geprüft (Exit-Code 1 nur wegen fehlendem `mutool`):
- **PDF:** `/usr/sbin/pdftoppm`, `/usr/sbin/pdftotext`, `/usr/sbin/gs` *(Poppler + Ghostscript vorhanden; `mutool` fehlt)*.
- **Browser / Opener:** `/usr/sbin/chromium`, `/usr/local/bin/google-chrome`, `/usr/sbin/firefox`, `/usr/sbin/xdg-open`.
- **`herdr-app`-Binary:** In der Sandbox nicht im `PATH` (`bash: herdr-app: command not found`), daher keine direkte `herdr-app --version`-Ausgabe in diesem Lauf abrufbar.

---

## 4. Ist-Verhalten von Shipped `files` & Vergleich zu `cockpit`-Referenzen

### 4.1 Shipped `files` (`~/.config/herdr-app/mods/files/`)

Primärquellen: [mod.json](file:///home/alice/.config/herdr-app/mods/files/mod.json) (`{ "place": "none" }`) und [main.js](file:///home/alice/.config/herdr-app/mods/files/main.js) (Zeilen 1–290, vollständig gelesen).

- **Ordner-Listing & Grenzen:** Lazy-Laden über `exec("sh", ..., { on })` (Windows-PowerShell-Fallback; Remote-fähig über `on`), maximal **500 Einträge pro Ordner**, **5.000 gesamt**, **max. Tiefe 40** (`PER_FOLDER = 500`, `TOTAL = 5000`, Z. 54, 243). Git-Status-Markierungen (`A`, `M`, `D`, `U`) werden über einen global geteilten Scan (`Symbol.for("herdr.repoStatus.v2")`, Z. 7) und `watchFolder` (nur lokal) aktualisiert.
- **Kein Tab-Konzept, kein Klick-Routing nach außen:** `this.file` hält genau **eine** geöffnete Datei (Z. 226–228); ein `←`-Button in der Kopfzeile (Z. 268) schließt sie zurück zum Baum. Es gibt **kein** `shared()`-Event, keinen Link-Export, kein Kontextmenü, keinen Filter und keine Schreib-/CRUD-Aktionen.
- **Verhalten beim Klick auf jeden Dateityp ([Z. 226–240](file:///home/alice/.config/herdr-app/mods/files/main.js#L226-L240), [Z. 253](file:///home/alice/.config/herdr-app/mods/files/main.js#L253)):**

| Dateityp | Tatsächliches Verhalten in Shipped `files` | Ursache im Code |
|---|---|---|
| **Bilder (`.png`, `.jpg`, `.webp`, `.gif`, …)** | Fehlermeldung: **`"Binary file · no text preview"`** (oder Catch-Fehler bei ungültigem UTF-8 / > 1 MiB). | `show()` ruft direkt `readTextFile()` auf und prüft `text.includes("\0")` (Z. 231–233); kein `image()`-Pfad. |
| **SVG (`.svg`)** | Roher XML-Quelltext im `Editor` (readonly), **keine** Bildvorschau. | `readTextFile()` liest Text ohne `\0`, reicht an `EditorState.new({ language: "svg" })` weiter. |
| **PDF (`.pdf`)** | Fehlermeldung: **`"Binary file · no text preview"`** (bzw. Catch-Fehler bei > 1 MiB / nicht-UTF-8). | Keine Dateityp-Weiche, kein PDF-Renderer. |
| **Markdown (`.md`, `.markdown`, `.mdx`)** | Rohtext im `Editor` (readonly), **kein gerendertes Preview**. | `LANG` (Z. 53) enthält nur `ts/tsx/mts/cts/jsx/mjs -> js`, `toml -> yaml`, `jsonc -> json`, `svelte/vue -> html`. `TextView.markdown` wird nicht importiert. |
| **Code-Dateien** | Syntax-highlighted read-only `Editor`, **abgeschnitten bei 400.000 Zeichen** (`\n… (file truncated)`). | `readTextFile` (max. 1 MiB) + Slice bei `400000` (Z. 236). |
| **Unbekannte / andere Dateien** | Versucht ebenfalls `readTextFile()` + `EditorState.new({ language: ext })`; bei `\0` oder Read-Fehler obige Meldung. | Einziger Code-Pfad in `show()`. |

- **Änderungssperre:** `mods/files/` ist schreibgeschützt (`AGENTS.md`: Shipped-Edits werden beim nächsten Start nach `files-edited` verschoben und durch das Original ersetzt). Eine Erweiterung verlangt `mod.clone` oder ein eigenes Mod.

### 4.2 Vergleich zu den `cockpit`-Referenzen

Primärquellen: [web.js](file:///home/alice/.config/herdr-app/mods/cockpit/web.js), [slot.js](file:///home/alice/.config/herdr-app/mods/cockpit/slot.js), [browser.js](file:///home/alice/.config/herdr-app/mods/cockpit/browser.js), [code.js](file:///home/alice/.config/herdr-app/mods/cockpit/code.js), [reader.js](file:///home/alice/.config/herdr-app/mods/cockpit/reader.js), [files.js](file:///home/alice/.config/herdr-app/mods/cockpit/files.js), [link.js](file:///home/alice/.config/herdr-app/mods/cockpit/link.js), [mod.json](file:///home/alice/.config/herdr-app/mods/cockpit/mod.json).

| Datei | Zweck / Ansatz | Übernehmbare Muster | Nicht übernehmbare Abhängigkeiten / Grenzen |
|---|---|---|---|
| **`web.js` + `slot.js`** | Side-Browser-Slot in `cockpit.json`: separates Electron-Fenster legt sich pixelgenau über `web`-Block (`slotRect`, `INSETS`, Messung per `on_mouse_move`, `covered()`-Check für Overlays). | Fallback auf letztes Frame-Bild via `image(rel(m.frame.page))` (Z. 274–278); `pathShown`/`revealSlot`-Logik für Stack-Navigation. | Zwingend **Hub-abhängig** (`hub.act("browser", "slot", ...)`, `cockpit.web.model`); **auf Wayland nicht portabel**. |
| **`browser.js`** | Alternative in `cockpit-chat.json`: **`terminal-browser`** läuft als echtes Terminal-Pane im Tab; Side Panel zeigt `{ tab: "active" }` und zoomt per `pane.zoom` auf dieses Pane. | Reine, testbare State-Machine (`browserSteps`); kein Koordinaten-Overlay-Hack; sauberes Unzoom/Fokus-Release (`releaseBrowser`). | Fokus-Reibung (`settlingUntil = 800 ms`, `TOOK`/`boxTakesBack`); ein zweites `{ tab: "active" }` neben dem Haupt-Tab-Block erfordert genaue Prüfung im Work-Layout. |
| **`code.js`** | Multi-Tab-Code- & Markdown-Editor (`MAX_TABS = 12`, temporäre vs. angepinnte Tabs, `shared("cockpit.code.tabs")`, `EditorState` + `TextView.markdown` als `split | preview | edit`, Find/Replace, `:line`-Jump, `watchFolder`, Git-Change-Strip). | Komplettes Tab-Lebenszyklus-Muster (Preview-Tab bei Einzelklick, Pin bei Doppelklick/Edit, LRU-Eviction ohne Dirty-Loss); Markdown-Modus-Umschaltung; `on_size_change`-Responsive-Bar. | **Kein Bild-/PDF-Viewer** (Binärdateien → Empty-State `"A binary file"`); `code.js` ruft `hub.js` für „Ask the agent“ und lädt Dateien nur lokal (`readTextFile(d.file)` ohne `{ on }`). |
| **`reader.js`** | Leichtgewichtiges Floating-Window (`kind: "window"`, 760 × 0.8) für Markdown-Output mit Copy-Button. | Schneller Pattern für schwebendes Lese-Fenster ohne Side-Panel-Platzverlust. | Nur Markdown/Text; kein Tab-Strip, kein Bild/PDF. |
| **`files.js`** | Eigener File-Browser mit Dateityp-Icons (`IMAGE`, `CODE`, `DATA`, `SHELL`), Fuzzy-Filter, Git-Ignored-Dimming, CRUD (New/Rename/Duplicate/Trash), Drag-Source (`dragPaths`), Klick → `openCode()` (1 Klick temporär, Doppelklick keep, Alt-Klick extern). | Sauberes Klick-/Doppelklick-Routing in einen getrennten Viewer-Tab-Host (`code.js`); Dateityp-Erkennung per Regex. | **Nur lokal** (`exec` ohne `{ on }`), gekoppelt an `hub.tool("sh")`, `projects.js`, `ui.js` (`cockpit`-Monolith). |
| **`link.js` + `mod.json`** | Terminal-`link_handler` für `(?i)^https?://`; routet URLs an `cockpit browse <url>`, sofern `links.open === "side"` und nicht remote. | Sauberes `"handled"`/`"pass"`-Muster mit lokalem Fallback und `revealSlot()` vor dem Öffnen. | Explizit lokal-only (`install.machine || click.source?.machine` → `"pass"`), zwingend an Cockpit-Binary gebunden. |

---

## 5. Grenzen, Risiken & Plattform-Fallen

1. **Wayland vs. X11 (Linux-Workstation):**
   - Auf Wayland dürfen Clients weder globale Fensterkoordinaten abfragen noch fremde Fenster über das eigene legen (kein `XReparentWindow`). Der `cockpit/web.js`-Ansatz (externes Chromium-Fenster über Panel-Koordinaten) scheidet für Wayland aus.
   - Offscreen-Rendering (entweder als **Kitty-Graphics-Terminal-Pane** wie `terminal-browser` oder als **Frame-Stream in `image()`**) umgeht diese Beschränkung vollständig.
2. **Cache-Pflicht & `appHome()`-Limit bei `image()` / `svg()`:**
   - Weil `image()` und `svg()` ausschließlich relativ zu `~/.config/herdr-app/` auflösen, müssen lokale Bilder aus Repos und gerenderte PDF-Seiten (`pdftoppm -png`) in ein lokales Cache-Verzeichnis unter `~/.config/herdr-app/data/<mod>/` kopiert/geschrieben werden (mit Größen-/Alters-Limit und Cleanup).
   - `herdr-app` erlaubt `fs/promises`-Schreiben explizit nur unter `appHome()` — das passt zum Cache-Konzept, erfordert aber diszipliniertes Aufräumen (z. B. Hash-Keyed Cache + Max-Größe).
3. **Remote-Dateien auf `remote-a` und `remote-b`:**
   - Textdateien bis **1 MiB UTF-8** funktionieren direkt über `readTextFile(path, { on })`.
   - Für **Remote-Bilder und Remote-PDFs** fehlt eine binäre `herdr`-API. Möglich ist ein Transfer über `exec(..., { on })` (z. B. `base64`, **Limit: 8 MiB Stdout**, d. h. ~6 MiB Rohdatei!) oder ein eigener SSH/SCP-Sidecar. Große Remote-Dateien (> 6 MiB) benötigen Streaming/Caching statt Inline-Base64.
   - `link_handlers` liefert `link.path === null` bei Remote-Terminals — Remote-Datei-Links müssen ggf. über `link.raw` + `source.cwd` + `source.machine` selbst aufgelöst werden.
   - `watchFolder` ist lokal-only; Remote-Änderungen müssen über sanftes Polling aktualisiert werden.
4. **Ressourcen, Performance & Cleanup:**
   - Ein dauerhaft laufender Chromium-Sidecar belegt typischerweise mehrere hundert MB RAM und sollte **lazy** (erst beim Öffnen des ersten Browser-Tabs) starten und bei Inaktivität / `close()` sauber beendet werden.
   - `async close(cx)` hat beim App-Quit maximal **250 ms** Gesamtbudget — Browser-Kindprozesse müssen zuverlässig mit ihrem Parent/PID-Management enden (kein Zombie-Chrome).
   - `pdftoppm` darf große PDFs nicht auf einmal komplett rendern → seitenweises Lazy-Rendering + begrenzte DPI-Stufen (z. B. 120–150 DPI, Zoom on demand).
   - **Keine** Timer-basierten Spin-Loops oder hochfrequenten `cx.notify()`-Polls; beim Frame-Streaming eines Browsers auf `window()?.visible` achten (`AGENTS.md`: Hintergrund-Timer laufen sonst weiter).
5. **Sicherheit:**
   - Keine automatische Übernahme von Cookies/Passwörtern aus dem Produktiv-Chrome-Profil in Sidecars/Agent-Browser (isoliertes Profil + expliziter Login).
   - Bei `exec`/`sh` mit Dateipfaden niemals String-Interpolation verwenden — Pfade immer als separate `argv`-Elemente (`["-c", script, "arg0", path]`) übergeben.
6. **Auswirkungen auf bestehende ADRs (`ADR-0001` & `ADR-0002`):**
   - **[ADR-0001](file:///home/alice/Development/devops-geek/products/herdr-window/docs/adr/0001-hybrid-modular-architecture.md):** Benennt `files` ausdrücklich als unveränderten Shipped Mod. Da Shipped `files` weder Bilder/PDFs/Markdown rendern noch Klicks an einen Viewer übergeben kann, muss ADR-0001 für v2 **geöffnet/ergänzt** werden (z. B. Ablösung durch eigenes `hw-files` oder Klon + neue Mods `hw-viewer` / ggf. `hw-browser`).
   - **[ADR-0002](file:///home/alice/Development/devops-geek/products/herdr-window/docs/adr/0002-shared-state-and-shipped-mod-contracts.md):** Schreibt `sidebar`, `sheet-left-margin`, `panel`, `panel-body` und `workspace.panels` für Shipped `sheet-tabs` fest. [sheet-tabs/main.js](file:///home/alice/.config/herdr-app/mods/sheet-tabs/main.js#L365-L366) zeichnet ohnehin nur Buttons für `"files"` und `"changes"`; zusätzliche Stack-Children in `panel-body` (z. B. `viewer`, `browser`) oder ein interner Tab-State innerhalb von `hw-viewer` brechen `sheet-tabs` **nicht**, solange die genannten Node-IDs bestehen bleiben und [hw-panel-bar/model.js](file:///home/alice/Development/devops-geek/products/herdr-window/mods/hw-panel-bar/model.js#L10-L16) alle aktiven Top-Level-Panel-IDs in `workspace.panels` pflegt.

---

## 6. Konkrete Entscheidungsgrundlagen für Ticket 08 (Architektur & Tab-Modell)

### 6.1 Vergleich: Embedded Browser unter Linux/Wayland

| Option | Kurzbeschreibung | Vorteile | Nachteile / Risiken |
|---|---|---|---|
| **B1. CDP-Screencast-Sidecar → `image()` in `hw-viewer`** | Kleiner lokaler Helfer startet installiertes `/usr/sbin/chromium` (headless, isoliertes Profil, `--remote-debugging-pipe`), streamt Frames in `~/.config/herdr-app/data/hw-viewer/` und leitet Klick/Scroll/Keys per CDP weiter. | 100 % Wayland-kompatibel; **echtes einheitliches Tab-Modell** neben Bildern/PDFs/Code; nutzt vorhandenes System-Chromium; kein zweites `{ tab: "active" }`; volle Agent-CDP-Erweiterbarkeit später möglich. | Eigener Input-/Scroll-/Keyboard-Bridge-Aufwand; Frame-Latenz & CPU/Disk-IO (tmpfs/Cache-Rotation nötig); keine native Browser-Textselektion/Autofill. |
| **B2. `terminal-browser` als Terminal-Pane (OSR + Kitty Graphics)** | Gepatchtes Electron rendert per Kitty Graphics Protocol in einem echten Terminal-Pane (analog `cockpit/browser.js`). | Echte Interaktivität (Maus, Tastatur, Scrolling, DevTools-Qualität) bereits gelöst; Wayland-kompatibel dank `herdr-app` Kitty-Graphics-Support. | Externe Electron-Abhängigkeit; lebt als **Terminal-Pane** statt direkt als `hw-viewer`-Tab (Fokus-/Zoom-Tricks nötig, falls im Side Panel). |
| **B3. `MattJColes/herdr-web-browser` als externes Plugin** | Einbindung des bestehenden Rust-Plugins als Split-Pane neben dem Agenten. | Fertige Agent-Integration (`console`, `network`, Screenshots) und `Ctrl-click` für Localhost. | Wayland-/IPC-Interna vorab lokal prüfbar; nicht im `hw-viewer`-Tab-Strip integriert; externe Plugin-Abhängigkeit. |
| **B4. Hybrid Minimal (`xdg-open` + Snapshot-Preview)** | URLs öffnen im echten System-Browser; im Side Panel nur optional Screenshot/Status. | Minimaler Bau- & Wartungsaufwand, null Sidecar-RAM. | Kein echter eingebetteter Browser im Side Panel. |

### 6.2 Vergleich: PDF-Viewer unter Linux

| Option | Kurzbeschreibung | Vorteile | Nachteile |
|---|---|---|---|
| **P1. `pdftoppm` + `image()`-Cache + `Pagination` *(+ optional `pdftotext`-Tab)*** | Nutzt das bereits installierte `/usr/sbin/pdftoppm` (Poppler) zum seitenweisen Rendern als PNG in `~/.config/herdr-app/data/hw-viewer/`; Steuerung über `Pagination`/`pagination_items` + Zoom/ScrollHandle. | Keine neuen Dependencies; sofort Wayland-tauglich; passt nahtlos in den `hw-viewer`-Tab-Host; sehr geringer RAM-Verbrauch; optional Textextraktion via `pdftotext`. | Kein natives Text-Markieren auf gerenderten Seiten (außer im Text-Tab); keine klickbaren PDF-Annotationen/Formulare. |
| **P2. PDF über Chromium-Sidecar (PDFium)** | Falls Option B1/B2 gewählt wird, PDFs als Browser-Tab öffnen. | Textsuche, Links, Vektor-Zoom, Annotation-Darstellung gratis mitgeliefert. | Bindet PDF-Ansicht an laufenden Browser-Prozess (höherer Start-/RAM-Overhead). |

### 6.3 Zugespitzte Entscheidungsfragen für Ticket 08

1. **Tab-Modell im Side Panel:**
   - Sollen feste Werkzeuge (`Files`, `Changes`, `Search`, `Show`, `Review`, ggf. Multi-Forge) als eigene `panel-body`-Stack-Einträge **oberhalb** bleiben und dynamische Tabs (Bilder, PDFs, Code, Markdown, Browser) in **einem** neuen `viewer`-Stack-Child (mit eigenem Tab-Strip) leben — **oder** sollen Browser und Datei-Viewer komplett getrennte Side-Panel-Slots (`viewer` + `browser`) sein?
2. **Shipped `files` behalten oder ersetzen?**
   - Shipped `files` kann Klicks nicht umleiten. Soll es durch ein fokussiertes **`hw-files`** (mit Dateityp-Icons, Einzelklick=Preview-Tab / Doppelklick=Keep, Remote-Unterstützung via `{ on }`, Kontextmenü) abgelöst werden — und welche Auswirkungen hat das auf `sheet-tabs`'s `workspace.panels`-Button für `"files"`?
3. **Browser-Strategie (B1 vs. B2 vs. B3 vs. B4) & PDF-Strategie (P1 vs. P2):**
   - Wie viel Interaktivität (klickbare Webapps / Login-Flows vs. reine Preview) ist im Side Panel Pflicht?
   - Genügt `pdftoppm` + `image()` (P1) als leichtgewichtiger Standard-PDF-Viewer, ggf. mit „Im Browser öffnen“-Fallback?
4. **Routing über `link_handlers`:**
   - `layouts/herdr-window.json` setzt derzeit **kein** `link_handlers`. Sollen ein neues `hw-viewer/link.js` (für Bild-/PDF-/Markdown-/Code-Dateipfade inkl. `:line`) und ggf. ein URL-Handler (für `localhost` vs. externe URLs) registriert werden?
5. **Remote-Dateien (`remote-a`, `remote-b`):**
   - Reicht Text-Preview (≤ 1 MiB) für Remote-Spaces, oder sollen Remote-Bilder/PDFs bis ~6 MiB über `exec("base64", ..., { on })` in den lokalen Cache geholt werden?
6. **ADR-Anpassungen:**
   - Wird `ADR-0001` durch ein neues ADR (z. B. `ADR-0003`: Tabbed Viewer, `hw-files` & Sidecar-Grenzen) fortgeschrieben, während `ADR-0002` (`panel`/`panel-body`/`workspace.panels`) bewusst stabil bleibt?

---

## 7. Primärquellen-Verzeichnis

### 7.1 Lokale Dateien (`read_file`)

| Datei | Gelesener Bereich | Genutzte Fakten |
|---|---|---|
| [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md) | Z. 1–1516 (vollständig) | Mod-Verbote (kein HTML/CSS/WebView), Shipped-vs-Clone, `tab.new`/`pane.split`, Overlays/Windows, `link_handlers`, Kitty Graphics, `fs/promises`, `close()`-250ms-Budget |
| [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts) | Z. 1–564 (vollständig) | `exec` (8 MiB / 600 s / `on`), `readTextFile` (1 MiB UTF-8 / `on`), `writeTextFile` (lokal), `watchFolder` (lokal, Linux-Limits), `openOverlay`, `LinkClick`/`HandleLink` |
| [gpui-kit.d.ts](file:///home/alice/.config/herdr-app/gpui-kit.d.ts) | Z. 1–250, 251–1050, 1400–1800, 17201–18000, 18201–19000, 20201–22384 | `gpui-shell 0.7.1`; ARIA-Roles `"web_view"`/`"pdf_root"`; `svg()`/`image()` (`appHome()`-relativ); `TextView`; `Editor`/`EditorState`; `Tabs`/`Tab` (pointer-only); `Pagination`; `DockArea`; `fs/promises`/`net`/`websocket`/`fetch` *(Rest der 22.384 Zeilen sind Tailwind-Style-Builder)* |
| [mods/files/mod.json](file:///home/alice/.config/herdr-app/mods/files/mod.json) & [main.js](file:///home/alice/.config/herdr-app/mods/files/main.js) | vollständig (1 bzw. 290 Zeilen) | Shipped `files` Verhalten für Bilder, PDFs, SVG, Markdown, Code, Unbekannt; Limits (500/5000/400k); fehlende Hooks |
| [mods/sheet-tabs/main.js](file:///home/alice/.config/herdr-app/mods/sheet-tabs/main.js) | Z. 1–379 (vollständig) | `workspace.panels`-Nutzung, Buttons nur für `"files"` & `"changes"`, `panel`/`panel-body`-Vertrag |
| [mods/cockpit/web.js](file:///home/alice/.config/herdr-app/mods/cockpit/web.js) & [slot.js](file:///home/alice/.config/herdr-app/mods/cockpit/slot.js) | vollständig (295 bzw. 58 Zeilen) | Externes Chromium-Overlay-Muster, `INSETS`/`slotRect`, Frame-PNG-Fallback, `revealSlot` |
| [mods/cockpit/browser.js](file:///home/alice/.config/herdr-app/mods/cockpit/browser.js) | vollständig (141 Zeilen) | `terminal-browser`-Pane-Integration via `{ tab: "active" }` + `pane.zoom` |
| [mods/cockpit/code.js](file:///home/alice/.config/herdr-app/mods/cockpit/code.js) | Z. 1–1101 (vollständig) | Multi-Tab-Editor (`MAX_TABS=12`, temp/keep, `EditorState` + `TextView.markdown`, Change-Strip, Binär-Empty-State) |
| [mods/cockpit/reader.js](file:///home/alice/.config/herdr-app/mods/cockpit/reader.js) | vollständig (72 Zeilen) | Floating-Window-Markdown-Reader |
| [mods/cockpit/files.js](file:///home/alice/.config/herdr-app/mods/cockpit/files.js) | Z. 1–600 (vollständig) | Eigener File-Browser mit Dateityp-Icons, CRUD, Filter & `openCode()`-Routing |
| [mods/cockpit/link.js](file:///home/alice/.config/herdr-app/mods/cockpit/link.js) & [mod.json](file:///home/alice/.config/herdr-app/mods/cockpit/mod.json) | vollständig (38 bzw. 12 Zeilen) | `link_handlers`-Muster für `https?://` |
| [layouts/herdr-window.json](file:///home/alice/Development/devops-geek/products/herdr-window/layouts/herdr-window.json) | Z. 1–45, 445–551 | Aktueller Side-Panel-Baum (`panel-bar`, `panel-body`: `files`, `changes`, `search`, `show`, `review`), kein `link_handlers` |
| [mods/hw-panel-bar/model.js](file:///home/alice/Development/devops-geek/products/herdr-window/mods/hw-panel-bar/model.js) | vollständig (145 Zeilen) | `PANEL_ITEMS`, `mergeWorkspacePanels` / `cleanupWorkspacePanels` |
| [ADR-0001](file:///home/alice/Development/devops-geek/products/herdr-window/docs/adr/0001-hybrid-modular-architecture.md) & [ADR-0002](file:///home/alice/Development/devops-geek/products/herdr-window/docs/adr/0002-shared-state-and-shipped-mod-contracts.md) | vollständig (je 18 Zeilen) | Bestehende Architektur- & Vertragsentscheidungen |
| [01-research-viewer-browser-capabilities.md](file:///home/alice/Development/devops-geek/products/herdr-window/.scratch/herdr-window-v2/issues/01-research-viewer-browser-capabilities.md) & [08-grilling-side-panel-viewer-and-browser-architecture.md](file:///home/alice/Development/devops-geek/products/herdr-window/.scratch/herdr-window-v2/issues/08-grilling-side-panel-viewer-and-browser-architecture.md) | vollständig | Ticket-Fragestellungen |

### 7.2 CLI-Checks (Sandbox)

- `which pdftoppm pdftotext mutool gs chromium google-chrome firefox xdg-open` → vorhanden: `/usr/sbin/pdftoppm`, `/usr/sbin/pdftotext`, `/usr/sbin/gs`, `/usr/sbin/chromium`, `/usr/local/bin/google-chrome`, `/usr/sbin/firefox`, `/usr/sbin/xdg-open`; fehlend: `mutool`.
- `which herdr-app` → nicht im Sandbox-`PATH` (`no herdr-app`).
- `rg -n ... /home/alice/.config/herdr-app/gpui-kit.d.ts` → in der Sandbox blockiert (`No such file or directory`).

### 7.3 Web-Primärquellen & Suchtreffer (`search_web`)

- `https://github.com/MattJColes/herdr-web-browser` (über `search_web`-Auszüge: Plattformen, Chrome for Testing, `herdr plugin install`, Console/Network, Login-Import-Limit, Pipe/Socket ohne offene Ports)
- `https://github.com/danieldaeschle/herdr-web-browser` — **nicht als öffentliches Repo auffindbar**; `danieldaeschle` wird laut `checkmygit.com`/GitHub-Suchtreffern als Contributor von `MattJColes/herdr-web-browser` geführt
- `https://github.com/ogulcancelik/herdr-browser` (deprecated; verweist auf `terminal-browser`, PNG-Frame/CDP-Architektur)
- `terminal-browser` (Zenbu Labs; gepatchtes Electron OSR + Kitty Graphics Protocol + Linux/Wayland `deviceScaleFactor`-Handling laut `opensourcealternatives.to` / `newreleases.io`)
- `harshagowda/herdr-web` (Swift-Window-Overlay-Helper, laut Reddit-Auszug explizit „macOS only for now“)
- **Ausdrücklich unverifiziert:** Vollständiger Quellcode (`Cargo.toml`, `README.md`, `mod.json`, IPC-Spezifikation, Wayland-/X11-Codepfade, Tab-State-Limits) von `MattJColes/herdr-web-browser` sowie ob das Plugin direkt als `herdr-app`-Mod oder über die `herdr`-CLI/TUI-Plugin-Schnittstelle läuft.
