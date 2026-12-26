# Research: Persistenz von `herdr-core` (`hc`) und native Resume-Mechanismen der Agents

**Ticket:** 04 (`04-research-session-resume-capabilities.md`)  
**Stand:** 2026-12-26  
**Scope:** Primärquellen-Recherche zu `herdr-core` (`hc 0.1.23`), `herdr-app` (API/Mod-Vertrag), Vorbild `cockpit` sowie den fünf eingesetzten Agent-CLIs (**Claude Code**, **Cursor `agent`**, **OpenCode**, **Antigravity `agy`**, **Grok**) — lokal (Linux) sowie auf den Remote-Maschinen `remote-a` (macOS) und `remote-b` (Linux).

---

## 1. Kurzfassung (Executive Summary)

### Zentrale Erkenntnisse

1. **`herdr-core` (`hc`) schützt laufende Prozesse bei App-Neustart, Update und Core-Restart — aber nicht über Host-Reboot/Crash hinweg ohne Resume-Befehl.**
   - Schließen oder Neustarten von `herdr-app` sowie `hc server restart` / `hc update` lassen laufende Terminals unangetastet.
   - Bei Prozessverlust (Reboot, Core-Crash, Logout, SIGHUP/SIGTERM) stellt `hc keep` den Terminal-Slot (gleiche Adresse, gleiches `cwd`) wieder her — laut `herdr-app/AGENTS.md` nur als Shell, laut **`hc 0.1.23` (`hc run --help` / `hc --skill`)** jedoch **über OSC 7577** mit dem gespeicherten Resume-Befehl, sofern das Programm einen token-signierten OSC-7577-Report gesendet hat (sonst Fallback auf Shell).
   - **Wichtige Doku-Diskrepanz:** `~/.config/herdr-app/AGENTS.md` spiegelt OSC 7577 noch nicht wider; die laufende `hc`-CLI (`0.1.23`) dokumentiert es bereits explizit.
