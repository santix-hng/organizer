# Organizer – Neuentwurf

Eine neu gedachte Oberfläche für denselben Organizer. Server und Datenbank sind unverändert:
Du kannst sie mit deinem bisherigen `data`-Ordner starten, alle Termine, Aufgaben und Notizen sind da.

## Lokal starten

```
pip install -r requirements.txt
APP_PASSWORD=test python app.py
```

Dann im Browser `http://localhost:8000` öffnen und mit `test` anmelden.
Lief vorher die alte Version unter derselben Adresse, einmal mit Cmd+Shift+R neu laden.
Wenn du deine echten Daten sehen willst: den Ordner `data` aus der alten Version in diesen Ordner kopieren (vorher eine Sicherungskopie machen).

## Der Aufbau

- **Heute** (Startseite): Termine und fällige Aufgaben von heute, die nächsten sieben Tage, angeheftete Notizen.
- **Kalender**: Woche (Zeitraster), Monat oder Jahr (zwölf kleine Monate, Klick auf einen Tag öffnet die Woche, auf den Monatsnamen den Monat) – immer nur eine Ansicht. Klick in eine freie Stelle legt einen Termin an,
  Termine lassen sich in der Woche ziehen und am unteren Rand verlängern. Bei Serienterminen fragt der Organizer,
  ob nur dieser Termin oder die ganze Serie gemeint ist. Aufgaben stehen oben beim Tag.
- **Aufgaben**: Liste (Überfällig, Heute, Diese Woche, Später, Ohne Datum) oder Wochenbrett zum Ziehen auf Tage.
  - In der Liste kannst du eine Aufgabe in eine andere Gruppe ziehen (zum Beispiel von „Später“ nach „Heute“), das Datum passt sich an.
    Während des Ziehens erscheinen auch leere Gruppen als Ziel. „Rückgängig“ im Hinweis stellt alles wieder her.
  - Oben rechts wählst du die Sortierung: automatisch (wichtig, Datum, Uhrzeit), **von Hand** (dann ordnest du per Ziehen innerhalb einer Gruppe um) oder A–Z.
  - Ein Klick auf eine Aufgabe (überall: Heute, Liste, Wochenbrett, Kalender) öffnet ein **Fenster** wie bei Terminen: erledigt, Titel, Stern,
    Fälligkeit, Wiederholung, Kalender, Tags, Notiz, Unteraufgaben, Beschreibung. Änderungen gelten mit „Speichern“ (oder Enter im Titel),
    „Abbrechen“ und Esc verwerfen sie. Nur das Abhaken einer Unteraufgabe wird sofort gespeichert.
  - Das **+** am Anfang der Eingabezeile öffnet das Fenster für eine neue Aufgabe; schon getippter Text wird zu Titel, Datum, Uhrzeit,
    Wiederholung und Tags. Beim Anlegen wechselt der Umschalter **Termin | Aufgabe** oben zwischen beiden Fenstern, die Eingaben bleiben
    erhalten (auch „+ Termin“ im Kalender hat ihn). Bestehende Einträge behalten ihre Art.
- **Notizen**: Ordner links, daneben die Liste, rechts die Notiz zum direkten Schreiben (Details unter „Notizen: Ordner“).
  - Die **Formatleiste** über dem Text hat Knöpfe für Überschriften, fett, kursiv, durchgestrichen, Code, Listen, Kästchenliste, Zitat, Link und Anhang.
    Der Knopf **Aa** ganz links klappt sie ein und aus. Am Handy startet sie eingeklappt, am PC ausgeklappt; die Wahl gilt, solange dieselbe Notiz offen ist.
    Steht die Schreibmarke in einer Tabelle, bleiben die Tabellenknöpfe auch bei eingeklappter Leiste sichtbar.
    Die Markdown-Kürzel (`# `, `- `, `[ ] `, `**fett**`) funktionieren weiterhin. In einer Kästchenliste legt Enter automatisch das nächste Kästchen an.
  - **Anhänge**: Büroklammer-Knopf, Bild oder Datei per Einfügen (Strg/Cmd+V) oder Hineinziehen. Bilder erscheinen im Text, andere Dateien als Link.
  - **Termin verknüpfen**: oben in der Notiz „Mit Termin verknüpfen“, danach springt ein Klick zum Termin. Umgekehrt legt „Notiz dazu“ im Termin eine Notiz an.

## Wiederholungen

Termine und Aufgaben haben denselben Wiederholungs-Editor: täglich, wöchentlich, monatlich oder jährlich, dazu
**alle N Wochen/Monate …**, bei wöchentlich **mehrere Wochentage** (Mo, Mi, Fr …) und ein Ende (bis Datum oder nach N Mal).
Wird ein wiederkehrender Termin im Kalender verschoben, wandern die Wochentage der Serie mit.

## Schnell anlegen

Die Eingabezeile (Heute, Aufgaben, Strg/Cmd + K) versteht normale Sätze. Darunter zeigt eine Vorschau, wie sie verstanden wurde.

