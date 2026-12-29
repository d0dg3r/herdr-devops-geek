#!/usr/bin/env bash
# Zweck: Verlinkt (oder entfernt) Einträge aus layouts/, mods/ und themes/ dieses Repos
#        als Symlinks in das Konfigurationsverzeichnis von herdr-app und mergt
#        Keybinding-Sections aus keys/*.json verlustfrei per jq in keys.json.
# Zielverzeichnis: ${HERDR_CONFIG_DIR:-$HOME/.config/herdr-app}
# Befehle aus bin/ landen in ${HERDR_BIN_DIR:-$HOME/.local/bin}.
# Optionen: --dry-run (nur Vorschau), --unlink (nur eigene Symlinks/Sections entfernen), -h/--help

set -euo pipefail
shopt -s nullglob

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TARGET_DIR="${HERDR_CONFIG_DIR:-$HOME/.config/herdr-app}"
# Befehle gehören in den PATH; ein abweichendes Konfigurationsverzeichnis (Tests) behält sie bei sich.
if [[ -n "${HERDR_BIN_DIR:-}" ]]; then
  BIN_DIR="$HERDR_BIN_DIR"
elif [[ -n "${HERDR_CONFIG_DIR:-}" ]]; then
  BIN_DIR="$HERDR_CONFIG_DIR/bin"
else
  BIN_DIR="$HOME/.local/bin"
fi

DRY_RUN=false
UNLINK=false

