#!/usr/bin/env bash
# Zweck: Zentrales lokales Qualitäts-Gate für herdr-window.
#        Führt alle node --test Suites unter tests/ aus und prüft vorhandene
#        Eigen-Mods (mods/hw-*) mit `herdr-app check`, sofern `herdr-app` auf
#        dem PATH verfügbar ist.
# Verwendung: ./scripts/check.sh [--strict]
# Optionen:
#   --strict    Schlägt fehl, wenn `herdr-app` nicht im PATH gefunden wird.
#   -h, --help  Zeigt diese Hilfe an.

set -euo pipefail
shopt -s nullglob

STRICT=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --strict)
      STRICT=true
      ;;
    -h|--help)
      printf 'Verwendung: check.sh [--strict]\n'
      printf '  --strict    Beendet mit Fehler, falls `herdr-app` nicht im PATH liegt.\n'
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

test_files=("$REPO_ROOT"/tests/*.test.mjs)
if [[ ${#test_files[@]} -eq 0 ]]; then
  printf 'Fehler: Keine Testdateien unter %s/tests/*.test.mjs gefunden.\n' "$REPO_ROOT" >&2
  exit 1
fi

printf '== Style-Tokens (ADR 0004) ==\n'
"$SCRIPT_DIR/sync-style.sh" --check

printf '\n== node --test (%d Dateien) ==\n' "${#test_files[@]}"
node --test "${test_files[@]}"

# Sammelt alle vorhandenen Eigen-Mods (mods/hw-* Verzeichnisse).
hw_mods=()
for candidate in "$REPO_ROOT"/mods/hw-*; do
  [[ -d "$candidate" ]] || continue
  hw_mods+=("$candidate")
done

printf '\n== System-Tool-Check (informativ) ==\n'
for tool_name in pdftoppm chromium gh secret-tool; do
  if command -v "$tool_name" >/dev/null 2>&1; then
    printf '  [OK] %s\n' "$tool_name"
  else
    printf '  [Hinweis] %s nicht gefunden (optionale v2-Funktion eingeschränkt)\n' "$tool_name"
  fi
done

printf '\n== herdr-app check ==\n'
if ! command -v herdr-app >/dev/null 2>&1; then
  if [[ "$STRICT" == true ]]; then
    printf 'Fehler: `herdr-app` wurde nicht im PATH gefunden (--strict erfordert `herdr-app check` für %d hw-*-Mods).\n' "${#hw_mods[@]}" >&2
    exit 1
  fi
  printf 'Warnung: `herdr-app` wurde nicht im PATH gefunden — `herdr-app check` konnte nicht ausgeführt werden (%d hw-*-Mods gefunden).\n' "${#hw_mods[@]}" >&2
  exit 0
fi

if [[ ${#hw_mods[@]} -eq 0 ]]; then
  printf 'Info: Keine mods/hw-*-Verzeichnisse zum Prüfen vorhanden.\n'
  exit 0
fi

check_failed=0
for mod_dir in "${hw_mods[@]}"; do
  printf 'Prüfe %s ...\n' "$mod_dir"
  if ! herdr-app check "$mod_dir"; then
    check_failed=1
  fi
done

if [[ "$check_failed" -ne 0 ]]; then
  printf 'Fehler: Mindestens ein `herdr-app check` ist fehlgeschlagen.\n' >&2
  exit 1
fi

printf 'OK: Alle Tests und `herdr-app check`-Prüfungen erfolgreich.\n'
