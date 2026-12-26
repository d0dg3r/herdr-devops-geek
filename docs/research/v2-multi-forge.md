# Multi-Forge-Research: APIs, CLIs und Auth-Pfade für GitHub & Forgejo

> **Zweck:** Durch Primärquellen belegte Forschungsgrundlage für Ticket 02 (`Multi-Forge-APIs, CLIs und Auth-Pfade für GitHub & Forgejo recherchieren`) und spätere Architekturentscheidungen in Ticket 09 im Repo `herdr-window`.
>
> **Stand & Methodik:** Alle lokalen Fakten stammen direkt aus `read_file`-Lesezugriffen auf `~/.config/herdr-app/` und schreibgeschützten `--version`/`--help`-Aufrufen (Stand: `2026-12-26`). API-Aussagen stützen sich auf offizielle Dokumentation von GitHub, Forgejo und Git (via Web-Suche). Es wurden **keine** Secret-/Token-/Credential-Dateien (`~/.secrets.sh`, `.env`, `~/.config/gh/hosts.yml` o. Ä.) gelesen und keine `auth token`-Befehle ausgeführt. Nicht verifizierte oder in der Sandbox nicht prüfbare Punkte sind ausdrücklich markiert.

---

## 1. Kurzfassung (Executive Summary)

1. **Lokal installierte CLI-Lage ist eindeutig pro GitHub:** `gh 2.108.0` ist vorhanden und produktiv durch den Referenz-Mod `issues` eingebunden. **`tea` und `fj` sind nicht installiert.** `glab 1.141.0` ist vorhanden (erst mit `XDG_CONFIG_HOME=/tmp` lesbar in der Sandbox). Für HTTP-/JSON-Zugriffe stehen `curl 8.24.0`, `git 2.98.0` und `jq 1.8.2` bereit.
2. **Kein `fetch`-Export in `herdr.d.ts`, aber globaler Built-in laut `AGENTS.md`:** [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts) exportiert kein `fetch`, sondern u. a. `exec`, `hc`, `readTextFile`, `writeTextFile`. [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L1463-L1464) führt `fetch` jedoch als globalen Built-in auf („Mods are trusted code: commands and network access (including `fetch`) are unrestricted“). Für ein Multi-Forge-UI muss vor Implementierung in Ticket 09 ein kleiner Smoke-Check klären, ob `fetch` in der konkreten `herdr-app`-Version Statuscodes, Response-Header (`ETag`, `Link`, `X-Total-Count`, `X-Poll-Interval`) und TLS-CAs zuverlässig exponiert — andernfalls dient `exec("curl", ...)` bzw. `exec("gh", ...)` als Fallback.
3. **Referenzmuster sind bereits im `~/.config/herdr-app/mods/` vorhanden:**
   - Der Mod `issues` ([main.js](file:///home/alice/.config/herdr-app/mods/issues/main.js), [data.js](file:///home/alice/.config/herdr-app/mods/issues/data.js)) nutzt `gh api graphql` für Leseabfragen (inkl. `blockedBy`, `blocking`, `parent`, `subIssuesSummary`, `closedByPullRequestsReferences`, `authorAssociation`), `gh api` (REST) für Label-/Edit-Schreibzugriffe, `git for-each-ref` als Trigger nach lokalen Branch-Bewegungen und ein `localStorage`-Cache-Modell mit `source(repo, on)`-Isolierung pro Maschine.
   - Der Mod `cockpit/inbox.js` ([inbox.js](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js)) liefert ein praxiserprobtes UI-Datenmodell (Sektionen `today`, `alerts`, `review`, `prs`, `tickets`, `cleanup`; Signatur-basiertes Change-Highlighting; lazy Detail-Cache mit 120 s TTL / 30 s Fehler-TTL; Multi-Select mit gemeinsamen Aktionen), bezieht seine Daten aber vollständig über TCP-JSON-Lines vom externen Rust-Cockpit-Hub ([hub.js](file:///home/alice/.config/herdr-app/mods/cockpit/hub.js)).
4. **GitHub vs. Forgejo API-Parität ist hoch, aber nicht identisch:**
   - Forgejo bietet eine Gitea-kompatible REST-API unter `/api/v1/` mit `Authorization: token <token>` (auch `Bearer`).
   - Zentrale Unterschiede betreffen **Pagination** (`per_page`/`Link` vs. `limit` + `X-Total-Count` + `Link`; Server-Limit über `/api/v1/settings/api`), **Cross-Repo-Suche** (`/search/issues` mit max. 1.000 Ergebnissen und 30 req/min vs. `/api/v1/repos/issues/search` mit Booleans wie `review_requested=true`), **Rate-Limits & Conditional Requests** (GitHub: 5.000 req/h + `ETag`/`If-None-Match` + `Last-Modified`/`X-Poll-Interval`, `304` ohne Verbrauch; Forgejo: kein eingebautes Core-Rate-Limit per Default, **ETag-Support auf API-Routen nicht als garantiertes Core-Feature verifiziert**) sowie fehlendes GraphQL in Forgejo (kein direktes Äquivalent zu GitHubs `blockedBy`/`subIssuesSummary`/`statusCheckRollup` in einem Call).
5. **Auth-Pfade bleiben secret-frei:** Für GitHub delegiert `gh` an das OS-Keyring bzw. `GH_TOKEN`/`GH_ENTERPRISE_TOKEN` (ohne dass ein Mod Token-Werte lesen oder speichern muss). Für Forgejo sind weder `tea` noch `fj` installiert; ein direkter REST-Pfad per `fetch`/`curl` benötigt einen extern injizierten Token-Pfad (z. B. OS-Keyring-Abfrage über CLI oder Env-Variable/Helper-Prozess zur Laufzeit) — **keine** Tokens in `shared.json`, `localStorage` oder Git.

---

## 2. Lokal verfügbare CLIs & Referenz-Mods

### 2.1 CLI-Bestandsaufnahme (read-only)

Prüfung über `command -v` und `--version` / `--help` in der Sandbox am `2026-12-26`:

| Tool | Pfad | Version / Status | Bemerkungen für `herdr-window` |
|---|---|---|---|
| `gh` | `/usr/sbin/gh` | `gh version 2.108.0 (2026-12-16)` | Unterstützt `api` (REST & `graphql`, `--hostname`, `--paginate`, `--slurp`, `--cache <duration>`, `-i/--include`, `-q/--jq`, `-f/-F`), `pr list --json ...`, `issue list --json ...`, `repo view`, `search`, `auth status`. |
| `tea` | — | **nicht installiert** | Legacy-Gitea-CLI; laut Gitea-Doku inzwischen archiviert und durch offizielles `gt` ersetzt. |
| `fj` | — | **nicht installiert** | Forgejo-CLI (Community/native); unterstützt OS-Keyring mit Fallback auf `0600`-Config. |
| `glab` | `/usr/sbin/glab` | `glab 1.141.0 ()` | Ohne `XDG_CONFIG_HOME=/tmp` schlug der Start in der Sandbox fehl (`mkdir /home/alice/.config/glab-cli: read-only file system`). |
| `curl` | `/usr/sbin/curl` | `curl 8.24.0` (HTTP/2, HTTP/3, OpenSSL 4.1.1, zstd, brotli) | Vollwertiger Fallback für REST, Custom-Headers, `-i` Response-Header-Parsing und ETag/`304`-Handling. |
| `git` | `/usr/sbin/git` | `git version 2.98.0` | Remote-Discovery (`git remote -v`), Top-Level-Erkennung, Branch-Watch (`git for-each-ref`). |
| `jq` | `/usr/sbin/jq` | `jq-1.8.2` | Optionales Filtern in Shell-Pipelines (bei direktem JSON-Parsing in JS nicht nötig). |

**Wichtige `gh api`-Details (aus `gh api --help`):**
- Platzhalter `{owner}`, `{repo}`, `{branch}` werden aus dem aktuellen Repo oder `GH_REPO` aufgelöst.
- `-f/--raw-field` sendet Strings (sicher bei numerischen Repo-Namen wie `2048` — auch explizit kommentiert in [data.js](file:///home/alice/.config/herdr-app/mods/issues/data.js#L62)), `-F/--field` konvertiert `true`/`false`/`null`/Integer und unterstützt `@path`/`@-`.
- Das Hinzufügen von Feldparametern schaltet automatisch auf `POST` um; für `GET`-Query-Parameter explizit `--method GET` setzen.
- `--paginate` folgt bei REST dem `Link: rel="next"`-Header; bei GraphQL verlangt es `$endCursor: String` + `pageInfo { hasNextPage, endCursor }`. `--slurp` packt alle Seiten in ein äußeres JSON-Array.
- `--cache <duration>` (z. B. `"3600s"`, `"60m"`, `"1h"`) cacht Antworten direkt in `gh`.
- `-i/--include` gibt HTTP-Statuszeile und Response-Header mit aus (nötig für `ETag`, `Last-Modified`, `X-Poll-Interval`, `X-RateLimit-*` via `exec`).
- Auth-Umgebungsvariablen laut `gh api --help`: `GH_TOKEN`/`GITHUB_TOKEN` (für `github.com`, Subdomains von `ghe.com`, `github.localhost`), `GH_ENTERPRISE_TOKEN`/`GITHUB_ENTERPRISE_TOKEN` (für alle anderen Hosts — `gh` behandelt sie als GHES), `GH_HOST`.

**Auswahl wichtiger `--json`-Felder in `gh`:**
- `gh pr list --help`: `additions`, `assignees`, `author`, `autoMergeRequest`, `baseRefName`, `body`, `changedFiles`, `closed`, `closingIssuesReferences`, `comments`, `commits`, `createdAt`, `deletions`, `files`, `headRefName`, `headRepository`, `isCrossRepository`, `isDraft`, `labels`, `latestReviews`, `mergeCommit`, `mergeStateStatus`, `mergeable`, `mergedAt`, `number`, `reviewDecision`, `reviewRequests`, `reviews`, `state`, `statusCheckRollup`, `title`, `updatedAt`, `url`. Unterstützt `--state {open|closed|merged|all}`, `--draft`, `--author "@me"`, `--search`, `--limit` (Default 30).
- `gh issue list --help`: `assignees`, `author`, `blockedBy`, `blocking`, `body`, `closed`, `closedByPullRequestsReferences`, `comments`, `createdAt`, `isPinned`, `issueType`, `labels`, `milestone`, `number`, `parent`, `state`, `stateReason`, `subIssues`, `subIssuesSummary`, `title`, `updatedAt`, `url`. Unterstützt `--assignee "@me"`, `--mention`, `--type`, `--search`, `--state {open|closed|all}`, `--limit` (Default 30).

### 2.2 Referenz-Mod `issues` (`~/.config/herdr-app/mods/issues/`)

Dateien gelesen: [mod.json](file:///home/alice/.config/herdr-app/mods/issues/mod.json), [main.js](file:///home/alice/.config/herdr-app/mods/issues/main.js#L1-L800) (1.424 Zeilen gesamt), [data.js](file:///home/alice/.config/herdr-app/mods/issues/data.js) (641 Zeilen komplett).

- **Architektur & Lifecycle (`main.js`):**
  - `mod.json`: `place: "none"`, `focusable: true`, Palette-Befehl `issues.refresh`.
  - **Reine `exec`-Kopplung:** Importiert nur `exec` aus `"herdr"` — kein `fetch`.
  - **Timing-Konstanten:** `EVERY = 5 * 60 * 1000` (5 min Poll), `SETTLE = 5 * 1000` (nach `git`-Ref-Änderung), `FRESH = 60 * 1000` (kein erneutes Lesen beim Projektwechsel innerhalb von 60 s). Pausiert strikt, wenn `!shown()` (`enabled() && window()?.visible !== false && window()?.active !== false && shownInLayout(layout()) !== false`).
  - **Multi-Machine-Isolation:** `source(repo, on) = JSON.stringify([on, repo])` ([main.js](file:///home/alice/.config/herdr-app/mods/issues/main.js#L60-L63)). Begründung im Quelltext: Jede Maschine hat ihren eigenen `gh`-Login mit potenziell anderen Sichtbarkeiten.
  - **Lokaler Cache in `localStorage`:** `KEEP_REPOS = 6`, `KEEP_PLACES = 60`, `KEEP_REFS = 20`, `KEEP_VIEWS = 60`, `KEEP_BYTES = 900 << 10` (weil der Store Werte über 1 MiB ablehnt).
  - **Out-of-order-Schutz:** Monotoner Zähler `this.turn` und `this.newest.get(from)` verhindern, dass langsame Antworten neuere Ergebnisse überschreiben.
  - **Smart-Refresh via Git:** `checkRefs()` pollt nur lokal `git for-each-ref --format=%(objectname) %(refname) refs/heads refs/remotes` und triggert bei Differenz nach 5 s einen Forge-Reload ([main.js](file:///home/alice/.config/herdr-app/mods/issues/main.js#L211-L235)).
  - **Remote-Detection:** `repoOf()` ruft `gh repo view --json url -q .url` auf ([data.js](file:///home/alice/.config/herdr-app/mods/issues/data.js#L39-L43)) — das funktioniert **nur** für GitHub/GHES, nicht für Forgejo/Gitea/GitLab.
- **API- & Sicherheitsmuster (`data.js`):**
  - **Lesen:** `gh api graphql --hostname <host>` mit bis zu `PAGES = 5` à 100 Issues (max. 500 offene Issues).
  - **Schreiben (REST):** `listLabels`, `createLabel`, `addLabel`, `addListed` (prüft vorher per `GET .../labels/{name}`, damit GitHub kein gelöschtes Label still neu anlegt!), `removeLabel`, `setPriority`, `editIssue` (optimistischer Konflikt-Check per `GET` vor `PATCH`, da GitHub keinen Conditional Write für Issues hat).
  - **Prompt-Injection-Hygiene:** `authorAssociation` vs. `["OWNER", "MEMBER", "COLLABORATOR"]` markiert `outsider` ([data.js](file:///home/alice/.config/herdr-app/mods/issues/data.js#L254-L265)); `forAgent()` strippt Steuerzeichen, unsichtbare Unicode-Zeichen (`UNSEEN`), HTML-Kommentare und Markdown-Referenz-Definitionen.
  - **Access-Denied-Erkennung:** `isDenied()` trennt echte Zugriffsverweigerung (`could not resolve to a repository`, `bad credentials`, `http 40[13]`, `gh auth login`, `saml enforcement`, `not accessible by`) von transienten `rate limit`-Fehlern und droppt dann den Cache.
  - **Host-Parameter-Disziplin:** Übergibt `--hostname host` bei **jedem** `gh api`-Aufruf, damit nie versehentlich der Default-Host gefragt wird ([data.js](file:///home/alice/.config/herdr-app/mods/issues/data.js#L78-L85)).

### 2.3 Referenz-Mod `cockpit/inbox.js` (`~/.config/herdr-app/mods/cockpit/inbox.js`)

Dateien gelesen: [inbox.js](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js#L1-L1200) (1.551 Zeilen gesamt), [hub.js](file:///home/alice/.config/herdr-app/mods/cockpit/hub.js#L1-L800) (863 Zeilen gesamt).

- **Datenquelle:** Vollständig vom lokalen Rust-Cockpit-Hub über TCP-JSON-Lines (`net.connect`) abhängig; **keine** direkten GitHub-/Forgejo-API-Aufrufe im JS-Mod.
- **Relevante Datenmodell-Ideen für ein Multi-Forge-UI:**
  - **Top-Level-Sektionen (`bySort()`):** `today`, `alerts`, `review` („Reviews“), `prs` („Your PRs“), `tickets` („Tickets“), `cleanup` („To clean up“ / Worktrees) ([inbox.js](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js#L24-L44)).
  - **Row-Schema:** `{ key, path, kind, name, title, icon, extra, expand, children, acts, text, cells: { lead, ref, title, title_tone, notes, notes_tone, age }, item: { url, repo, number, branch, ci, review, isDraft, updatedAt, author, authorName, isDirect } }`.
  - **Change-Signatur (`signature()`):** PR/Review: `${ci}|${review}|${isDraft}|${updatedAt}`; Ticket: `cells.ref`; Alert/Worktree: Textspans ([inbox.js](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js#L65-L71)). Daraus entstehen Flash-Animationen und Ungesehen-Punkte (`marked()`).
  - **Lazy Details-Cache (`detail()`):** `FRESH_MS = 120_000` (2 min), bei Fehlern `30_000` (30 s); Detail-Kinds: `pr_merge`, `ticket_card`, `ci_log`, `failed_tests`, `review_threads`, `pr_files` ([inbox.js](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js#L48-L49), [L268-L284](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js#L268-L284)).
  - **Actions & Safety:** `acts`-Array mit `{ label, key, main, confirm?, choices?, call: { fn, args } }`; Multi-Select führt nur die Schnittmenge (`shared()`) auf allen gewählten Zeilen aus; destruktive Aktionen verlangen Bestätigungsdialog.

---

## 3. Primärquellen-Vergleich: GitHub vs. Forgejo APIs

### 3.1 Basis-Protokoll, Auth & Instanzerkennung

| Merkmal | GitHub (`api.github.com` / GHES) | Forgejo (`/api/v1/`) |
|---|---|---|
| **Basis-URL** | `https://api.github.com` (GHES: `https://<host>/api/v3`) | `https://<host>[/<subpath>]/api/v1` |
| **API-Paradigmen** | REST v3 + GraphQL v4 | REST v1 (Gitea-kompatibel; OpenAPI-Swagger unter `/api/swagger` und `/swagger.v1.json`) — kein GraphQL |
| **Auth-Header** | `Authorization: Bearer <token>` (oder `gh`-verwaltet) | `Authorization: token <token>` (Standard) oder `Authorization: Bearer <token>` |
| **Token-Scopes (Read)** | Fine-grained/Classic PAT bzw. `gh`-OAuth-Scopes (`repo`, `read:org`, `notifications`) | Granulare Scopes: `read:issue` (`issues/*`, `labels/*`, `milestones/*`), `read:notification` (`notification/*`), `read:repository` (Repository/PR-Leserouten) |
| **Token-Scopes (Write)** | `repo` / Issues/PRs Write | `write:issue`, `write:notification`, `write:repository` |
| **Instanz-Erkennung** | Host `github.com` / `*.ghe.com` / `gh`-Config | `GET /api/v1/version` (String enthält `+gitea-`, z. B. `10.0.0+gitea-1.22.0`), `GET /api/forgejo/v1/version` (`200 OK` vs. `404` bei Gitea), oder `/.well-known/nodeinfo` (`software.name == "forgejo"`) |
| **Paging-Parameter** | `per_page` (max. `100`), `page` | `limit`, `page` (1-basiert). Server-Defaults in `app.ini`: `DEFAULT_PAGING_NUM = 30`, `MAX_RESPONSE_ITEMS = 50`; abrufbar über `GET /api/v1/settings/api` |
| **Paging-Header** | `Link` (`rel="next"`, `rel="last"`, ...) | `X-Total-Count` + `Link` (`rel="next"`, `rel="last"`, ...) |

> **Wichtige Pagination-Falle in Forgejo:** Wenn ein Client `?limit=100` an eine Standard-Forgejo-Instanz schickt, kappt der Server die Antwort still auf `max_response_items` (Default `50`). Daher immer entweder `/api/v1/settings/api` lesen oder gegen `Link: rel="next"` / leeres Array `[]` terminieren — nicht auf `items.length < requestedLimit` verlassen.

### 3.2 Repo-PRs & Repo-Issues

| Anwendungsfall | GitHub REST / GraphQL | Forgejo REST v1 | Wichtige Unterschiede |
|---|---|---|---|
| **PRs eines Repos listen** | `GET /repos/{owner}/{repo}/pulls?state=open&sort=updated&direction=desc&per_page=100&page=1` | `GET /api/v1/repos/{owner}/{repo}/pulls?state=open&sort=recentupdate&limit=50&page=1` | GitHub `sort`: `created`, `updated`, `popularity`, `long-running` + `direction`. Forgejo `sort`: `oldest`, `recentupdate`, `leastupdate`, `mostcomment`, `leastcomment`, `priority`. Forgejo unterstützt zusätzlich `base_branch`, `poster`, `milestone`, `labels` (IDs), aber **keinen** nativen `draft`-Filter als Query-Param. |
| **Issues eines Repos listen** | `GET /repos/{owner}/{repo}/issues?state=open&per_page=100&page=1` (oder GraphQL `repository.issues`) | `GET /api/v1/repos/{owner}/{repo}/issues?type=issues&state=open&limit=50&page=1` | **GitHub REST liefert PRs im Issues-Endpoint mit** (erkennbar am vorhandenen Feld `pull_request`). Forgejo erlaubt explizites `type=issues` oder `type=pulls`. |
| **Wichtige PR-Felder** | `html_url`, `draft`, `mergeable`, `merged`, `base`, `head`; in GraphQL zusätzlich `reviewDecision`, `statusCheckRollup`, `closingIssuesReferences` | `html_url`, `draft`, `mergeable` (teils lazy/noch `null` bis berechnet!), `merged`, `base` (`label`, `ref`, `sha`, `repo`), `head` | Forgejo liefert `reviewDecision` und CI-Rollup **nicht** direkt in der PR-Liste → separater Abruf pro PR nötig (`.../reviews`, `.../commits/{ref}/status`). |
| **CI-Status / Checks** | GraphQL `statusCheckRollup` oder REST Check-Runs / Combined Status | `GET /api/v1/repos/{owner}/{repo}/commits/{ref}/status` (CombinedStatus: `state`, `statuses`, `total_count`) bzw. `.../statuses` | Auf Forgejo ist `statuses` pro Commit-SHA/Branch abfragbar; N+1-Kosten bei vielen PRs beachten (Lazy-Fetch oder nur für sichtbare/fokussierte PRs). |
| **PR-Reviews** | `GET /repos/{owner}/{repo}/pulls/{number}/reviews` | `GET /api/v1/repos/{owner}/{repo}/pulls/{index}/reviews` | Forgejo nutzt GitHub-ähnliche States (`APPROVE`, `CHANGES_REQUESTED`, `COMMENT`, `PENDING`). |
| **Issue-Beziehungen** | GraphQL `blockedBy`, `blocking`, `parent`, `subIssuesSummary`, `issueType` | Kein direktes Äquivalent zu GraphQL-Issue-Dependencies in einem Call | In einem einheitlichen Multi-Forge-UI sind `blockedBy`/`subIssues` **optionale Capability-Felder** (GitHub-first, Fallback auf Labels). |

### 3.3 Persönliche Übersicht & Cross-Repo-Suche

| Anwendungsfall | GitHub | Forgejo |
|---|---|---|
| **Cross-Repo Issues & PRs** | `GET /search/issues?q=is:open+is:pr+review-requested:@me&per_page=100` (analog `author:@me`, `assignee:@me`, `mentions:@me`) | `GET /api/v1/repos/issues/search?state=open&type=pulls&review_requested=true&page=1&limit=50` (ebenfalls: `assigned=true`, `created=true`, `mentioned=true`, `reviewed=true`, `owner=<org>`, `labels=<list>`) |
| **Eigene Repos auflisten** | `GET /user/repos` (bzw. GraphQL `viewer.repositories`) | `GET /api/v1/user/repos?page=1&limit=50` |
| **Hard Limits** | Search API liefert **max. 1.000 Ergebnisse** pro Query (10 Seiten × 100) und hat eigenes Rate-Limit von **30 req/min** (Code-Search: 10 req/min) | Kein dokumentiertes 1.000er-Search-Limit in den gelesenen Quellen; Paging-Kappung über `MAX_RESPONSE_ITEMS` (Default 50). Auth nötig für private Repos. |

### 3.4 Notifications

| Merkmal | GitHub | Forgejo |
|---|---|---|
| **Listen** | `GET /notifications` | `GET /api/v1/notifications` |
| **Filter-Parameter** | `all`, `participating`, `since`, `before`, `per_page`, `page` | `all` (Default zeigt `unread` + `pinned`), `status-types` (`unread`, `read`, `pinned`), `subject-type` (`issue`, `pull`, `commit`, `repository`), `since`, `before`, `page`, `limit` |
| **Als gelesen markieren (alle / Repo)** | `PUT /notifications` / `PUT /repos/{owner}/{repo}/notifications` | `PUT /api/v1/notifications` (mit `last_read_at`, RFC 3339) / `PUT /api/v1/repos/{owner}/{repo}/notifications` |
| **Einzel-Thread** | `PATCH /notifications/threads/{thread_id}` | `PATCH /api/v1/notifications/threads/{id}` (z. B. `to-status` zwischen `read`/`unread`/`pinned`) |
| **Polling-Optimierung** | `Last-Modified` + `If-Modified-Since` → `304 Not Modified` (ohne Rate-Limit-Verbrauch); **`X-Poll-Interval`** (Sekunden, strikt einhalten!) | `since` (RFC 3339) für inkrementelles Pollen; kein dokumentierter `X-Poll-Interval`-Header |

### 3.5 Triage- & Write-Aktionen

| Aktion | GitHub REST | Forgejo REST v1 | Besondere Vorsicht / Unterschiede |
|---|---|---|---|
| **Issue/PR editieren (Titel, Body, State)** | `PATCH /repos/{owner}/{repo}/issues/{number}` | `PATCH /api/v1/repos/{owner}/{repo}/issues/{index}` (`title`, `body`, `state`, `milestone`, `assignees`, `labels`) | Kein Conditional Write auf GitHub → vorab aktuellen Stand prüfen (`editIssue`-Muster in `data.js`). In Forgejo teilt sich ein PR denselben `{index}`-Namespace wie Issues. |
| **Kommentar anlegen / ändern** | `POST /repos/{owner}/{repo}/issues/{number}/comments` | `POST /api/v1/repos/{owner}/{repo}/issues/{index}/comments`, `PATCH /api/v1/repos/{owner}/{repo}/issues/comments/{id}` | Ähnliches Schema. |
| **Labels hinzufügen** | `POST /repos/{owner}/{repo}/issues/{number}/labels` (`labels: ["name"]`) | `POST /api/v1/repos/{owner}/{repo}/issues/{index}/labels` (`IssueLabelsOption`: **`labels` akzeptiert Integer-IDs `[1, 2]` ODER String-Namen `["bug"]`**) | Bei Forgejo-Client-Bibliotheken/älteren Versionen ist die Übergabe von IDs am robustesten; GitHub legt fehlende Labels still an (daher `addListed`-Check in `data.js`). |
| **Labels ersetzen / löschen** | `PUT .../labels` / `DELETE .../labels/{name}` | `PUT .../labels` (`IssueLabelsOption`), `DELETE .../labels` (ohne Body: alle löschen; mit `IssueLabelsOption`: gezielt löschen) | Vorherige API-Tests gegen die Ziel-Forgejo-Version empfohlen. |
| **PR mergen** | `PUT /repos/{owner}/{repo}/pulls/{number}/merge` (`merge_method`) | `POST /api/v1/repos/{owner}/{repo}/pulls/{index}/merge` (`do`: `merge`, `squash`, `rebase`, `rebase-merge`, `fast-forward-only`, plus `delete_branch_after_merge`, `merge_title_field`, `merge_message_field`) | Unterschiedliche HTTP-Methode (`PUT` vs. `POST`) und Payload-Keys (`merge_method` vs. `do`)! |

### 3.6 Abgrenzung zu Gitea & GitLab (für spätere Erweiterbarkeit)

- **Gitea:** Nahezu identische REST-API `/api/v1/` wie Forgejo; Unterscheidung über `/api/v1/version` (`+gitea-`-Suffix bei Forgejo), `/api/forgejo/v1/version` (`200` vs. `404`) oder `/.well-known/nodeinfo` (`software.name`). Forgejo entwickelt sich seit dem Fork schrittweise weiter — Features erst nach Capabilities-Check annehmen.
- **GitLab (REST v4):** Deutlich anderes Modell (`/api/v4/projects/{id}/merge_requests`, URL-encodierter Pfad inkl. verschachtelter Gruppen als `{id}`, `merge_status`/`detailed_merge_status`/`has_conflicts` statt einfachem `mergeable`-Boolean, `discussions`/`notes` + separates `/approve`-API statt GitHub-artigem `/reviews`, `draft: true` bzw. `Draft:`-Präfix). Deshalb sollte ein Adapter-Interface in Ticket 09 nicht 1:1 GitHub-/Forgejo-Begriffe nach außen leaken.

---

## 4. Normalisierung von Git-Remote-URLs & Provider-Erkennung

### 4.1 Unterstützte Git-URL-Formate (nach `git-clone(1)`)

Laut offizieller Git-Doku (`git-scm.com/docs/git-clone`, Abschnitt `GIT URLS`) müssen folgende Formen zuverlässig geparst werden:

| Form | Beispiel | Extraktion |
|---|---|---|
| **SCP-like SSH** | `git@github.com:org/repo.git` | Nur gültig, wenn **kein `/` vor dem ersten `:`** steht! Keine Port-Angabe möglich (außer über `~/.ssh/config`). → `host=github.com`, `path=org/repo` |
| **Explizite `ssh://`-URL** | `ssh://git@git.example.com:2222/org/repo.git` | Scheme `ssh`, optional `user@`, optional `:port`, absoluter Pfad (`.git`-Suffix entfernen, führende/abschließende `/` trimmen). |
| **HTTPS / HTTP** | `https://git.example.com/forge/org/repo.git` | Scheme `http`/`https`, `host`, optional `:port`, Pfad inkl. potenziellem **Subpath** (`/forge`). |
| **Nested Groups (GitLab)** | `https://gitlab.example.com/a/b/c/repo.git` | Letztes Segment ist `repo`; **alles davor** ist der Namespace (`a/b/c`), nicht pauschal nur `owner`! |
| **Forgejo/Gitea-Subpath** | `https://example.com/git/org/repo.git` | Ohne bekannte Instanz-Konfiguration (`baseUrl`, z. B. `https://example.com/git`) nicht eindeutig von einer GitLab-Subgroup `git/org` unterscheidbar → Konfig-Mapping schlägt Heuristik! |
| **SSH-Aliases aus `~/.ssh/config`** | `git@my-forge:org/repo.git` | Ohne `HostName`-Auflösung (z. B. via `ssh -G` — nicht standardmäßig aufrufen, oder explizites Config-Mapping `remoteHost -> apiBaseUrl`) zeigt der Hostname auf einen Alias statt auf die Web-Domain. |

### 4.2 Normalisierte Datenstruktur (Vorschlag)

```js
// Normalisierte Repo-Identität (Provider-unabhängig)
{
  remoteName: "origin",           // z. B. "origin" oder "upstream"
  provider: "github" | "forgejo" | "gitea" | "gitlab" | "unknown",
  host: "git.example.com",        // kanonischer Hostname (lowercase)
  apiBase: "https://git.example.com/api/v1", // inkl. ggf. Subpath
  webBase: "https://git.example.com",
  namespace: "org",               // bei GitLab z. B. "parent/subgroup"
  repo: "repo",                   // ohne ".git"
  fullName: "org/repo",           // kanonischer Key (für Cache & Anzeige)
  sshPort: 2222 | null,           // nur informativ, nicht Teil von fullName
  sourceKey: "<machine>|<provider>|<apiBase>|<fullName>" // analog issues/main.js source()
}
```

### 4.3 Normalisierungs- & Erkennungsreihenfolge

1. **Multiple Remotes auflösen:**
   - Alle Remotes via `git remote -v` (oder `git config --get-regexp '^remote\..*\.url$'`) lesen; **Fetch-URL** bevorzugen, Duplikate entfernen.
   - Priorität bei mehreren Remotes: (a) explizites Repo-/User-Override, (b) `upstream` vs. `origin` (konfigurierbar, Default `origin` für eigene Branches/PRs, bei Fork-Setup optional `upstream` für Issues/Basis-PRs), (c) erstes bekanntes Forge-Remote.
   - Achtung: Ein Repo kann gleichzeitig `origin` auf Forgejo und einen Mirror auf GitHub haben — das UI sollte die aktive Remote-Quelle sichtbar machen und umschaltbar halten (nicht still nur den ersten Treffer nehmen).
2. **URL-Parsing:**
   - `^([^/@:]+)@([^/:]+):(.+)$` (nur wenn vor `:` kein `/` steht) → SCP-like SSH.
   - Sonst URL-Parser für `ssh://`, `https://`, `http://`, `git://` (Trailing `/` und `.git` strippen).
   - Hostnamen lowercase normalisieren.
3. **Provider-Erkennung (Stufenmodell):**
   1. **Explizites Config-Mapping** (z. B. Host/Prefix → `{ provider, apiBase, auth }`) — löst Custom-Ports, Subpaths, SSH-Aliases und selbstgehostete Domains sofort und ohne Netzwerkcall.
   2. **Bekannte Public-Hosts:** `github.com` (und `*.ghe.com` → GitHub), `codeberg.org` (→ Forgejo), `gitlab.com` (→ GitLab).
   3. **Optionale Probe (nur einmal pro unbekanntem Host, gecacht):** `GET /api/forgejo/v1/version` (`200` → Forgejo), danach `GET /api/v1/version` (`+gitea-` → Forgejo, Semver → Gitea), danach `/.well-known/nodeinfo` (`software.name`), oder GHES `/api/v3/meta`. **Keine** blinden Probes mit Auth-Token an fremde Hosts senden!

---

## 5. Polling, ETag/Caching, Rate-Limits & secret-freie Auth-Pfade

### 5.1 `herdr`-Runtime: `fetch` vs. `exec`

Wichtiger Befund aus dem Vergleich der Primärquellen:
- **`herdr.d.ts`:** Enthält **keinen** `fetch`-Export ([herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts#L1-L564)). Dokumentiert sind `exec(cmd, args, { cwd?, on?, timeout? })` (Default 30 s, Max 600 s, 8 MiB Output) und `hc(args)`.
- **`AGENTS.md`:** Beschreibt `fetch` explizit als globalen Built-in außerhalb des `"herdr"`-Moduls ([AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L1463-L1464)).

| Kriterium | Globaler `fetch` (Built-in) | `exec("gh", ...)` | `exec("curl", ...)` |
|---|---|---|---|
| **Auth / Secrets** | Token muss in JS-Prozessspeicher liegen → Risiko beim Logging/Debugging | **Ideal für GitHub:** `gh` nutzt OS-Keyring / eigene Config; kein Token im Mod | Token darf **nicht** in `argv` stehen (sichtbar in `ps`!) — nur via `stdin` (`-H @-` / `-K -`) oder Env/Helper |
| **Remote-Maschinen (`on`)** | Läuft nur lokal in der GUI-App | **Ja:** nutzt `gh`-Login der Zielmaschine `on` (Muster `issues/main.js`) | **Ja:** erreicht auch interne Netze vom Ziel-Host `on` |
| **Response-Header (`ETag`, `Link`, `X-Total-Count`, `X-Poll-Interval`)** | In `herdr-app` noch **unverifiziert** (muss getestet werden) | Über `gh api -i/--include` verfügbar (Status + Header + Body auf stdout) | Über `curl -i` oder `-D -` zuverlässig verfügbar |
| **Prozess-Overhead** | Kein Subprocess-Spawn | Go-Binary-Start pro Call (für 1–5 min Polling unkritisch) | Sehr klein, aber immer noch Subprocess |
| **TLS / Projects-CAs** | Abhängig vom gebündelten TLS-Stack (unverifiziert) | Nutzt System-/Go-TLS-Trust | Nutzt System-OpenSSL (`libcurl/8.24.0`, `OpenSSL/4.1.1`) |

> **Empfehlung:** Für GitHub bleibt `exec("gh", ...)` der sauberste und secret-freiste Standardpfad. Für Forgejo sollte Ticket 09 vor der Wahl zwischen `fetch` und `exec("curl", ...)` einen kurzen Live-Check gegen `herdr-app` machen (Header-Zugriff, `304`-Handling, System-CA-Vertrauen). Falls `curl` genutzt wird, Token **niemals** als CLI-Argument übergeben, sondern z. B. per `curl --config -` / Header-Datei aus `0600`-Temp/Helper — oder über einen kleinen Companion-CLI-Adapter.

### 5.2 Polling, ETag/Caching & Rate-Limits

**GitHub (durch Primärquellen belegt):**
- **Primäres Rate-Limit (authentifiziert):** `5.000 req/h` (Core REST); Search-API separat **`30 req/min`** (Code-Search `10 req/min`).
- **Sekundäre Rate-Limits:** Bei `403`/`429` mit Secondary-Limit-Meldung: **`Retry-After`**-Header (Sekunden) strikt befolgen; ohne `Retry-After` (wenn `X-RateLimit-Remaining != 0`) mindestens **60 s** warten, dann exponentielles Backoff mit Retry-Cap. Bei `X-RateLimit-Remaining == 0` bis `X-RateLimit-Reset` (UTC-Epoch-Sekunden) pausieren.
- **Conditional Requests:**
  - REST (Issues, PRs, Repos, Search): **`ETag`** merken und beim nächsten Poll als **`If-None-Match`** senden. Bei **`304 Not Modified`** wird **kein Rate-Limit-Kontingent verbraucht** und kein Body übertragen. Wichtig: `ETag` ist **pro exakter URL + Query + Seite** gültig.
  - Notifications: **`Last-Modified`** → **`If-Modified-Since`** (`304` ohne Verbrauch) und **`X-Poll-Interval`** (Sekunden) strikt beachten.
- **Client-seitiges Polling-Muster (kombiniert aus `issues/main.js` + `cockpit/inbox.js`):**
  - Nur pollen, wenn sichtbar (`window()?.visible !== false && window()?.active !== false && shownInLayout()`).
  - Repo-Daten: 3–5 min Grundintervall + `FRESH = 60 s` Switch-Debounce + sofortiger Re-Poll nach `git for-each-ref`-Änderung (5 s Settle) oder eigener Write-Aktion.
  - Detaildaten (`pr_merge`, CI-Checks, Reviews, Kommentare): **lazy** beim Hover/Expand mit ~120 s TTL (30 s nach Fehler).

**Forgejo (durch Primärquellen belegt + Grenzen markiert):**
- **Rate-Limit:** Native Forgejo-Installationen setzen **per Default kein hartes API-Rate-Limit**; Limits können jedoch durch einen Reverse-Proxy (z. B. Nginx/Caddy/Zoraxy) vorgegeben sein (`429` + `Retry-After` trotzdem immer behandeln!).
- **Conditional Requests (`ETag` / `If-None-Match`):** **Nicht als garantiertes Forgejo-Core-Feature verifiziert.** Eine gezielte Suche in `codeberg.org/forgejo/forgejo` nach explizitem `ETag`/`If-None-Match` in API-Routern lieferte keine Treffer; Verhalten kann je nach Endpunkt, Version und Reverse-Proxy variieren. Daher: `If-None-Match` nur opportunistisch senden, wenn die Instanz tatsächlich einen `ETag`-Header liefert, und als sicheres Hauptverfahren auf **adaptive Poll-Intervalle + `since`-Filter (für Notifications) + `git for-each-ref`-Trigger** setzen.
- **Cache-Key & Größenlimit:** Cache-Keys wie in `issues/main.js` immer inklusive Maschine (`on`), Provider, `apiBase` und `fullName` halten; `localStorage`-Einträge unter `900 KiB` UTF-8 halten (Hard-Limit `1 MiB` laut [main.js](file:///home/alice/.config/herdr-app/mods/issues/main.js#L35)).

### 5.3 Secret-freie Auth-Pfade

| Plattform | Bevorzugter Auth-Pfad | Wo liegen Credentials? | Was darf **nie** passieren? |
|---|---|---|---|
| **GitHub / GHES** | `gh` CLI (ohne Token-Ausgabe an den Mod!) | OS-Keyring (macOS Keychain, Linux Secret Service, Windows Credential Manager) oder `gh`-verwaltete Fallback-Config; alternativ `GH_TOKEN`/`GH_ENTERPRISE_TOKEN` | Kein `gh auth token` im Mod, kein Speichern in `localStorage`/`shared.json`/Git. |
| **Forgejo (ohne `fj`/`gt`)** | Kleiner Host-/Credential-Helper (z. B. OS-Keyring via `secret-tool` o. Ä.) **oder** Env-Var in Startumgebung / künftig `fj` sobald installiert | OS-Keyring / externer Secret-Store (nie in Repo/Mod-Config) | Kein Token im Klartext in `layouts/*.json`, `mods/*/`, `shared.json`, `localStorage` oder `curl`-`argv` (sichtbar in `ps`). |
| **Forgejo (mit künftigem `fj` oder `gt`)** | CLI-Wrapper analog `gh` | `fj` und `gt` (Nachfolger von `tea`) speichern Tokens im OS-Keyring (`gt`: `gitea-cli:HOST`; `fj`: Fallback `0600`-File) | Legacy-`tea` für neue Setups meiden (archiviert, historisch plaintext-nahe Config unter `$XDG_CONFIG_HOME/tea`). |
| **Multi-Machine (`on`)** | `exec` führt Auth auf der Zielmaschine aus | Je Maschine getrennt (`source(repo, on)`) | Cache-Daten verschiedener Logins/Maschinen niemals mischen. |

> **Konfig-Format (secret-frei):** In der User-Config von `herdr-window` stehen ausschließlich Metadaten wie `{ provider, host, apiBase, authMode: "gh" | "fj" | "gt" | "env:MY_VAR" | "keyring:<service>" }` — niemals der Token-Wert selbst.

---

## 6. Grenzen, Risiken & Entscheidungsgrundlagen für Ticket 09

### 6.1 Unverifizierte Punkte (vor Implementierung kurz gegenprüfen)
1. **`fetch`-Verhalten in `herdr-app`:** Status `304`, Header-Zugriff (`ETag`, `Link`, `X-Total-Count`, `X-Poll-Interval`, `Retry-After`) und Umgang mit internen/selbstsignierten TLS-CAs sind in `herdr.d.ts` nicht spezifiziert und wurden nicht live ausgeführt.
2. **Forgejo-API-Details der konkreten Zielinstanz:** Exakte Forgejo-Version, `max_response_items` (`/api/v1/settings/api`), tatsächliches `ETag`-Verhalten, sowie ob `POST .../issues/{index}/labels` in der Zielversion String-Namen zuverlässig akzeptiert oder IDs bevorzugt.
3. **Auth-Mechanismus für Forgejo auf der Workstation:** Da `tea` und `fj` nicht installiert sind, ist offen, ob ein CLI-Tool (`fj`/`gt`) nachinstalliert wird, ein OS-Keyring-Helper genutzt wird oder ein schlanker lokaler Companion-Daemon/CLI den Zugriff kapselt.
4. **GitHub `gh`-Config in Live-Umgebung:** Bewusst nicht inspiziert (Sicherheits-Leitplanke); nur Binary/Version/`--help` geprüft.

### 6.2 Architektur-Risiken
- **Über-Abstraktion vs. fehlende Capabilities:** Forgejo hat kein GraphQL (`blockedBy`, `subIssues`, `issueType`, `statusCheckRollup` in einem Call). Ein gemeinsames Datenmodell sollte optionale Felder (`relations?`, `checks?`, `mergeability?: "unknown" | "clean" | "conflict"`) und explizite `capabilities` pro Adapter modellieren, statt N+1-Stürme auszulösen.
- **N+1-API-Kosten bei Forgejo-PR-Listen:** `reviewDecision` und CI-Status fehlen in `GET /api/v1/repos/{owner}/{repo}/pulls`. Wenn ein Inbox-View 50 PRs anzeigt, darf er nicht sofort 100 Folge-Requests abfeuern — stattdessen Lazy-Fetch für sichtbare/ausgewählte PRs oder gestaffeltes Caching.
- **Mod-Laufzeitlimit & Fehler-Isolation:** Eine blockierende Remote-Maschine oder ein langsamer Self-Hosted-Host darf andere Forges nicht mitreißen → pro Forge/Remote getrennte Fehlerzustände, Timeouts und `isDenied()`-Abgrenzung (Rate-Limit ≠ Auth-Fehler).
- **Prompt-Injection beim Agent-Start:** Das `authorAssociation`-/`forAgent()`-Muster aus `issues/data.js` sollte auch für Forgejo-Issues/PRs übernommen werden (Forgejo hat ggf. kein identisches `authorAssociation`-Feld → dort vorsichtig als „unbekannt/extern“ behandeln, bis Repo-Mitgliedschaft geprüft ist).
- **Write-Konflikte & Sicherheitsabfragen:** Destruktive/externe Aktionen (Merge, Close, Bulk-Updates) immer mit Bestätigungsdialog (`cockpit/inbox.js`-Muster) und bei Edits möglichst mit vorherigem Stand-Vergleich (`issues/data.js`-Muster).

### 6.3 Konkrete Entscheidungsfragen für Ticket 09
1. **Adapter-Schicht in JS-Mod vs. schlankes CLI/Hub-Binary:** Reicht ein direkter Adapter im Mod (`exec("gh", ...)` + `fetch`/`exec("curl", ...)`) wie bei `issues`, oder brauchen wir für Keyring-Zugriff, ETag-Persistenz, Cross-Forge-Aggregation und Hintergrund-Polling (auch ohne offenes Mod) einen eigenen kleinen Prozess ähnlich dem Cockpit-Hub?
2. **Forgejo-Auth-Standard:** `fj` nachinstallieren (analog `gh`), `gt` nutzen, oder direkt Keyring-Lookup + REST?
3. **Remote-Scope v2:** Erst Single-Repo (Focused Space) wie `issues`, oder direkt Cross-Repo-Inbox („My PRs“, „Review requests“, „Notifications“) wie `cockpit/inbox.js`?
4. **Multiple Remotes & Mirrors:** Wie soll bei Repos mit z. B. `origin` (Forgejo) + Mirror (GitHub) die aktive Forge gewählt und angezeigt werden?
5. **Write-Scope v2:** Read-only im ersten Schritt oder direkt ausgewählte Triage-Aktionen (Label setzen, Review/Open-in-Browser, Merge mit Confirm)?

---

## 7. Primärquellen-Verzeichnis

### Lokale Dateien & CLI-Ausgaben
- [AGENTS.md](file:///home/alice/.config/herdr-app/AGENTS.md#L1400-L1516) (`fetch` als globaler Built-in, Zeilen 1463–1464)
- [herdr.d.ts](file:///home/alice/.config/herdr-app/herdr.d.ts#L1-L564) (`exec`, `hc`, `readTextFile`, `writeTextFile`, `nextCommand`, `watchFolder`; kein `fetch`-Export)
- [issues/mod.json](file:///home/alice/.config/herdr-app/mods/issues/mod.json#L1-L13)
- [issues/main.js](file:///home/alice/.config/herdr-app/mods/issues/main.js#L1-L800) (1.424 Zeilen gesamt; Konstanten, `source()`, `location()`, `due()`, `checkRefs()`, `refresh()`, Cache-Limits)
- [issues/data.js](file:///home/alice/.config/herdr-app/mods/issues/data.js#L1-L641) (GraphQL-Query, `repoOf()`, `isDenied()`, `fetchIssues()`, `parts()`, REST-Write-Helper, `normalize()`, `forAgent()`, `branchFor()`)
- [cockpit/inbox.js](file:///home/alice/.config/herdr-app/mods/cockpit/inbox.js#L1-L1200) (1.551 Zeilen gesamt; `bySort()`, `signature()`, `detail()`, `cleanupAction()`, `prBody()`, `refLink()`)
- [cockpit/hub.js](file:///home/alice/.config/herdr-app/mods/cockpit/hub.js#L1-L800) (863 Zeilen gesamt; TCP-JSON-Lines über `net`)
- CLI-Checks (read-only): `gh 2.108.0` (`gh api --help`, `gh pr list --help`, `gh issue list --help`, `gh repo view --help`, `gh search --help`, `gh auth --help`), `glab 1.141.0` (mit `XDG_CONFIG_HOME=/tmp`), `curl 8.24.0`, `git 2.98.0`, `jq 1.8.2`; `tea` und `fj` nicht vorhanden.

### Offizielle Web-Dokumentation (Primärquellen)
- GitHub REST API — Conditional Requests / Rate Limits: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- GitHub REST API — Troubleshooting (Primary & Secondary Rate Limits, `Retry-After`, `X-RateLimit-Remaining`): https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api
- GitHub REST API — Pulls (`list-pull-requests`): https://docs.github.com/en/rest/pulls/pulls
- GitHub REST API — Issues (`pull_request`-Unterscheidung): https://docs.github.com/en/rest/issues/issues
- GitHub REST API — Notifications (`Last-Modified`, `If-Modified-Since`, `X-Poll-Interval`): https://docs.github.com/en/rest/activity/notifications
- GitHub REST API — Search (1.000-Ergebnis-Limit, 30 req/min): https://docs.github.com/en/rest/search/search
- GitHub CLI Manual (`gh api`, `gh auth login`): https://cli.github.com/manual/gh_api , https://cli.github.com/manual/gh_auth_login
- Forgejo Docs — API Usage (`Authorization: token` / `Bearer`, Swagger `/api/swagger`, `/swagger.v1.json`, `/api/v1/settings/api`, `DEFAULT_PAGING_NUM`, `MAX_RESPONSE_ITEMS`): https://forgejo.org/docs/latest/development/api-usage/
- Forgejo Docs — Access Token Scopes (`read:issue`, `write:issue`, `read:notification`, `write:notification`): https://forgejo.org/docs/latest/user/token-scope/
- Forgejo API Swagger / Endpunkte: `/api/v1/version`, `/api/forgejo/v1/version`, `/api/v1/settings/api`, `/api/v1/repos/{owner}/{repo}/pulls`, `/api/v1/repos/{owner}/{repo}/issues`, `/api/v1/repos/issues/search`, `/api/v1/notifications`, `/api/v1/user/repos`, `/api/v1/repos/{owner}/{repo}/commits/{ref}/status`, `/api/v1/repos/{owner}/{repo}/pulls/{index}/merge` (Hinweis: Detail-Parameter aus indizierten Swagger-/SDK-Spiegeln abgeglichen; finale Prüfung gegen `/swagger.v1.json` der Zielinstanz empfohlen).
- Git Docs — `git-clone(1)` (`GIT URLS`, SCP-like vs. `ssh://`): https://git-scm.com/docs/git-clone
- Gitea CLI (`gt`, Nachfolger von `tea`) & Forgejo CLI (`fj`): https://gitea.com/gitea/cli (Referenz aus Web-Suche: Keyring-Namespace `gitea-cli:HOST`, Legacy-`tea` archiviert).