| Eingabe | Ergebnis |
| --- | --- |
| `Müll rausbringen morgen 18:00 #haushalt !` | Aufgabe, morgen 18:00, Tag „haushalt“, wichtig |
| `Wäsche um 8 Uhr` | Aufgabe, heute 8:00 |
| `Bericht bis 15.12.` | Aufgabe mit Frist 15.12. |
| `Müll jeden Dienstag` | wöchentliche Aufgabe, ab dem nächsten Dienstag |
| `Sport montags und mittwochs` | Aufgabe, jeden Montag und Mittwoch |
| `Putzen alle 2 Wochen` / `jeden zweiten Freitag` | alle zwei Wochen |
| `Miete jeden Monat`, `Gießen täglich`, `Werktags Sport` | monatlich, täglich, Montag bis Freitag |
| `Zahnarzt Freitag 10–11` | **Termin** am Freitag von 10 bis 11 Uhr |
| `Teammeeting jeden Dienstag 9:30-10:15 bis 31.12.` | wöchentlicher Termin mit Ende |
| `Termin: Kaffee morgen` | ganztägiger Termin |
| `Zahnarzt Freitag 10 Uhr @ Praxis Müller` | Termin mit **Ort** (alles nach „ @“) |

Ein Zeitraum (`10–11`), ein vorangestelltes „Termin“ oder ein Ort mit Uhrzeit (`… 10 Uhr @ Praxis`) macht aus der Eingabe einen Termin,
sonst entsteht eine Aufgabe (ein Ort ohne Uhrzeit landet dann als „Ort: …“ in der Beschreibung).
Taucht ein Zeitraum im Titel auf, obwohl du eine Aufgabe willst, wählst du in der Palette „Als Aufgabe anlegen“.

**Kalender per Stichwort:** Beginnt die Eingabe mit dem Namen eines Kalenders oder einem seiner **Kürzel** (Groß-/Kleinschreibung egal),
landet der Eintrag dort: `Uni Vorlesung Elektrotechnik mittwochs 10–12 Uhr` wird ein wöchentlicher Termin im Kalender „Universität“
mit dem Titel „Vorlesung Elektrotechnik“. Die Vorschau zeigt den Kalender mit Farbpunkt, das **+** übernimmt ihn ins Fenster.
Kürzel legst du unter Einstellungen → Kalender fest („Kürzel und Standard“, mehrere mit Komma getrennt; jedes Kürzel darf nur zu
einem Kalender gehören). Mit „Kürzel im Titel behalten“ bleibt das Wort im Titel stehen. Ohne Treffer gilt der Standardkalender.

- **Strg/Cmd + K** öffnet die Befehlspalette: suchen (Termine, Aufgaben, Notizen) oder das Getippte als Aufgabe, Termin oder Notiz anlegen.
- Tasten: `?` zeigt alle Tastenkürzel (auch über „Tastenkürzel“ in der Seitenleiste). Die wichtigsten: `1`–`4` wechseln die Seite,
  `n` springt in die Eingabezeile bzw. legt eine Notiz an, `/` öffnet die Palette, `Esc` schließt Fenster.
  Im Kalender: `←`/`→` und **Umschalt + Mausrad** blättern (Woche, Monat, Jahr; das einfache Mausrad scrollt weiter durch die Stunden),
  `h` heute, `w`/`m`/`j` Woche, Monat, Jahr, `t` neuer Termin. Überall: `a` neue Aufgabe im Fenster. Bei den Aufgaben: `l`/`w` Liste oder Woche, `←`/`→` blättern die Woche.
- **Termine aufziehen:** In der Wochenansicht im leeren Bereich mit der Maus über einen Zeitraum ziehen (am Handy: lange drücken, dann ziehen);
  das Termin-Fenster öffnet sich mit dieser Zeit. Die Dauer eines Termins ändert der Griff am unteren Rand.
- **Nichts geht verloren:** Hast du im Termin- oder Aufgaben-Fenster etwas geändert, fragt Esc, „Abbrechen“ oder ein Klick daneben
  „Änderungen verwerfen?“.
- **Wochenbrett:** Das + neben einem Tag öffnet das Aufgaben-Fenster mit diesem Datum.
- **Termin-Fenster:** Die Kalenderauswahl zeigt die Farbe jedes Kalenders. Darunter stehen bis zu fünf **Erinnerungen** („+ Erinnerung“, ✕):
  Voreinstellungen oder „Eigene …“ (Zahl plus Minuten, Stunden, Tage oder Wochen vorher, höchstens 5 Wochen). Bei ganztägigen Terminen gibt es
  Erinnerungen mit Uhrzeit, z. B. „am Vortag um 18:00“ oder „am Tag selbst um 8:00“. Jede Erinnerung kommt einzeln per Telegram und im Browser.
- **Serientermine:** Beim Speichern einer Änderung, beim Löschen und beim Verschieben per Ziehen fragt die App „nur diesen Termin“,
  „diesen und alle folgenden“ oder „alle Termine der Serie“. Ohne Änderung kommt keine Frage. „Diesen und alle folgenden“ lässt die alte Serie
  am Vortag enden und beginnt ab dem Termin eine neue (bei „Anzahl“ mit den verbleibenden Terminen). Wurde die Wiederholung selbst geändert,
  entfällt „nur diesen Termin“.
