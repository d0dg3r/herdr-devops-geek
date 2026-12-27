# Coding Standards

Diese Datei enthält ausschließlich **Judgement Calls** für Code-Reviews. Mechanische Herdr-Regeln (Imports, `setTimeout`/`setInterval`, `checking()`, `close()`, `mod.json`, Keybinding-Ziele) prüft `tests/mod-hygiene.test.mjs` im Rahmen von `./scripts/check.sh` automatisch.

## 1. Spracheinheitlichkeit

- Schreibe Doku, ADRs und Skript-Kommentare auf Deutsch.
- Halte sichtbare UI-Labels innerhalb der eigenen `hw-*`-Mods konsistent in einer Sprache (keine Mischung aus `"Neuer Ordner"` und `"New space"`/`"Settings"` innerhalb derselben Ansicht).

## 2. Single-Owner für globale Side-Effects

- Wenn ein Mod mehrfach im Layout eingebunden ist (z. B. `hw-sidebar` mit `top`, `spaces`, `agents`, `foot`), besitzt **genau eine** definierte Instanz globale Writes wie `setAgentOrder()`, `localStorage`-Updates oder Option-Synchronisationen.

## 3. Option-Fallbacks & Sichtbarkeit

- Steuere Fallback-Synchronisationen für Layout-Optionen (z. B. `prompt_queue`) immer von einem stabilen, nicht per Option ausblendbaren Host-Mod aus.
- Bewahre ausstehende Änderungen bei `window()?.visible === false` auf und wende sie beim nächsten sichtbaren Render oder Timer an.

## 4. Intra-Mod-Kohäsion

- Teile eine `main.js` ab etwa 500 Zeilen oder mehreren eigenständigen Overlay-Menüs in fokussierte ESM-Module **innerhalb desselben Mod-Ordners** auf.

## 5. Style-Tokens & Textfarben

- Nutze für Text, Icons, Zeilen, Abstände und Radien nur Style-Tokens aus `./style.js` (ADR 0004); `tests/style-tokens.test.mjs` prüft die mechanischen Regeln.
- Paare Icon und Text fest: `ICON.sm` neben `caption`/`meta`, `ICON.md` neben `body`/`title`; jede Klickfläche mindestens `ROW.sm` × `ROW.sm`.
- Zeichne Icons als SVG, nie als Textzeichen (`×`, `↻`, `▶`): erst `mods/workspace-chrome/*.svg`, sonst `style/icons/` plus `scripts/sync-style.sh` (ADR 0004, Nachtrag Icons).
- `foreground` für primären Text, `muted` für sekundären; `dim` nur für Platzhalter, Deaktiviertes und Trenner, nie für Information.
- `font_semibold()` nur für `title`/`heading`, `font_medium()` für interaktive oder aktive Labels.
