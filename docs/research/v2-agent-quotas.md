# Research: Auslesbare Quota-, Limit- und Budget-Quellen der genutzten Agents (Ticket 03)

> **Stand:** 2026-12-26 · **Scope:** Primärquellen-Analyse für Ticket 03 (`herdr-window` v2)  
> **Sicherheits-Leitplanke:** Es wurden keine Secret-, `.env`-, Credential-, Token- oder Cookie-Dateien gelesen und keine interaktiven oder authentifizierten Live-Calls gegen Konten ausgeführt. Alle CLI-Befunde stammen ausschließlich aus `--version` und `--help`.

---

## 1. Kurzfassung (Executive Summary)

Die untersuchten fünf Coding-Agents unterscheiden sich fundamental darin, ob sie **echte Account-Limits**, **reine Prepaid-/Spend-Budgets** oder nur **lokale Token-/Kostenzähler** bereitstellen. Für ein Herdr-Dashboard gilt als Architektur-Grundsatz (analog zu den bereits installierten Mods `agent-usage` und `cockpit`): **niemals fremde OAuth-Tokens oder Browser-Cookies selbst extrahieren**, sondern ausschließlich lokale Caches/Logs, offizielle Agent-CLIs (die ihre eigene Session verwalten) oder dedizierte, explizit konfigurierte Admin-/Management-APIs nutzen.

**Zentrale Befunde:**
- **Antigravity (`agy`)** und **Grok (`grok` / Grok Build)** liefern auf dieser Maschine bereits eingebaute, maschinenlesbare Quota-Subcommands (`agy usage --json` bzw. `grok usage --json`).
- **Claude Code (`claude`)** bietet offiziell zwei sichere Wege für Subscription-Limits (`5h` + `7d`): die **Statusline-JSON-Payload** (offline über `.usage-cache.json`) und die **Agent-SDK-Control-Anfrage `get_usage`** (CLI-eigene Session). Der direkte Zugriff auf `~/.claude/.credentials.json` → `api.anthropic.com/api/oauth/usage` durch Dritttools verstößt laut aktualisierten Anthropic-Consumer-ToS gegen die Nutzungsbedingungen und birgt Ban-Risiko.
- **Cursor** (im lokalen Environment über die Grok-Build-Integration erkennbar: `cursor --help` zeigt `Usage: grok-build`) stellt für Teams/Enterprise eine offizielle **Admin API** (`api.cursor.com`) mit Spend-/Usage-Endpunkten bereit; für Einzelabos existieren historisch nur **inoffizielle, fragile Dashboard-Endpunkte** mit Browser-Cookie (`WorkosCursorSessionToken`) — hohes Sicherheits- und Stabilitätsrisiko.
- **OpenCode (`opencode`)** besitzt mit `opencode stats --json` (lokale SQLite-DB `~/.local/share/opencode/opencode.db`) **nur Token- und Kostenstatistiken**, kein natives Plan-Quota-Kommando. Ein echtes Restbudget existiert bei **OpenCode Console (ehem. Zen)** serverseitig über die Console-Billing-API (`/console/api/billing/status`, Key mit `billing:read`); für **OpenCode Go** (Abo mit `5h`- und Wochen-Cap) wurde kein öffentlicher lokaler CLI-Endpunkt verifiziert.

### Vergleichsmatrix

| Provider | Exakt auslesbar? | Weekly-Limit? | Restbudget / Geld? | Auth- / ToS-Risiko |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code (`claude`)** | **Ja** (Subscription `%` + `resets_at`) über Statusline-Cache oder CLI-`get_usage`; API-Kosten exakt über Admin API (`cost_report`) | **Ja** (`seven_day` + `five_hour`; optional modellbezogen z. B. `Fable`) | **Teilweise**: Session-USD in lokalen Logs/Statusline (`totalCostUSD`); API-Rechnung nur mit Org-Admin-API-Key; Consumer-Abo hat kein Rest-Dollar-Budget | **Niedrig** (Statusline / CLI `get_usage` / Admin API); **Hoch / Ban-Risiko** bei OAuth-Token-Extraktion für `api/oauth/usage` |
| **Cursor (`cursor` / `agent`)** | **Team/Org: Ja** (Admin API `api.cursor.com`); **Individual: Nein** (offiziell kein CLI-Quota-Read; ggf. über `grok usage --json` in vereinter Plattform — live nicht verifiziert) | **Legacy/Abo-abhängig**: Kreditpool pro Abrechnungszyklus (Monat); in Grok-Build-Integration laut Docs `period: "weekly"` in `grok usage --json` | **Team/Org: Ja** (`POST /teams/spend`, `GET /v2/teams/billing-items`, `chargedCents`); **Individual: nur inoffiziell** via Cookie | **Niedrig** (Admin API mit Team-Key); **Hoch** bei Cookie-Scraping (`WorkosCursorSessionToken`) |
| **Antigravity (`agy`)** | **Ja** (`agy usage --json` liefert `remaining_fraction` und `reset_time` pro Modellgruppe) | **Ja** (`5h` + `weekly` auf Paid Pro/Ultra & Team Standard/Premium; `weekly` auf Free/Plus; **keine** Buckets bei Workspace PAYG) | **Nein (CLI-Schema in `collect.mjs` ohne USD-Restbetrag)**; AI Credits/PAYG-Budget über `/credits` (nur Consumer Google One) bzw. Gemini Admin Console (Workspace) | **Niedrig** (offizielles CLI-Subcommand `agy usage --json` nutzt CLI-eigenen Login; erfordert explizites Network-Opt-in) |
| **OpenCode (`opencode`)** | **Lokal: nur Token/Kosten** (`opencode stats --json` / SQLite-DB); **Prepaid-Balance: Ja** via Console API (`/console/api/billing/status`) | **Plan-abhängig**: Console (ex-Zen) & BYOK haben kein `5h`/`7d`-Cap; **OpenCode Go** hat `5h` (20%) & rollierendes Wochen-Cap (50%) — API-Auslesbarkeit für Go-Fenster lokal **nicht verifiziert** | **Ja** für OpenCode Console (ex-Zen) via Billing-API mit Read-Only-/Service-Key (`billing:read`); lokale DB enthält nur bisher angefallene `cost`-Werte | **Niedrig** (lokale SQLite read-only bzw. scoped `billing:read`-Key; Standard-Inference-Keys liefern `403` auf Billing-Routen) |
| **Grok (`grok` / xAI)** | **Ja**: Abo-Limit über `grok usage --json`; API-Kosten exakt pro Antwort (`cost_in_usd_ticks`) und per Management API (`management-api.x.ai`) | **Ja** (laut Docs `grok usage --json` mit `period: "weekly"`, `usedPercent`, `resetsAt` — **Schema live nicht verifiziert**; API kennt RPS/TPM-Tiers statt Wochenlimit) | **Ja (API)**: `GET /v1/billing/teams/{team_id}/prepaid/balance`, Invoice-Preview & `POST .../usage` (Management Key); CLI-Session-Kosten via `grok usage [SESSION_ID]` | **Niedrig** (CLI-eigene Session für `grok usage` bzw. separater xAI Management Key; kein Standard-API-Key für Management API) |

