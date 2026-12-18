"""Organizer-Daten als Sensoren in Home Assistant.

Im Add-on spricht der Organizer Home Assistant über die Supervisor-API an (SUPERVISOR_TOKEN, keine Einrichtung nötig).
Außerhalb (Docker) geht es mit HA_URL + HA_TOKEN (langlebiges Zugangstoken aus dem HA-Profil).
Die Sensoren werden jede Minute und sofort nach Änderungen aktualisiert und alle 5 Minuten neu gesendet,
damit sie nach einem Neustart von Home Assistant schnell wieder da sind.

  sensor.organizer_naechster_termin         Titel des nächsten Termins (Attribute: Beginn, Ende, Ort, Kalender …)
  sensor.organizer_naechster_termin_beginn  Beginn als Zeitstempel (HA zeigt „in 2 Stunden“)
  sensor.organizer_termine_heute            Anzahl; Attribute: Liste und „ansage“ (Text zum Vorlesen)
  sensor.organizer_aufgaben_heute           heute fällige, offene Aufgaben
  sensor.organizer_aufgaben_ueberfaellig    überfällige Aufgaben
  sensor.organizer_aufgaben_offen           alle offenen Aufgaben
"""
import json
import os
import sqlite3
import threading
import time as _time
import urllib.error
import urllib.request
from datetime import datetime, timedelta

A = None          # app-Modul
TB = None         # telegram_bot (Tagesübersicht wird dort schon berechnet)
_wake = threading.Event()
_state = {"started": False, "last": {}, "last_full": 0.0, "ok": None, "error": "", "pushed_at": "", "lock": None}
RESEND = 300      # Sekunden: alles erneut senden (falls HA neu gestartet wurde)
MAX_LIST = 20


def target():
    """→ (API-Adresse, Token) oder None, wenn keine Verbindung zu Home Assistant eingerichtet ist."""
    if os.environ.get("HA_SENSORS", "1") == "0":
        return None
    url, tok = os.environ.get("HA_URL", "").strip(), os.environ.get("HA_TOKEN", "").strip()
    if url and tok:
        return url.rstrip("/") + "/api", tok
    tok = os.environ.get("SUPERVISOR_TOKEN", "").strip()
    if tok:
        return "http://supervisor/core/api", tok
    return None


