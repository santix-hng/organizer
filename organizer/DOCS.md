# Organizer

1. Unter **Konfiguration** ein Passwort (mindestens 8 Zeichen) eintragen und speichern.
2. Add-on starten. Die Oberfläche ist unter `http://<IP-von-Home-Assistant>:8080` erreichbar.
3. Der Port lässt sich unter **Netzwerk** ändern.

Daten (Datenbank, Anhänge, Schlüssel) liegen im Add-on-Speicher und sind in den Home-Assistant-Backups enthalten.
Zusätzlich legt der Organizer jeden Tag selbst eine Sicherung der Datenbank an (die letzten 14 bleiben). Herunterladen und
Wiederherstellen unter Einstellungen → Daten.

`username` (optional): Ist er gesetzt, fragt die Anmeldung Benutzername und Passwort ab (Groß-/Kleinschreibung egal).

**Zwei-Faktor-Anmeldung** richtest du in der Oberfläche unter Einstellungen → Konto ein (Authenticator-App, z. B. die
Passwörter-App von iPhone/Mac). Notfall: `reset_2fa` einschalten, Add-on neu starten – die Zwei-Faktor-Anmeldung ist aus.
Danach `reset_2fa` wieder ausschalten und neu starten.

`ha_sensors` (an): Der Organizer stellt Sensoren in Home Assistant bereit – `sensor.organizer_naechster_termin`,
`sensor.organizer_naechster_termin_beginn`, `sensor.organizer_termine_heute` (mit Attribut `ansage` zum Vorlesen),
`sensor.organizer_aufgaben_heute`, `sensor.organizer_aufgaben_ueberfaellig`, `sensor.organizer_aufgaben_offen`.
Sie lassen sich in Dashboards, Automationen und als Widget der HA-App auf dem iPhone verwenden.

`cookie_secure` ist normalerweise nicht nötig: Kommst du über https (z. B. deine Domain über Cloudflare oder einen Reverse Proxy),
sendet der Organizer das Sitzungs-Cookie dort automatisch nur verschlüsselt. Einschalten erzwingt das auch für http – dann klappt
die Anmeldung über `http://<IP>:8080` nicht mehr.

**Sicherheit:** Nach 10 falschen Anmeldungen in 10 Minuten wird nur der Absender gesperrt (hinter Cloudflare zählt seine echte
Adresse), nicht du. Daten übernimmst du aus einem anderen Organizer über Einstellungen → Daten → Wiederherstellen.

## Telegram (Erinnerungen)
Einrichtung in der Oberfläche unter Einstellungen → Telegram. Das Add-on braucht dafür nur eine
ausgehende Internetverbindung, keine Portfreigabe. Details stehen in der README der App.