- **Wochenansicht:** Die obere Zeile (ganztägige Termine zuerst, dann Aufgaben) zeigt je Tag höchstens fünf Einträge; „+n weitere“ klappt die
  Zeile für alle Tage auf, „Weniger“ wieder zu.
- Termine haben ein Feld **Ort**. Es steht im Wochenraster, auf „Heute“, in Telegram-Meldungen und im Kalender-Abo; „Karte“ öffnet ihn in Apple Karten.
- **Jahresansicht:** Unter jedem Tag zeigt ein Balken, aus welchen Kalendern dort Termine liegen (ein Farbabschnitt je Kalender, ab vier Kalendern zwei Balken).
  Aufgaben und Feiertage zählen nicht.

## Sonst

- Seitenleiste: Kalender ein-/ausblenden. Die **Einstellungen** sind nach Themen geordnet (am Handy zuerst die Themenliste):
  **Allgemein** (Farben, kompakte Zeilen, Bundesland der Feiertage, Browser-Erinnerungen, Tastenkürzel),
  **Kalender** (anlegen, umbenennen, Farbe, Kürzel, **Standardkalender**, löschen, Abo-Adresse, .ics-Import), **Telegram** und **Daten** (Sicherung, Notizen exportieren und importieren).
- **Standardkalender** (Einstellungen → Kalender, Auswahlpunkt): Dort landen alle neuen Einträge ohne Kalender-Stichwort –
  Schnelleingabe, +, „+ Termin“, Ziehen im Raster, Taste `a` und Telegram. Wird er gelöscht, übernimmt der erste verbleibende Kalender.
- **Kompakte Zeilen** (Seitenleiste unten): dichtere Listen, wenn viele Aufgaben anstehen. Die Wahl bleibt gespeichert.
- **Papierkorb**: Gelöschtes lässt sich 30 Tage lang wiederherstellen.
- Hell/Dunkel folgt dem System und lässt sich umschalten. Am Handy gibt es unten eine Tab-Leiste.
- Alle Symbole sind gezeichnet (SVG) und sehen auf jedem Gerät gleich aus.

## Bewusst weggelassen (gegenüber der alten Oberfläche)

Frei verschiebbare Fenster und gespeicherte Anordnungen, Jahresansicht, das Einklappen einzelner Notizen und die separate Großansicht.

## Für Entwickler

Der Server ist Flask mit SQLite, die Oberfläche reines JavaScript ohne Build-Schritt (`js/*.js` werden der Reihe nach geladen).
Neu ist nur die Spalte `position` bei den Aufgaben (für die Sortierung von Hand). Sie wird beim Start automatisch ergänzt,
ältere Datenbanken laufen ohne weiteres Zutun weiter.

## Anmeldung: Benutzername und Zwei-Faktor
- **Benutzername** (optional): `APP_USERNAME` (Docker) bzw. `username` in der Add-on-Konfiguration. Ist er leer, reicht das Passwort.
  Groß-/Kleinschreibung zählt nicht; bei Fehlern heißt es nur „Benutzername oder Passwort falsch“.
- **Zwei-Faktor** (TOTP, 6 Ziffern alle 30 s) unter Einstellungen → Konto: QR-Code mit einer Authenticator-App scannen
  (Passwörter-App auf iPhone/Mac, Google/Microsoft Authenticator, 1Password …), einmal den Code eingeben – fertig.
  Danach fragt jede neue Anmeldung nach Benutzername/Passwort zusätzlich den Code ab (eine Anmeldung hält 30 Tage je Gerät).
- **Notfall-Codes:** Beim Einschalten erscheinen 10 Einmal-Codes (nur dann sichtbar, gespeichert wird nur eine Prüfsumme).
  Neue Codes gibt es unter Einstellungen → Konto (mit App-Code).
- Beim Einschalten werden alle anderen Geräte abgemeldet; „Alle anderen Geräte abmelden“ geht jederzeit von Hand.
- Ausschalten in den Einstellungen mit App- oder Notfall-Code. **Notfall:** `reset_2fa` im Add-on (bzw. `APP_RESET_2FA=1`)
  einschalten und neu starten → Zwei-Faktor ist aus; danach die Option wieder ausschalten.
- Ein Code gilt nur einmal; Fehlversuche zählen zur Sperre (10 in 10 Minuten). Der Telegram-Bot ist nicht betroffen.