---

## 2. Befunde aus existierenden lokalen Mods

### 2.1 `agent-usage` (`~/.config/herdr-app/mods/agent-usage/`)

Die Dateien `mod.json`, `main.js`, `usage-agents.js`, `subscriptions.js`, `limits.js`, `pace.js`, `glance.js`, `local-run.js`, `settings.js`, `settings-subscriptions.js`, `claude-statusline.mjs` und `collect.mjs` zeigen eine ausgereifte Referenzarchitektur mit strikter Trennung zwischen **Offline-Beobachtung** und **explizit freigeschalteten Online-Checks** (`shared`-Keys, alle standardmäßig `false`).

#### Unterstützte Agents & Datenquellen (`usage-agents.js`, Zeilen 32–73)

| ID | Name | Lokale Datenquelle | Limit-Quelle / Fenster | Kosten-Einheit (`cost`) | Online-Check-Flag & Methode |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `claude` | Claude Code | `~/.claude/projects` + Statusline-Cache `~/.claude/statusline/.usage-cache.json` | `week` + `fiveHour` aus Statusline-Cache; optional online für Fable & Woche | `"usd"` (eigene `costUSD` aus `cost-state`) | `agent-usage.claudeQuotaNetwork` → `claude` CLI Control-Request `get_usage` |
| `codex` | Codex | `~/.codex/sessions` (+ `archived_sessions`) | `rate_limits` in Session-JSONL (`primary`/`secondary`, `window_minutes`) | `"estimate"` (OpenAI-Preistabelle `CODEX_PRICES`) | `agent-usage.codexQuotaNetwork` → `codex app-server` JSON-RPC |
| `copilot` | GitHub Copilot CLI | `~/.copilot/session-state` + `copilot-user-cache.json` | `month` (`premium_interactions`, Free `chat`/`completions`) | `"requests"` (`pr` / `aiu` Nano-AIU) | `agent-usage.copilotQuotaNetwork` → `copilot --headless --stdio` (`account.getQuota`) |
| `mistral` | Mistral Vibe | `~/.vibe/logs/session/unified` | `month` (Vibe Budget nur online) | `"none"` | `agent-usage.mistralQuotaNetwork` → `vibe-app-server` (`account/read`) |
| `opencode` | OpenCode | `~/.local/share/opencode/opencode.db` (SQLite, `XDG_DATA_HOME`/`OPENCODE_DB`) | **Kein Limit/Fenster** (usage-only!) | `"usd"` (`$.cost` in DB) | *keiner* |
| `agy` | Antigravity CLI | `~/.gemini/antigravity-cli/brain/*/…/transcript.jsonl` + `conversation_summaries.db` | `week` + `fiveHour` **nur online** (nach Modellgruppen `gemini`, `3p`, …) | `"none"` | `agent-usage.agyQuotaNetwork` → `agy usage --json` |

*Zusätzlich unterstützt `collect.mjs` (Zeilen 982–1230, 3853–3940) lokale Quota-Drop-in-Dateien unter `~/.local/state/herdr-usage/quotas/*.json` (Schema `v: 1`, max. 32 Dateien à 8 KiB) sowie optional `omp` (`oh-my-pi`: `omp usage --history --json` bzw. `--json`).*

**Wichtige Beobachtung:** Cursor und Grok sind in `agent-usage` **nicht** als eigene Provider enthalten (`usage-agents.js`, Zeilen 32–46).

#### Wie `agent-usage` Accounts, Online-Checks und Konsistenz löst

- **Account-Isolation ohne PII:** `accountDigest()` in `collect.mjs` (Zeilen 716–721) hasht Account-IDs per SHA-256 (`agent-usage-account:<provider>:<id>`). Roh-IDs, E-Mails oder Tokens verlassen den Collector nie.
- **Polling & Schutz vor Veraltung (`main.js` Zeilen 73–81, `glance.js` Zeilen 45–50, `limits.js` Zeilen 309–316):**
  - Sidebar-Widget (`glance.js`): `TICK = 60_000` (1 min) für leichte lokale `--limits`-Checks, `SLOW_POLL = 5 * 60_000` (5 min) für Online-Checks und Codex-Session-Tails; nur wenn `app()?.active !== false`.
  - Dashboard (`main.js`): `EVERY = 5 * 60_000` (idle) bzw. `EVERY_BUSY = 2 * 60_000` (wenn ein Agent `working` ist), `COLLECT_TIMEOUT = 120_000`.
  - Stale-Schwellen: Ab **30 min** (`STALE_SAY`) wird der Zeitstempel angezeigt; ab **6 h** (`STALE_DIM` / `6 * HOUR_MS`) gilt eine Messung als `old`/`stale` und wird gedimmt.
- **Hysterese gegen Jitter & parallele Sessions (`collect.mjs` Zeilen 107–125, `claude-statusline.mjs` Zeilen 11–36):**
  - `RESET_POINTS` / `CHECK_POINTS = 3` (Statusline-Helper: `5`): Ein Rückgang um ≥ 3 Prozentpunkte gilt nicht sofort als Reset, sondern wird `pend` gehalten, bis eine zweite Messung ≥ `CONFIRM_MS = 10 * 60_000` (10 min) später denselben niedrigen Stand bestätigt.
  - Reset-Zeitstempel-Jitter: `JITTER = 3 * HOUR_MS` (3 h) gelten als dasselbe Wochenfenster (`subscriptions.js` Zeilen 167–172, `limits.js` Zeile 83).
