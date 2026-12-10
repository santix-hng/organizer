# Organizer (neue Oberfläche, Version 12) als Home-Assistant-Add-on

**Läuft schon eine ältere Version?** Dann reicht ein Update:
1. Vorher ein Backup in Home Assistant anlegen (Einstellungen → System → Backups). Die Datenbank wird beim Start automatisch ergänzt, bleibt aber dieselbe Datei.
2. Über Samba den Ordner `organizer` im Ordner `addons` durch den Ordner aus dieser ZIP ersetzen.
3. Im Add-on **Neu bauen** klicken und starten.
4. Im Browser einmal hart neu laden (Cmd+Shift+R), damit nicht noch die alte Oberfläche aus dem Zwischenspeicher kommt.

Eine Neuinstallation läuft wie unten beschrieben.

---

1. In Home Assistant: Einstellungen → Add-ons → Add-on-Store → oben rechts ⋮ → „Erweiterte Einstellungen“ aktivieren (im Profil).
   Installiere dort das Add-on **Samba share** (oder **Advanced SSH & Web Terminal**) und starte es.
2. Vom Mac aus im Finder: Gehe zu → Mit Server verbinden → `smb://<IP-von-Home-Assistant>`. Der Ordner **addons** erscheint.
3. Kopiere den Ordner **organizer** (aus dieser ZIP) in den Ordner **addons**. Es muss `addons/organizer/config.yaml` entstehen. Der Ordner enthält nur 5 Dateien (die App steckt in `app.tar.gz`, nicht entpacken).
4. Einstellungen → Add-ons → Add-on-Store → ⋮ → „Nach Updates suchen“ (oder Seite neu laden). Ganz unten erscheint „Lokale Add-ons“ → **Organizer**.
5. Installieren (der erste Bau dauert ein paar Minuten), dann unter **Konfiguration** ein Passwort eintragen, speichern, **Starten**.
6. Aufrufen: `http://<IP-von-Home-Assistant>:8080`

Update später: Ordner `organizer` im Ordner `addons` ersetzen (die Daten bleiben erhalten), dann im Add-on „Neu bauen“ klicken.
Die Daten liegen im Add-on-Speicher und sind in den Home-Assistant-Backups enthalten.

## Telegram-Benachrichtigungen einrichten
Nach dem Update in der Oberfläche: Einstellungen → Telegram.
1. In Telegram **@BotFather** öffnen, `/newbot` senden, Token kopieren.
2. Token einfügen und **Verbinden**, dann **Koppeln** und den angezeigten Befehl (`/start CODE`) an den Bot schicken.
3. Mit **Testnachricht senden** prüfen. Der Home Assistant braucht nur Internet nach außen.

## Daten von der Synology übernehmen
1. Auf der Synology den Container `organizer` stoppen (Container Manager → Stopp).
2. Aus deinem Ordner `data` diese Dateien kopieren: `organizer.db` und den Ordner `uploads` (falls vorhanden). Eventuelle Dateien `organizer.db-wal` und `organizer.db-shm` auch.
3. Über Samba im Ordner **share** einen Ordner **organizer-import** anlegen und die Dateien dort hineinlegen.
4. Das Add-on (neu) starten. Beim Start wird alles übernommen, der Ordner heißt danach `organizer-import-erledigt-…`. Im Log steht „Daten aus … übernommen“.
5. Eine vorhandene Datenbank im Add-on wird vorher als `organizer.db.vor-import-…` gesichert.
