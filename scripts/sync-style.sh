#!/usr/bin/env bash
# Zweck: Kopiert die Style-Token-Quelle style/tokens.js byte-genau als style.js
#        in jeden mods/hw-*-Ordner (ADR 0004). Herdr erlaubt keine Imports
#        außerhalb des eigenen Mod-Ordners, daher braucht jedes Mod eine Kopie.
# Verwendung: ./scripts/sync-style.sh [--check]
# Optionen:
#   --check     Schreibt nichts; beendet mit Fehler, wenn eine Kopie fehlt oder abweicht.
#   -h, --help  Zeigt diese Hilfe an.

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
      printf '  --check     Nur prüfen, ob alle mods/hw-*/style.js der Quelle entsprechen.\n'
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

if [[ ! -f "$SOURCE" ]]; then
  printf 'Fehler: Quelle %s fehlt.\n' "$SOURCE" >&2
  exit 1
fi

drift=0
for mod_dir in "$REPO_ROOT"/mods/hw-*/; do
  target="${mod_dir}style.js"
  # Unveränderte Kopien überspringen, damit Herdr nicht unnötig neu lädt.
  if [[ -f "$target" ]] && cmp -s "$SOURCE" "$target"; then
    continue
  fi
  if [[ "$CHECK" == true ]]; then
    printf 'Drift: %s weicht von style/tokens.js ab (./scripts/sync-style.sh ausführen).\n' "${target#"$REPO_ROOT"/}" >&2
    drift=1
  else
    cp "$SOURCE" "$target"
    printf 'Aktualisiert: %s\n' "${target#"$REPO_ROOT"/}"
  fi
done

if [[ "$drift" -ne 0 ]]; then
  exit 1
fi