usage() {
  cat <<'EOF'
Verwendung: link.sh [OPTIONEN]

Verlinkt Einträge aus layouts/, mods/ und themes/ nach ${HERDR_CONFIG_DIR:-$HOME/.config/herdr-app}
und mergt Keybinding-Sections aus keys/*.json verlustfrei per jq in keys.json.
Befehle aus bin/ werden nach ${HERDR_BIN_DIR:-$HOME/.local/bin} verlinkt.

Optionen:
  --dry-run   Zeigt geplante Aktionen an, ohne Änderungen vorzunehmen.
  --unlink    Entfernt nur Symlinks und Keybinding-Sections dieses Repos.
  -h, --help  Zeigt diese Hilfe an.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      ;;
    --unlink)
      UNLINK=true
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Fehler: Unbekannte Option: %s\n\n' "$1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

# Sammelt alle nicht-versteckten Einträge (ohne .gitkeep) aus layouts/, mods/, themes/ und keys/
# und prüft beim Entlinken zusätzlich bestehende Symlinks im Zielverzeichnis.
found_entries=0

link_category() {
  local category="$1"
  local src_dir="$REPO_ROOT/$category"
  local dst_dir="${2:-$TARGET_DIR/$category}"

  [[ -d "$src_dir" ]] || return 0

  local entry
  for entry in "$src_dir"/*; do
    local name
    name="$(basename -- "$entry")"
    [[ "$name" == ".gitkeep" || "$name" == .* ]] && continue
    found_entries=$((found_entries + 1))

    local target_path="$dst_dir/$name"

    if [[ -L "$target_path" ]]; then
      local current_target
      current_target="$(readlink -- "$target_path")"
      if [[ "$current_target" == "$entry" ]]; then
        printf 'bereits verlinkt: %s -> %s\n' "$target_path" "$entry"
      else
        printf 'Warnung: %s ist bereits ein anderer Symlink (-> %s), übersprungen.\n' "$target_path" "$current_target" >&2
      fi
      continue
    fi

    if [[ -e "$target_path" ]]; then
      printf 'Warnung: %s existiert bereits (kein Symlink), übersprungen.\n' "$target_path" >&2
      continue
    fi

    if [[ "$DRY_RUN" == true ]]; then
      if [[ ! -d "$dst_dir" ]]; then
        printf '[dry-run] mkdir -p %s\n' "$dst_dir"
      fi
      printf '[dry-run] ln -s %s %s\n' "$entry" "$target_path"
    else
      mkdir -p -- "$dst_dir"
      ln -s -- "$entry" "$target_path"
      printf 'verlinkt: %s -> %s\n' "$target_path" "$entry"
    fi
  done
}

unlink_category() {
  local category="$1"
  local dst_dir="${2:-$TARGET_DIR/$category}"

  [[ -d "$dst_dir" ]] || return 0

  local target_path
  for target_path in "$dst_dir"/*; do
    [[ -L "$target_path" ]] || continue

    local current_target
    current_target="$(readlink -- "$target_path")"
    # Nur Symlinks entfernen, die tatsächlich auf einen Pfad in diesem Repo zeigen.
    if [[ "$current_target" == "$REPO_ROOT/"* ]]; then
      found_entries=$((found_entries + 1))
      if [[ "$DRY_RUN" == true ]]; then
        printf '[dry-run] rm %s (zielte auf %s)\n' "$target_path" "$current_target"
      else
        rm -- "$target_path"
        printf 'entfernt: %s\n' "$target_path"
      fi
    fi
  done
}

key_files=()

collect_key_files() {
  local keys_dir="$REPO_ROOT/keys"
  [[ -d "$keys_dir" ]] || return 0

  local entry
  for entry in "$keys_dir"/*.json; do
    local name
    name="$(basename -- "$entry")"
    [[ "$name" == .* ]] && continue
    [[ -f "$entry" ]] || continue
    key_files+=("$entry")
  done
}

require_jq() {
  if ! command -v jq >/dev/null 2>&1; then
    printf 'Fehler: jq wird für das Mergen/Entfernen von keys/*.json benötigt, wurde aber im PATH nicht gefunden.\n' >&2
    exit 1
  fi
}

# Herdr schreibt seine Standardkürzel nur, solange es keine keys.json gibt. Legten wir sie zuerst an,
# fehlten danach alle Kürzel außerhalb dieses Layouts (Kopieren, Einfügen, neue Tabs, …).
require_herdr_keys() {
  collect_key_files
  [[ "${#key_files[@]}" -gt 0 ]] || return 0
  require_jq
  [[ ! -s "$TARGET_DIR/keys.json" ]] || return 0
  printf 'Fehler: %s fehlt. Bitte Herdr einmal starten (es legt dort seine Standardkürzel an) und dieses Skript danach erneut ausführen.\n' "$TARGET_DIR/keys.json" >&2
  exit 1
}

warn_without_global_keys() {
  local keys_file="$TARGET_DIR/keys.json"
  [[ -s "$keys_file" ]] || return 0
  jq -e 'has("global")' "$keys_file" >/dev/null && return 0
  printf 'Warnung: In %s fehlen Herdrs Standardkürzel. Zum Wiederherstellen: Datei umbenennen, Herdr neu starten, dieses Skript erneut ausführen.\n' "$keys_file" >&2
}

merge_keys() {
  collect_key_files
  [[ "${#key_files[@]}" -gt 0 ]] || return 0
  found_entries=$((found_entries + ${#key_files[@]}))
  require_jq

  local keys_file="$TARGET_DIR/keys.json"
  local sections_label
  sections_label="$(jq -rs 'map(keys[]) | unique | join(", ")' "${key_files[@]}")"

  if [[ "$DRY_RUN" == true ]]; then
    if [[ -f "$keys_file" ]]; then
      printf '[dry-run] merge keys/*.json -> %s (Sections: %s)\n' "$keys_file" "$sections_label"
    fi
    return 0
  fi

  mkdir -p -- "$TARGET_DIR"
  local tmp_file
  tmp_file="$(mktemp -- "$TARGET_DIR/.keys.json.tmp.XXXXXX")"

  local jq_status=0
  jq -s '
    if any(.[]; type != "object") then
      error("keys.json und keys/*.json müssen JSON-Objekte sein")
    else
      .[0] + (.[1:] | add // {})
    end
  ' "$keys_file" "${key_files[@]}" > "$tmp_file" || jq_status=$?

  if [[ "$jq_status" -ne 0 ]]; then
    rm -f -- "$tmp_file"
    printf 'Fehler: Keybinding-Merge nach %s fehlgeschlagen (Originaldatei unverändert).\n' "$keys_file" >&2
    exit 1
  fi

  if [[ -f "$keys_file" ]] && cmp -s -- "$keys_file" "$tmp_file"; then
    rm -f -- "$tmp_file"
    printf 'bereits aktuell: %s (Sections: %s)\n' "$keys_file" "$sections_label"
  else
    mv -- "$tmp_file" "$keys_file"
    printf 'gemergt: %s (Sections: %s)\n' "$keys_file" "$sections_label"
  fi
}

unlink_keys() {
  collect_key_files
  [[ "${#key_files[@]}" -gt 0 ]] || return 0

  local keys_file="$TARGET_DIR/keys.json"
  [[ -f "$keys_file" ]] || return 0
  require_jq

  local repo_sections_json
  if ! repo_sections_json="$(jq -s '
    if any(.[]; type != "object") then
      error("keys/*.json müssen JSON-Objekte sein")
    else
      map(keys[]) | unique
    end
  ' "${key_files[@]}")"; then
    printf 'Fehler: Repo-Keybinding-Dateien unter %s/keys/*.json sind ungültig.\n' "$REPO_ROOT" >&2
    exit 1
  fi

  if [[ ! -s "$keys_file" ]]; then
    return 0
  fi

  local present_sections_json
  if ! present_sections_json="$(jq --argjson drop "$repo_sections_json" '
    if type != "object" then
      error("keys.json muss ein JSON-Objekt sein")
    else
      keys | map(select(. as $k | $drop | index($k))) | unique
    end
  ' "$keys_file")"; then
    printf 'Fehler: Bestehende %s konnte nicht gelesen werden (Originaldatei unverändert).\n' "$keys_file" >&2
    exit 1
  fi

  local present_count
  present_count="$(jq -r 'length' <<< "$present_sections_json")"
  if [[ "$present_count" -eq 0 ]]; then
    return 0
  fi

  found_entries=$((found_entries + present_count))
  local sections_label
  sections_label="$(jq -r 'join(", ")' <<< "$present_sections_json")"

  if [[ "$DRY_RUN" == true ]]; then
    printf '[dry-run] remove sections (%s) aus %s\n' "$sections_label" "$keys_file"
    return 0
  fi

  local tmp_file
  tmp_file="$(mktemp -- "$TARGET_DIR/.keys.json.tmp.XXXXXX")"

  if ! jq --argjson drop "$repo_sections_json" '
    with_entries(select(.key as $k | ($drop | index($k)) | not))
  ' "$keys_file" > "$tmp_file"; then
    rm -f -- "$tmp_file"
    printf 'Fehler: Entfernen der Repo-Keybinding-Sections aus %s fehlgeschlagen (Originaldatei unverändert).\n' "$keys_file" >&2
    exit 1
  fi

  mv -- "$tmp_file" "$keys_file"
  printf 'entfernt aus %s: Sections (%s)\n' "$keys_file" "$sections_label"
}

if [[ "$UNLINK" == true ]]; then
  unlink_category "layouts"
  unlink_category "mods"
  unlink_category "themes"
  unlink_category "bin" "$BIN_DIR"
  unlink_keys
  if [[ "$found_entries" -eq 0 ]]; then
    printf 'Info: Keine auf %s zeigenden Symlinks oder Repo-Key-Sections in %s gefunden.\n' "$REPO_ROOT" "$TARGET_DIR"
  fi
else
  require_herdr_keys
  link_category "layouts"
  link_category "mods"
  link_category "themes"
  # bin/wl-paste vertritt ein Wayland-Programm; auf macOS gibt es nichts zu vertreten.
  if [[ "$(uname -s)" == Linux ]]; then
    link_category "bin" "$BIN_DIR"
  fi
  merge_keys
  warn_without_global_keys
  if [[ "$found_entries" -eq 0 ]]; then
    printf 'Info: Noch keine Layouts, Mods, Themes oder Keys in layouts/, mods/, themes/ oder keys/ vorhanden.\n'
  fi
fi
