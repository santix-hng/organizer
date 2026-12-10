# Organizer

Persönlicher Organizer mit Kalender, Aufgaben und Notizen: Flask, SQLite und eine schlanke Weboberfläche (ohne Build-Schritt),
als Web-App auf iPhone, Mac und PC nutzbar. Mit Telegram-Bot, Erinnerungen, ICS-Import/-Export, Zwei-Faktor-Anmeldung
und Sensoren für Home Assistant.

Die ausführliche Anleitung zur Bedienung steht in [organizer/app/README.md](organizer/app/README.md).

## Installation in Home Assistant
1. Einstellungen → Add-ons → Add-on-Store → oben rechts ⋮ → **Repositories**.
2. Diese Adresse eintragen: `https://github.com/santix-hng/organizer` → Hinzufügen.
3. Im Store erscheint **Organizer** → Installieren (der erste Bau dauert ein paar Minuten).
4. Unter **Konfiguration** ein Passwort (mindestens 8 Zeichen) eintragen, speichern, starten.
5. Aufrufen unter `http://<IP-von-Home-Assistant>:8080`.

Updates zeigt Home Assistant danach selbst an (Knopf **Aktualisieren**).

### Umzug vom lokalen Add-on
Das Add-on aus dem Repository ist für Home Assistant ein neues Add-on mit eigenem Speicher. So kommen die Daten mit:
1. Im alten Organizer: Einstellungen → Daten → **Alles herunterladen** (ZIP mit Datenbank und Anhängen).
2. Altes Add-on stoppen (Port 8080 wird frei), neues Add-on installieren, Passwort eintragen, starten.
3. Im neuen Organizer anmelden: Einstellungen → Daten → **Wiederherstellen** → die ZIP-Datei wählen.
   Kalender, Termine, Aufgaben, Notizen, Anhänge, Telegram-Kopplung und Zwei-Faktor-Anmeldung sind wieder da.
4. Wenn alles passt, das alte Add-on deinstallieren und den Ordner `addons/organizer` löschen.

## Docker (z. B. Synology)
`scripts/build.sh` baut `dist/organizer-neu.zip` mit Dockerfile und `docker-compose.yml`. Passwort in der
`docker-compose.yml` eintragen, dann `docker compose up -d --build`.

## Aufbau
| Ordner | Inhalt |
|---|---|
| `organizer/` | Home-Assistant-Add-on (`config.yaml`, `Dockerfile`, `run.py`) |
| `organizer/app/` | die App selbst: `app.py` (Server), `telegram_bot.py`, `backup.py`, `ha_sensors.py`, Oberfläche (`index.html`, `style.css`, `js/`) |
| `docker/` | Dockerfile und `docker-compose.yml` für den Betrieb ohne Home Assistant |
| `tests/` | Python-Tests (Server, Bot) und Browser-Tests (Playwright) |
| `scripts/build.sh` | baut beide Pakete nach `dist/` |
| `docs/` | Anleitung für die manuelle Installation als lokales Add-on |

Änderungen je Version: [CHANGELOG.md](CHANGELOG.md)

## Entwickeln
```bash
cd organizer/app && pip install -r requirements.txt
APP_PASSWORD=test python app.py          # http://127.0.0.1:5000
tests/run_all.sh                         # alle Tests (Browser-Tests brauchen Node mit Playwright/Chromium)
```