- **Online-Timeout & Fehlerbehandlung (`glance.js` Zeilen 37–39, 396–415):** `LIMITS_TIMEOUT = 20s`, `ONLINE_TIMEOUT = 35s`, `MISTRAL_TIMEOUT = 50s`. Subprozess-Ausgaben werden hart begrenzt (z. B. `agy usage --json`: `AGY_USAGE_MS = 12_000`, `max = 4 MiB` in `collect.mjs` Zeilen 1236–1242). Bei Fehlern bleibt der letzte gültige Messwert mit seinem ursprünglichen `at`-Zeitstempel erhalten.
- **Gemeinsamer `shared`-Zustand (`subscriptions.js` Zeilen 453–518):** `agent-usage.pollSources`, `agent-usage.onlineChecks`, `agent-usage.limits`, `agent-usage.claudeSources`, `agent-usage.codexSources`. `POLL_SOURCES` wird von `glance.js` publiziert und passiv in `settings-subscriptions.js` gelesen — Settings startet niemals selbst einen Collector.
- **Pace-Logik (`agent-usage/pace.js` Zeilen 1–215):**
  - `activeTime()` modelliert wöchentliche/monatliche aktive Zeitfenster (lokale Zeitzone inkl. Sommer-/Winterzeit-Wechsel über `offsetEnd()`, `DEFAULT_WEEK` oder konfigurierbares Schedule).
  - Boden für den ersten Tag: `USABLE_DAY_MS` (verhindert absurde Hochrechnungen in den ersten Stunden einer Woche).
  - **5-Segment-Verdict:** `out` (≥ 100 %), `over` (läuft vor Reset leer), `tight` (prognostiziert ≥ 85 %, `PACE_TIGHT_AT`), `ok` (< 85 %).
  - **Kurzzeit-Burst (`burn()`):** Fenster `BURN_KEEP_MS = 90 min`, mind. `BURN_MIN_SPAN_MS = 20 min`, mind. `BURN_MIN_RISE = 2 %`, nur angezeigt, wenn `runsOutAt` innerhalb von `BURN_HORIZON_MS = 8 h` und vor `resets` liegt.

### 2.2 `cockpit/usage.js` & `cockpit/pace.js` (`~/.config/herdr-app/mods/cockpit/`)

`cockpit/usage.js` (625 Zeilen) liest keine Dateien selbst, sondern abonniert die Hub-View `"usage"` (`hub.subscribe(cx, { views: ["usage"] }, ...)`). Die UI trennt sauber zwischen **Fähigkeit der Quelle**, **Frische** und **Exaktheit**:

- **Statuswerte (`usage.js`, Zeile 119):** `fresh` („Up to date“), `stale` („Stale“), `none` („No recent reading“), `unreported` („Not reported“ — z. B. `reports_limits === false`), `unavailable` („Usage unavailable“), plus `unlimited` (`limits === "unlimited"`).
- **Werte-Darstellung (`usage.js`, Zeilen 45–56):**
  - `valueWords()`: `"full"` bei `status === "rejected"`, Prozentwert (`"≥12%"` wenn `floor: true` bei veralteter Messung), `"near"` bei `status === "allowed_warning"`, sonst `"ok"`. **Regel:** *„never a number the source did not give“*.
  - `barTone()`: `destructive` ≥ 95 %, `warning` ≥ 80 % oder `warn`/`ahead`, sonst `success`.
- **Zeitfenster & Identität (`usage.js`, Zeilen 64–74, 299–315):** Multi-Account-Filter (`forAccount`), optional `credits.balance` / `credits.unlimited`, Reset-Zeit (`resets_words`), Alter (`as_of_words`) und Quellbezeichnung (`source_words`).
- **Kosten immer als Schätzung markiert (`usage.js`, Zeilen 24–33, 355–360):** `estimate()` setzt konsequent ein `~$`-Präfix; expliziter Hinweis: *„Estimated at API prices from the agents' transcripts: a plan is not billed this way.“* Ungepreiste Modelle werden als `"no price"` bzw. nur in Tokens gezählt.
- **Pace-Prognose (`cockpit/pace.js`, Zeilen 1–89):**
  - **Einfacher (linearer) als `agent-usage/pace.js`**: keine aktiven Tages-/Wochenpläne, rein kalendarisch `elapsed = (now - start) / length` mit `start = resets_at - length`.
  - Frühphasen-Schutz: Wenn `elapsed < 0.05` oder `used === 0`, werden `projected` und `dryAt` auf `null` gesetzt (nur `"X% so far"`).
  - **Risikostufen (`riskOf`, Zeilen 24–29):** `destructive` bei `dryAt`, `used >= 0.9` oder `projected >= 0.9`; `warning` bei `used >= 0.7` oder `projected >= 0.7`; sonst `success`. (Hinweis: `cockpit/pace.js` warnt also schon ab 70 %, während `agent-usage/pace.js` `tight` ab 85 % setzt!)
  - `sharesOf()` ordnet Tokens innerhalb des Fensters Projekten zu (bei Fenstern ≤ 1 Tag nur heute, sonst alle Tage ab `firstDay`); `costPerPercent()` rechnet `cost / q.percent` (erst ab `percent >= 1`).

---

## 3. Detailanalyse je Provider

### 3.1 Claude Code (`claude`)

1. **Offizieller Offline-Weg: Statusline-Payload (`rate_limits`)**
   - Claude Code sendet bei jeder Aktualisierung der Statusline ein JSON-Objekt per `stdin` an ein konfiguriertes `statusLine`-Kommando in `~/.claude/settings.json`.
   - Bei `claude.ai`-Subscriptions (Pro, Max, Team, Enterprise) enthält dieses Objekt `rate_limits.five_hour` und `rate_limits.seven_day` (jeweils `used_percentage` und `resets_at`) sowie `cost.total_cost_usd` und `cost.total_api_duration_ms`. API-Key-Nutzer erhalten kein Subscription-`rate_limits`-Objekt.
   - `agent-usage/claude-statusline.mjs` speichert diese Werte inkl. Per-Session-Entprellung (`seen`) und Account-Hash (`acct`) in `~/.claude/statusline/.usage-cache.json`.
   - **Genauigkeit:** **Exakt** für den Zeitpunkt der letzten Antwort der jeweiligen Claude-Code-Session; keine Zusatzrequests, kein Token-Zugriff.

2. **Offizieller Online-Weg: Agent SDK `control_request` (`get_usage`)**
   - Verifiziert in `agent-usage/collect.mjs` (Zeilen 884–942):
     ```
     claude -p --safe-mode --no-session-persistence \
       --input-format stream-json --output-format stream-json --verbose
     ```
     mit `stdin`: `{"type":"control_request","request_id":"usage","request":{"subtype":"get_usage","skip_behaviors":true}}`.
   - Liefert laut `SDKControlGetUsageResponse` unter `response.rate_limits`: `seven_day` (`utilization`, `resets_at`) sowie `model_scoped[]` (z. B. `display_name: "Fable"`).
   - **Wichtig:** `collect.mjs` entfernt `ANTHROPIC_API_KEY` aus der Child-Env (`delete env.ANTHROPIC_API_KEY`), damit die Subscription-Session von Claude Code selbst genutzt wird.
   - **Genauigkeit:** **Exakt**, nutzt den CLI-eigenen Login ohne dass Drittcode Credentials liest. (Funktioniert nur, wenn `claude` installiert ist — hier aktuell nicht auf `PATH`.)

