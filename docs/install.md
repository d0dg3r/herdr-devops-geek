# Installation Guide

Three steps: install Herdr, install the helper programs for your system, link this repo.

| System | Status |
| --- | --- |
| Linux (x86_64, arm64) | Supported; developed and used here daily |
| macOS (Apple silicon) | Works; installer, layout, side panels, menu, and embedded browser tested |
| macOS (Intel) | Herdr has no ready-made app; it must be built from source. Not tried |
| Windows | [Not supported yet](#windows) |

## What the programs are for

| Program | Needed for | Without it |
| --- | --- | --- |
| `bash`, `git`, `jq` | Linking, repo detection | Installation or core views fail |
| `node` 20+ | Embedded browser, tests | No embedded browser |
| `curl` | Forgejo | No Forgejo data |
| Chromium or Google Chrome | Embedded browser | Links open in your normal browser only |
| `poppler` | PDF pages and text | No PDF preview |
| `gh` | GitHub PRs, issues, notifications | No GitHub data |
| `ripgrep` | Search | Falls back to `git grep` |
| `libsecret` (`secret-tool`) | Forgejo token in the keyring (Linux) | Use an environment variable |
| `wl-clipboard` | Middle-click paste into agents (Linux, Wayland) | Use the menu or `Ctrl+Shift+V` |

## Step 1: Install Herdr

Linux and macOS:

```bash
curl -fsSL https://releases.herdr.dev/app/install.sh | sh
```

On macOS you can use `brew install --cask herdr-app` instead. Linux needs a desktop session and a working Vulkan driver. See [herdr.dev/download](https://herdr.dev/download/) for current details.

**Open Herdr once now.** It then writes its default shortcuts, which step 3 adds to.

`~/.local/bin` must be on your `PATH`. Check with `herdr-app --version`; if the command is not found, add this to `~/.bashrc` or `~/.zshrc` and open a new terminal:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

## Step 2: Install the helper programs

### Arch, CachyOS, Manjaro

```bash
sudo pacman -S --needed git curl jq nodejs chromium poppler ripgrep github-cli libsecret wl-clipboard
```

### Debian 13

```bash
sudo apt update
sudo apt install git curl jq nodejs chromium poppler-utils ripgrep gh libsecret-tools wl-clipboard
```

### Ubuntu 26.04

```bash
sudo apt update
sudo apt install git curl jq nodejs poppler-utils ripgrep gh libsecret-tools wl-clipboard
```

For the embedded browser, install the `.deb` from [google.com/chrome](https://www.google.com/chrome/). Ubuntu ships Chromium only as a snap, and snaps cannot normally use hidden folders in your home, where the browser profile is kept.

### Ubuntu 24.04, Debian 12

As above for your distribution, but leave out `nodejs`: the packaged version is 18, and 20 or newer is needed. Install a current one from [nodejs.org](https://nodejs.org/en/download).

### Fedora

```bash
sudo dnf install git curl jq nodejs chromium poppler-utils ripgrep gh libsecret wl-clipboard
```

### macOS

With [Homebrew](https://brew.sh):

```bash
brew install jq node poppler ripgrep gh
brew install --cask google-chrome
```

`git` comes with Apple's command line tools (`xcode-select --install`). The built-in bash 3.2 is enough.

## Step 3: Link this repo

Clone it to a place where it can stay: Herdr reads the files from there.

```bash
git clone https://github.com/d0dg3r/herdr-devops-geek.git
cd herdr-devops-geek
./scripts/link.sh --dry-run   # shows what would change
./scripts/link.sh
```

Then choose **Herdr → Settings → Look → Layout → DevOps Geek**.

On Linux this also links `bin/wl-paste` into `~/.local/bin`. It steps in only when a program inside a Herdr terminal asks for the middle-click selection; every other call goes to the real `wl-paste`. For this, `~/.local/bin` must come before `/usr/bin` in `PATH`.

## Step 4: Sign in to your forges

- **GitHub:** run `gh auth login`.
- **Forgejo on Linux:** the Forge panel shows the `secret-tool` command that stores your token in the keyring.
- **Forgejo on macOS:** the macOS keychain is not supported. Choose an environment variable in the Forge panel and start `herdr-app` from a terminal where it is set; apps opened from Finder or the Dock don't see it.

## Agent usage

The **Usage** tab needs no setup: it shows every agent that is installed and signed in on this computer or a connected machine. It runs these commands every 5 minutes: `claude` (a usage request, no message), `grok usage`, `agy usage`, and `opencode stats`. To stop asking an agent, switch it off with the gear in the tab.

## Remote machines

Machines you connect to need herdr-core, which the app can set up, plus `git`. Repo search there uses that machine's `ripgrep`.

For middle-click paste into agents on a remote Linux machine, clone this repo there too and run `./scripts/link.sh`. The computer you sit at needs `wl-clipboard`; the remote one does not have to have a desktop.

## Known limits

- **macOS:** no middle-click paste, and the host bar shows no GPU load, power, or temperature. The repo's shortcuts use `Ctrl` and `Alt` (Option) as on Linux. If an `Alt` shortcut types a character, see Settings → Keyboard.
- **X11:** middle-click paste into agents that capture the mouse needs Wayland.

## Windows

Herdr runs on Windows (x64), but this layout does not support it yet. `link.sh` needs bash and symlinks, and the mods call `sh`, `xdg-open`, and other Unix programs. Running "This computer" inside WSL is untested: Herdr's own files stay on the Windows side.

You can still use a Linux machine or Mac with this layout and connect it to the Windows PC as a remote machine in Herdr.

## Update and uninstall

```bash
git pull && ./scripts/link.sh   # update; links newly added mods too
./scripts/link.sh --unlink      # remove links and shortcuts of this repo
```

Run `--unlink` before you delete the folder.

## Troubleshooting

| Problem | Check |
| --- | --- |
| Layout missing in Settings | Run `./scripts/link.sh` again and read its output |
| `link.sh` says `keys.json` is missing | Open Herdr once, then run it again |
| Copy, paste, or other default shortcuts are gone | Rename `~/.config/herdr-app/keys.json`, restart Herdr, run `./scripts/link.sh` again. Add your own shortcuts back from the renamed file |
| `jq` missing | Install it and run `link.sh` again; the shortcuts were not added |
| Embedded browser does not start | `node --version` (20+); is Chromium or Chrome installed? |
| No GitHub data | `gh auth status` |
| An agent is missing in the Usage tab | Is it installed there, and switched on under the gear? "Not signed in" means: sign in with the agent itself |
| Middle-click pastes nothing | `type -a wl-paste` must list `~/.local/bin/wl-paste` first; then restart the agent |