## Bahnreise aus der DB-App
In der DB-App die Reise **teilen** und den Text an den Telegram-Bot schicken, oder ihn kopieren und in die Schnelleingabe der App
(„Heute“, „Aufgaben“ oder ⌘K) einfügen. Daraus wird ein Termin im Standardkalender:
- Titel `🚆 Start → Ziel`, Datum, Abfahrt bis Ankunft (über Mitternacht endet er am nächsten Tag)
- Ort: Abfahrtsbahnhof mit Gleis
- Beschreibung: jeder Abschnitt mit Zug, Richtung, Zeiten und Gleis bzw. Steig, darunter der Link zur Buchung
Der Bot setzt wie bei anderen Terminen eine Erinnerung 10 Minuten vorher, die App wie bei der Schnelleingabe keine.
Erkannt werden die englische und die deutsche App-Sprache (From/To/Platform bzw. Von/Ab/Nach/An/Gleis/Steig).
In der App zeigt die Vorschau „🚆 Bahnreise“ mit Zeit und Umstiegen. Enter legt an, **+** öffnet erst das Terminfenster.
Fehlt das Datum, wird nichts angelegt.

## Strecke aus RMVgo
Genauso mit einer Verbindung aus der RMVgo-App: **teilen**, an den Bot schicken oder in die Schnelleingabe einfügen.
- Titel mit Verkehrsmittel, Haltestelle → Haltestelle, z. B. `🚌 Darmstadt Luisenplatz → Darmstadt Hauptbahnhof`
- Zeit ab Losgehen (inklusive Fußweg) bis zur Ankunft, über Mitternacht endet er am nächsten Tag
- Ort: Abfahrtshaltestelle (mit Kartenlink)
- Beschreibung: Fußwege, jeder Abschnitt mit Linie, Richtung, Zeiten und Haltestelle bzw. Gleis, darunter der Link zur Fahrplanauskunft
Der Bot bestätigt mit Zeit, Umstiegen und Fußwegen und bietet „Rückgängig“. Englische und deutsche App-Sprache werden erkannt.
Andere Verkehrs-Apps folgen, sobald Beispieltexte vorliegen.

## Erst ansehen, dann bearbeiten
Ein Tipp auf einen Termin oder eine Aufgabe öffnet zuerst eine **Ansicht** (am PC ein kleines Fenster, am Handy ein Blatt von unten):
Titel mit Kalender, Datum und Zeit, Wiederholung in Worten, Ort mit Route, die formatierte Beschreibung mit Links, Erinnerungen und die verknüpfte Notiz.
Bei Aufgaben lassen sich die Aufgabe und ihre Unteraufgaben direkt dort abhaken.
Unten: **Bearbeiten**, **Teilen** (nur Termine), **Notiz dazu**, **Löschen**. Schließen mit Esc, ✕ oder Tipp daneben.
Am PC öffnet ein **Doppelklick** direkt das Bearbeiten, in der Ansicht auch die Taste **E**.
Bei Serien zeigt die Ansicht den angetippten Tag; ob nur dieser oder alle geändert werden, fragt wie bisher das Speichern.

Eine Uhrzeit bei Aufgaben entfernt das **✕** neben dem Zeitfeld. Ein halb eingetipptes Zeitfeld gilt beim Speichern als „ohne Uhrzeit“; ein halbes Datum wird gemeldet statt verworfen.

## Notizen: Ordner
- Die Überschrift über der Notizliste ist ein **Dropdown** (z. B. „Notizen ▾“). Es zeigt „Alle Notizen“, „Ohne Ordner“ und die Ordner
  mit der Anzahl ihrer Notizen. Eine Wahl filtert die Liste, die Überschrift zeigt den gewählten Ordner. Das gilt am PC und am Handy gleich.
- **Unterordner** entstehen mit „/“ im Namen (`Uni/Elektrotechnik`). Sie stehen eingerückt und lassen sich mit dem Pfeil auf- und zuklappen.
  Ein Oberordner zeigt und zählt die Notizen seiner Unterordner mit.
- Unten im Dropdown: **Neuer Ordner …** (auch leer) und **Ordner verwalten …**. Im Fenster „Ordner verwalten“ bietet das Menü **⋯** am Ordner:
  Neue Notiz hier, Unterordner anlegen, Umbenennen oder verschieben (mit „/“ in einen anderen Ordner), Exportieren (ZIP) und Löschen.
  Beim Löschen kommen die Notizen nach „Ohne Ordner“.
- Eine Notiz verschiebst du über das **Ordnerfeld** in der Notiz (mit Vorschlägen).

## Notizen exportieren
Der Knopf mit dem Pfeil nach unten in der Leiste über der Notiz exportiert sie:
- **Markdown:** eine .md-Datei mit Titel, Tags und Ordner im Kopf, wieder importierbar. Hat die Notiz Anhänge, kommt eine ZIP mit der .md und dem Ordner `Anhänge`.
- **PDF:** öffnet den Druckdialog mit Titel und Inhalt (ohne Bedienelemente). Am PC „Als PDF speichern“, am iPhone Teilen → Drucken → Teilen als PDF.
Ein ganzer Ordner geht über **Ordner verwalten → ⋯ → Exportieren (ZIP)**, samt Unterordnern (als Verzeichnisse) und Anhängen.

