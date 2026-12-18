# Arbeitsweise (für Claude)

Der Nutzer schreibt Deutsch, antworte auf Deutsch. Er ist kein Entwickler: Ergebnisse in Alltagssprache zusammenfassen,
keine Code-Details, keine Dateipfade im Fließtext.

## Die Liste
- Der Nutzer meldet, was ihm auffällt. Jeder Punkt kommt auf eine Liste und wird mit gezielten Rückfragen geschärft.
- **Erst umsetzen, wenn er es sagt** („umsetzen“, „erstelle das Update“ …). Vorher nichts am Code ändern.
- Nach dem Umsetzen den Punkt von der Liste streichen. Offene/zurückgestellte Punkte stehen unten in dieser Datei
  und werden hier gepflegt.

## Umsetzen
1. Änderung im Ordner `organizer/app/` machen.
2. Die Tests liegen **nicht** im Repository (der Nutzer will sie dort nicht). Für die Arbeit holen:
   `git checkout bb75847 -- tests && git reset -q tests && echo tests/ >> .git/info/exclude`.
   Dieser Stand ist älter als die App: Tests, die an absichtlich geänderter Bedienung scheitern, anpassen.
   Neuen Browser-Test `tests/tNN.js` für die Änderung schreiben (Vorlage: ein bestehender Test), bei Server/Bot-Änderungen
   einen Python-Test ergänzen. Screenshots nach `tests/shots/` und selbst ansehen. Tests nie mit ausliefern.
3. `tests/run_all.sh`: alles muss grün sein. Ältere Tests nur anpassen, wenn sich das Verhalten absichtlich geändert hat.
4. Version erhöhen:
   - `organizer/config.yaml` → `version:` (neue Funktion: 13.x.0, Fehlerbehebung: 13.x.y)
   - `organizer/app/sw.js` → Cache-Name `organizer-neu-NN` um eins erhöhen (sonst lädt die Web-App die alte Oberfläche)
5. `CHANGELOG.md` oben ergänzen (Version, Datum, Neu/Behoben). Bedienungsanleitung `organizer/app/README.md` ergänzen; bei neuen Tastenkürzeln auch `KEY_HELP` in `js/main.js`.
6. Commit mit verständlicher deutscher Nachricht, push nach `main`. Home Assistant bietet das Update dann selbst an.
   Zusätzlich `scripts/build.sh` laufen lassen und die Zips aus `dist/` mitschicken, falls der Nutzer sie braucht.
7. Kurze Zusammenfassung auf Deutsch: was neu ist, was nicht getestet werden konnte (z. B. echtes iPhone, Safari, Telegram).

## Technik in Kürze
- Flask + gunicorn (`-w 1 --threads 4`), SQLite, Session-Login (optional Benutzername, TOTP-2FA mit Wiederherstellungscodes).
  Schreibende Anfragen brauchen den Header `X-Requested-With: fetch`.
- Oberfläche ohne Build-Schritt: klassische Skripte in einem globalen Bereich, Reihenfolge in `index.html`
  (offline, util, icons, repeat, editor, table, calpick, data, today, calendar, tasks, notes, dialogs, main).
- Testuhr fest auf Mi, 18.11.2026, 8:07 (Europe/Berlin), siehe `tests/run.sh` und `tests/fixclock.js`.
  `fixclock.js` drückt in alten Tests automatisch „Bearbeiten“ in der Ansicht, wenn ein Test direkt das Bearbeiten-Fenster erwartet.
- Home-Assistant-Sensoren in `ha_sensors.py` (Supervisor-API bzw. `HA_URL`/`HA_TOKEN` in Docker).
- Persönliche Daten des Nutzers (Beispieltexte, Links, Orte) **nie** ins Repository übernehmen: das Repository ist öffentlich.
  Beispiele vor dem Einchecken neutralisieren. Keine Chatverläufe, Screenshots oder sonstigen Bilder einchecken,
  außer die Web-App braucht sie (App-Symbole in `organizer/app/icons/`).

## Offene Punkte
- **Zurückgestellt: Sensoren erweitern.** `sensor.organizer_aufgaben_offen` mit allen offenen Aufgaben (sortiert, Anzeigetext)
  und neu `sensor.organizer_termine_kommend`. Offen: Zeitraum (7/14/30 Tage), zählen ganztägige Termine und Feiertage mit,
  reichen 50 Einträge?
- **Später: weitere Verkehrs-Apps** (neben DB Navigator und RMVgo), sobald der Nutzer Beispieltexte schickt.
