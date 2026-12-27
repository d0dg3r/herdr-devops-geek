---
status: accepted
---

# Style-Tokens als kopierte Datei pro Mod

Alle `hw-*`-Mods beziehen Schriftgrößen, Zeilenhöhen, Icon-Größen, Zeilenraster, Abstände und Eckenradien ausschließlich aus benannten Style-Tokens. Die einzige Quelle ist `style/tokens.js`; `scripts/sync-style.sh` kopiert sie byte-genau als `style.js` in jeden `mods/hw-*`-Ordner, und `tests/style-tokens.test.mjs` schlägt bei Drift oder bei freien Zahlen in einem `hw-*`-Mod fehl. Die Skala orientiert sich an den Shipped-Mods (`sheet-side`, `tabs`, `agents`): Text 11/12/13/14/16 px, Icons 14/16/18 px, Zeilen 20/24/28/32/40 px, Abstände 2/4/6/8/12/16/24 px, Radien 4/6/8 px.

## Considered Options

- **Gemeinsames Modul per relativem Import (`../hw-style/tokens.js`):** Eine Datei ohne Kopien, aber `herdr-app check` lehnt Module außerhalb des Mod-Ordners ab („resolves outside the application directory“), ebenso die Hygiene-Regel gegen Cross-Mod-Imports.
- **Symlinks pro Mod:** Keine Kopien im Repo, aber Herdr prüft den aufgelösten Pfad und würde sie ebenso ablehnen; zudem brüchig beim Teilen einzelner Mods.
- **Werte über `shared()` oder `globalThis` verteilen:** Laufzeitabhängigkeit zwischen Mods und Lade-Reihenfolge; für statische Konstanten unverhältnismäßig.
- **Kopierte Datei pro Mod mit Drift-Test (gewählt):** Jeder Mod bleibt eigenständig teilbar, die Quelle bleibt eindeutig.

## Consequences

- Werte werden nur in `style/tokens.js` geändert, danach `scripts/sync-style.sh` ausführen; Edits an `mods/hw-*/style.js` scheitern am Test.
- Neue UI nutzt `text(step)`, `ICON`, `ROW`, `SPACE`, `RADIUS`, `DOT`, `FONT`; freie Pixelwerte nur für Hairlines (1–3 px) oder als benannte Layout-Konstante.
- Die Literal-Regeln gelten für jedes `hw-*`-Mod, auch für neu angelegte.

## Nachtrag: Icons

Textzeichen als Icons (`×`, `+`, `↻`, `▶`, `★` …) hielten die Token-Regeln ein, wirkten neben SVG-Icons aber kleiner und je nach Schrift unterschiedlich. Icons sind deshalb immer SVGs in `ICON.*`-Größe:

- Zuerst Herdrs eigene Icons (`mods/workspace-chrome/<name>.svg`, z. B. `x`, `plus`, `minus`, `chevron-left`, `pin`, `check`).
- Fehlt dort eines, kommt es als Lucide-SVG (stroke 2, wie `workspace-chrome`) nach `style/icons/`. `scripts/sync-style.sh` kopiert jedes Icon nach `mods/hw-*/icons/`, dessen Name das Mod als String-Literal oder als Pfad `mods/<mod>/icons/<name>.svg` nennt, und entfernt nicht mehr genannte Kopien.
- `tests/style-tokens.test.mjs` verbietet Textzeichen als Icon (Tastensymbole `⌃ ⌥ ⇧ ⌘` und Zeichen innerhalb von Text bleiben erlaubt) und prüft, dass jede Icon-Kopie der Quelle entspricht.