3. **Offizieller API-Weg (nur Org/Console): Anthropic Admin API**
   - Für API-Key-/Organisations-Abrechnung (nicht für Consumer Pro/Max):
     - `GET /v1/organizations/usage_report/messages`, `GET /v1/organizations/cost_report`, `usage_report/claude_code` (Übergang auf neuere Usage and Cost Analytics APIs dokumentiert).
     - `client.organization.rate_limits` / `client.organization.workspaces.rate_limits` (Scope `org:admin`).
   - **Genauigkeit:** **Exakt** (USD & Tokens auf Org-/Workspace-Ebene).

4. **Lokale JSONL-Logs (`~/.claude/projects`) & `ccusage`**
   - `ccusage` (`ryoppippi/ccusage`, `https://ccusage.com`) liest dieselben lokalen JSONL-Session-Logs wie `agent-usage/collect.mjs`.
   - Modi in `ccusage`: `--mode auto`, `--mode calculate` (aus Token-Zählern × Modell-Preistabelle), `--mode display` (nur gespeicherte Kosten aus Logs).
   - **Einschränkung:** Für Flat-Rate-Subscriptions (Pro/Max) sind die USD-Werte **rein rechnerische API-Äquivalente (Schätzung)**, kein echtes Restbudget und keine zuverlässige Prozentzahl der 5h-/7d-Limits (weil dynamische Multiplikatoren/Modelle nicht offengelegt sind).

5. **Inoffizieller / Risiko-Weg: `api.anthropic.com/api/oauth/usage`**
   - Zahlreiche Dritttools lesen lokale OAuth-Tokens aus `~/.claude/.credentials.json` (bzw. macOS Keychain) und fragen `api.anthropic.com/api/oauth/usage` direkt ab.
   - **ToS-Warnung:** Anthropic hat in seinen legalen Bedingungen / Compliance-Hinweisen explizit klargestellt, dass OAuth-Tokens aus Consumer-Plänen (Free, Pro, Max) **ausschließlich für Claude Code und Claude.ai** zugelassen sind. Nutzung in Dritttools/Frameworks/eigenen Wrappern verstößt gegen die Consumer ToS und führte zu serverseitigen Sperren (`"This credential is only authorized for use with Claude Code..."`) bzw. Ban-Risiko ohne Vorankündigung. **Nicht verwenden.**

---

### 3.2 Cursor (`cursor` / `agent`)

1. **Abo- und Kreditmodell**
   - Laut Cursor-Pricing/Docs nutzt Cursor statt der früheren festen „500 Fast Requests“ ein **nutzungsbasiertes Kreditpool-Modell**, bewertet nach öffentlichen API-Preisen (z. B. Pro mit monatlichem Kreditbudget; Tab-/Auto-Modus mit hohen/unbegrenzten Allowances; Overages optional per konfigurierbarem **Spend Limit**).

2. **Offizieller API-Weg (nur Teams / Enterprise): Cursor Admin API (`api.cursor.com`)**
   - Auth: HTTP Basic Auth mit Team-Admin-API-Key als Username, leeres Passwort (`-u YOUR_API_KEY:`).
   - Relevante Endpunkte:
     - `POST /teams/daily-usage-data` — Nutzer-/Tages-Aktivität (Requests je Modus, Lines, Tab, Client-Version, meistgenutztes Modell; max. 30 Tage pro Call, Rate-Limit ca. 20 req/min).
     - `POST /teams/spend` — Aktueller Abrechnungszyklus je Mitglied (`spendCents`, `overallSpendCents`, Included/On-Demand, Spend-Limits/Overrides).
     - `POST /teams/filtered-usage-events` — Granulare Per-Request-Events (Modell, Tokens, `requestsCosts`, `chargedCents`).
     - `GET /v2/teams/billing-items` — Strukturierte Abrechnungspositionen (max. 31 Tage pro Call).
     - `GET /teams/members` — Mapping `user_...` → Name/E-Mail.
   - **Genauigkeit:** **Exakt**, aber nur für Team/Enterprise mit Admin-API-Key verfügbar.

3. **Inoffizieller Individual-Weg: Dashboard-Endpoints + `WorkosCursorSessionToken`**
   - Community-Extensions rufen interne Web-Dashboard-Routen wie `https://cursor.com/api/dashboard/get-current-period-usage` per `POST` auf und authentifizieren sich mit dem aus dem Browser extrahierten Session-Cookie `WorkosCursorSessionToken` (`id::jwt`).
   - **Risiko:** Undokumentiert, bricht ohne Vorwarnung bei Schema-/URL-Änderungen und stellt durch Extraktion eines aktiven Browser-Session-Cookies ein erhebliches Sicherheitsrisiko dar. **Nicht als Standardweg in `herdr-window` einbauen.**

4. **Besonderheit der lokalen Umgebung (`cursor` ↔ `grok-build`)**
   - In den Suchergebnissen und in der lokalen CLI-Ausgabe spiegelt sich die Zusammenführung von Cursor mit **Grok Build** wider (siehe Abschnitt 4): `cursor --help` druckt `Cursor 3.36.4` und `Usage: grok-build [options][paths...]`, mit Subcommand `agent Start the Grok Build agent in your terminal.` Die Grok-Build-TUI dokumentiert entsprechend `grok usage --json` (siehe 3.5).

---

### 3.3 Antigravity (`agy`)

1. **Offizielles Konten- und Quota-Modell**
   - Quelle: Lokale System-Skill-Referenz `antigravity-guide/references/plans-and-billing.md` (Zeilen 1–215) sowie `https://antigravity.google/docs/{plans,workspace,pay-as-you-go,cli/reference}.md`.
   - **Personal Google Accounts:**
     - Free / Google AI Plus (*Antigravity Starter Quota*): **wöchentliches** Baseline-Quota.
     - Google AI Pro / Ultra: **5-Stunden-** und **Wochenfenster**; optionale **Google One AI Credits** für Overages (CLI: `/credits`).
   - **Google Workspace / Team (Gemini for business):**
     - **Team Standard / Team Premium:** **pro Nutzer** (nicht gepoolt!) rollierende **5h-** und **7d-Gemini-Fenster**; Drittanbieter-Modelle (z. B. Claude) erfordern **Workspace PAYG AI Credits** (abgerechnet zu API-Preisen).
     - **Workspace PAYG:** rein verbrauchsbasiert, **keine** 5h-/Wochen-Buckets.
     - **Wichtig:** Workspace-Konten dürfen **nicht** auf Consumer-`one.google.com/ai/credits` oder `/credits` verwiesen werden; Verwaltung liegt in der Gemini Admin Console (`gemini.admin.google.com`).
   - **Google Cloud Project PAYG / Gemini Enterprise:** Vertex AI API (`aiplatform.googleapis.com`), Cloud Billing per Token (oder gepoolte Enterprise-Sitze).

