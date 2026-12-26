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