2. **Keiner der fünf Agents bietet eine einheitliche Cross-Agent-Session-API in `herdr-app`.** Die fünf CLIs unterscheiden sich stark darin, ob eine Session-ID **vorab beim Start vergeben** werden kann (deterministic pre-assignment), wie laufende/ältere Sessions **gelistet** werden und ob es ein **maschinenlesbares Ausgabeformat** (`--format json`) gibt.
3. **Für `herdr-window` ist ein hybrider Ansatz realistisch:**
   - **Deterministische ID-Bindung (Goldstandard)** funktioniert direkt bei **Claude Code** (`--session-id <uuid>`), **Grok** (`-s/--session-id <uuid>`) und **OpenCode** (`-s/--session ses_<id>`, „continue, or create if it does not exist").
   - **Discovery-/Fallback-Lücke** besteht vor allem bei **Antigravity (`agy`)** (kein Pre-Assign-Flag, `agy conversations list` ohne `--json`) und **Cursor (`agent`)** (`agent create-chat` nur vorab als separater Schritt; keine Verknüpfung zwischen IDE-Chats und CLI-Sessions).
4. **Multi-Machine (`remote-a`, `remote-b`) ist über `herdr-core` transportierbar**, aber: `herdr-app`-Doku zeigt, dass Remote-Operationen (`exec(..., { on })`, `readTextFile(..., { on })`, `hc run --on`) funktionieren, während `writeTextFile` und `watchFolder` nur lokal arbeiten. Außerdem muss auf Linux-Remotes (`remote-b`) `loginctl enable-linger` aktiv sein, sonst sterben Agent-Prozesse beim Logout.

### Vergleichsmatrix

| Agent | Installiert (lokal / laut Baseline) | Native Session-ID? | Pre-Assign beim Start? | Resume-/Continue-Flags | Session-List-API / Store | Maschinenlesbare ID-Abfrage | Remote-Tauglichkeit (`remote-a`/`remote-b`) | Verifikation |
|---|---|---|---|---|---|---|---|---|
| **Claude Code** (`claude`) | lokal (`2.1.358`, Symlink), `remote-b` | Ja (UUID) | **Ja** (`--session-id <UUID>`) | `--resume`/`-r [<id\|name\|path>]`, `--continue`/`-c`, `--fork-session` | `~/.claude/projects/<slug>/<id>.jsonl` | `SessionStart`-Hook liefert JSON (`session_id`, `transcript_path`, `cwd`) | Gut via `hc exec --on` / `readTextFile --on` (lokaler JSONL-Store je Host) | **Teilweise** (Web-Doku; Binary im Sandbox-FS nicht ausführbar) |
| **Cursor CLI** (`agent` / `cursor-agent`) | lokal (`2026.12.04`, Symlink), `remote-a`, `remote-b` | Ja (`chatId`) | **Indirekt** (`agent create-chat` erzeugt ID vorab) | `--resume [chatId]`, `agent resume`, `--continue` (`--resume=-1`) | `agent ls` (interaktiv); lokaler Store `~/.cursor/chats/` (bzw. `~/.cursor/acp-sessions/` für ACP) | `agent create-chat` druckt `chat_id` auf stdout; kein `--json` für `agent ls` belegt | Eingeschränkt: CLI- und IDE-Chats sind getrennt; remote nur CLI-Sessions via `hc --on` | **Teilweise** (Web-Doku; Binary im Sandbox-FS nicht ausführbar) |
| **OpenCode** (`opencode`) | lokal (`v2.6.7`) | Ja (`ses_<id>`) | **Ja** (`--session`/`-s <id>`, erstellt falls nicht vorhanden) | `--session`/`-s <id>`, `--continue`/`-c`, `--fork` | `opencode session list --format json`; SQLite `~/.local/share/opencode/opencode.db` (`opencode debug paths`) | **Sehr gut** (`opencode session list --format json`, `opencode api`, SQLite) | Gut via `hc exec --on` (lokale SQLite-DB je Host) | **Lokal bestätigt** (`--help`/`debug paths`) + Web-Doku |
| **Antigravity** (`agy`) | lokal (`1.6.4`), `remote-b` | Ja (`conversation-id`) | **Nein** (kein `--session-id`-Flag in `agy --help`) | `--conversation`/`-r`/`--resume <id>`, `--continue`/`-c` | `agy conversations list [--limit N] [--sort size\|age]`; Store `~/.gemini/antigravity-cli/brain/<id>/` | **Schwach** (`agy conversations list` ohne `--json`; `--output-format json\|stream-json` nur in Print-Mode) | Mittel via `hc exec --on` / FS-Listing je Host (Achtung: `--remote-agent` ist separates Konzept) | **Lokal bestätigt** (`--help`/`conversations --help`) + Web-Doku |
| **Grok** (`grok`) | lokal (`1.0.116`) | Ja (UUID) | **Ja** (`-s/--session-id <UUID>`) | `-r/--resume [<id\|title>]`, `-c/--continue`, `--fork-session`, `--restore-code` | `grok sessions list [-n N] [--all]`, `grok sessions search <q>`; Store `~/.grok/` | **Mittel** (`sessions list` ohne `--json`; Headless `-p --output-format json` liefert `sessionId` laut Doku) | Gut via `hc exec --on` (lokales `~/.grok` je Host); Achtung `--leader-socket` | **Lokal bestätigt** (`--help`/`sessions --help`) + Web-Doku |

*Hinweis zu Maschinen-Verfügbarkeit:* Die Spalte „Installiert (lokal / laut Baseline)" stützt sich auf `docs/research/cockpit-baseline.md` (Z. 16, 362–369) und die lokale `ls -la ~/.local/bin`-Prüfung. Die Remote-Maschinen `remote-a` und `remote-b` wurden in dieser Recherche nicht per SSH abgefragt.

---

## 2. Persistenz-Garantien & Grenzen von `herdr-core` (`hc`)

### 2.1 Trennung `herdr-app` (Fenster) vs. `herdr-core` (`hc`, Runtime)

Laut `~/.config/herdr-app/AGENTS.md` (Z. 24–33):
- **`herdr-app`** verwaltet nur die Fenster-Darstellung (Layouts, Panels, Fokus, Zoom, `settled`-Tabs, `seen`-Attention).
- **`herdr-core` (`hc`)** führt alle Terminals und Agents aus. Sie laufen weiter, wenn `herdr-app` geschlossen, neu gestartet oder aktualisiert wird.
- Jede Maschine speichert ihre eigenen Spaces, Tabs und Splits im `herdr-app`-Dokument ihres eigenen Cores (`AGENTS.md` Z. 96–101). Strukturelle Änderungen schlagen fehl, solange das Layout-Dokument der Maschine nicht verfügbar ist.

### 2.2 Was überlebt welches Ereignis?

| Ereignis | Überlebt Prozess? | Überlebt Layout (Spaces/Tabs/Splits)? | Überlebt Adresse (`t7`) & `cwd`? | Was passiert mit dem Programm? | Quelle |
|---|---|---|---|---|---|
| **`herdr-app` schließen / Update / `app.restart`** | **Ja** | **Ja** (im Core-Dokument) | **Ja** | Läuft unverändert weiter. Fokus/Zoom/settled/seen sind lokal pro Screen (`view.json`). | `AGENTS.md` Z. 26–29, 96–100, 127–128, 888–889 |
| **`hc server restart` / `hc update`** | **Ja** | **Ja** | **Ja** | Programme bleiben am Leben; Environment bleibt erhalten (außer `--fresh`). Handover-Datei läuft nach 3 min ab und überquert auf Linux/macOS keinen Boot. | `hc --help`, `hc server --help`, `hc --skill` |
| **Core-Crash / unerwarteter Holder-Verlust / Reboot / Logout** | **Nein** | **Ja** (Splits & Mod-Panes bleiben) | **Ja** (bei `keep: true`, gleiche Adresse, letztes `cwd`) | **Diskrepanz!** `AGENTS.md`: *„its original command is never run again"*, startet Shell. **`hc 0.1.23` (`hc run --help` & `hc --skill`)**: Nutzt **OSC 7577**-Resume-Befehl, falls vorhanden; sonst Shell. | `AGENTS.md` Z. 122–126; `hc run --help`; `hc --skill` |
| **Signal-Tod (`SIGHUP`/`SIGTERM`) des Erstprozesses bei gesundem Holder** | Nein | Ja | Ja (`keep: true`) | `hc 0.1.23`: `SIGHUP` und `SIGTERM` **behalten** den OSC-7577-Resume-Befehl; andere Signale löschen ihn. | `hc --skill` |
| **Normales Beenden (`exit`) oder `hc kill` / Pane schließen** | Nein | Pane wird entfernt | Nein (final) | Wird **nicht** neu gestartet, auch wenn `herdr-app` geschlossen war. `keep`-Recovery greift nicht. | `AGENTS.md` Z. 119–121, 126–127; `hc --skill` |
| **`hc server stop` -> `hc server start`** | Geparkt/Beendet | Ja | Ja (`keep: true`) | Laut `hc --help`: *„stop parks kept terminals; next start resumes them or opens shells"*. | `hc --help` |
| **Scrollback / Screen-History nach Verlust** | — | — | — | Standardmäßig **leer** (`restore_screen = false`). Mit `restore_screen = true` in `~/.config/herdr-core/config.toml` zeigt `hc` den letzten gespeicherten Screen über einer Trennlinie (bei Stromausfall ohne Save: leer). | `hc --skill` |

### 2.3 OSC 7577 (Program Resume Protocol) in `hc 0.1.23`

Aus `hc run --help`, `hc --skill` und der protokollspezifischen Primärdoku (`manig.dev` / GitHub-Referenzen zu OSC 7577):
- **Mechanismus:** `herdr-core` injiziert einen geheimen Token (`OSC7577_TOKEN`) in die Umgebung. Ein unterstützendes Programm sendet `\e]7577;...\e\\` mit `pid`, `time`, base64-kodiertem `argv`, `cwd` und SHA-256-`mac` (mit `OSC7577_TOKEN`).
- **Clear bei sauberem Exit:** Sendet das Programm `clear=1` (z. B. bei `/exit` oder `Ctrl+D`), löscht `hc` den Resume-Befehl. Bei Absturz, `SIGTERM`/`SIGHUP` oder Host-Reboot bleibt er bestehen.
- **Einschränkungen laut `hc --skill`:**
  - Erfordert einen **unprivilegierten Core** (`unelevated`) und ein privates State-Verzeichnis (als `root` auf Linux aus Sicherheitsgründen deaktiviert — siehe Web-Suche/GitHub).
  - Auf **Windows** erfordert Resume PowerShell; nach dem zweiten Resume läuft der Prozess in PowerShell.
  - Wenn der Core länger als **1 Minute** down war, geht ein zwischenzeitliches Resume-Update oder Clear verloren, bis das Programm erneut reportet.
  - Bestehende Attach-/Input-Streams enden beim Verlust; Clients müssen nach dem `restarted`-Event neu attachen.
- **Verfügbarkeit bei unseren fünf Agents:** Ob Claude Code, Cursor `agent`, OpenCode, `agy` oder Grok in ihren lokal installierten Versionen bereits OSC 7577 nativ emittieren, ist **nicht verifiziert**. In Ökosystem-Quellen wird natives OSC 7577 u. a. bei *Pi* sowie über Community-Hooks/Plugins für Claude Code erwähnt; für `herdr-window` sollte man sich daher **nicht blind auf OSC 7577 verlassen**.

### 2.4 Welche Metadaten `herdr-core` persistent speichert

Aus `herdr.d.ts` (Z. 272–279, 129–139) und `hc --help`/`hc label --help`:
- **`terminals()`** liefert je Core-Terminal (`hc ls --json`-Struktur): `address`, `argv`, `name`, `template`, `parent`, `labels`, `state` (`live` | `finished`), `status`, `report` (OSC 7501), `program`, `cwd` (Launch-Ordner; `get` liefert zusätzlich `foreground.cwd`), sowie `first_message: {sent, reason}` (laut `hc --skill` selbst nach Core-Restart erhalten).
- **Labels (`hc label <t> k=v...`):** Frei setzbare Key-Value-Paare auf jedem Terminal (`key=` entfernt ein Label). Herdr nutzt selbst u. a. `herdr.space=<id>`, `herdr.tab=<id>`, `herdr.right-click=program`, `herdr.pinned` (`AGENTS.md` Z. 131–138, 845, 862).
  - **Wichtig:** `herdr.pinned` ist laut `AGENTS.md` Z. 862–864 nur aktiv, solange das Terminal lebt (*„gone when the terminal ends"*). Eigene Labels mit `hw.*`-Prefix würden analog nur auf **lebenden/kept** Terminals überleben, nicht nach `hc kill`/`rm` oder terminalem Verlust ohne `keep`.
- **Events (`hc events`):** Liefert Live-Änderungen als JSON-Lines, filterbar nach `--terminal`, `--children-of`, `--label`, `--doc` (`hc events --help`).

### 2.5 Besonderheiten auf Remote-Maschinen (`remote-a` & `remote-b`)

Aus `AGENTS.md` (Z. 889–905), `hc --skill` und `herdr.d.ts` (Z. 10–35):
- **Linux (`remote-b`):** Ohne `sudo loginctl enable-linger -- <user>` stoppt `systemd-logind` alle Benutzerprozesse (inkl. `hc` und Agents) beim Logout. `hc` versucht lingering selbst zu aktivieren; gelingt es nicht, meldet `hc machine ls` `! stops at logout` (JSON: `keeps_running_after_logout: false`).
- **macOS (`remote-a`):**
  - Desktop-Starts laufen über einen One-Shot-`launchd`-Job (damit Beenden der App Terminals nicht beendet); SSH-Starts laufen direkt.
  - Nach Logout/Login rotiert Herdr beim Wiederöffnen den GUI-Core-Kontext; alte Programme behalten ihren OS-Kontext.
  - Shutdown-Warnungen auf macOS bewahren `keep`-Programme selbst dann, wenn sie das Signal abfangen und mit Exit-Code enden (`hc --skill`).
  - Privatsphäre-Berechtigungen gehören `Herdr Core.app`, nicht `Herdr.app`.
- **API-Grenzen für Remote-Mods (`herdr.d.ts`):**
  - `exec(cmd, args, { cwd, on: machine })` und `readTextFile(path, { on: machine })` funktionieren remote über `herdr-core`.
  - `writeTextFile(...)`, `watchFolder(...)`, `pickFolder(...)`, `pickFiles(...)` funktionieren **nur lokal** (Remote-Verzeichnisse müssen gepollt oder via `hc exec --on` / `hc file write --on` angesprochen werden).
  - Remote-IDs in `herdr-app` haben den Präfix `<machine>/` (z. B. `remote-b/t7`). In Labels auf der Remote-Maschine muss dieser Präfix weggelassen werden (`AGENTS.md` Z. 133–135).
  - `hc` setzt eine aktuelle Core-Version voraus (z. B. `< 0.1.13` hat abweichendes Child-Lifetime-Verhalten).

---

## 3. Vorbild `cockpit` (`fleet.js` / `home.js` / `commands.js`)

Die Inspektion von `~/.config/herdr-app/mods/cockpit/` zeigt eine klare Trennung zwischen **UI-Mod** und **externem Hub-Daemon** (`hub.js` Z. 1–2, 134–144: TCP-Verbindung über `hub.json`, kein reiner Mod-State):

### 3.1 `lostBanner` in `home.js`

- **Einbindung:** `home.js` Z. 466 — `.when(Boolean(this.home?.lost?.length), (e) => e.child(this.lostBanner(narrow)))`.
- **Darstellung & Interaktion (`home.js` Z. 889–918):**
  - Callout mit Titel `"<N> agent(s) stopped by the restart"` und Untertitel: *"Herdr brought their terminals back as shells: resume each conversation where it was."*
  - Pro Eintrag `e` in `this.home.lost` ein Chip `↻ <name>` mit Tooltip `${e.cwd}\n${e.line ?? e.session}\nclick to resume, right-click to leave it stopped`.
  - **Einzel-Resume (Linksklick):** `hub.act("home", "resume", [e.handle])`
  - **Einzel-Dismiss (Rechtsklick):** `hub.act("home", "dismiss", [e.handle])`
  - **Leave stopped (Alle verwerfen):** `Promise.all(lost.map((e) => hub.act("home", "dismiss", [e.handle])))`
  - **Resume all:** `hub.act("home", "resume", [])` (Shortcut `cockpit.resume`, `alt-shift-r` laut `cockpit-baseline.md` Z. 221).
- **Erkennungsfeld:** Jeder `lost`-Eintrag enthält mindestens `handle`, `name`, `cwd`, `session` und optional `line` (vermutlich der anzuzeigende/auszuführende Resume-Befehl).
- **Nicht im Mod enthalten:** Wie der `cockpit`-Hub `this.home.lost` exakt ermittelt (z. B. Abgleich gespeicherter Sessions mit wieder als Shell gestarteten `keep`-Terminals), liegt **außerhalb** des Mod-JS im kompilierten `cockpit`-Binary und ist hier **nicht verifiziert**.

### 3.2 `commands.js` und `fleet.js`

- **`commands.js`:**
  - Z. 55: Registriert `cockpit.resume` (*"Resume stopped agents"*, Keywords `"restart reboot resume session"`).
  - Z. 478: Delegiert direkt an `hub.act("home", "resume", [])`.
  - Z. 60, 419–426: Unterscheidet bei `cockpit.terminal` zwischen normalen Herdr-Terminals und `driven`-Sessions (von Cockpit direkt gesteuerte Sessions; diese zeigen bei Pause in `home.js` Z. 1190 *"Paused · picks up when you write"*).
- **`fleet.js`:**
  - Z. 107–174 (`fleet(rows, home)`): Joint Herdr's Live-Liste `agents()` mit den Hub-Rows (`rowsOf(rows)`) über `address` (`app:<address>` für Herdr-Terminals, eigenes Handle für `driven`-Sessions). Remote-Rows erhalten den Präfix `${value.remote}/${addressOf(r)}` (`fleet.js` Z. 34–44).
  - Z. 226–231 (`refuseRemoteAgent`): Blockiert schreibende Remote-Tab-Aktionen wie Archive mit Hinweis auf Read-only-Remote-Desk.
  - Z. 233–236 (`childTerminals`): Ermittelt Sub-Agents über `terminals().filter((t) => t.parent === address && t.state === "live")`.

### 3.3 Architektur-Lehre für `herdr-window`

Cockpit löst das Resume-Problem **bewusst manuell/halbautomatisch per „Restart"-Banner + explizitem Klick (`Resume` / `Resume all` / `Leave stopped`)** — und speichert die Zuordnung (`handle`, `cwd`, `session`, `line`) in einem **außerhalb des UI-Mods liegenden Daemon/State-Store**, weil Mod-State (`localStorage`/`shared.json`) allein keine Prozess-Historie nach Verlust reconstruieren kann.

---

## 4. Detailanalyse je Agent-CLI

### 4.1 Claude Code (`claude`)

- **Lokaler Befund:** Symlink `~/.local/bin/claude -> /home/alice/.local/share/claude/versions/2.1.358`; Zielverzeichnis war im Sandbox-FS nicht zugänglich (`No such file or directory`). Alle CLI-Details stammen aus offizieller `claude.com`-Dokumentation / Web-Suche.
- **Session-ID & Pre-Assignment:**
  - Sessions erhalten eine UUID.
  - `--session-id <UUID>` erlaubt das explizite Setzen einer gültigen UUID beim Start einer neuen Session (ungültige Formate werden abgelehnt).
- **Resume-Flags:**
  - `claude --continue` / `-c`: setzt die jüngste Session im aktuellen Arbeitsverzeichnis fort.
  - `claude --resume` / `-r`: öffnet interaktiven Picker.
  - `claude --resume <session-id|name|transcript-path>`: setzt direkt fort (Name via `--name` oder `/rename`).
  - `--fork-session`: zweigt beim Resume eine neue Session-ID ab.
- **Speicherort & Format:**
  - Plaintext JSONL unter `~/.claude/projects/<project-dir-slug>/<session-id>.jsonl` (Slug: nicht-alphanumerische Zeichen im `cwd` durch `-` ersetzt).
  - Default-Retention (laut Doku-Zusammenfassung): 30 Tage (`cleanupPeriodDays`).
- **Session-ID aus laufender Session ermitteln:**
  - **`SessionStart`-Hook** (`~/.claude/settings.json` oder `.claude/settings.json`) erhält auf `stdin` JSON mit: `session_id`, `hook_event_name: "SessionStart"`, `source` (`"startup" | "resume" | "clear" | "compact" | "fork"`), `model`, `cwd`, `transcript_path`.
  - Hinweis: `stdout` eines `SessionStart`-Hooks wird als Kontext in den Prompt injiziert — ein Tracking-Hook sollte daher still nach außen (z. B. Datei/HTTP/Label via `$HC_TERMINAL_ID`) schreiben und nichts auf `stdout` ausgeben.

### 4.2 Cursor CLI (`agent` / `cursor-agent`)

- **Lokaler Befund:** Symlinks `~/.local/bin/agent` und `~/.local/bin/cursor-agent` zeigen auf `/home/alice/.local/share/cursor-agent/versions/2026.12.04-3564be9/cursor-agent`; Zielverzeichnis war im Sandbox-FS nicht zugänglich. Details stammen aus offizieller `cursor.com`-Doku / Web-Suche.
- **Session-ID & Pre-Assignment:**
  - Jede Chat-Session hat eine `chatId`.
  - Kein freies `--session-id`-Flag belegt; stattdessen existiert **`agent create-chat`**, das eine leere Chat-Session anlegt und die generierte `chat_id` auf `stdout` ausgibt. Anschließend startet man `agent --resume "$CHAT_ID"`.
- **Resume-Flags:**
  - `agent --continue` (funktional Alias für `--resume=-1`): letzte Session.
  - `agent --resume [chatId]` / `agent resume`: bestimmte Session per ID oder interaktiver Picker.
- **Session-List & Speicherort:**
  - `agent ls`: interaktiver Session-Picker für das aktuelle Verzeichnis (kein dokumentiertes `--json`-Output-Flag gefunden).
  - Lokaler Store laut Doku/Forum: `~/.cursor/chats/` (bzw. `~/.cursor/acp-sessions/` für ACP).
- **Wichtige Grenze:** Cursor **Desktop-IDE-Chats** und **Terminal-CLI-Sessions** nutzen getrennte lokale Stores und synchronisieren nicht (`cursor.com`-Forum/Doku). Eine im Editor gestartete Session erscheint nicht in `agent ls`.

### 4.3 OpenCode (`opencode v2.6.7`)

- **Lokaler Befund (mit isoliertem `XDG_*=/tmp/oc/...` direkt ausgeführt):**
  - `opencode --help`, `opencode run --help`, `opencode session --help`, `opencode session list --help`, `opencode api --help`, `opencode service --help`, `opencode debug paths` alle erfolgreich verifiziert.
- **Session-ID & Pre-Assignment:**
  - Format laut `opencode.ai`-Doku / GitHub: Präfix `ses_` + eindeutige Zeichenfolge (z. B. `ses_4f2a1c`).
  - `opencode --help` (und `opencode run --help`) dokumentiert wörtlich:
    `--session, -s string    Session ID to continue, or to create if it does not exist`
  - **Bestes Pre-Assignment-Verhalten unter allen fünf Agents:** Beim Start kann eine vorab erzeugte `ses_`-ID direkt übergeben werden.
  - *Hinweis zur Validierung:* Die v2-Server-Validierung verlangt laut GitHub-Doku strikt das Präfix `ses_`; ein Praxistest mit `opencode v2.6.7` (`opencode -s ses_<id>`) sollte in Ticket 11 bzw. bei der Implementierung bestätigt werden.
- **Resume-Flags:**
  - `--continue`, `-c`: letzte Session fortsetzen.
  - `--session`, `-s <id>`: spezifische Session fortsetzen (oder anlegen).
  - `opencode run --fork`: Session vor dem Fortsetzen forken.
  - `opencode acp`: Agent Client Protocol Server (stdio).
- **Session-List & Speicherort (sehr gute API):**
  - `opencode session list [--max-count N] [--format table|json]` (Standard: Top-Level-Sessions im aktuellen Projekt, neueste zuerst, Default `N=100`).
  - `opencode debug paths` liefert exakt: `db -> <XDG_DATA_HOME>/opencode/opencode.db` (Standard Linux: `~/.local/share/opencode/opencode.db`; macOS laut Doku: `~/Library/Application Support/opencode/opencode.db`).
  - Zusätzlich: `opencode api` für Requests gegen den laufenden Background-Server (`opencode service`) sowie `opencode session export`/`import`.

### 4.4 Antigravity (`agy 1.6.4`)

- **Lokaler Befund (direkt ausgeführt):** `agy --version` (`1.6.4`), `agy --help`, `agy conversations --help`, `agy conversations list --help`, `agy conversations compact --help`, `agy acp --help`.
- **Session-ID & Pre-Assignment:**
  - Verwendet `conversation-id` (UUID).
  - **Kein Pre-Assignment-Flag** in `agy --help` (kein `--session-id` o. Ä.).
- **Resume-Flags (laut `agy --help`):**
  - `--conversation <id>` (Kurzalieas: `-r`, Alias: `--resume`): vorherige Conversation anhand ID fortsetzen.
  - `--continue`, `-c`: jüngste Conversation fortsetzen (laut `antigravity.google`-Doku auf aktuelles Arbeitsverzeichnis gescoped).
  - Im TUI zusätzlich `/resume <conversation-id>`, `/switch`, `/conversation`.
- **Session-List & Speicherort:**
  - **Korrektur gegenüber älteren Web-Quellen:** `agy 1.6.4` besitzt bereits das Subcommand **`agy conversations list [--limit N] [--sort size|age]`** (Default: `--limit 20`, `--sort size`) sowie `clean` und `compact`. **Kein `--json`-Flag** in `agy conversations list --help`.
  - Lokaler Store laut Doku/Dateistruktur: `~/.gemini/antigravity-cli/brain/<conversation-id>/` (enthält Logs, Artefakte, `scratch/`).
  - `--output-format json|stream-json` existiert nur für `--print` (nicht-interaktiver Print-Modus), nicht für den normalen interaktiven TUI-Start.
  - Hinweis: `agy --remote-agent` bezieht sich auf Google-Remote-Agent-Projekte, **nicht** auf SSH/`herdr-core`-Remote-Hosts (`remote-a`/`remote-b`).

### 4.5 Grok (`grok 1.0.116`)

- **Lokaler Befund (direkt ausgeführt):** `grok --version` (`1.0.116 (d45bc0d81417)`), `grok --help`, `grok sessions --help`, `grok sessions list --help`, `grok sessions search --help`, `grok agent --help`, `grok export --help`, `grok usage --help`.
- **Session-ID & Pre-Assignment:**
  - Verwendet UUIDs.
  - **`-s, --session-id <SESSION_ID>`**: *„Use a specific session UUID for a new conversation"* (laut `grok --help`). Exakt für deterministisches Pre-Assignment geeignet.
- **Resume-Flags (laut `grok --help`):**
  - `-r, --resume [<SESSION_ID_OR_TITLE>]`: Session per ID oder Titel fortsetzen (oder jüngste, falls leer).
  - `-c, --continue`: jüngste Session im aktuellen Arbeitsverzeichnis fortsetzen.
  - `--fork [<SESSION_ID_OR_TITLE>]` und `--fork-session`: neue Session-ID beim Forken/Resuming.
  - `--restore-code`: stellt beim Resume zusätzlich den Repository-Snapshot der Ursprungs-Session wieder her.
- **Session-List & Speicherort:**
  - `grok sessions list [-n N] [--all]` (ohne `--all` nur aktueller Ordner/Repo; `--all` über alle Ordner). **Kein `--json`-Flag** in `grok sessions list --help`.
  - `grok sessions search <QUERY> [-n N]`, `grok sessions delete`.
  - Weitere nützliche Subcommands: `grok export <SESSION_ID> [OUTPUT]` (Markdown), `grok usage [SESSION_ID]` (Token-/Kosten-Historie).
  - Lokaler Store: `~/.grok/` (u. a. `~/.grok/sessions/`, Leader-Socket standardmäßig `~/.grok/leader.sock`, konfigurierbar via `--leader-socket`).
  - Im Headless-Modus (`-p --output-format json`) enthält die JSON-Antwort laut `grok.com`-Doku die `sessionId`.

---

## 5. Eindeutige Verknüpfung: laufendes Terminal ↔ native Agent-Session-ID

Wie kann `herdr-window` (über `hc` / Mod-JS) ein laufendes Terminal (`address` + `machine`) zuverlässig mit seiner nativen Agent-Session-ID verknüpfen?

### Stufe A: Deterministisches Pre-Assignment beim Start (zuverlässig, kein Raten)

Wenn `herdr-window` (bzw. der Start-Dialog/Launcher) einen Agent selbst startet, kann es die ID **vor dem Start** generieren bzw. beziehen, sie dem CLI übergeben **und** sofort im Terminal-Label (`hc label <t> ...`) und/oder im eigenen Persistent-Store sichern:

| Agent | Start-Muster für `herdr-window` | Sicherheit |
|---|---|---|
| **Claude Code** | UUID erzeugen → `claude --session-id <uuid>` | Hoch (exakte 1:1-Bindung ab t=0) |
| **Grok** | UUID erzeugen → `grok -s <uuid>` | Hoch (exakte 1:1-Bindung ab t=0) |
| **OpenCode** | `ses_<id>` erzeugen → `opencode -s ses_<id>` | Hoch *(vor Implementation gegen `v2.6.7` testen, ob `ses_`-Format/Länge geprüft wird)* |
| **Cursor `agent`** | `CHAT_ID=$(agent create-chat)` auf Zielmaschine → `agent --resume "$CHAT_ID"` | Hoch (zusätzlicher `exec`-Call vor Start nötig) |
| **Antigravity `agy`** | **Nicht möglich** (kein Pre-Assign-Flag) | Lücke → Stufe B/C |

### Stufe B: Laufzeit-Meldung / Hooks (für manuell gestartete oder nicht-pre-assigned Sessions)

- **Claude Code:** `SessionStart`-Hook in `~/.claude/settings.json` kennt `$HC_TERMINAL_ID` und erhält `session_id` + `cwd` + `transcript_path` per `stdin`-JSON. Ein stiller Hook könnte `hc label "$HC_TERMINAL_ID" hw.session="$SESSION_ID" hw.agent=claude` setzen (funktioniert sowohl lokal als auch auf `remote-a`/`remote-b`, sofern `hc` und Hook dort installiert sind). **Achtung:** Ändert globale Nutzer-Settings; nur opt-in.
- **OpenCode:** `opencode session list --format json` (bzw. SQLite `opencode.db` / `opencode api`) ermöglicht ein sauberes Zuordnen über `cwd` + Erstellungszeitpunkt (`time_created` ≥ Terminal-Startzeit).
- **OSC 7577 (langfristig ideal):** Sobald Agent-CLIs native OSC-7577-Reports mit ihren eigenen `--resume <id>`-`argv` senden, übernimmt `herdr-core` die Verknüpfung und sogar die Wiederherstellung automatisch.

### Stufe C: Best-Effort-Fallback & verbleibende Lücken

- **Manuell im Terminal gestartete Sessions (ohne `herdr-window`-Launcher und ohne Hook):**
  - `agy`: Nur Heuristik über `cwd` + neuestes Verzeichnis in `~/.gemini/antigravity-cli/brain/` (oder `agy conversations list --sort age`) — bei **zwei parallelen `agy`-Sessions im selben `cwd` nicht eindeutig**!
  - `grok`: Nur `grok sessions list` (kein JSON) oder Dateien in `~/.grok/sessions/` — bei parallelen Sessions im selben `cwd` mehrdeutig.
  - `cursor` (`agent`): `agent ls` ist interaktiv; ohne `create-chat` keine stabile programmatische Zuordnung belegt.
  - `claude`: Ohne `--session-id`/Hook nur Heuristik über neueste `.jsonl` im passenden `~/.claude/projects/<slug>/`-Ordner.
- **In-Session-Switch / Fork / Clear:** Wenn der Nutzer innerhalb eines laufenden Agents `/clear`, `/resume <andere-id>` oder `/fork` ausführt, **veraltet** eine beim Start gespeicherte Pre-Assign-ID! Nur ein Hook (Claude `SessionStart` mit `source: clear|resume|fork`), OSC 7577 oder ein Live-Abgleich (OpenCode SQLite/API) erkennt diesen Wechsel.

---

## 6. Grenzen, Risiken & Entscheidungsgrundlagen für Ticket 11

### Technische Grenzen & Risiken

1. **Doppelstart / Konflikte bei parallelem Resume:**
   - Ein bereits laufender Agent (z. B. nach App-Neustart, wo `hc` ihn noch aktiv hält) darf **niemals** ein zweites Mal per `--resume` gestartet werden. Das Risiko betrifft besonders JSONL-/SQLite-Stores und Groks `--leader-socket`.
   - Entscheidung nötig: Eindeutige Prüfung `terminal.state === "live"` + „läuft in diesem Pane noch der Agent oder wieder die Shell?" (vgl. `hc`'s Foreground-Erkennung / OSC 7501).
2. **Kein Verlust-Ereignis-Archiv in `herdr-app` allein:**
   - `herdr.pinned` verschwindet mit dem Terminal; `shared.json` wird zwar persistent geschrieben, aber ohne eigenen Journal-/Snapshot-Mechanismus (wer lief wann wo mit welcher Session-ID?) kennt `herdr-window` nach einem Reboot nur noch leere Recovery-Shells.
   - Da `writeTextFile` nur lokal funktioniert, sollte ein zentraler Session-Index **lokal auf dem UI-Host** liegen (z. B. in `appHome()` oder einem Sidecar), der pro Eintrag `(machine, space_id, tab_id, terminal_address, agent, session_id, cwd, title, started_at, last_seen_at, status)` speichert.
3. **Verwaiste / nicht wiederherstellbare Sessions (`agy`, Cursor-IDE, manuell gestartet):**
   - `agy --continue` und `claude --continue` funktionieren zuverlässig **nur bei genau einer aktiven Session pro `cwd`**. Bei mehreren parallelen Agents im selben Repo braucht es zwingend eine Session-ID oder eine manuelle Auswahl (Picker).
4. **Doku-Drift zwischen `herdr-app` und `herdr-core`:**
   - Da `hc 0.1.23` bereits OSC 7577 kann, sollte Ticket 11 klären, wie `herdr-window` sich verhält, **wenn** ein Agent in Zukunft OSC 7577 nativ unterstützt (nicht doppelt resumieren, wenn `hc keep` ihn bereits neu gestartet hat!).
5. **Remote-Spezifika (`remote-a`, `remote-b`):**
   - **Offline-Maschine beim Start:** Ein `herdr-window`-Restore darf nicht blockieren oder fälschlich Sessions als „verloren" löschen, wenn `remote-a` oder `remote-b` gerade schläft / `needs_login` ist (`machines()[i].layout === "unavailable"`).
   - **`loginctl enable-linger` auf `remote-b`:** Ohne lingering beendet ein SSH-/Desktop-Logout alle `hc`-Prozesse; ein Warnhinweis (wie in `herdr-app` Settings) gehört in das UX-Konzept.
   - **Remote-Dateipfade:** `~` auf `remote-a` (`/Users/...`) vs. Linux (`/home/...`); Resume-Befehle und `--cwd` müssen immer maschinenspezifisch gespeichert und via `hc run --on <machine>` / `exec(..., { on })` ausgeführt werden.
   - **Read-Only vs. Remote-Steuerung:** `cockpit` sperrt Remote-Tab-Mutationen (`refuseRemoteAgent`). Ticket 11 sollte bewusst entscheiden, ob `herdr-window` Resume auch auf `remote-a` und `remote-b` ausführen darf.
6. **Datenschutz / Hygiene:**
   - Ein Session-Index darf nur Metadaten (ID, Agent, `cwd`, Zeitstempel, Titel/Label) halten — niemals Chat-Transkripte, Tokens oder Prompt-Inhalte.
7. **Retention / gelöschte Sessions:**
   - Claude Code bereinigt JSONL-Transkripte nach ca. 30 Tagen; gelöschte Sessions (`opencode session delete`, `grok sessions delete`, `agy conversations clean`) lassen Resume fehlschlagen → graceful Fallback (Fehlerhinweis + Shell behalten oder frischen Agent anbieten).

### Offene Prüfpunkte vor Umsetzung (Input für Ticket 11)

- [ ] **Praktischer Test auf `hc 0.1.23`:** Welcher der 5 lokal installierten Agents sendet heute tatsächlich OSC 7577 bzw. OSC 7501?
- [ ] **Lokaler CLI-Check (außerhalb Sandbox):** `claude --help` (`2.1.358`) und `agent --help` (`2026.12.04`) gegen die Web-Doku-Angaben verifizieren (`--session-id`, `create-chat`, `ls`, `--resume`).
- [ ] **OpenCode v2.6.7 Test:** Akzeptiert `opencode -s ses_<selbst_generiert>` eine neu erzeugte ID zuverlässig ohne Fehler, und welches exakte JSON-Schema gibt `opencode session list --format json` aus?
- [ ] **Remote-Stand `remote-a` & `remote-b`:** Welche `hc`-Versionen und Agent-CLI-Versionen laufen dort; ist `loginctl enable-linger` auf `remote-b` aktiv?
- [ ] **Architektur-Entscheidung in Ticket 11:**
  1. Manuelles Restore-Banner (à la Cockpit) vs. automatisches Resume nach Loss?
  2. Reines Mod + lokaler Index in `appHome()`/`shared.json` vs. leichtes Sidecar/CLI (analog `cockpit`-Hub)?
  3. Opt-in `SessionStart`-Hook für Claude Code (um `/clear`, `/resume`, `/fork` live zu tracken)?
  4. Umgang mit `agy` (kein Pre-Assign) und manuell gestarteten Sessions (nur `cwd` + Hinweis statt blindem `--continue`)?

---

## 7. Primärquellen-Verzeichnis

### Lokale Dateien & CLI-Ausgaben (direkt inspiziert)

- `~/.config/herdr-app/AGENTS.md` (Z. 24–33, 96–139, 845, 862–864, 888–905) — Architektur `herdr-app` vs. `herdr-core`, Keep-/Recovery-Verhalten, Labels, Remote-Maschinen, Lingering.
- `~/.config/herdr-app/herdr.d.ts` (Z. 10–35, 129–139, 272–279) — Mod-API (`exec`, `readTextFile`, `writeTextFile`, `watchFolder`, `machines()`, `terminals()`, `spaces()`).
- `~/.config/herdr-app/mods/cockpit/home.js` (Z. 1–4, 466, 889–918, 1190) — `lostBanner`, `hub.act("home", "resume"|"dismiss")`, `paused`-Anzeige.
- `~/.config/herdr-app/mods/cockpit/commands.js` (Z. 55, 60, 419–426, 478) — `cockpit.resume`, `cockpit.terminal` (`driven` vs. Herdr-Terminal).
- `~/.config/herdr-app/mods/cockpit/fleet.js` (Z. 34–44, 107–174, 226–236) — Join von `agents()` und Hub-Rows, Remote-Präfix, `refuseRemoteAgent`, `childTerminals`.
- `~/.config/herdr-app/mods/cockpit/hub.js` (Z. 1–2, 134–144) — Architektur des externen `cockpit`-Hubs über TCP/`hub.json`.
- `hc --version` (`hc 0.1.23`), `hc --help`, `hc ls --help`, `hc run --help`, `hc keep --help`, `hc label --help`, `hc machine --help`, `hc server --help`, `hc attach --help`, `hc get --help`, `hc events --help`, `hc --skill`.
- `opencode --version` (`opencode v2.6.7`), `opencode --help`, `opencode run --help`, `opencode session --help`, `opencode session list --help`, `opencode api --help`, `opencode service --help`, `opencode acp --help`, `opencode debug --help`, `opencode debug paths` (ausgeführt mit isolierten `XDG_*=/tmp/oc/...`-Pfaden).
- `agy --version` (`1.6.4`), `agy --help`, `agy conversations --help`, `agy conversations list --help`, `agy conversations compact --help`, `agy acp --help`.
- `grok --version` (`grok 1.0.116 (d45bc0d81417)`), `grok --help`, `grok sessions --help`, `grok sessions list --help`, `grok sessions search --help`, `grok agent --help`, `grok export --help`, `grok usage --help`.
- `ls -la ~/.local/bin` — Symlinks für `claude` (`2.1.358`), `agent`/`cursor-agent` (`2026.12.04-3564be9`), `hc`, `herdr-core`, `herdr-app`, `cockpit`.
- Repo-Kontext: [docs/research/cockpit-baseline.md](cockpit-baseline.md) (Z. 16, 221, 362–369).

### Web-Primärquellen (über Web-Suche referenziert)

- **OSC 7577 (Program Resume Protocol):** `manig.dev` (*„OSC 7577: Your Terminal Can Now Resume Your Programs"*), `github.com` (OSC-7577-Spezifikation & `herdr-core`-Release-Notes ab v0.1.23), `herdr.dev`.
- **Claude Code:** Offizielle Dokumentation (`claude.com`) zu `--continue`, `--resume`, `--session-id` (UUID-Pflicht), `--fork-session`, `~/.claude/projects/<slug>/<session-id>.jsonl`, `SessionStart`-Hook-Payload (`session_id`, `source`, `transcript_path`, `cwd`).
- **Cursor CLI (`agent`):** Offizielle Dokumentation / Forum (`cursor.com`) zu `agent create-chat`, `agent ls`, `agent --resume [chatId]`, `agent --continue`, Trennung von CLI- und IDE-Chat-Stores (`~/.cursor/chats/`, `~/.cursor/acp-sessions/`).
- **OpenCode:** Offizielle Dokumentation (`opencode.ai`) und GitHub-Issues zu `ses_`-ID-Format, `@opencode/client`, SQLite-Speicherpfaden (Linux/macOS/Windows).
- **Antigravity (`agy`):** Offizielle Dokumentation (`antigravity.google`) zu Workspace-Scoping, `--continue`/`-c`, `/resume <conversation-id>`, lokaler Ordner `~/.gemini/antigravity-cli/brain/<conversation-id>/`.
- **Grok Build (`grok`):** Offizielle Dokumentation (`grok.com`) zu `~/.grok/sessions/`, `-s/--session-id`, `-r/--resume`, `-c/--continue`, `--fork-session`, `grok sessions`, JSON-`sessionId` im Headless-Modus.

### Explizit nicht verifiziert / unzugänglich

- `claude --help` und `agent --help`: Zielpfade unter `~/.local/share/` waren im Sandbox-Dateisystem nicht sichtbar (`No such file or directory`).
- `hc schema --json`: Schlug im Sandbox-FS fehl (`EROFS`, Exit 5 — versucht Core zu starten).
- `cockpit`-Hub-Binary/Quellcode (Logik hinter `home.lost` und `home.resume`): nicht Bestandteil der inspizierten Mod-JS-Dateien.
- Live-Zustand von `remote-a` und `remote-b` (SSH/Netzwerk nicht genutzt).
- Tatsächliche OSC-7577-Emission der fünf installierten Agent-CLIs (nur Praxistest außerhalb dieser Read-Only-Recherche möglich).