2. **Offizieller CLI-Weg: `agy usage --json` (verifiziert via `agy usage --help` + `collect.mjs`)**
   - In der TUI stehen `/usage` (Alias `/quota`) und — nur für Consumer Google One — `/credits` zur Verfügung.
   - Nicht-interaktiv unterstützt `agy` laut `--help`: `agy usage --json` (bzw. `--output-format json|text|stream-json`).
   - Das exakte geparste JSON-Schema ist im Primärquellcode von `agent-usage/collect.mjs` (Zeilen 1265–1306) dokumentiert:
     ```json
     {
       "status": "ok",
       "command": {
         "data": {
           "groups": [
             {
               "name": "...",
               "buckets": [
                 {
                   "id": "gemini-...",
                   "window": "5h | weekly",
                   "remaining_fraction": 0.0..1.0,
                   "reset_time": "ISO-8601"
                 }
               ]
             }
           ]
         }
       }
     }
     ```
   - `collect.mjs` gruppiert nach Prefix der Bucket-ID (z. B. `gemini` → `"Agy Gemini"`, `3p` → `"Agy Claude/GPT"`) und berechnet `pct = Math.round((1 - remaining_fraction) * 10000) / 100`.
   - **Genauigkeit:** **Exakt** für die 5h-/Wochen-Buckets je Modellgruppe. **Achtung:** Das in `collect.mjs` geparste Schema liefert **kein USD-/Credit-Restbudget**; ob `agy usage --json` auf PAYG-/Credit-Konten weitere Felder zurückgibt, wurde **nicht live verifiziert** (kein authentifizierter Aufruf ausgeführt).

3. **Lokale Logs (usage-only, ohne Quota-Zuordnung)**
   - `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl` (`PLANNER_RESPONSE`-Zeilen mit `input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `model`) und `conversation_summaries.db` (SQLite).
   - **Einschränkung (`agent-usage/main.js`, Zeile 153):** *„Agy transcripts identify the agent, but do not say which limit a reply used.“* Daher keine saubere Zuordnung von Projekten zu einzelnen Agy-Quota-Gruppen (`gemini` vs. `3p`).

---

### 3.4 OpenCode (`opencode`)

1. **Lokale Quellen (Tokens & Kosten, keine Limits)**
   - SQLite-Datenbank `~/.local/share/opencode/opencode.db` (konfigurierbar über `XDG_DATA_HOME` und `OPENCODE_DB`).
   - `agent-usage/collect.mjs` (Zeilen 609–650) liest dort read-only (`?mode=ro&immutable=1` bei fehlenden WAL-Sidecars) Tabellen `session_v2`/`session_message`/`event` (sowie legacy `session`/`message`) mit `tokens` und `cost` aus.
   - Zusätzlich bietet die installierte CLI `opencode v2.6.7` das Subcommand **`opencode stats`** mit `--days`, `--year`, `--all`, `--project`, `--models`, `--tools`, `--cost`, `--full`, `--limit` und **`--json`** (siehe Abschnitt 4).
   - **Genauigkeit:** **Exakt** für lokal aufgezeichnete Token-Summen und gespeicherte Kosten; **keine Aussage** über verbleibende Guthaben oder Abo-Fenster.

2. **Billing-Modelle & Server-APIs**
   - **OpenCode Console (ehemals Zen — Pay-As-You-Go):**
     - Prepaid-Guthaben; kein 5h-/Wochen-Limit; bei Guthaben 0 schlagen Anfragen mit `HTTP 402` („Insufficient account funds“) fehl.
     - **Programmatische Guthaben-Abfrage:**
       ```bash
       curl -s https://opencode.ai/console/api/billing/status \
         -H "Authorization: Bearer $OPENCODE_READ_KEY"
       ```
     - Erfordert einen API-Key mit **`Read only`/`Full`** bzw. Service-Account mit Scope **`billing:read`**. Normale Inference-Keys geben `HTTP 403`.
     - OpenAPI-/Discovery-Endpunkte: `https://opencode.ai/console/api/v2` und `https://opencode.ai/console/api/v2/openapi.json`.
   - **OpenCode Go (Flat-Rate-Abo):**
     - Stufen laut Docs: *Go* ($10/mo), *Go Plus* ($40/mo), *Go Teams* ($20/member/mo).
     - Monatliches Allowance-Budget mit Anti-Abuse-Caps: max. **20 % in 5 Stunden** und **50 % in einer rollierenden Woche** (optionales „Extra Usage“-Spillover auf Console-Prepaid).
     - **Lücke / Nicht verifiziert:** In den untersuchten Primärquellen wurde **kein** lokales CLI-Subcommand (`opencode usage` existiert nicht, vgl. Abschnitt 4) und **kein** expliziter JSON-Endpunkt für die Go-5h-/Wochen-Fenster verifiziert. (Laut Release-/Community-Hinweisen zeigt die TUI Reset-Timer erst bei Erreichen eines Limits.)
   - **BYOK:** Direktabrechnung beim jeweiligen Modellanbieter; OpenCode erhebt keinen Aufschlag.

---

### 3.5 Grok (`grok` / xAI / Grok Build)

1. **Offizieller CLI-Weg: `grok usage` (`grok 1.0.116` lokal installiert)**
   - Laut `grok usage --help`:
     - Ohne Argumente: **Plan-Usage-Limit** (benötigt Groks Hintergrunddienst / Leader-Socket `~/.grok/leader.sock`). Flag **`--json`** liefert Maschinenformat.
     - Mit `[SESSION_ID] [TURN]`: **Persistierte Token- und Kosten-Nutzung** einer Session (bzw. eines einzelnen Turns).
   - Laut Grok-Build-Dokumentation liefert `grok usage --json` (dort für v2.x dokumentiert; **auf lokal installiertem `grok 1.0.116` live nicht ausgeführt / nicht verifiziert!**) eine Struktur wie:
     ```json
     {
       "status": "ok",
       "plan": "Pro",
       "period": "weekly",
       "usedPercent": 42.5,
       "resetsAt": "2026-06-08T00:00:00Z",
       "payAsYouGo": { "mode": "disabled" },
       "partialFailure": null
     }
     ```
   - **Hinweis:** Die Abweichung zwischen lokalem `grok --version` (`1.0.116`) und dem in der Online-Doku genannten Versionshinweis („v2.x+“) muss beim späteren Spike/Implementation-Ticket gezielt geprüft werden.

2. **Offizielle xAI Developer / Management API (`management-api.x.ai`)**
   - **Per-Request-Kosten (`cost_in_usd_ticks`):** Jede xAI-Inference-Antwort (inkl. Streaming mit `stream_options: {"include_usage": true}`) enthält `usage.cost_in_usd_ticks` (1 USD = `10_000_000_000` Ticks, netto nach Cache-Rabatten inkl. serverseitiger Tool-Calls).
   - **Management API** (`https://management-api.x.ai`, erfordert dedizierten **Management API Key** aus *Settings > Management Keys* — normale Inference-Keys werden abgelehnt):
     - `GET /v1/billing/teams/{team_id}/prepaid/balance` — verbleibendes Prepaid-Guthaben.
     - `GET /v1/billing/teams/{team_id}/postpaid/invoice/preview` — laufende Postpaid-Abrechnung / Live-Credit-Preview.
     - `POST /v1/billing/teams/{team_id}/usage` — aggregierte historische Nutzung (gruppierbar nach `unit_type`, `description`, `unit_price` in `10^-10` USD).
     - `GET /v1/billing/teams/{team_id}/invoices` — Rechnungen und Positionen.
   - **Rate-Limit-Tiers (API):** API-Teams werden über **RPS** (`RPM / 48`, min. 2) und **TPM** begrenzt (Tiers 0–4 nach kumulativem Spend seit 2026-01-01: `$0 / $50 / $250 / $1000 / $5000`); kein 5h-/Wochenfenster wie bei Consumer-Abos.

---

## 4. Lokal verfügbare CLI-Hinweise (`--help`-Befunde)

Geprüft am 2026-12-26 (nur read-only `which`, `--version`, `--help`; **keine** interaktiven Sessions oder Account-Queries):

| Befehl | `which` | `--version` | Relevante Subcommands / Flags für Usage, Quota, Cost, Limits, Stats |
| :--- | :--- | :--- | :--- |
| `claude` | *nicht gefunden* | — | — |
| `agent` | *nicht gefunden* | — | — |
| `opencode` | `/usr/sbin/opencode` | `opencode v2.6.7` *(mit `XDG_*` auf `/tmp/oc-help-ro`)* | `stats` (`--days`, `--year`, `--all`, `--project`, `--models`, `--tools`, `--cost`, `--full`, `--limit`, **`--json`**); `api` (Anfrage an laufenden Server). **Kein** `usage`-Subcommand (`opencode usage --help` fällt auf Root-Help zurück). Hinweis: Ohne beschreibbare XDG-Pfade bricht `opencode` mit `EROFS` beim `mkdir` von `log`/`state` ab. |
| `cursor` | `/home/alice/.local/bin/cursor` (Shell-Shim, 765 B) | `3.36.4` (`5bc9968f8fd296fb222e9752a5194c9ae05aa760`, `x64`) | Das Shim delegiert an eine weitere `cursor`-Binary im `PATH` (oder für `cursor agent` an `$HOME/.local/bin/agent`). Die Ausgabe von `cursor --help` zeigt `Usage: grok-build [options][paths...]`, Flags `-s --status` (Prozessdiagnose), `--telemetry` und Subcommand `agent` (*„Start the Grok Build agent in your terminal.“*). **Kein** `usage`-/`quota`-/`billing`-Flag auf `cursor` selbst. |
| `agy` | `/usr/sbin/agy` | `1.6.4` | **`usage`** (*„Show account quota usage“*) mit Flags `-h`/`--help`, **`--json`**, `--output-format (text, json, stream-json)`. (In der TUI außerdem `/usage` / `/credits` laut Docs.) |
| `grok` | `/usr/sbin/grok` | `grok 1.0.116 (d45bc0d81417)` | **`usage [OPTIONS] [SESSION_ID] [TURN]`** (*„Print your plan's usage limit, or a session's persisted token and cost usage“*) mit Flag **`--json`**, `--leader-socket <PATH>`. Hinweis im Help: *„Omit [SESSION_ID] for your plan's usage limit (needs Grok's background service)“*. Außerdem `du` (Disk-Usage), `worker` (*„Run this machine as a Cursor private worker“*). |