## Anhänge aufräumen
Einstellungen → Daten → „Anhänge“ listet alle Dateien mit Größe und Notiz, oben die Summe. Nicht mehr verwendete stehen zuerst.
**✕** löscht sofort und nimmt den Verweis aus der Notiz. Dateien, auf die keine Notiz mehr verweist (auch keine im Papierkorb), löscht der Server
nach 7 Tagen automatisch, jeweils nach der täglichen Sicherung. Wird der Verweis vorher zurückgeholt (Rückgängig), bleibt die Datei.

## Home Assistant: Sensoren
Im Add-on meldet der Organizer seine Daten automatisch an Home Assistant (Option `ha_sensors`, standardmäßig an;
in Docker mit `HA_URL` + `HA_TOKEN`). Aktualisiert wird jede Minute und sofort nach Änderungen:

| Sensor | Zustand | Wichtige Attribute |
| --- | --- | --- |
| `sensor.organizer_naechster_termin` | Titel | `beginn`, `ende`, `ort`, `kalender`, `ganztaegig` |
| `sensor.organizer_naechster_termin_beginn` | Zeitstempel (HA zeigt „in 2 Stunden“) | `titel` |
| `sensor.organizer_termine_heute` | Anzahl | `termine` (Liste), `ansage` (Satz zum Vorlesen) |
| `sensor.organizer_aufgaben_heute` | Anzahl | `aufgaben`, `text` |
| `sensor.organizer_aufgaben_ueberfaellig` | Anzahl | `aufgaben`, `text` |
| `sensor.organizer_aufgaben_offen` | Anzahl | `aufgaben`, `text` |

Termine nur aus sichtbaren Kalendern (wie im Bot). Status unter Einstellungen → Allgemein → Home Assistant.
Beispiel-Automation: morgens `{{ state_attr('sensor.organizer_termine_heute', 'ansage') }}` per TTS vorlesen.
**iPhone-Widget:** in der Home-Assistant-App ein Widget „Details“/„Entitäten“ mit diesen Sensoren auf den Homescreen legen.

## Wiederholung ab Erledigung (Aufgaben)
Im Aufgabenfenster bei „Wiederholen“: „zählen ab Fälligkeit | Erledigung“. Mit „Erledigung“ kommt die Aufgabe das nächste Mal
im gewählten Abstand **nach dem Tag des Abhakens** (z. B. „Filter wechseln, 3 Monate nach Erledigung“). Feste Wochentage
entfallen dabei. Schnelleingabe und Bot verstehen „… alle 3 Monate nach Erledigung“.

## Ort → Karte
Orte von Terminen sind antippbar: auf „Heute“, im Terminfenster (Knopf „Route“) und in den Nachrichten des Bots.
Es öffnet sich die Route vom aktuellen Standort – auf iPhone/Mac in Apple Karten, sonst in Google Maps.

## Aufgaben verschieben durch Ziehen
- **„Heute“ am PC:** eine Aufgabe (Heute, Überfällig, Die nächsten 7 Tage) auf eine Tagesüberschrift oder den Block „Heute“ ziehen.
  Beim Ziehen erscheinen auch die leeren Tage der nächsten Woche („Hierher ziehen“). Die Uhrzeit bleibt, danach „Rückgängig“.
- **Am Handy:** lange drücken, bis die Aufgabe sich anhebt (kurze Vibration), dann ziehen – auf „Heute“, im Wochenbrett und in der
  Liste der Aufgaben (auch in Gruppen wie „Ohne Datum“). Am Rand scrollt die Seite bzw. das Wochenbrett mit.
  Kurz tippen öffnet die Aufgabe, normales Wischen scrollt.

## Kalendereinladungen (.ics) und Termine teilen
- **Übernehmen:** .ics-Datei aufs Organizer-Fenster ziehen, im Kalender oben auf ⤒ („.ics-Datei öffnen“) tippen oder die Datei an den
  Telegram-Bot schicken (in Mail lange auf den Anhang drücken → Teilen → Telegram). Ein einzelner Termin öffnet das ausgefüllte
  Terminfenster, mehrere zeigen eine Vorschau mit Kalenderauswahl. Der Bot fragt mit Knöpfen nach dem Kalender (Standard zuerst).
  Termine, die es schon gibt (gleiche UID), werden nicht doppelt angelegt.
- **Teilen:** im Terminfenster das Teilen-Symbol. Am iPhone/Mac öffnet sich das Teilen-Menü mit der .ics-Datei und einem kurzen Text
  („Zahnarzt · Do, 3.12., 10:00–11:00 · Praxis Müller“); am PC wird die Datei geladen und der Text kopiert. Die Datei enthält Titel,
  Zeit (mit Zeitzone), Ort, Beschreibung und Wiederholung – keine Erinnerungen, keinen Kalendernamen. Bei Serien: „Nur diesen Termin“
  oder „Die ganze Serie“.

## Aufgaben nach Kalendern
Aufgaben desselben Kalenders stehen überall beieinander: in der Liste innerhalb jeder Gruppe (Überfällig, Heute, …), im Wochenbrett
innerhalb jedes Tages und auf „Heute“. Zuerst kommt der Standardkalender, dann die anderen in der Reihenfolge der Einstellungen;
innerhalb eines Blocks gilt die gewählte Sortierung. Ein Farbstreifen links zeigt den Kalender, eine feine Linie trennt die Blöcke.
Ist ein Kalender links abgehakt, sind auch seine Aufgaben ausgeblendet (inklusive Zähler); Bot und Erinnerungen laufen weiter.

