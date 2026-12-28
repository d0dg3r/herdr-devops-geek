---
status: accepted
---

# Ein einziger Panel Switcher in der Tab-Zeile

Das Menü der Side-Panel-Werkzeuge existierte dreimal: Shipped `sheet-tabs` zeichnete oben *Files* und *Changes*, `hw-status` zeigte bei geschlossenem Panel alle fünf Werkzeuge, `hw-panel-bar` bei offenem Panel nochmals als eigene Kopfzeile. Jetzt gibt es nur noch `hw-panel-bar` als festen Block rechts neben den Tabs (`topbar` = `tabs` + `panel-bar`). Die Icons behalten ihren Platz, ob das Side Panel offen ist oder nicht; ein Klick auf das aktive Icon schließt es.

Die Knöpfe von `sheet-tabs` sind fest verdrahtet und erscheinen genau dann, wenn `files` bzw. `changes` in `shared("workspace.panels")` stehen. Die beiden Stack-Knoten heißen deshalb `hw-files` und `hw-changes`.

## Considered Options

- **Nur die Toggles der Status Bar entfernen:** Kleinster Eingriff, *Files* und *Changes* bleiben bei offenem Panel aber doppelt.
- **`files`/`changes` aus `workspace.panels` streichen, Knoten nicht umbenennen:** Blendet die Knöpfe aus, aber `sheet-tabs` verwirft dann beim Space-Wechsel genau diese Panels.
- **`sheet-tabs` klonen:** Volle Kontrolle, aber dauerhafter Wartungsaufwand (siehe ADR-0002).
- **Knoten umbenennen und `hw-panel-bar` in die Tab-Zeile setzen (gewählt):** Shipped-Mod bleibt unverändert, das offene Panel wird weiterhin pro Space gemerkt.

## Consequences

- `hw-panel-bar` nimmt `files` und `changes` aus `workspace.panels` heraus und trägt die eigenen IDs ein; beim Schließen stellt es die Shipped-Namen für andere Layouts (`main`) wieder her.
- Tastenbefehle bleiben stabil: `hw-panel-bar.toggle:files` meint den Knoten `hw-files`. Weil der Switcher immer läuft, wirken sie auch bei geschlossenem Panel.
- Die Node-ID-Aussagen zu `files`/`changes` in ADR-0002 und ADR-0003 sind damit überholt; `sidebar`, `sheet-left-margin`, `panel` und `panel-body` bleiben unverändert.
- Zeichnet `sheet-tabs` Fensterknöpfe (`window().buttons`), stehen sie links vom Panel Switcher.