def _con():
    con = sqlite3.connect(A.DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    return con


def _iso(day, hm, tz):
    h, m = (int(x) for x in (hm or "00:00").split(":"))
    return datetime(day.year, day.month, day.day, h, m, tzinfo=tz).isoformat()


def _say_time(hm):
    h, m = (int(x) for x in hm.split(":"))
    return f"{h} Uhr" + (f" {m}" if m else "")


def compute(con, now=None):
    """Alle Sensoren als {entity_id: {"state", "attributes"}}."""
    now = now or A.local_now()
    tz = A.get_tz(A.APP_TZ_NAME)
    today = now.date()
    cals = {r["id"]: r["name"] for r in con.execute("SELECT id, name FROM calendars")}
    # Termine (nur sichtbare Kalender, wie in der Tagesübersicht des Bots)
    upcoming = TB.events_between(con, today, today + timedelta(days=90))
    now_hm = now.strftime("%H:%M")
    todays = [e for e in upcoming if e["date"] <= today.isoformat() <= (e.get("end_date") or e["date"])]
    nxt = next((e for e in upcoming if (e["date"] > today.isoformat()) or (e["date"] == today.isoformat() and e["time"] and e["time"] > now_hm)), None)

    def ev_attr(e):
        d = datetime.fromisoformat(e["date"]).date()
        ed = datetime.fromisoformat(e.get("end_date") or e["date"]).date()
        allday = not e["time"]
        return {
            "titel": e["title"], "datum": e["date"], "zeit": e["time"] or "", "ende_zeit": e.get("end_time") or "",
            "ganztaegig": allday, "ort": e.get("location") or "", "kalender": cals.get(e["calendar_id"], ""),
            "beginn": _iso(d, e["time"], tz) if not allday else d.isoformat(),
            "ende": (_iso(ed, e.get("end_time") or e["time"], tz) if not allday else ed.isoformat()),
        }

    out = {}
    if nxt:
        a = ev_attr(nxt)
        out["sensor.organizer_naechster_termin"] = {"state": nxt["title"][:250], "attributes": {
            **a, "friendly_name": "Nächster Termin", "icon": "mdi:calendar-clock"}}
        start = a["beginn"] if not a["ganztaegig"] else _iso(datetime.fromisoformat(a["datum"]).date(), "00:00", tz)
        out["sensor.organizer_naechster_termin_beginn"] = {"state": start, "attributes": {
            "device_class": "timestamp", "friendly_name": "Nächster Termin – Beginn", "icon": "mdi:clock-start", "titel": nxt["title"]}}
    else:
        out["sensor.organizer_naechster_termin"] = {"state": "keiner", "attributes": {"friendly_name": "Nächster Termin", "icon": "mdi:calendar-clock"}}
        out["sensor.organizer_naechster_termin_beginn"] = {"state": "unknown", "attributes": {
            "device_class": "timestamp", "friendly_name": "Nächster Termin – Beginn", "icon": "mdi:clock-start"}}

    tl = [ev_attr(e) for e in todays]
    if tl:
        parts = [(f"um {_say_time(x['zeit'])} " if x["zeit"] and x["datum"] == today.isoformat() else "ganztägig ") + x["titel"] for x in tl]
        say = f"Heute {'steht ein Termin' if len(tl) == 1 else f'stehen {len(tl)} Termine'} an: " + ", ".join(parts[:-1]) + \
            (" und " if len(parts) > 1 else "") + parts[-1] + "."
    else:
        say = "Heute stehen keine Termine an."
    # Aufgaben (alle offenen, wie im Bot)
    tasks = TB.open_tasks(con)
    due_today = [t for t in tasks if t["due_date"] == today.isoformat()]
    late = [t for t in tasks if t["due_date"] and t["due_date"] < today.isoformat()]
    if due_today:
        say += f" Dazu {'eine Aufgabe' if len(due_today) == 1 else f'{len(due_today)} Aufgaben'}: " + ", ".join(t["title"] for t in due_today[:5]) + "."
    if late:
        say += f" {'Eine Aufgabe ist' if len(late) == 1 else f'{len(late)} Aufgaben sind'} überfällig."
    out["sensor.organizer_termine_heute"] = {"state": len(tl), "attributes": {
        "friendly_name": "Termine heute", "icon": "mdi:calendar-today", "termine": tl[:MAX_LIST], "ansage": say}}

    def task_attr(t):
        return {"titel": t["title"], "faellig": t["due_date"], "zeit": t["due_time"], "wichtig": bool(t["priority"]),
                "kalender": cals.get(t["calendar_id"], "")}
    for key, name, icon, rows in (("aufgaben_heute", "Aufgaben heute", "mdi:checkbox-marked-circle-outline", due_today),
                                  ("aufgaben_ueberfaellig", "Aufgaben überfällig", "mdi:alert-circle-outline", late),
                                  ("aufgaben_offen", "Aufgaben offen", "mdi:format-list-checks", tasks)):
        out[f"sensor.organizer_{key}"] = {"state": len(rows), "attributes": {
            "friendly_name": name, "icon": icon, "aufgaben": [task_attr(t) for t in rows[:MAX_LIST]],
            "text": ", ".join(t["title"] for t in rows[:MAX_LIST])}}
    return out


def _post(api, tok, entity, payload):
    req = urllib.request.Request(f"{api}/states/{entity}", data=json.dumps(payload).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        r.read()


def push(force=False, now=None):
    """Sensoren berechnen und geänderte (bzw. alle, wenn fällig) an Home Assistant senden. → Anzahl gesendet"""
    t = target()
    if not t:
        _state.update(ok=None, error="")
        return 0
    api, tok = t
    con = _con()
    try:
        states = compute(con, now)
    finally:
        con.close()
    full = force or _time.time() - _state["last_full"] > RESEND
    sent = 0
    try:
        for entity, payload in states.items():
            body = json.dumps(payload, sort_keys=True, ensure_ascii=False)
            if not full and _state["last"].get(entity) == body:
                continue
            _post(api, tok, entity, payload)
            _state["last"][entity] = body
            sent += 1
        if full:
            _state["last_full"] = _time.time()
        _state.update(ok=True, error="", pushed_at=A.local_now().isoformat(timespec="seconds"))
    except (urllib.error.URLError, OSError, ValueError) as e:
        msg = str(getattr(e, "reason", "") or e)
        if isinstance(e, urllib.error.HTTPError):
            msg = f"HTTP {e.code}" + (" – Token ungültig oder ohne Rechte" if e.code in (401, 403) else "")
        _state.update(ok=False, error=msg[:200])
        _state["last_full"] = 0                 # beim nächsten Mal alles neu senden
    return sent


def poke():
    """Nach einer Änderung: bald neu senden (der Thread wartet sonst bis zu einer Minute)."""
    _wake.set()


def _loop():
    _time.sleep(5)
    while True:
        try:
            push()
        except Exception as e:                  # darf den Organizer nie stören
            _state.update(ok=False, error=str(e)[:200])
        _wake.wait(60)
        if _wake.is_set():
            _time.sleep(2)                      # mehrere Änderungen kurz hintereinander zusammenfassen
            _wake.clear()


def status():
    return {"enabled": bool(target()), "ok": _state["ok"], "error": _state["error"], "pushed_at": _state["pushed_at"],
            "entities": sorted(_state["last"].keys()) or [
                "sensor.organizer_naechster_termin", "sensor.organizer_naechster_termin_beginn", "sensor.organizer_termine_heute",
                "sensor.organizer_aufgaben_heute", "sensor.organizer_aufgaben_ueberfaellig", "sensor.organizer_aufgaben_offen"],
            "addon": bool(os.environ.get("SUPERVISOR_TOKEN"))}


def init(app_module, tg_module, threads=True):
    global A, TB
    A, TB = app_module, tg_module

    @A.app.after_request
    def _changed(resp):
        from flask import request
        if request.method in ("POST", "PUT", "DELETE", "PATCH") and request.path.startswith("/api/") and resp.status_code < 400:
            poke()
        return resp

    @A.app.get("/api/ha/status")
    def _ha_status():
        from flask import jsonify
        return jsonify(status())

    @A.app.post("/api/ha/push")
    def _ha_push():
        from flask import jsonify
        n = push(force=True)
        return jsonify(**status(), sent=n)

    if not threads or _state["started"] or not target():
        return
    import fcntl
    try:
        lock = open(os.path.join(os.path.dirname(A.DB_PATH), "ha_sensors.lock"), "w")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        _state["lock"] = lock
    except OSError:
        return
    _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="ha-sensors").start()