## Checklisten
Enter macht einen neuen Punkt mit Kästchen, Enter auf einem leeren Punkt beendet die Liste. Backspace direkt hinter dem Kästchen
entfernt einen leeren Punkt bzw. hängt den Text an den vorigen Punkt an; beim ersten Punkt wird daraus eine normale Zeile.

**Abhaken und Unterpunkte:** Ein Tipp auf ein Kästchen hakt nur ab, die Schreibmarke bleibt, wo sie war; am Handy öffnet sich dabei keine Tastatur.
Ein Tipp auf den Text des Punkts öffnet die Eingabe. In allen Listen (Stichpunkte, nummeriert, Kästchen) rückt **Tab** einen Punkt als Unterpunkt ein,
**Umschalt+Tab** wieder aus. Steht die Schreibmarke in einer Liste, zeigt die Formatleiste die Knöpfe **← Ausrücken** und **Einrücken →**,
am Handy auch bei eingeklappter Leiste.

## Notizen: Liste einklappen und Links
Am PC blendet der Knopf links in der Leiste über der Notiz die Notizliste aus und ein; der Zustand bleibt gespeichert.
Adressen mit `https://` oder `www.` werden beim Tippen (nach Leerzeichen oder Enter) und beim Einfügen zu Links. Ein einfacher Klick setzt die
Schreibmarke, **⌘ + Klick** (Mac) bzw. **Strg + Klick** öffnet den Link; auf iPhone und iPad erscheint beim Tippen auf einen Link „Öffnen“.
Gespeichert werden solche Links als bloße Adresse. In den Beschreibungen von Terminen und Aufgaben bleiben Links Text; darunter stehen sie anklickbar.

## Tabellen in Notizen
Der Knopf mit dem Gittersymbol in der Formatleiste fügt eine Tabelle ein (Größe bis 8 × 8 wählbar, die erste Zeile ist die Kopfzeile).
In der Tabelle springt **Tab** zur nächsten Zelle (in der letzten Zelle entsteht eine neue Zeile), **Umschalt+Tab** zurück, **Enter** eine Zeile nach unten.
Solange die Schreibmarke in der Tabelle steht, erscheint in der Formatleiste eine Reihe zum Einfügen und Löschen von Zeilen und Spalten sowie zum Löschen der Tabelle (Strg+Z macht das rückgängig).
Kopierte Tabellen aus Excel, Numbers, Google Tabellen oder Webseiten werden beim Einfügen zu einer Tabelle, ebenso Text mit Tabulatoren. In eine Zelle eingefügt wird nur Text.
Gespeichert wird als Markdown-Tabelle, daher gehen Suche, Export und Bot weiter. Grenzen: In Zellen gibt es keine Absätze, Listen oder Überschriften, und verbundene Zellen kennt das Format nicht.
Auf dem Handy scrollen breite Tabellen seitlich.

## Sicherung
Der Server legt jeden Tag automatisch eine Sicherung der Datenbank an (Ordner `backups` neben der Datenbank, beim Home-Assistant-Add-on also
im Add-on-Speicher und damit auch in den HA-Backups). Die letzten 14 bleiben (`BACKUP_KEEP`).
Unter Einstellungen → Daten → Sicherung: „Jetzt sichern“, jede Sicherung herunterladen oder wiederherstellen, „Alles herunterladen (ZIP)“ mit allen Anhängen und
„Aus Datei wiederherstellen“ (.db oder diese ZIP). Vor jedem Wiederherstellen wird der aktuelle Stand gesichert.

## Notizen exportieren und importieren
Einstellungen → Daten → „Notizen exportieren und importieren“. Der Export ist eine ZIP-Datei mit einer Markdown-Datei je Notiz; Titel, Tags, Ordner und
„angeheftet“ stehen im Kopf (`--- title: … ---`), Anhänge liegen im Ordner `Anhänge` und sind relativ verlinkt.
Importieren lassen sich Markdown- und Textdateien (einzeln, mehrere oder als ZIP, z. B. aus Obsidian oder dem eigenen Export). Ohne Kopf wird die erste
Überschrift oder der Dateiname zum Titel, die Verzeichnisse in der ZIP zum Ordner (auch verschachtelt als Unterordner). Bilder und Dateien, auf die eine Notiz relativ verweist, werden zu Anhängen.
Apple Notizen kann selbst nicht als Markdown exportieren; dafür braucht es ein Zusatzprogramm.

## Offline-Betrieb
Alle Daten (Termine, Aufgaben, Notizen, Kalender) werden zusätzlich auf dem Gerät gespeichert. Ist der Server nicht erreichbar
(kein WLAN, VPN aus), zeigt oben ein Hinweis „Offline“, und die App läuft mit der letzten Kopie weiter:
- **Möglich:** Aufgaben anlegen, ändern, abhaken, löschen; Notizen schreiben, anlegen, löschen; einfache Termine anlegen,
  ändern, löschen; Kalender ein- und ausblenden.