*Unverifiziert geblieben:*
- Ob `OTHER_CURSOR` im Shim `/home/alice/.local/bin/cursor` exakt auf `/usr/bin/cursor` zeigt (`which -a cursor` wurde nicht ausgeführt).
- Exaktes Live-Output-Schema von `agy usage --json`, `grok usage --json` (insb. auf v1.0.116 vs. v2.x-Doku) und `opencode stats --json`.
- Ob `cursor agent --help` identisch zu `grok --help` ist (Ausgabe wurde im Log abgeschnitten; `--help` des delegierten `cursor` zeigte bereits `grok-build`).

---

## 5. Exakt vs. Geschätzt vs. Nicht auslesbar & ToS-/Sicherheitsrisiken

### Kategorisierung

| Kategorie | Konkrete Quellen | Aussagekraft für den Nutzer |
| :--- | :--- | :--- |
| **Exakt (Autoritative Limit-/Budgetquelle)** | Claude Statusline-`rate_limits` & CLI `get_usage`; `agy usage --json`; `grok usage --json` (live noch prüfen); OpenCode Console `/console/api/billing/status`; xAI `management-api.x.ai` & `cost_in_usd_ticks`; Cursor Admin API (`api.cursor.com`); Anthropic Admin API (`cost_report`) | Zeigt echte Server-Werte (`%`, `resets_at`, Prepaid-Balance in USD). Darf ohne `≈`/`~`-Präfix gezeigt werden, **immer mit Zeitstempel (`as of`) und Herkunft**. |
| **Exakt (nur Verbrauchshistorie, kein Limit)** | Claude `cost-state.totalCostUSD` (API-Billing); OpenCode SQLite / `opencode stats --json` (`cost`); `grok usage [SESSION_ID]` | Zeigt bisher verbrauchte Tokens/Kosten, aber **kein** verbleibendes Kontingent. |
| **Geschätzt (nur mit `≈`/`~`-Kennzeichnung)** | `ccusage --mode calculate`; `agent-usage` `CODEX_PRICES`; `cockpit/usage.js` API-Äquivalentkosten; Projekt-Zuordnung bei geteilten Quotas (`agy`, `copilot`) | Hilfreich für Trend/Burn-Rate („welches Projekt frisst am meisten“), **niemals** als echte Rechnung oder hartes Restbudget darstellen. |
| **Nicht offiziell / zuverlässig auslesbar** | Cursor Individual-Abo Restbudget (ohne Team-Admin-API); OpenCode Go `5h`/`7d`-Prozentstand lokal; Agy PAYG/Workspace-Credit-Restbetrag per CLI; genaue Token-Zuordnung zu `agy`-Modellgruppen (`gemini` vs. `3p`) aus Transcripts | Expliziter Zustand (`not reported` / `unavailable` / `no reading yet`) statt erfundener Balken oder `0%`. |

