# Changelog

Neue Einträge kommen oben dazu. Versionsnummer wie in `organizer/config.yaml`:
neue Funktionen erhöhen die mittlere Zahl (13.**12**.0), Fehlerbehebungen die letzte (13.12.**1**).

## 13.15.1 – 2026-12-24
### Behoben
- Start schlug fehl („Worker failed to boot“), sobald eine gelöschte Notiz mit Anhang länger als 30 Tage im Papierkorb lag.
  Der Fehler steckte im Aufräumen des Papierkorbs beim Start und bestand schon vor 13.15.0.

## 13.15.0 – 2026-12-24
### Sicherheit
- **Login-Sperre pro Absender:** Fremde können dich mit falschen Anmeldungen nicht mehr aussperren. Gesperrt wird nur, wer 10-mal falsch
  liegt (hinter Cloudflare zählt seine echte Adresse); eine Gesamtbremse greift erst bei über 100 Fehlversuchen in 10 Minuten.
- **Schutz-Kopfzeilen:** Content-Security-Policy (nur eigene Skripte), kein Einbetten in fremde Seiten, keine Adressen an fremde Seiten.
- **Sitzungs-Cookie** über https automatisch mit „Secure“; im Heimnetz über http geht die Anmeldung weiter.
- **Notfall-Codes** werden unter einer Sperre verbraucht (nur einmal gültig, auch bei gleichzeitigen Anfragen).
- **Importe:** Bilder aus Notizen-ZIPs werden wie beim Hochladen geprüft; Sicherungs-ZIPs haben eine Grenze nach dem Entpacken.
- Debug-Modus beim Direktstart nur noch mit `FLASK_DEBUG=1`; veraltete Zeitfunktion ersetzt.
### Entfernt
- **Datenimport über den Share-Ordner** (`/share/organizer-import`) und damit der Schreibzugriff des Add-ons auf den Share-Bereich.
  Daten übernimmst du über Einstellungen → Daten → Wiederherstellen.

## 13.14.0 – 2026-12-19
### Neu
- **Unterpunkte:** In Stichpunkt-, nummerierten und Checklisten rückt Tab einen Punkt ein, Umschalt+Tab wieder aus.
  In der Formatleiste erscheinen dazu „← Ausrücken“ und „Einrücken →“, solange die Schreibmarke in einer Liste steht
  (am Handy auch bei eingeklappter Leiste). Unterpunkte bleiben beim Wechsel zum Markdown-Editor erhalten.
### Geändert
- **Abhaken ohne Tastatur:** Ein Tipp auf ein Kästchen in einer Notiz hakt nur ab. Am Handy öffnet sich keine Tastatur mehr,
  die Schreibmarke springt nicht.

## 13.13.0 – 2026-12-18
### Neu
- **Ordner als Dropdown:** Die Ordner-Seitenleiste ist weg. Die Überschrift über der Notizliste ist jetzt ein Dropdown mit allen
  Ordnern (mit Anzahl), unten „Neuer Ordner …“ und „Ordner verwalten …“ (umbenennen, Unterordner, exportieren, löschen).
  Am Handy erscheint die Notizliste direkt, ohne eigene Ordner-Ebene.
- **Formatleiste einklappbar:** Knopf „Aa“ links in der Leiste. Am Handy startet sie eingeklappt, am PC ausgeklappt.
### Entfernt
- Notizen auf einen Ordner ziehen (verschieben geht über das Ordnerfeld in der Notiz).

## 13.12.1 – 2026-12-08
### Behoben
- Safari am Mac: Aufgaben ließen sich nicht ohne Uhrzeit speichern („Invalid Value“ am Zeitfeld).
  Der Organizer prüft die Felder jetzt selbst; ein leeres oder halb ausgefülltes Zeitfeld bedeutet „ohne Uhrzeit“.
### Neu
- ✕ neben der Uhrzeit einer Aufgabe entfernt sie mit einem Klick.
- Halb eingetipptes Datum (Aufgaben und Termine) und halbe Uhrzeit (Termine) werden gemeldet statt verworfen.

## 13.12.0 – 2026-12-06
### Neu
- **Strecken aus RMVgo:** geteilte Verbindung an den Bot schicken oder in die Schnelleingabe einfügen → Termin im
  Standardkalender, ab Losgehen bis Ankunft, mit Fußwegen, Linien, Haltestellen/Gleisen und Link zur Fahrplanauskunft.
  Englische und deutsche App-Sprache.
- **Erst ansehen, dann bearbeiten:** Ein Tipp auf Termin oder Aufgabe öffnet eine Ansicht (PC: kleines Fenster,
  Handy: Blatt von unten) mit Bearbeiten, Teilen, Notiz dazu und Löschen. Aufgaben und Unteraufgaben lassen sich dort
  abhaken. Am PC öffnet ein Doppelklick direkt das Bearbeiten, in der Ansicht auch die Taste E.

## Bis 13.11.0
Zusammenfassung der früheren Versionen (ohne einzelne Versionsnummern):
- Wiederholung „nach Erledigung“ für Aufgaben; Kartenlinks zum Ort (Apple Karten bzw. Google Maps).
- Sensoren für Home Assistant (nächster Termin, Termine heute, Aufgaben heute/überfällig/offen).
- Termine aus ICS-Dateien importieren (auch per Bot, mit Kalenderauswahl) und einzelne Termine als ICS teilen.
- Aufgaben im „Heute“-Dashboard auf andere Tage ziehen, auch per langem Tippen auf dem Handy.
- Anmeldung mit Benutzername und Zwei-Faktor-Code (Authenticator-App) samt Wiederherstellungscodes.
- Aufgaben nach Kalendern gruppiert, mit Farbstreifen; Aufgaben ausgeblendeter Kalender werden ausgeblendet.
- Checklisten in Notizen: Formatierung beim Wechsel zwischen Text- und Markdown-Editor repariert, ein Backspace genügt.
- Bahnreisen aus dem DB Navigator per Bot oder Schnelleingabe als Termin anlegen.
- Notizen: Ordner in einklappbarer Seitenleiste, Export einzelner Notizen als Markdown oder PDF, Übersicht der
  Anhänge mit einzelnem Löschen.
- Bot versteht auch kurze englische Befehle (z. B. „add“, „todo“).