- **Nur mit Verbindung:** Anhänge, Papierkorb, Suche, Import/Export, Ordner anlegen/umbenennen/löschen, Sicherungen, Kalender anlegen oder löschen und Änderungen
  an Serienterminen. Die App sagt dann „… geht nur mit Verbindung“ und ändert nichts.
- Offene Änderungen stehen in einer Warteschlange (der Hinweis nennt die Zahl, sie übersteht auch ein Neuladen) und werden
  gesendet, sobald der Server wieder da ist. Ein Tipp auf den Hinweis versucht es sofort.
- Termine sind offline nur für den zuletzt geladenen Zeitraum vorhanden (etwa Vormonat bis nächster Monat).
- Wiederkehrende Aufgaben rücken erst nach dem Senden zum nächsten Termin.
- Beim Abmelden wird die Kopie vom Gerät gelöscht.

## Am Handy
- **Woche:** Die Spalten bleiben lesbar breit, die Woche wird seitlich gewischt (heute steht vorn), die Stundenleiste bleibt stehen.
  Einen Termin verschiebst du, indem du ihn kurz gedrückt hältst und dann ziehst; normales Wischen scrollt.
- **Monat:** Termine erscheinen als farbige Punkte (ausgefüllt = Termin, Ring = Aufgabe); ein Tipp auf den Tag öffnet die Woche.
- Größere Tippflächen für Kästchen, Knöpfe und Filter; der Notiztitel bricht um.

## Telegram: Erinnerungen aufs Handy und Aufgaben per Chat
Der Server fragt Telegram selbst ab (ausgehende Verbindung); es muss nichts aus dem Internet erreichbar sein.
**Einrichten (einmalig, ca. 3 Minuten):**
1. In Telegram **@BotFather** öffnen, `/newbot` senden, Namen vergeben. Er antwortet mit einem **Token**.
2. Im Organizer: Einstellungen → *Telegram* → Token einfügen → **Verbinden**.
3. **Koppeln** klicken. Es erscheint ein Code wie `/start 3F9A1C`. Diesen Befehl schickst du in Telegram an deinen Bot
   (oder du tippst auf „In Telegram öffnen“). Die Seite erkennt die Kopplung von selbst. Danach reagiert der Bot nur noch auf deinen Chat.

**Was du bekommst** (alles einzeln abschaltbar):
- **Termin-Erinnerungen** zu der Zeit, die im Termin unter „Erinnerung“ steht (zum Beginn, 10 Min., 30 Min., 1 Std., 1 Tag vorher).
- **Aufgaben mit Uhrzeit** melden sich, wenn sie fällig werden, mit einem Knopf „✓ Erledigt“.
- **Tagesübersicht** jeden Morgen (Standard 07:30) mit Terminen, Aufgaben und Überfälligem. Ist nichts los, kommt nichts.

**Im Chat schreiben:**
- `Milch kaufen morgen #einkauf !` legt eine Aufgabe an, `Zahnarzt Freitag 10–11` einen Termin (mit Erinnerung 10 Minuten vorher),
  `Zahnarzt Freitag 10 Uhr @ Praxis Müller` einen Termin mit Ort,
  `Müll rausbringen jeden Dienstag 18:00` eine Wiederholung. Es gelten dieselben Regeln wie in der Schnelleingabe der App.
  Ein Kalendername oder Kürzel am Anfang wählt den Kalender (`Uni Vorlesung mittwochs 10–12`), die Bestätigung nennt ihn (🗂).
  Jede Bestätigung hat einen Knopf „↩︎ Rückgängig“.
- `/heute`, `/morgen`, `/woche`, `/aufgaben`, `/hilfe`.
- **Englisch und kurz:** Jeder Befehl geht auch englisch oder mit einem Buchstaben; beim Tippen von „/“ zeigt Telegram das Menü mit den englischen.

  | Deutsch | Englisch | Kurz |
  | --- | --- | --- |
  | /heute | /today | /h |
  | /morgen | /tomorrow | /m |
  | /woche | /week | /w |
  | /aufgaben | /todo, /tasks | /a |
  | /erledigt | /done | /d |
  | /verschiebe | /move | /v |
  | /loesche | /delete | /x |
  | /notiz | /note | /n |
  | /ergaenze | /add | /p |
  | /einkauf | /shop, /shopping | /e |
  | /hilfe | /help | – |
- **Aufgaben abhaken:** `/erledigt` zeigt die offenen Aufgaben als Knöpfe, ein Tipp hakt ab. `/erledigt Milch` (oder `erledigt Milch`)
  hakt die Aufgabe mit „Milch“ im Titel ab; gibt es mehrere Treffer, fragt der Bot nach. Auch an jeder Fälligkeits-Meldung hängt ein Knopf „✓ Erledigt“.
  Wiederholende Aufgaben rücken zum nächsten Termin, andere haben einen Knopf „↩︎ Wieder öffnen“.
