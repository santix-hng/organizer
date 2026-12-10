"""Startet den Organizer im Home-Assistant-Add-on: liest die Add-on-Optionen und startet gunicorn."""
import json
import os
import sys

OPTIONS = os.environ.get("OPTIONS_PATH", "/data/options.json")
try:
    with open(OPTIONS, encoding="utf-8") as f:
        opts = json.load(f)
except OSError:
    opts = {}

password = (opts.get("password") or "").strip()
if len(password) < 8:
    print("FEHLER: Bitte unter „Konfiguration“ des Add-ons ein Passwort mit mindestens 8 Zeichen eintragen.", flush=True)
    sys.exit(1)

os.environ["APP_PASSWORD"] = password
os.environ["APP_USERNAME"] = (opts.get("username") or "").strip()
os.environ["APP_RESET_2FA"] = "1" if opts.get("reset_2fa") else "0"
os.environ["HA_SENSORS"] = "0" if opts.get("ha_sensors") is False else "1"
if opts.get("reset_2fa"):
    print("HINWEIS: reset_2fa ist eingeschaltet – die Zwei-Faktor-Anmeldung wird ausgeschaltet. Bitte die Option danach wieder ausschalten.", flush=True)
os.environ["COOKIE_SECURE"] = "1" if opts.get("cookie_secure") else "0"
os.environ["TZ"] = opts.get("timezone") or "Europe/Berlin"
os.environ.setdefault("DB_PATH", "/data/organizer.db")   # /data bleibt bei Updates erhalten und ist im HA-Backup

# Daten-Import: liegt im Share-Ordner „organizer-import“ eine organizer.db, wird sie einmalig übernommen
import glob
import shutil
import time

IMPORT = os.environ.get("IMPORT_DIR", "/share/organizer-import")
DATA = os.path.dirname(os.environ["DB_PATH"])
if os.path.isfile(os.path.join(IMPORT, "organizer.db")):
    os.makedirs(DATA, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    old = os.path.join(DATA, "organizer.db")
    if os.path.exists(old):
        shutil.copy2(old, old + ".vor-import-" + stamp)
    for f in glob.glob(os.path.join(DATA, "organizer.db-*")):
        if "vor-import" not in f:
            os.remove(f)
    for name in ("organizer.db", "organizer.db-wal", "organizer.db-shm"):
        src = os.path.join(IMPORT, name)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.join(DATA, name))
    up = os.path.join(IMPORT, "uploads")
    if os.path.isdir(up):
        shutil.copytree(up, os.path.join(DATA, "uploads"), dirs_exist_ok=True)
    os.rename(IMPORT, IMPORT + "-erledigt-" + stamp)
    print("Daten aus", IMPORT, "übernommen.", flush=True)

port = os.environ.get("PORT", "8000")
os.execvp("gunicorn", ["gunicorn", "-b", f"0.0.0.0:{port}", "-w", "1", "--threads", "4", "app:app"])
