# Herdr Window

Persönliches, modulares `herdr-app`-Window auf Linux-Basis, das einen autarken Terminal-/Agent-Kern mit gezielt andockbaren Cockpit-Hub-Ansichten kombiniert.

## Language

### Fenster & Flächen

**Window**:
Das in diesem Repo gepflegte persönliche `herdr-app`-Layout mitsamt seinen eigenen Mods und Konfigurationen.
_Avoid_: App, Shell, Cockpit-Fork

**Work View**:
Die primäre Start- und Arbeitsansicht des Fensters mit aktiven Terminal-Panes im Zentrum und optionalem Side Panel daneben.
_Avoid_: Main-App, Terminal-Screen

**Side Panel**:
Der ein- und ausblendbare rechte Werkzeugbereich neben den Terminal-Panes, der mehrere wechselbare Werkzeuge bündelt.
_Avoid_: Sidebar, Drawer, App-Panel

**Sidebar Rail**:
Die eingeklappte, schmale Leisten-Ansicht der linken Sidebar mit kompakten Space-Marks.
_Avoid_: Versteckte Sidebar, Mini-Sidebar

**Panel Switcher**:
Die kompakte horizontale Kopfzeile oben im Side Panel zum Wechseln zwischen den verfügbaren Werkzeugen und zum Schließen des Panels.
_Avoid_: Activity Bar, Panel-Tabs, Werkzeugleiste

**Status Bar**:
Die schmale, optional ausblendbare Informations- und Schnellzugriffsleiste am unteren Fensterrand für Agent-Attention-Counts, aktiven Kontext und Panel-Toggles.
_Avoid_: Footer, Info-Leiste, Command-Bar

**Prompt Queue**:
Der optionale, am rechten Fensterrand schwebende Drawer für vorgemerkte Follow-up-Prompts an laufende Agents (eine Hub View).
_Avoid_: Warteschlange, Chat-Queue, Backlog

### Organisation & Multi-Machine

**Space**:
Ein Arbeitskontext auf genau einer Maschine (lokal oder Remote-Host), der einen oder mehrere Tabs bündelt.
_Avoid_: Projekt, Session, Fenster

**Space Folder**:
Eine Ordner-Gruppierung in der Sidebar zur thematischen Ordnung von Spaces, entweder manuell gepflegt oder durch eine Discovery Root gespeist.
_Avoid_: Kategorie, Collection, Workspace-Gruppe

**Discovery Root**:
Ein ausgewählter übergeordneter Dateisystem-Ordner auf einer Maschine, dessen enthaltene Git-Repositories automatisch erkannt werden.
_Avoid_: Bereich, Scan-Ordner, Auto-Folder, Projekt-Ordner

**Discovered Repo**:
Ein über eine Discovery Root erkanntes Git-Repository in der Sidebar, das an einen offenen Space gekoppelt ist oder beim Anklicken lazy einen neuen Space öffnet.
_Avoid_: Virtueller Space, Ghost-Space, Lazy-Space

**Unified Repo**:
Eine maschinenübergreifende Gruppierung in der Sidebar, die dasselbe Git-Repository über mehrere Spaces und Discovered Repos verschiedener Maschinen bündelt.
_Avoid_: Cross-Machine Space, Merged Space, Multi-Machine Project

### Erweiterungen & Grenzen

**Shipped Mod**:
Ein von `herdr-app` mitgeliefertes, schreibgeschütztes Mod, das unverändert im Layout wiederverwendet wird.
_Avoid_: Built-in-Plugin, System-View

**Hub View**:
Eine optionale Ansicht aus einem externen Cockpit-Paket, die den lokalen Cockpit-Hub voraussetzt und bei dessen Fehlen sauber ausgeblendet oder übersprungen wird.
_Avoid_: Cockpit-App, Backend-Plugin

### Gestaltung

**Style-Token**:
Ein benannter Gestaltungswert (Schriftstufe, Icon-Größe, Zeilenhöhe, Abstand, Radius) aus `style/tokens.js`, den jedes `hw-*`-Mod über seine identische Kopie `style.js` statt einer freien Pixelzahl verwendet.
_Avoid_: Design-Variable, Magic Number, Theme-Farbe