- **Verschieben per Knopf:** Unter jeder Erinnerung stehen „+10 Min.“ und „+1 Std.“, bei Aufgaben zusätzlich „Morgen“. Bei einer Aufgabe
  wandert die Fälligkeit, bei einem Termin kommt nur die Erinnerung später noch einmal.
- **Verschieben und Löschen per Befehl:** `/verschiebe Zahnarzt freitag 11:00`, `/verschiebe Milch morgen`. Der Titel wird gesucht, bei mehreren Treffern fragt der Bot
  nach. Termine behalten Dauer und Erinnerung; wiederholende Termine bitte in der App ändern. `/loesche Milch` fragt vor dem Löschen nach, gelöscht wird in den Papierkorb.
- **Notizen:** `/notiz Idee: Lofoten im Sommer #reise` (oder `notiz …`). Bei mehreren Zeilen ist die erste der Titel.
- **Einkaufsliste:** `/einkauf Milch, Brot` (oder `einkauf: …`) trägt die Dinge in die Notiz „Einkaufsliste“ ein (Checkliste, Doppeltes wird übersprungen).
  `/einkauf` allein zeigt die Liste mit Knöpfen zum Abhaken und zum Entfernen der erledigten.
- **Abendliche Rückschau** (in den Einstellungen einschalten, Standard 20:00): offene Aufgaben von heute und Überfälliges, je mit „✓“ und „→ Morgen“,
  dazu die Termine von morgen (auch ganztägige, ohne Feiertage). Ist nichts offen und morgen nichts los, kommt keine Rückschau.
- **Zwischenstand** (Einstellung unter der Tagesübersicht): Die Tagesübersicht wiederholt sich als kurzer Zwischenstand alle 1, 2, 3, 4 oder 6 Stunden,
  bis die Ruhezeit beginnt (ohne Ruhezeit bis 22 Uhr). Er zeigt die Termine, die heute noch kommen, und die offenen Aufgaben mit „✓“ und „→ Morgen“.
  Ist nichts mehr offen, kommt keiner; in der Stunde um die abendliche Rückschau entfällt er.
- **Notiz ergänzen:** `/ergaenze Urlaub Lofoten im Sommer` hängt „Lofoten im Sommer“ an die Notiz „Urlaub“. Ein genau passender Titel geht vor, sonst der
  längste Wortanfang, der in einem Titel vorkommt; bei mehreren Zeilen ist die erste der Titel. Bei mehreren Treffern fragt der Bot nach, ohne Treffer bietet er
  eine neue Notiz an. In Checklisten (z. B. Packliste) wird der Text ein neuer Eintrag `- [ ] …`. Mit „↩︎ Rückgängig“ lässt sich das zurücknehmen.
- **Ruhezeit** (in den Einstellungen, z. B. 22:00–07:00): keine Einzelmeldungen und keine Rückschau. Die Tagesübersicht kommt trotzdem; Termine am frühen
  Morgen stehen darin. Was in der Ruhezeit fällig wurde und danach noch im Nachhol-Fenster liegt, kommt nach ihrem Ende.
- Erinnerungen zeigen bis zu drei Zeilen der Beschreibung. Ein eigenes Feld „Ort“ gibt es in der App nicht; schreib den Ort in die Beschreibung, dann steht er in der Meldung.

**Gut zu wissen:** Telegram sieht die Texte der Nachrichten (Titel von Terminen und Aufgaben). Der Token liegt in der Datenbank und
damit auch in Sicherungen; wer ihn hat, kann den Bot steuern. Wird der Token in @BotFather neu erzeugt (`/revoke`), trägst du ihn neu ein.
Verpasste Erinnerungen (Server war aus) werden bis 10 Minuten nach Terminbeginn nachgeholt, fällige Aufgaben bis 1 Stunde danach.

## Sicherheit
- **Anmeldung:** Nach 10 falschen Versuchen in 10 Minuten wird nur der Absender gesperrt, nicht der Zugang für alle. Hinter Cloudflare
  oder einem Reverse Proxy im eigenen Netz zählt die echte Adresse, die der Proxy mitliefert; von außen lässt sie sich nicht fälschen.
  Bei sehr vielen Fehlversuchen von wechselnden Adressen (über 100 in 10 Minuten) bremst eine Gesamtsperre.
- **Cookie:** Über https wird das Sitzungs-Cookie automatisch nur verschlüsselt gesendet; im Heimnetz über http klappt die Anmeldung weiter.
- **Browser-Schutz:** Die Seiten dürfen nicht in fremde Seiten eingebettet werden, laden nur eigene Skripte (Content-Security-Policy)
  und geben ihre Adresse (z. B. die Kalender-Abo-Adresse mit Schlüssel) nicht an fremde Seiten weiter.
- **Notfall-Codes** der Zwei-Faktor-Anmeldung gelten genau einmal, auch bei gleichzeitigen Anfragen.
- **Importe:** Bilder aus importierten Notizen-ZIPs müssen echte Bilder sein; Sicherungs-ZIPs werden auch nach dem Entpacken auf ihre Größe geprüft.