### ToS- und Sicherheitsrisiken (Do / Don't)

- **DON'T — Fremde OAuth-/Session-Tokens direkt auslesen:**
  - `~/.claude/.credentials.json` → `api.anthropic.com/api/oauth/usage` (**Anthropic-ToS-Verstoß, konkretes Ban-Risiko**).
  - Browser-Cookies wie `WorkosCursorSessionToken` → `cursor.com/api/dashboard/get-current-period-usage` (Sicherheitsrisiko + undokumentierter, brüchiger Endpunkt).
- **DON'T — Standard-Inference-API-Keys für Billing missbrauchen:**
  - OpenCode Console liefert `403`, xAI Management API lehnt Inference-Keys ab. Wo API-Budgets abgefragt werden, müssen dedizierte, minimal berechtigte Keys (`billing:read`, xAI Management Key, Cursor Admin Key) vom Nutzer opt-in bereitgestellt werden — außerhalb von Git/Doku.
- **DON'T — Account-IDs / E-Mails in Logs, Snapshots oder Shared State legen:**
  - Vorbild `agent-usage/collect.mjs`: Account-Identitäten nur als SHA-256-Digest (`acct`) weitergeben, Roh-RPC-Antworten verwerfen.
- **DO — CLI-eigene Sessions & explizites Network-Opt-in nutzen:**
  - `agy usage --json`, `grok usage --json` und (sofern installiert) `claude` Control-Request `get_usage` delegieren Auth/Refresh vollständig an die offizielle CLI und laufen nur nach explizitem User-Opt-in.
  - Subprozesse hart begrenzen (Timeout 10–15 s, Output-Byte-Cap z. B. 256 KiB–4 MiB, bei `grok usage` beachten, dass der Background-Service laufen muss).

---

## 6. Entscheidungsgrundlagen für Ticket 10 (Kennzahlen, Refresh, Degradation)

Für das Design von Quota-, Budget- und Pace-Darstellung in Ticket 10 empfehlen sich folgende Leitplanken aus den Primärquellen:

1. **Einheitliches Datenmodell (Capability ≠ Messwert)**
   - Pro Provider/Account getrennt modellieren: `kind` (`window` in `%` mit `resets_at` + `window_ms` | `balance` in USD/Credits | `usage_only`), `source` (z. B. `statusline`, `cli`, `admin_api`, `local_db`), `state` (`fresh` | `stale` | `awaiting_reset` | `unavailable` | `unreported` | `unlimited` | `signed_out`), `measured_at` (Epoch ms), `estimated: boolean`.
   - **Keine** Prozentwerte addieren über verschiedene Accounts/Modellgruppen (`agy:gemini` vs. `agy:3p`).
   - Niemals `0%` rendern, wenn kein Messwert vorliegt — immer explizit `no reading yet` / `not reported` (wie `cockpit/usage.js`).

2. **Kennzahlen & Pace-Semantik**
   - **Primärkennzahl bei Fenstern (`5h`, `7d`, `month`):** Verbrauch in `%`, Restzeit bis `resets_at`, optional **Even-Pace-Marker** und Prognose (`heading for X%` / `dry <Tag HH:MM>`).
   - **Frühphasen-Dämpfung übernehmen:** Entweder `cockpit/pace.js` (`elapsed < 5 %` → keine Prognose) oder `agent-usage/pace.js` (erste aktive Tageseinheit als Boden + optionales Arbeitszeit-Schedule).
   - **Schwellwerte bewusst harmonisieren:** Aktuell divergieren `cockpit/pace.js` (Warning ab **70 %**, Destructive ab **90 %**) und `agent-usage/pace.js` (`tight` ab **85 %**). Ticket 10 sollte **eine** verbindliche Skala festlegen (Vorschlag: `ok < 75 %`, `tight 75–89 %` bzw. projiziert ≥ 85 %, `critical ≥ 90 %` oder `dryAt < resets_at`, `full = 100 %`).
   - **Hysterese & Reset-Schutz übernehmen:** Rückgang um ≥ 3 Prozentpunkte erst nach zweiter Bestätigung ≥ 10 min später als Reset akzeptieren; `resets_at`-Jitter bis ±3 h als dasselbe Fenster behandeln.
   - **Kosten strikt als Nebenkennzahl:** Echte Billing-Balances (OpenCode Console, xAI Prepaid, Cursor Admin API) klar von geschätzten API-Äquivalentkosten (`~$` / `≈$`) trennen.

3. **Refresh-Strategie**
   - **Standard: passiv/lokal (opt-out-sicher, 0 Netzwerk-Calls):** Lokale Caches/DBs (`.usage-cache.json`, `opencode.db`, `~/.local/state/herdr-usage/view.json`) alle **60 s** prüfen, nur solange Fenster aktiv.
   - **Online-CLI-Checks (explizites Opt-in pro Provider):** `agy usage --json`, `grok usage --json` (und ggf. `claude` `get_usage`) max. alle **5 min** (bei aktivem Agent optional **2 min**, nie unter 60 s), mit Hard-Timeout **12–15 s** und Byte-Cap; manueller Refresh per Tastenkürzel/Button.
   - **Optionale Billing-/Admin-APIs (mit explizitem Scoped Key):** Alle **5–15 min** (bei Cursor `daily-usage-data` Rate-Limit 20 req/min beachten).
   - **Wiederverwendung prüfen:** Wenn `agent-usage` installiert ist, kann `herdr-window` dessen `shared`-Keys (`agent-usage.pollSources`, `agent-usage.limits`) bzw. `collect.mjs --limits` lesend wiederverwenden statt einen zweiten parallelen Poller gegen `agy`/Statusline zu bauen — mit sauberem Fallback, falls `agent-usage` fehlt.

4. **Degradation-Matrix**

