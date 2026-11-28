# Notizen-Zentrale

Eine Web-App, die kurze Notizen und Einkaufszettel aus verschiedenen Apps einsammelt und an einer Stelle zusammenführt. Der Import ist einseitig: In den Quell-Apps wird nichts verändert.

## Starten

```bash
cd notes-hub
node server.mjs        # Node 18 oder neuer, keine Abhängigkeiten
```

Der Server gibt einen Link mit Zugangs-Token aus (`http://localhost:8787/#token=…`). Diesen Link einmal auf jedem Gerät öffnen, danach merkt sich der Browser das Token. Alle Geräte, die denselben Server nutzen, sehen denselben Stand.

| Variable | Bedeutung | Standard |
|---|---|---|
| `PORT` | Port des Servers | `8787` |
| `HUB_TOKEN` | Zugangs-Token | wird erzeugt und in `data/token.txt` abgelegt |
| `HUB_DATA` | Ordner für `notes.json` | `./data` |

Damit die App „von überall“ erreichbar ist, muss der Server auf einem dauerhaft laufenden Rechner mit HTTPS liegen (kleiner VPS, NAS, Raspberry Pi hinter einem Tunnel, Fly.io, Render). Er braucht einen beschreibbaren Ordner; reine Serverless-Plattformen ohne Dateisystem passen nicht ohne Umbau. Ohne Server läuft die App auch von jedem statischen Webspace, dann liegen die Notizen aber nur im jeweiligen Browser.

## Was importiert werden kann

| Quelle | Weg | Hinweis |
|---|---|---|
| Google Notizen (Keep) | `takeout.google.com` → nur „Notizen“ → ZIP hochladen | Listen, Erledigt-Status und Labels bleiben erhalten |
| Google Tasks | Takeout → nur „Tasks“ → ZIP oder JSON | eine Liste pro Aufgabenliste |
| Microsoft To Do | Anmeldung bei Microsoft in der App | nur offene Aufgaben; ungetestet, siehe unten |
| OneNote | Anmeldung bei Microsoft in der App | Seiten als Notizen, Aufgaben-Tags als Checkboxen; ungetestet, siehe unten |
| Evernote | Notizbuch als `.enex` exportieren | Checkboxen und Schlagwörter bleiben erhalten |
| Todoist | Projekt als CSV exportieren | eine Liste pro Datei |
| Simplenote | JSON-Export | |
| Notion, Obsidian, Bear, Joplin, Samsung Notes | als Markdown, Text oder HTML exportieren | `- [ ]`-Zeilen werden zu Checkboxen |
| Apple Notizen, Apple Erinnerungen | Text einfügen oder Kurzbefehl (unten) | Apple bietet keinen Export und keine Schnittstelle |

Nicht möglich: gesperrte Apple-Notizen (Ende-zu-Ende-verschlüsselt, für keine Automatisierung lesbar) und Apps ohne Export.

### Regeln beim Import

- Dieselbe Notiz aus derselben Quelle wird nicht doppelt angelegt. Hat sie sich in der Quelle geändert, wird sie aktualisiert, sonst bleibt der Stand der Zentrale (inklusive abgehakter Punkte).
- Gleicher Inhalt aus zwei Apps ergibt eine Notiz mit zwei Quellen-Etiketten.
- In der Zentrale gelöschte Notizen kommen beim nächsten Import nicht zurück.
- Text- und Markdown-Dateien haben keine feste Kennung. Wird so eine Notiz in der Quelle geändert und erneut importiert, entsteht eine zweite Notiz.

### Microsoft-Anmeldung einrichten (einmalig)

1. Im [Azure-Portal](https://portal.azure.com) unter „App-Registrierungen“ eine neue Registrierung anlegen, Kontotypen: „Konten in allen Organisationsverzeichnissen und persönliche Microsoft-Konten“.
2. Als Plattform „Single-Page-Anwendung“ wählen und die Umleitungs-URI eintragen, die der Import-Dialog anzeigt.
3. Die Anwendungs-ID (Client-ID) im Import-Dialog eintragen.

Die App fragt nur Leserechte an (`Tasks.Read`, `Notes.Read`). Die Anmeldung braucht HTTPS oder `localhost`. Dieser Weg ist nach der Microsoft-Dokumentation gebaut, aber nicht gegen ein echtes Konto getestet.

### Automatisch einliefern (Apple-Kurzbefehl, Make, Skripte)

Der Server nimmt Notizen per HTTP entgegen:

```bash
curl -X POST https://DEIN-SERVER/api/ingest \
  -H "Authorization: Bearer DEIN-TOKEN" -H "Content-Type: application/json" \
  -d '{"source":"apple","notes":[{"id":"abc","title":"Einkauf","text":"- [ ] Milch\n- [ ] Brot"}]}'
```

- `source`: `apple`, `reminders`, `keep`, `gtasks`, `onenote`, `todo`, `evernote`, `todoist`, `simplenote`, `notion`, `samsung`, `markdown`, `other`
- pro Notiz: `title`, `text`, optional `id` (verhindert Dubletten bei Wiederholung), `items` (`[{ "text": "Milch", "done": false }]`), `tags`, `updated`

Kurzbefehl für Apple Notizen: Aktion „Notizen suchen“ (z. B. Ordner „Einkauf“) → „Für jedes wiederholen“ → „Inhalt von URL abrufen“ mit Methode POST, Header `Authorization` und JSON-Feldern `source` = `apple` sowie `title`/`text` aus Name und Text der Notiz. Als Automation täglich ausführen. Für Erinnerungen funktioniert dasselbe mit „Erinnerungen suchen“.

## Bedienung

- **Abhaken** direkt auf der Karte oder im Editor.
- **Zuruf** (Mikrofon im Editor, Chrome und Safari): „Milch und Eier erledigt“, „Butter hinzufügen“, „Hake Brot ab“, „Käse löschen“.
- **Zusammenführen**: mehrere Karten ankreuzen, dann „Zusammenführen“. Gleiche Punkte werden vereinigt; ein Punkt gilt nur als erledigt, wenn er überall erledigt war.
- **Sicherung** unter Einstellungen: alle Notizen als JSON speichern und wieder einlesen.

## Sicherheit

Der Zugang ist durch ein einzelnes Token geschützt, die Notizen liegen unverschlüsselt in `data/notes.json` auf dem Server. Das reicht für Einkaufszettel und kurze Notizen, nicht für Passwörter oder Vertrauliches. Eine Ende-zu-Ende-Verschlüsselung ist nicht eingebaut.

## Tests

```bash
npm test
```
