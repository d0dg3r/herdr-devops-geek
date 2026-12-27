#!/usr/bin/env bash
# Zweck: Kopiert die Style-Token-Quelle style/tokens.js byte-genau als style.js
#        in jeden mods/hw-*-Ordner (ADR 0004) und verteilt die gemeinsamen
#        Icons aus style/icons/ nach mods/hw-*/icons/. Herdr erlaubt keine
#        Imports außerhalb des eigenen Mod-Ordners, daher braucht jedes Mod
#        eigene Kopien.
# Verwendung: ./scripts/sync-style.sh [--check]
# Optionen:
#   --check     Schreibt nichts; beendet mit Fehler, wenn eine Kopie fehlt,
#               abweicht oder ein Icon nicht mehr gebraucht wird.
#   -h, --help  Zeigt diese Hilfe an.
#
# Welche Icons ein Mod bekommt: jedes style/icons/<name>.svg, dessen Name als
# String-Literal ("<name>", '<name>' oder `<name>`) oder als Pfad
# ".../icons/<name>.svg" in den JS-Dateien des Mods vorkommt (style.js
# ausgenommen). Icons, die Herdr selbst mitliefert
# (mods/workspace-chrome/*.svg), gehören nicht nach style/icons/.

set -euo pipefail
shopt -s nullglob

CHECK=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check)
      CHECK=true
      ;;
    -h|--help)
      printf 'Verwendung: sync-style.sh [--check]\n'
      printf '  --check     Nur prüfen, ob style.js und icons/ aller mods/hw-* der Quelle entsprechen.\n'
      printf '  -h, --help  Zeigt diese Hilfe an.\n'
      exit 0
      ;;
    *)
      printf 'Fehler: Unbekannte Option: %s\n' "$1" >&2
      exit 1
      ;;
  esac
  shift
done

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE="$REPO_ROOT/style/tokens.js"
ICON_SOURCE="$REPO_ROOT/style/icons"

if [[ ! -f "$SOURCE" ]]; then
  printf 'Fehler: Quelle %s fehlt.\n' "$SOURCE" >&2
  exit 1
fi

drift=0

# Meldet eine Abweichung (--check) oder führt die Korrektur aus.
fix() {
  local message="$1"
  shift
  if [[ "$CHECK" == true ]]; then
    printf 'Drift: %s (./scripts/sync-style.sh ausführen).\n' "$message" >&2
    drift=1
  else
    "$@"
    printf 'Aktualisiert: %s\n' "$message"
  fi
}

# --- style.js ---------------------------------------------------------------
for mod_dir in "$REPO_ROOT"/mods/hw-*/; do
  target="${mod_dir}style.js"
  # Unveränderte Kopien überspringen, damit Herdr nicht unnötig neu lädt.
  if [[ -f "$target" ]] && cmp -s "$SOURCE" "$target"; then
    continue
  fi
  fix "${target#"$REPO_ROOT"/} weicht von style/tokens.js ab" cp "$SOURCE" "$target"
done

# --- icons/ -----------------------------------------------------------------
available=()
for icon in "$ICON_SOURCE"/*.svg; do
  available+=("$(basename "$icon" .svg)")
done

for mod_dir in "$REPO_ROOT"/mods/hw-*/; do
  js_files=()
  for js in "$mod_dir"*.js; do
    [[ "$(basename "$js")" == "style.js" ]] || js_files+=("$js")
  done

  # Namen aus String-Literalen ("arrow-up") und Pfaden (".../icons/arrow-up.svg").
  literals=""
  if [[ ${#js_files[@]} -gt 0 ]]; then
    literals="$(
      {
        grep -ohE "[\"'\`][a-z0-9-]+[\"'\`]" "${js_files[@]}" | tr -d "\"'\`" || true
        grep -ohE "/icons/[a-z0-9-]+\.svg" "${js_files[@]}" | sed -E 's#^/icons/##; s#\.svg$##' || true
      } | sort -u
    )"
  fi

  needed=()
  for name in "${available[@]}"; do
    if grep -qxF -- "$name" <<<"$literals"; then
      needed+=("$name")
    fi
  done

  icon_dir="${mod_dir}icons"
  rel_dir="${icon_dir#"$REPO_ROOT"/}"

  for name in "${needed[@]}"; do
    target="$icon_dir/$name.svg"
    if [[ -f "$target" ]] && cmp -s "$ICON_SOURCE/$name.svg" "$target"; then
      continue
    fi
    fix "$rel_dir/$name.svg fehlt oder weicht von style/icons/ ab" \
      install -D -m 0644 "$ICON_SOURCE/$name.svg" "$target"
  done

  # Kopien, die der Mod nicht (mehr) nennt oder die keine Quelle haben.
  for existing in "$icon_dir"/*.svg; do
    name="$(basename "$existing" .svg)"
    keep=false
    for wanted in "${needed[@]}"; do
      [[ "$wanted" == "$name" ]] && keep=true
    done
    [[ "$keep" == true ]] && continue
    fix "$rel_dir/$name.svg wird nicht gebraucht oder hat keine Quelle in style/icons/" rm "$existing"
  done

  if [[ "$CHECK" != true && -d "$icon_dir" ]]; then
    rmdir --ignore-fail-on-non-empty "$icon_dir"
  fi
done

if [[ "$drift" -ne 0 ]]; then
  exit 1
fi
