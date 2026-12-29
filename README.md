# DevOps Geek — Herdr Window

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Herdr-Layout%20%26%20Mods-5b8def)](#architecture)

**DevOps Geek** is a multi-machine, agent-first cockpit layout and mod suite for [Herdr](https://herdr.dev) (`herdr-app`). It combines a calm two-zone workspace sidebar, unified cross-machine repository management, an interactive embedded browser with persistent logins & incognito tabs, multi-forge GitHub/Forgejo integration, agent usage, and session recovery — all versioned cleanly as symlinks into `~/.config/herdr-app/`.

![DevOps Geek Cockpit for Herdr: agent cards on the left, terminals in the middle, changes on the right](docs/assets/screenshot.jpg)

| Usage tab | Forge tab | Queue tab |
| --- | --- | --- |
| ![Usage tab with the limits of Claude and Grok](docs/assets/usage.jpg) | ![Forge tab with the pull requests of a repo](docs/assets/forge.jpg) | ![Queue tab with two prompts waiting for an agent](docs/assets/queue.jpg) |

*The pictures show the real window with made-up projects and numbers.*

## Key Features

- **Two-Zone Cockpit Sidebar (`hw-sidebar`)**
  - **`Active` Zone**: Consolidated cards for repositories with running coding agents, showing branch, fork badge, live `PRs · N` / `Issues · N` / `Notif · N` pills, and rich agent metadata (model, effort, context %, age).
  - **Inline Agent Questions**: When an agent waits for you (permission, question, sign-in), its last screen lines appear right under its row, with buttons for the offered choices, Esc, and a text field for a free answer — no need to open the agent.
  - **Stable Ordering, Pinning & Drag-and-Drop**: Zero jumping when switching spaces or when agent states change. Switch between `Manual`, `A–Z`, and `Status`; pin favorites to the top; drag cards with clear drop bars; or jump directly to top/bottom via context menu.
  - **Recursive Auto-Discovery Tree**: Pick a local folder via the native OS picker or browse remote machines interactively (`..`, `~`, clickable subdirectories) — ignores symlinks and build dirs (`node_modules`, `target`, `dist`, `.venv`, etc.).
  - **Host Telemetry & Idle Cleanup**: Compact CPU / GPU / RAM / DSK telemetry bar per connected host and one-click closing of spaces without running agents.
  - **Host Tabs**: `All`, `Local`, and one tab per machine at the top of the sidebar narrow both views, the `Active` cards, and new spaces to that host. A dot marks hidden hosts where an agent waits or has finished.
- **Unified Cross-Machine Repo View**
  - Switch between **Machine View** and **Unified Repo View** (`Alt+Shift+U`) to merge identical Git repositories across local and remote machines into a single `Active` card and collapsible tree with clickable machine pills.
  - Uses each terminal's live working directory (`pane.cwd`) rather than stale creation paths.
- **Tabbed Right-Side Viewer & Interactive Embedded Browser (`hw-viewer`)**
  - View images, PDFs (rendered pages + text mode), Markdown, code, and live web pages in tabs inside the right side panel.
  - **Persistent Chromium Profile**: Sign in once to GitHub, Forgejo, or docs — sessions survive restarts via a dedicated local profile directory.
  - **Native CDP Incognito Mode**: Open any URL side-by-side in an isolated incognito browser context (`Target.createBrowserContext`) with one-click session reset (`Clear`).
  - **Smart `Ctrl+Click` Link Chooser**: Choose per link: inside Herdr with your login, in an incognito tab, or in your normal browser. Set the default (`Ask` / `Internal` / `External`) right in the tab bar.
- **Multi-Forge Integration (`hw-forge`)**
  - GitHub & Forgejo PRs, Issues, and Notifications in the right panel (`This Repo` / `My inbox`).
  - **Fork + Upstream Aggregation**: Automatically detects forks (via Git remotes and Forge API) and merges fork + upstream items with `All` / `Fork` / `Upstream` filter chips.
  - **`Mark all read`**: Mark all visible notifications as read (repo-scoped in `This Repo`, forge-wide in `My inbox`) with live pill updates.
  - **Secret-Free Configuration**: Zero tokens in Git or shared state — uses `gh` CLI, OS keyring (`secret-tool`), or env vars.
  - **Background Updates**: Notifications refresh every 2 minutes, PR and issue counts of repos with running agents every 10. If a forge does not answer, the last known numbers stay.
  - **Auto-Follow & Caching**: Follows the active space immediately with stale-while-revalidate caching.
- **Fast File Browser & Repo Search (`hw-files`, `hw-search`)**
  - Auto-following file browser with 60 s directory LRU cache and fast `rg` / `git grep` search across local and remote machines.
- **Agent Usage (`hw-quota`)**
  - A **Usage** tab in the right panel (`Alt+Shift+Y`) shows how much of each limit Claude, Grok, and Antigravity have used and when it resets, plus what OpenCode has spent. It warns by color from 75 % and tells you when a limit will run out early.
  - Asks each agent's own official command every 5 minutes while the window is visible, on this computer first, then on connected machines. It never reads sign-in data. Switch agents off with the gear in the tab.
- **Prompt Queue (`hw-queue`)**
  - A **Queue** tab in the right panel (`Alt+Shift+Q`) holds follow-up prompts for the agent in the focused terminal. Each is sent after that agent finishes its next turn, even while the tab is closed. A dot on the icon marks waiting prompts.
- **Session Resume (`hw-sessions`)**
  - Remembers running agent sessions. After a crash or reboot the status bar shows **Restore**, and `Alt+Shift+R` lists what was interrupted. Agents you quit yourself are not listed.
- **Terminal Copy & Paste (`hw-terminal`)**
  - Right-click menu with copy, paste, select all, find, and the pane actions.
  - Middle-click pastes the selection of the computer you sit at, even into agents on another machine that take the mouse themselves (through `bin/wl-paste`, linked to `~/.local/bin`; needs `wl-clipboard`).
- **Status Bar & Panel Switcher (`hw-status`, `hw-panel-bar`)**
  - Shows active machine/branch, agent usage, unread Forge count (`50+` when there are more than one page), and attention cycling (`Ctrl+Shift+J`), plus a dedicated quit button (`⏻`) in the sidebar footer.
  - One panel switcher at the right end of the tab row opens, switches, and closes the side panel tools; its icons stay in place whether the panel is open or not.

## Quickstart

### Prerequisites

- **Herdr** (`herdr-app`)
- `bash`, `git`, `jq`, `curl`, and `node` (Node.js 20+)

| System | Status |
| --- | --- |
| Linux (x86_64, arm64) | Supported; developed and used here daily |
| macOS (Apple silicon) | Works; installer, layout, side panels, menu, and embedded browser tested |
| Windows | Not supported yet |

**[Installation guide](docs/install.md)**: commands for Arch, Debian, Ubuntu, Fedora, and macOS, what to install on remote machines, and troubleshooting.

### Installation

```bash
git clone https://github.com/d0dg3r/herdr-devops-geek.git
cd herdr-devops-geek

# Open Herdr once before this, so its default shortcuts exist
# Preview symlinks and key merges without modifying anything
./scripts/link.sh --dry-run

# Link layout, keys, and all hw-* mods into ~/.config/herdr-app/
./scripts/link.sh
```

Then open **Herdr → Settings → Look → Layout** and select **DevOps Geek**.

For the neon look, pick the **cyberpunk** theme in the theme picker (or set `"theme": "cyberpunk"` in `settings.json`). The layout itself sets no theme, so any other theme keeps working.

![The same window in the cyberpunk theme](docs/assets/cyberpunk.jpg)

To target a different config directory, set `HERDR_CONFIG_DIR`:

```bash
HERDR_CONFIG_DIR=/path/to/herdr-app ./scripts/link.sh
```

To cleanly uninstall (removes only symlinks and key sections belonging to this repo):

```bash
./scripts/link.sh --unlink
```

## Optional Dependencies

| Tool | Purpose |
| --- | --- |
| Chromium or Google Chrome | Interactive embedded browser & incognito tabs in `hw-viewer` |
| `pdftoppm` / `pdftotext` / `pdfinfo` (`poppler`) | PDF page rendering & text extraction in `hw-viewer` |
| `gh` | GitHub PRs, Issues, Notifications, and repo metadata in `hw-forge` |
| `secret-tool` (`libsecret`) | Keyring-backed Forgejo tokens without plaintext secrets |
| `wl-clipboard` (Linux, Wayland) | Middle-click paste into agents via `hw-terminal` |
| `rg` (`ripgrep`) | Fast repository search in `hw-search` (falls back to `git grep`) |

## Keyboard Shortcuts

Defined in [`keys/devops-geek.json`](keys/devops-geek.json) under `layout:devops-geek` (merged losslessly into `keys.json`):

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+B` | Toggle sidebar (expand / fold to rail) |
| `Alt+Shift+B` | Toggle right side panel |
| `Alt+Shift+U` | Toggle Machine View / Unified Repo View |
| `Alt+Shift+F` | Toggle & focus repository search (`hw-search`) |
| `Alt+Shift+G` | Open Forge inbox (`hw-forge`) |
| `Alt+Shift+Y` | Toggle the Usage tab (`hw-quota`) |
| `Alt+Shift+R` | Open Session Resume overlay (`hw-sessions`) |
| `Ctrl+Shift+J` | Cycle to next agent needing attention |
| `Alt+Shift+Q` | Open the Queue tab and write a prompt (`hw-queue`) |
| `Ctrl+Shift+F1` .. `F5` | Toggle right panel tool (`files`, `changes`, `search`, `viewer`, `forge`) |

## Architecture

```text
herdr-devops-geek/
├── layouts/
│   ├── devops-geek.json   # Layout tree & Look options (title: "DevOps Geek")
│   └── devops-geek.svg    # Settings preview graphic
├── keys/
│   └── devops-geek.json   # Layout-scoped keybindings
├── themes/
│   └── cyberpunk.json     # Optional neon dark theme
├── mods/
│   ├── hw-sidebar/        # Two-Zone Cockpit, discovery, unified view, DnD, telemetry
│   ├── hw-viewer/         # Tabbed viewer + CDP Chromium browser & incognito sidecar
│   ├── hw-forge/          # GitHub & Forgejo PRs/Issues/Notifications + fork aggregation
│   ├── hw-files/          # Auto-following remote/local file browser with LRU cache
│   ├── hw-search/         # ripgrep / git grep panel
│   ├── hw-quota/          # Agent usage tab & poller
│   ├── hw-sessions/       # Session recovery index & overlay
│   ├── hw-panel-bar/      # Side panel switcher in the tab row
│   ├── hw-queue/          # Prompt queue tab & background sender (`hc send`)
│   ├── hw-terminal/       # Terminal right-click menu & middle-click paste across machines
│   └── hw-status/         # Bottom status bar & attention cycler
├── style/                 # Shared style tokens & icons, copied into each mod
├── bin/
│   └── wl-paste           # Middle-click paste from the computer you sit at
├── scripts/
│   ├── link.sh            # Idempotent symlink & jq key-merge helper
│   ├── sync-style.sh      # Copies style/ into the mods
│   ├── check.sh           # Quality gate (node --test + optional herdr-app check)
│   └── hooks/pre-commit   # Optional pre-commit hook
├── tests/                 # Node unit & hygiene contract tests
└── docs/                  # Installation guide, ADRs, research notes, and README assets
```

## Development & Verification

```bash
# Run unit & hygiene tests
./scripts/check.sh

# Strict mode (also runs `herdr-app check` on all 11 hw-* mods)
./scripts/check.sh --strict

# Optional: enable pre-commit hook
git config core.hooksPath scripts/hooks
```

## License

[MIT](LICENSE)