| Fehlerfall | Verhalten |
| :--- | :--- |
| CLI fehlt (`claude`, `agent`) oder Background-Service (`grok` Leader) läuft nicht | Zustand `unavailable`, kein Retry-Sturm; Hinweis auf installierten Status / letzten bekannten Wert behalten |
| Online-Check schlägt fehl / Timeout / HTTP 429 / 5xx | **Last Known Good** mit ursprünglichem `measured_at` behalten; ab 30 min Zeitstempel zeigen, ab **6 h** visuell dimmen (`stale`) |
| `resets_at <= now` | Zustand `awaiting_reset` (`—` statt altem 100 %-Wert) bis neue Messung eintrifft |
| Signed out / HTTP 401 / 403 | Zustand `signed_out` bzw. Hinweis auf fehlenden Scope (`billing:read` / Management Key); keine Credentials anfordern |
| Provider ohne offizielle Quota-Quelle (z. B. Cursor Individual, OpenCode Go 5h/7d) | Nur lokale Token-/Kostenschätzung zeigen (mit `~`-Markierung) oder `not reported` — niemals auf Cookie-/OAuth-Scraping zurückfallen |

5. **Offener Validierungs-Spike vor Implementierung (Ticket 10)**
   - Einmaliger, nutzergesteuerter Test (durch den Menschen bzw. mit ausdrücklicher Freigabe) der realen JSON-Ausgaben von `agy usage --json`, `grok usage --json` (Version `1.0.116` vs. Doku-Hinweis `2.x+`) und `opencode stats --json` zur Verifizierung exakter Feldnamen und Verhalten bei fehlendem Login / PAYG-Konten.

---

## 7. Primärquellen-Verzeichnis

### Lokale Quellcodes & Referenzen
- `/home/alice/.config/herdr-app/mods/agent-usage/mod.json` (Zeilen 1–20)
- `/home/alice/.config/herdr-app/mods/agent-usage/main.js` (Zeilen 1–800)
- `/home/alice/.config/herdr-app/mods/agent-usage/usage-agents.js` (Zeilen 1–73)
- `/home/alice/.config/herdr-app/mods/agent-usage/subscriptions.js` (Zeilen 1–609)
- `/home/alice/.config/herdr-app/mods/agent-usage/limits.js` (Zeilen 1–342)
- `/home/alice/.config/herdr-app/mods/agent-usage/pace.js` (Zeilen 1–215)
- `/home/alice/.config/herdr-app/mods/agent-usage/glance.js` (Zeilen 1–716)
- `/home/alice/.config/herdr-app/mods/agent-usage/local-run.js` (Zeilen 1–18)
- `/home/alice/.config/herdr-app/mods/agent-usage/settings.js` (Zeilen 1–87)
- `/home/alice/.config/herdr-app/mods/agent-usage/settings-subscriptions.js` (Zeilen 1–300)
- `/home/alice/.config/herdr-app/mods/agent-usage/claude-statusline.mjs` (Zeilen 1–200)
- `/home/alice/.config/herdr-app/mods/agent-usage/collect.mjs` (Zeilen 1–4910; insb. OpenCode Z. 609–650, Claude `get_usage` Z. 884–942, Codex/Vibe RPC Z. 945–1035, Agy `usage --json` Z. 1236–1306, Copilot Z. 2700–2810, lokale Quota-Dateien Z. 3853–3940)
- `/home/alice/.config/herdr-app/mods/cockpit/usage.js` (Zeilen 1–625)
- `/home/alice/.config/herdr-app/mods/cockpit/pace.js` (Zeilen 1–89)
- `/home/alice/.local/bin/cursor` (Zeilen 1–32)
- `/home/alice/.gemini/antigravity-cli/builtin/skills/antigravity_guide/SKILL.md` (Zeilen 1–175)
- `/home/alice/.gemini/antigravity-cli/builtin/skills/antigravity_guide/references/plans-and-billing.md` (Zeilen 1–215)
- `/home/alice/.gemini/antigravity-cli/builtin/skills/antigravity_guide/references/cli.md` (Zeilen 1–57)

### Lokale CLI-Ausgaben (read-only `--version` / `--help`)
- `which claude opencode agent cursor agy grok`
- `opencode --version` (`v2.6.7`), `opencode --help`, `opencode stats --help`, `opencode usage --help` (mit temporärem `XDG_*=/tmp/oc-help-ro`)
- `cursor --version` (`3.36.4`), `cursor --help`
- `agy --version` (`1.6.4`), `agy --help`, `agy usage --help`
- `grok --version` (`1.0.116`), `grok --help`, `grok usage --help`

### Offizielle / primäre Web-Quellen (abgerufen via `search_web` am 2026-12-26)
- **Claude Code / Anthropic:**
  - Statusline & Rate-Limits (`five_hour` / `seven_day`): https://docs.claude.com / `code.claude.com/docs` (Anthropic Statusline Docs)
  - Admin API / Usage & Cost Reports (`usage_report/messages`, `cost_report`, `usage_report/claude_code`, `organization.rate_limits`): `docs.anthropic.com` / `platform.claude.com`
  - Consumer-OAuth-Einschränkung (nur für Claude Code / Claude.ai; Dritttools verstoßen gegen ToS)
  - `ccusage` (lokales JSONL-Tracking, `--mode auto|calculate|display`): https://github.com/ryoppippi/ccusage / https://ccusage.com
- **Cursor:**
  - Admin API (`api.cursor.com`: `POST /teams/daily-usage-data`, `POST /teams/spend`, `POST /teams/filtered-usage-events`, `GET /v2/teams/billing-items`, `GET /teams/members`): `cursor.com/docs`
  - Inoffizieller Dashboard-Endpunkt (`cursor.com/api/dashboard/get-current-period-usage` mit `WorkosCursorSessionToken`): Cursor-Community/Forum (als Risiko dokumentiert)
- **Google Antigravity:**
  - Plans, Quotas, Workspace, PAYG, CLI-Referenz: https://antigravity.google/docs/plans.md, https://antigravity.google/docs/workspace.md, https://antigravity.google/docs/pay-as-you-go.md, https://antigravity.google/docs/cli/reference.md
- **OpenCode:**
  - Billing / Console (ehem. Zen) & Go-Tarife: https://opencode.ai/docs (Billing/Balance, Go/Go Plus/Go Teams)
  - Programmatische Balance-API: `GET https://opencode.ai/console/api/billing/status` (Scope `billing:read`)
  - OpenAPI-Discovery: `https://opencode.ai/console/api/v2` & `https://opencode.ai/console/api/v2/openapi.json`
- **Grok / xAI:**
  - Grok Build TUI (`grok usage --json`, Cursor-Rebranding/Integration): `docs.x.ai` / `cursor.com` Docs
  - Management API (`https://management-api.x.ai`: `GET /v1/billing/teams/{team_id}/prepaid/balance`, `GET .../postpaid/invoice/preview`, `POST .../usage`, `GET .../invoices`)
  - Per-Request-Kosten (`usage.cost_in_usd_ticks`, `1 USD = 10^10` Ticks) & RPS/TPM-Tiers 0–4: `docs.x.ai`
