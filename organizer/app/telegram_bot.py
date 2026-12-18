"""Telegram-Anbindung: Erinnerungen aufs Handy schicken und per Chat Aufgaben/Termine anlegen.

Der Server ruft nur ausgehend die Telegram-Schnittstelle auf (Long Polling), es muss nichts aus dem Internet
erreichbar sein. Ablauf:
  1. In Telegram mit @BotFather einen Bot anlegen und den Token in den Einstellungen eintragen.
  2. „Koppeln“ zeigt einen Code; `/start CODE` an den Bot binden genau diesen Chat an den Organizer.
  3. Ein Planer-Thread schickt Termin-Erinnerungen, fällige Aufgaben und die Tagesübersicht.
  4. Nachrichten an den Bot („Zahnarzt Freitag 10–11“, „Müll jeden Dienstag“) legen Aufgaben/Termine an.
Nachrichten von anderen Chats werden ignoriert.
"""
import fcntl
import html
import json
import os
import re
import secrets
import sqlite3
import threading
import time as _time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta

from flask import Blueprint, jsonify, request

API = os.environ.get("TELEGRAM_API_BASE", "https://api.telegram.org").rstrip("/")
TICK = float(os.environ.get("TG_TICK", "20"))            # Sekunden zwischen zwei Prüfungen
POLL = int(os.environ.get("TG_POLL", "25"))              # Sekunden Long Polling
DEFAULT_PREFS = {"events": True, "tasks": True, "digest": True, "digest_time": "07:30",
                 "evening": False, "evening_time": "20:00", "quiet": False, "quiet_from": "22:00", "quiet_to": "07:00",
                 "interim": False, "interim_every": 2}
INTERIM_STEPS = (1, 2, 3, 4, 6)
INTERIM_END = "22:00"            # ohne Ruhezeit endet der Zwischenstand um diese Uhrzeit
BOOL_PREFS = ("events", "tasks", "digest", "evening", "quiet", "interim")
TIME_PREFS = ("digest_time", "evening_time", "quiet_from", "quiet_to")
TIME_RX = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
SHOP_TITLE = "Einkaufsliste"
WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
WDL = ["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag"]
WDN = "|".join(WDL)

A = None                      # das App-Modul (wird von start() gesetzt)
bp = Blueprint("telegram", __name__)
_state = {"error": "", "started": False, "lock": None}


# ---------------------------------------------------------------- Datenbank

def _con():
    con = sqlite3.connect(A.DB_PATH, timeout=15)
    con.row_factory = sqlite3.Row
    return con


def _get(con, key, default=None):
    r = con.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r[0] if r else default


def _set(con, key, value):
    con.execute("INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, value))
    con.commit()


def _del(con, *keys):
    for k in keys:
        con.execute("DELETE FROM settings WHERE key=?", (k,))
    con.commit()


def _prefs(con):
    try:
        p = json.loads(_get(con, "tg_prefs", "{}") or "{}")
    except ValueError:
        p = {}
    out = dict(DEFAULT_PREFS)
    for k in BOOL_PREFS:
        if k in p:
            out[k] = bool(p[k])
    for k in TIME_PREFS:
        if TIME_RX.match(str(p.get(k, ""))):
            out[k] = p[k]
    if p.get("interim_every") in INTERIM_STEPS:
        out["interim_every"] = p["interim_every"]
    return out


def in_quiet(prefs, now):
    """Liegt `now` in der Ruhezeit? (kann über Mitternacht gehen)"""
    if not prefs["quiet"]:
        return False
    cur, a, b = now.strftime("%H:%M"), prefs["quiet_from"], prefs["quiet_to"]
    if a == b:
        return False
    return a <= cur < b if a < b else (cur >= a or cur < b)


def _claim(con, key):
    """True, wenn diese Meldung noch nicht verschickt wurde (merkt sie sich gleichzeitig)."""
    cur = con.execute("INSERT OR IGNORE INTO tg_notified (key, at) VALUES (?, ?)", (key, A.now()))
    con.commit()
    return cur.rowcount == 1


def _unclaim(con, key):
    con.execute("DELETE FROM tg_notified WHERE key=?", (key,))
    con.commit()


# ---------------------------------------------------------------- Telegram-Schnittstelle

class TgError(Exception):
    def __init__(self, msg, network=False, code=0):
        super().__init__(msg)
        self.network, self.code = network, code


def tg(token, method, params=None, timeout=15):
    req = urllib.request.Request(f"{API}/bot{token}/{method}", json.dumps(params or {}).encode(),
                                 {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        try:
            data = json.load(e)
        except ValueError:
            data = {}
        raise TgError(data.get("description") or f"Fehler {e.code}", code=e.code)
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise TgError("Keine Verbindung zu Telegram", network=True) from e
    if not data.get("ok"):
        raise TgError(data.get("description") or "Telegram-Fehler", code=data.get("error_code", 0))
    return data["result"]


def send(con, text, buttons=None, chat=None):
    token, chat = _get(con, "tg_token"), chat or _get(con, "tg_chat")
    if not token or not chat:
        raise TgError("Telegram ist nicht eingerichtet")
    p = {"chat_id": chat, "text": text[:4000], "parse_mode": "HTML", "disable_web_page_preview": True}
    if buttons:
        p["reply_markup"] = {"inline_keyboard": [[{"text": t, "callback_data": d} for t, d in row] for row in buttons]}
    return tg(token, "sendMessage", p)


def esc(s):
    return html.escape(str(s), quote=False)


# ---------------------------------------------------------------- Texte

def day_label(d, today=None):
    today = today or A.local_now().date()
    rel = {0: "Heute", 1: "Morgen", -1: "Gestern"}.get((d - today).days)
    s = f"{WD[d.weekday()]}, {d.day}.{d.month}."
    return f"{rel}, {s}" if rel else s


def events_between(con, d0, d1):
    """Termine (Vorkommen) von d0 bis d1 in sichtbaren Kalendern, nach Zeit sortiert."""
    rows = con.execute(
        "SELECT * FROM events WHERE deleted_at='' AND date <= ? AND (recur <> '' OR COALESCE(NULLIF(end_date,''), date) >= ?) "
        "AND calendar_id IN (SELECT id FROM calendars WHERE visible=1)", (d1.isoformat(), d0.isoformat())).fetchall()
    out = []
    for r in rows:
        out.extend(A.expand(r, d0, d1))
    out.sort(key=lambda o: (o["date"], o["time"] or "", o["title"]))
    return out


def ev_line(e, with_date=False):
    t = e["time"] and (e["time"] + (f"–{e['end_time']}" if e["end_time"] else "")) or "ganztägig"
    pre = f"{WD[date.fromisoformat(e['date']).weekday()]} " if with_date else ""
    return f"• {pre}{t} {esc(e['title'])}" + (" ↻" if e.get("recurring") else "") + \
        (f' · 📍 <a href="{esc(map_url(e["location"]))}">{esc(e["location"])}</a>' if e.get("location") else "")


def open_tasks(con, upto=None):
    q = "SELECT * FROM tasks WHERE deleted_at='' AND done=0"
    rows = con.execute(q + " ORDER BY priority DESC, due_date='' , due_date, due_time, id").fetchall()
    return [r for r in rows if upto is None or (r["due_date"] and r["due_date"] <= upto.isoformat())]


def task_line(r, with_date=False):
    star = "⭐ " if r["priority"] else ""
    when = ""
    if with_date and r["due_date"]:
        d = date.fromisoformat(r["due_date"])
        when = f" ({WD[d.weekday()]} {d.day}.{d.month}.{' ' + r['due_time'] if r['due_time'] else ''})"
    elif r["due_time"]:
        when = f" ({r['due_time']})"
    return f"• {star}{esc(r['title'])}{when}"


def agenda(con, d0, d1, heading):
    evs = events_between(con, d0, d1)
    today = A.local_now().date()
    tasks = [r for r in open_tasks(con) if r["due_date"] and d0.isoformat() <= r["due_date"] <= d1.isoformat()]
    late = [r for r in open_tasks(con) if r["due_date"] and r["due_date"] < today.isoformat() and d0 <= today <= d1]
    multi = d0 != d1
    parts = [f"<b>{heading}</b>"]
    if evs:
        parts.append("\n📅 <b>Termine</b>\n" + "\n".join(ev_line(e, multi) for e in evs))
    if tasks:
        parts.append("\n✅ <b>Aufgaben</b>\n" + "\n".join(task_line(r, multi) for r in tasks))
    if late:
        parts.append("\n⚠️ <b>Überfällig</b>\n" + "\n".join(task_line(r, True) for r in late))
    if len(parts) == 1:
        return None
    return "\n".join(parts)


def digest_text(con, now):
    return agenda(con, now.date(), now.date(), f"☀️ Guten Morgen! {day_label(now.date(), now.date())}")


# ---------------------------------------------------------------- Planer

def tick(now=None):
    """Prüft, ob etwas zu melden ist. Jede Meldung wird nur einmal verschickt."""
    con = _con()
    try:
        token, chat = _get(con, "tg_token"), _get(con, "tg_chat")
        if not token or not chat:
            return 0
        prefs, now, sent = _prefs(con), now or A.local_now(), 0
        todo = []                                                   # (key, text, buttons)
        quiet = in_quiet(prefs, now)                                # Ruhezeit: keine Einzelmeldungen, Tagesübersicht ausgenommen
        if prefs["events"] and not quiet:
            rows = con.execute(
                "SELECT * FROM events WHERE deleted_at='' AND reminders NOT IN ('', '[]') "
                "AND calendar_id IN (SELECT id FROM calendars WHERE visible=1)").fetchall()
            d0, d1 = now.date() - timedelta(days=1), now.date() + timedelta(days=15)
            for r in rows:
                for o in A.expand(r, d0, d1 + timedelta(days=36)):
                    allday = not o["time"]
                    start = datetime.fromisoformat(f"{o['date']}T{o['time'] or '00:00'}")
                    for rem in o["reminders"]:
                        fire = start - timedelta(minutes=rem)
                        # Fenster: ab dem Erinnerungszeitpunkt höchstens eine Stunde nachholen, bei Zeitterminen bis 10 Min. nach Beginn
                        last = fire + timedelta(minutes=60) if allday else min(fire + timedelta(minutes=60), start + timedelta(minutes=10))
                        if not (fire <= now <= max(last, fire + timedelta(minutes=10))):
                            continue
                        if allday:
                            when = f"{day_label(start.date(), now.date())} · ganztägig"
                        else:
                            mins = round((start - now).total_seconds() / 60)
                            rel = "beginnt jetzt" if mins <= 1 else f"in {mins} Min." if mins < 90 else f"um {o['time']} Uhr"
                            when = f"{day_label(start.date(), now.date())} · {o['time']}" + (f"–{o['end_time']}" if o["end_time"] else "") + f" · {rel}"
                        t = f"⏰ <b>{esc(o['title'])}</b>\n{when}" + loc_text(o.get("location")) + desc_text(o["description"])
                        todo.append((f"ev:{o['id']}:{o['date']}:{o['time']}:{rem}", t,
                                     [[("+10 Min.", f"sn:ev:{o['id']}:{o['date']}:10"), ("+1 Std.", f"sn:ev:{o['id']}:{o['date']}:60")]]))
            for sz in con.execute("SELECT * FROM tg_snooze").fetchall():
                until = datetime.fromisoformat(sz["until"])
                if until > now:
                    continue
                eid, _, day = sz["key"].partition(":")
                ev = con.execute("SELECT * FROM events WHERE id=? AND deleted_at=''", (eid,)).fetchone()
                con.execute("DELETE FROM tg_snooze WHERE key=?", (sz["key"],))
                con.commit()
                if ev and now - until < timedelta(hours=3):
                    t = f"⏰ <b>{esc(ev['title'])}</b>\n{day_label(date.fromisoformat(day), now.date())}" + \
                        (f" · {ev['time']}" if ev["time"] else "") + loc_text(ev["location"]) + desc_text(ev["description"])
                    todo.append((f"sz:{sz['key']}:{sz['until']}", t,
                                 [[("+10 Min.", f"sn:ev:{eid}:{day}:10"), ("+1 Std.", f"sn:ev:{eid}:{day}:60")]]))
        if prefs["tasks"] and not quiet:
            for r in con.execute("SELECT * FROM tasks WHERE deleted_at='' AND done=0 AND due_date<>'' AND due_time<>''").fetchall():
                due = datetime.fromisoformat(f"{r['due_date']}T{r['due_time']}")
                if due <= now <= due + timedelta(minutes=60):
                    todo.append((f"tk:{r['id']}:{r['due_date']}:{r['due_time']}",
                                 f"✅ <b>{esc(r['title'])}</b>\nJetzt fällig ({r['due_time']} Uhr)" + desc_text(r["description"]),
                                 [[("✓ Erledigt", f"done:{r['id']}")],
                                  [("+10 Min.", f"sn:tk:{r['id']}:10"), ("+1 Std.", f"sn:tk:{r['id']}:60"), ("Morgen", f"sn:tk:{r['id']}:d")]]))
        if prefs["digest"]:
            h, m = map(int, prefs["digest_time"].split(":"))
            at = datetime.combine(now.date(), datetime.min.time()).replace(hour=h, minute=m)
            if at <= now <= at + timedelta(hours=3):
                key = f"dg:{now.date()}"
                if _claim(con, key):
                    text = digest_text(con, now)
                    if text:
                        try:
                            send(con, text)
                            sent += 1
                        except TgError as e:
                            _fail(con, e)
                            _unclaim(con, key)
        if prefs["interim"] and not quiet:
            slot = interim_slot(prefs, now)
            if slot:
                key = f"im:{slot.isoformat(timespec='minutes')}"
                if _claim(con, key):
                    text, buttons = interim_content(con, now)
                    if text:
                        try:
                            send(con, text, buttons)
                            sent += 1
                        except TgError as e:
                            _fail(con, e)
                            _unclaim(con, key)
        if prefs["evening"] and not quiet:
            h, m = map(int, prefs["evening_time"].split(":"))
            at = datetime.combine(now.date(), datetime.min.time()).replace(hour=h, minute=m)
            key = f"rv:{now.date()}"
            if at <= now <= at + timedelta(hours=3) and _claim(con, key):
                text, buttons = review_content(con, now.date())
                if text:
                    try:
                        send(con, text, buttons)
                        sent += 1
                    except TgError as e:
                        _fail(con, e)
                        _unclaim(con, key)
        for key, text, buttons in todo:
            if not _claim(con, key):
                continue
            try:
                send(con, text, buttons)
                sent += 1
            except TgError as e:
                _fail(con, e)
                _unclaim(con, key)                                  # beim nächsten Durchlauf noch einmal versuchen
        if sent:
            _state["error"] = ""
        return sent
    finally:
        con.close()


def desc_text(d):
    """Die ersten Zeilen der Beschreibung für eine Meldung (leer, wenn es keine gibt)."""
    lines = [x.strip() for x in str(d or "").strip().splitlines() if x.strip()][:3]
    return ("\n" + esc("\n".join(lines)[:300])) if lines else ""


def map_url(loc):
    """Route zum Ort (Apple Karten; auf anderen Geräten öffnet sich die Karte im Browser)."""
    return "https://maps.apple.com/?daddr=" + urllib.parse.quote(loc)


def loc_text(loc):
    return f'\n📍 <a href="{esc(map_url(loc))}">{esc(loc)}</a>' if loc else ""


def _task_block(rows, prefix):
    """Liste offener Aufgaben mit Knöpfen ✓ und → Morgen (höchstens 8)."""
    shown = rows[:8]
    text = "\n".join(task_line(r, True) for r in shown) + (f"\n… und {len(rows) - 8} weitere" if len(rows) > 8 else "")
    buttons = [[("✓ " + r["title"][:22], f"{prefix}:done:{r['id']}"), ("→ Morgen", f"{prefix}:tm:{r['id']}")] for r in shown]
    return text, buttons


def review_content(con, today):
    """Abendliche Rückschau: was heute noch offen ist (fällig heute oder überfällig) und die Termine von morgen."""
    rows = open_tasks(con, today)
    tomorrow = today + timedelta(days=1)
    evs = events_between(con, tomorrow, tomorrow)
    if not rows and not evs:
        return None, None
    parts, buttons = ["🌙 <b>Rückschau</b>"], None
    if rows:
        block, buttons = _task_block(rows, "rv")
        parts.append("Das ist noch offen:\n" + block)
    else:
        parts.append("Für heute ist nichts mehr offen. 🎉")
    if evs:
        parts.append(f"\n📅 <b>Morgen, {WD[tomorrow.weekday()]} {tomorrow.day}.{tomorrow.month}.</b>\n" + "\n".join(ev_line(e) for e in evs))
    return "\n".join(parts), buttons


def interim_slot(prefs, now):
    """Zeitpunkt des fälligen Zwischenstands oder None.
    Erster Termin ist die Uhrzeit der Tagesübersicht, danach alle `interim_every` Stunden bis zur Ruhezeit (sonst bis 22:00).
    Nachholen nur innerhalb von 30 Minuten; in der Nähe der abendlichen Rückschau (±60 Min.) entfällt er."""
    h, m = map(int, prefs["digest_time"].split(":"))
    start = datetime.combine(now.date(), datetime.min.time()).replace(hour=h, minute=m)
    end_s = prefs["quiet_from"] if prefs["quiet"] else INTERIM_END
    eh, em = map(int, end_s.split(":"))
    end = datetime.combine(now.date(), datetime.min.time()).replace(hour=eh, minute=em)
    if end <= start:
        end = datetime.combine(now.date() + timedelta(days=1), datetime.min.time())
    step = timedelta(hours=prefs["interim_every"])
    k = int((now - start) / step) if now >= start else 0
    if k < 1:
        return None
    slot = start + k * step
    if not (slot <= now < slot + timedelta(minutes=30)) or slot >= end or in_quiet(prefs, slot):
        return None
    if prefs["evening"]:
        eh, em = map(int, prefs["evening_time"].split(":"))
        ev_at = datetime.combine(now.date(), datetime.min.time()).replace(hour=eh, minute=em)
        if abs(slot - ev_at) < timedelta(minutes=60):
            return None
    return slot


def interim_content(con, now):
    """Zwischenstand: Termine, die heute noch kommen, und offene Aufgaben (heute fällig oder überfällig)."""
    today, cur = now.date(), now.strftime("%H:%M")
    evs = [e for e in events_between(con, today, today) if e["time"] and e["date"] == today.isoformat() and e["time"] >= cur]
    rows = open_tasks(con, today)
    if not evs and not rows:
        return None, None
    parts, buttons = [f"🕑 <b>Zwischenstand</b> · {cur} Uhr"], None
    if evs:
        parts.append("\n📅 <b>Heute noch</b>\n" + "\n".join(ev_line(e) for e in evs))
    if rows:
        block, buttons = _task_block(rows, "im")
        parts.append("\n✅ <b>Offen</b>\n" + block)
    return "\n".join(parts), buttons


def _fail(con, e):
    _state["error"] = str(e)
    if e.code in (401, 403, 404) and not e.network:                 # Token ungültig oder Bot blockiert
        pass


def cleanup(con):
    cutoff = (A.local_now() - timedelta(days=30)).isoformat(timespec="seconds")
    con.execute("DELETE FROM tg_notified WHERE at < ?", (cutoff,))
    con.commit()


# ---------------------------------------------------------------- Schnelleingabe (Python-Fassung von parseQuick in util.js)

NUMWORD = {"zwei": 2, "zweiten": 2, "drei": 3, "dritten": 3, "vier": 4, "vierten": 4, "fünf": 5, "sechs": 6}


def _wd_idx(s):
    return [WDL.index(w) for w in re.findall(WDN, str(s).lower())]


def parse_quick(text, today=None):
    t = " " + text + " "
    today = today or A.local_now().date()
    due = time = end = ""
    prio, event, repeat, tags = False, False, None, []

    def tagsub(m):
        tags.append(m.group(1))
        return " "
    t = re.sub(r"\s#([\wäöüÄÖÜß-]+)", tagsub, t)
    if re.search(r"\s!+(?=\s)", t):
        prio = True
        t = re.sub(r"\s!+(?=\s)", " ", t, count=1)
    if re.match(r"^\s*termin[:\s]+(?=\S)", t, re.I):
        event = True
        t = re.sub(r"^\s*termin[:\s]+(?=\S)", " ", t, count=1, flags=re.I)

    wdlist = rf"(?:{WDN})(?:\s*(?:,|und|u\.)\s*(?:{WDN}))*"

    def rule(freq, **extra):
        nonlocal repeat
        repeat = {"freq": freq, "interval": 1, **extra}
        return " "
    I = re.I
    tries = [
        (re.compile(rf"\s(?:an\s+)?jede[mn]\s+({wdlist})(?=\s)", I), lambda m: rule("weekly", byweekday=sorted(set(_wd_idx(m.group(1)))))),
        (re.compile(rf"\s((?:{WDN})s(?:\s*(?:,|und)\s*(?:{WDN})s)*)(?=\s)", I), lambda m: rule("weekly", byweekday=sorted(set(_wd_idx(m.group(1)))))),
        (re.compile(rf"\sjede[nr]?\s+(zweiten|dritten|vierten)\s+({WDN})(?=\s)", I),
         lambda m: rule("weekly", interval=NUMWORD[m.group(1).lower()], byweekday=_wd_idx(m.group(2)))),
        (re.compile(r"\s(?:alle|jede[nrs]?)\s+(\d{1,2}|zwei|drei|vier|fünf|sechs)\.?\s+(tage?n?|wochen?|monate?n?|jahre?n?)(?=\s)", I),
         lambda m: rule({"t": "daily", "w": "weekly", "m": "monthly", "j": "yearly"}[m.group(2)[0].lower()],
                        interval=int(m.group(1)) if m.group(1).isdigit() else NUMWORD[m.group(1).lower()])),
        (re.compile(r"\s(?:jeden\s+werktag|werktags)(?=\s)", I), lambda m: rule("weekly", byweekday=[0, 1, 2, 3, 4])),
        (re.compile(r"\s(?:täglich|jeden\s+tag)(?=\s)", I), lambda m: rule("daily")),
        (re.compile(r"\s(?:wöchentlich|jede\s+woche)(?=\s)", I), lambda m: rule("weekly")),
        (re.compile(r"\s(?:monatlich|jeden\s+monat)(?=\s)", I), lambda m: rule("monthly")),
        (re.compile(r"\s(?:jährlich|jedes\s+jahr)(?=\s)", I), lambda m: rule("yearly")),
    ]
    for rx, fn in tries:
        if rx.search(t):
            t = rx.sub(fn, t, count=1)
            break
    if repeat and repeat["interval"] > 99:
        repeat = None
    # „… alle 3 Monate nach Erledigung“ → zählt vom Tag des Abhakens
    rx_done = re.compile(r"\s(?:nach|ab)\s+(?:der\s+)?erledigung(?=\s)", I)
    if repeat and rx_done.search(t):
        t = rx_done.sub(" ", t, count=1)
        repeat = {"freq": repeat["freq"], "interval": repeat["interval"], "from_done": True}

    def mkdate(d, mo, y):
        year = (2000 + int(y) if len(y) == 2 else int(y)) if y else today.year
        try:
            dt = date(year, int(mo), int(d))
        except ValueError:
            return None
        if not y and dt < today:
            try:
                dt = date(year + 1, int(mo), int(d))
            except ValueError:
                return None
        return dt

    if repeat:
        def until(m):
            dt = mkdate(m.group(1), m.group(2), m.group(3) or "")
            if not dt:
                return m.group(0)
            repeat["until"] = dt.isoformat()
            return " "
        t = re.sub(r"\sbis\s+(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?=\s)", until, t, count=1, flags=I)
    else:
        t = re.sub(r"\sbis(?=\s+\d{1,2}\.\d{1,2}\.)", " ", t, count=1, flags=I)

    def rel(m):
        nonlocal due
        due = (today + timedelta(days={"heute": 0, "morgen": 1, "übermorgen": 2}[m.group(1).lower()])).isoformat()
        return " "
    t = re.sub(r"\s(heute|morgen|übermorgen)(?=\s)", rel, t, count=1, flags=I)
    if not due:
        def wd(m):
            nonlocal due
            i = _wd_idx(m.group(1))[0]
            due = (today + timedelta(days=((i - today.weekday()) % 7) or (0 if repeat else 7))).isoformat()
            return " "
        t = re.sub(rf"\s(?:am\s+)?({WDN})(?=\s)", wd, t, count=1, flags=I)
    if not due:
        def dm(m):
            nonlocal due
            dt = mkdate(m.group(1), m.group(2), m.group(3) or "")
            if not dt:
                return m.group(0)
            due = dt.isoformat()
            return " "
        t = re.sub(r"\s(?:am\s+)?(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?=\s)", dm, t, count=1)

    def hhmm(mins):
        return f"{mins // 60:02d}:{mins % 60:02d}"

    def span(m):
        nonlocal time, end, event
        h1, m1, h2, m2 = int(m.group(1)), int(m.group(2) or 0), int(m.group(3)), int(m.group(4) or 0)
        a, b = h1 * 60 + m1, h2 * 60 + m2
        if h1 > 23 or h2 > 24 or m1 > 59 or m2 > 59 or b <= a:
            return m.group(0)
        time, end, event = hhmm(a), hhmm(min(b, 1439)), True
        return " "
    t = re.sub(r"\s(?:von\s+|um\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:-|–|—|bis)\s*(\d{1,2})(?::(\d{2}))?(?:\s*uhr)?(?=\s)", span, t, count=1, flags=I)
    if not time:
        def hm(m):
            nonlocal time
            time = f"{int(m.group(1)):02d}:{m.group(2)}"
            return " "
        t = re.sub(r"\s(?:um\s+)?([01]?\d|2[0-3]):([0-5]\d)(?:\s*uhr)?(?=\s)", hm, t, count=1, flags=I)
    if not time:
        def hu(m):
            nonlocal time
            time = f"{int(m.group(1)):02d}:00"
            return " "
        t = re.sub(r"\s(?:um\s+)?([01]?\d|2[0-3])\s*uhr(?=\s)", hu, t, count=1, flags=I)

    if not due and repeat and repeat.get("byweekday"):
        i = min((d - today.weekday()) % 7 for d in repeat["byweekday"])
        due = (today + timedelta(days=i)).isoformat()
    if not due and (time or repeat or event):
        due = today.isoformat()
    if repeat and len(repeat.get("byweekday") or []) == 1 and due and date.fromisoformat(due).weekday() == repeat["byweekday"][0]:
        del repeat["byweekday"]
    # Ort: alles nach „ @“ (z. B. „Zahnarzt Freitag 10 Uhr @ Praxis Müller“); mit Uhrzeit wird daraus ein Termin
    title, location = re.sub(r"\s+", " ", t).strip(), ""
    m = re.match(r"^(.*?)(?:^|\s)@\s*(.*)$", title)
    if m:
        title, location = m.group(1).strip(), m.group(2).strip()[:300]
    if location and time:
        event = True
    return {"title": title, "due_date": due, "due_time": time, "end_time": end, "location": location,
            "priority": prio, "tags": tags, "repeat": repeat, "kind": "event" if event else "task"}


def repeat_label(r):
    names = {"daily": "täglich", "weekly": "wöchentlich", "monthly": "monatlich", "yearly": "jährlich"}
    unit = {"daily": "Tage", "weekly": "Wochen", "monthly": "Monate", "yearly": "Jahre"}
    n = r.get("interval", 1)
    if r.get("from_done"):
        one = {"daily": "Tag", "weekly": "Woche", "monthly": "Monat", "yearly": "Jahr"}
        return f"{n} {one[r['freq']] if n == 1 else unit[r['freq']]} nach Erledigung"
    s = names[r["freq"]] if n == 1 else f"alle {n} {unit[r['freq']]}"
    if r["freq"] == "weekly" and r.get("byweekday"):
        s += " · " + ", ".join(WD[i] for i in r["byweekday"])
    return s


# ---------------------------------------------------------------- Chat-Befehle

HELP = ("<b>Organizer-Bot</b>\n"
        "Schreib einfach, was du anlegen willst:\n"
        "• <code>Milch kaufen morgen</code> → Aufgabe\n"
        "• <code>Zahnarzt Freitag 10–11</code> → Termin\n"
        "• <code>Zahnarzt Freitag 10 Uhr @ Praxis Müller</code> → Termin mit Ort\n"
        "• <code>Uni Vorlesung mittwochs 10–12</code> → im Kalender „Uni“ (Name oder Kürzel am Anfang)\n"
        "• <code>Müll rausbringen jeden Dienstag 18:00 #haushalt !</code>\n\n"
        "Befehle (deutsch, englisch oder kurz):\n"
        "/heute · /today · /h – was heute ansteht\n"
        "/morgen · /tomorrow · /m – was morgen ansteht\n"
        "/woche · /week · /w – die nächsten 7 Tage\n"
        "/aufgaben · /todo · /a – offene Aufgaben\n"
        "/erledigt · /done · /d – Aufgabe abhaken (Auswahl)\n"
        "/erledigt Milch – Aufgabe mit „Milch“ im Titel abhaken (auch: <code>erledigt Milch</code>)\n"
        "/verschiebe · /move · /v <code>Zahnarzt freitag 11:00</code> – Aufgabe oder Termin verschieben\n"
        "/loesche · /delete · /x <code>Milch</code> – löschen (kommt in den Papierkorb)\n"
        "/notiz · /note · /n <code>Idee: Lofoten im Sommer</code> – Notiz anlegen (auch: <code>notiz …</code>)\n"
        "/ergaenze · /add · /p <code>Urlaub Lofoten im Sommer</code> – Text an die Notiz „Urlaub“ anhängen\n"
        "/einkauf · /shop · /e <code>Milch, Brot</code> – auf die Einkaufsliste; ohne Text zum Abhaken\n"
        "Kalendereinladung: .ics-Datei hierher schicken (z. B. aus Mail teilen) – ich frage nach dem Kalender.\n"
        "Strecke aus RMVgo: Verbindung teilen und hierher schicken – auch sie wird ein Termin.\n"
        "Bahnreise: Reise in der DB-App teilen und hierher schicken – sie wird ein Termin.\n"
        "Unter Erinnerungen kannst du mit den Knöpfen +10 Min., +1 Std. oder Morgen verschieben.\n"
        "/hilfe · /help – diese Übersicht")

# Befehle: deutsch, englisch und kurz führen zum selben Ziel
CMD_ALIASES = {
    "/start": "/hilfe", "/help": "/hilfe",
    "/today": "/heute", "/h": "/heute",
    "/tomorrow": "/morgen", "/m": "/morgen",
    "/week": "/woche", "/w": "/woche",
    "/todo": "/aufgaben", "/tasks": "/aufgaben", "/a": "/aufgaben",
    "/fertig": "/erledigt", "/done": "/erledigt", "/d": "/erledigt",
    "/verschieben": "/verschiebe", "/move": "/verschiebe", "/v": "/verschiebe",
    "/loesche": "/lösche", "/delete": "/lösche", "/x": "/lösche",
    "/note": "/notiz", "/n": "/notiz",
    "/einkaufsliste": "/einkauf", "/shop": "/einkauf", "/shopping": "/einkauf", "/e": "/einkauf",
    "/ergaenze": "/ergänze", "/ergaenzen": "/ergänze", "/ergänzen": "/ergänze", "/add": "/ergänze", "/p": "/ergänze",
}

# Menü, das Telegram beim Tippen von „/“ zeigt
BOT_COMMANDS = [
    ("today", "Was heute ansteht"), ("tomorrow", "Was morgen ansteht"), ("week", "Die nächsten 7 Tage"),
    ("todo", "Offene Aufgaben"), ("done", "Aufgabe abhaken"), ("move", "Aufgabe oder Termin verschieben"),
    ("delete", "Aufgabe oder Termin löschen"), ("note", "Notiz anlegen"), ("add", "Text an eine Notiz anhängen"),
    ("shop", "Einkaufsliste"), ("help", "Alle Befehle"),
]


def ensure_commands(token):
    """Befehlsmenü einmal je Token bei Telegram hinterlegen (Fehler sind egal, es wird später erneut versucht)."""
    if _state.get("cmds_for") == token:
        return
    try:
        tg(token, "setMyCommands", {"commands": [{"command": c, "description": d} for c, d in BOT_COMMANDS]})
        _state["cmds_for"] = token
    except TgError:
        pass


def _api(method, path, body=None):
    """Interne Anfrage an die eigene API (gleiche Prüfungen wie in der Oberfläche)."""
    c = A.app.test_client()
    with c.session_transaction() as s:
        s["auth"] = True
        s["ep"] = A.session_epoch()
    r = c.open(path, method=method, json=body, headers={"X-Requested-With": "fetch"})
    data = r.get_json(silent=True) if r.data else None
    return r.status_code, data


def trip_from_text(con, trip):
    """Bahnreise (geteilter Text der DB-App) als Termin im Standardkalender anlegen."""
    if trip.get("error"):
        return f"🚆 Das sieht nach einer Reise aus, aber: {esc(trip['error'])} Es wurde nichts angelegt.", None
    cal_id = A.default_calendar_id(con)
    cal = con.execute("SELECT id, name FROM calendars WHERE id=?", (cal_id,)).fetchone() if cal_id else None
    if not cal:
        return "Es gibt keinen Kalender.", None
    status, r = _api("POST", "/api/events", {
        "title": trip["title"], "calendar_id": cal["id"], "date": trip["date"], "end_date": trip["end_date"],
        "time": trip["time"], "end_time": trip["end_time"], "reminder": 10, "description": trip["description"],
        "location": trip["location"], "repeat": None})
    if status >= 400 or not (r or {}).get("id"):
        return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", None
    d, e = date.fromisoformat(trip["date"]), date.fromisoformat(trip["end_date"])
    when = f"{WD[d.weekday()]}, {d.day}.{d.month}.{d.year} {trip['time']}–" + (f"{WD[e.weekday()]}, {e.day}.{e.month}. " if e != d else "") + trip["end_time"]
    n, walks = trip["changes"], trip.get("walks", 0)
    bits = [when, f"🗂 {esc(cal['name'])}", "direkt" if not n else f"{n} Umstieg" + ("e" if n > 1 else "")]
    if walks:
        bits.append(f"{walks} Fußweg" + ("e" if walks > 1 else ""))
    bits += ["📍 " + esc(trip["location"]), "Erinnerung 10 Min. vorher"]
    sym, _, route = trip["title"].partition(" ")
    kind = "Bahnreise" if "walks" not in trip else "Strecke"
    return f"{sym} {kind} angelegt: <b>{esc(route)}</b>\n" + " · ".join(bits), [[("↩︎ Rückgängig", f"undo:ev:{r['id']}")]]


# ---------- .ics-Datei (z. B. Einladung aus einer Mail) → fragt nach dem Kalender ----------

ICS_PENDING = {}          # kurze ID → {"text", "ts", "ids"}  (Callback-Daten dürfen nur 64 Bytes lang sein)
ICS_MAX = 2 * 1024 * 1024


def download_file(token, file_id):
    info = tg(token, "getFile", {"file_id": file_id})
    url = f"{API}/file/bot{token}/{info['file_path']}"
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.read(ICS_MAX + 1)
    except (urllib.error.URLError, OSError) as e:
        raise TgError("Datei konnte nicht geladen werden", network=True) from e


def _ics_when(it):
    d, e = date.fromisoformat(it["date"]), date.fromisoformat(it["end_date"])
    s = f"{WD[d.weekday()]}, {d.day}.{d.month}.{d.year}"
    if it["time"]:
        s += f" {it['time']}" + (f"–{it['end_time']}" if it["end_time"] and e == d else "")
        if e != d:
            s += f" bis {WD[e.weekday()]}, {e.day}.{e.month}." + (f" {it['end_time']}" if it["end_time"] else "")
    else:
        s += " (ganztägig)" if e == d else f" bis {WD[e.weekday()]}, {e.day}.{e.month}.{e.year}"
    return s


def ics_from_document(con, doc):
    name = (doc.get("file_name") or "").lower()
    if not (name.endswith(".ics") or name.endswith(".ical") or (doc.get("mime_type") or "").lower() in ("text/calendar", "application/ics")):
        return "Mit dieser Datei kann ich nichts anfangen. Termine übernehme ich aus <b>.ics</b>-Dateien (Kalendereinladungen).", None
    if (doc.get("file_size") or 0) > ICS_MAX:
        return "Die Datei ist zu groß (höchstens 2 MB).", None
    try:
        raw = download_file(_get(con, "tg_token"), doc["file_id"])
    except TgError:
        return "Die Datei konnte ich nicht von Telegram laden. Bitte noch einmal schicken.", None
    text = raw[:ICS_MAX].decode("utf-8-sig", errors="replace")
    items, res = A.parse_ical(text, con)
    if not items:
        return "In der Datei habe ich keinen Termin gefunden.", None
    new = [i for i in items if not i["exists"]]
    if not new:
        return ("📅 Diesen Termin gibt es schon im Organizer." if len(items) == 1
                else f"📅 Alle {len(items)} Termine gibt es schon im Organizer."), None
    now = _time.time()
    for k in [k for k, v in ICS_PENDING.items() if now - v["ts"] > 3600]:
        ICS_PENDING.pop(k, None)
    sid = secrets.token_hex(4)
    ICS_PENDING[sid] = {"text": text, "ts": now, "ids": []}
    if len(new) == 1:
        it = new[0]
        head = f"📅 <b>{esc(it['title'])}</b>\n{_ics_when(it)}"
        if it["location"]:
            head += f"\n📍 {esc(it['location'])}"
        if it["repeat"]:
            head += "\n🔁 wiederholt sich"
    else:
        head = f"📅 <b>{len(new)} Termine</b>" + (f" ({len(items) - len(new)} schon vorhanden)" if len(items) > len(new) else "") + "\n" + \
            "\n".join(f"• {esc(i['title'])} – {_ics_when(i)}" for i in new[:5]) + (f"\n… und {len(new) - 5} weitere" if len(new) > 5 else "")
    cals = A.db_user_cals(con) if hasattr(A, "db_user_cals") else []
    default = A.default_calendar_id(con)
    cals = sorted(cals, key=lambda c: c["id"] != default)
    btns = [(("⭐ " if c["id"] == default else "🗂 ") + c["name"][:28], f"ics:{sid}:{c['id']}") for c in cals]
    rows = [btns[i:i + 2] for i in range(0, len(btns), 2)] + [[("Abbrechen", f"ics:{sid}:x")]]
    return head + "\n\nIn welchen Kalender?", rows


def ics_choose(con, sid, cal):
    p = ICS_PENDING.get(sid)
    if cal == "x":
        ICS_PENDING.pop(sid, None)
        return "Abgebrochen – nichts angelegt.", None
    if not p:
        return "Das ist abgelaufen. Bitte die Datei noch einmal schicken.", None
    row = con.execute("SELECT id, name, kind FROM calendars WHERE id=?", (int(cal),)).fetchone()
    if not row or row["kind"] != "user":
        return "Diesen Kalender gibt es nicht mehr.", None
    res = A.import_ical(p["text"], row["id"], con)
    p["ids"] = res["ids"]
    n = res["imported"]
    if not n:
        ICS_PENDING.pop(sid, None)
        return "📅 Das gibt es schon im Organizer – nichts angelegt.", None
    items, _ = A.parse_ical(p["text"], con)
    if n == 1:
        it = next((i for i in items if i["exists"] == res["ids"][0]), items[0])
        text = f"📅 Angelegt in 🗂 {esc(row['name'])}: <b>{esc(it['title'])}</b>\n{_ics_when(it)}"
    else:
        text = f"📅 {n} Termine in 🗂 {esc(row['name'])} angelegt."
    if res.get("simplified"):
        text += "\n(Eine besondere Wiederholung wurde vereinfacht – bitte in der App prüfen.)"
    return text, [[("↩︎ Rückgängig", f"undo:ev:{res['ids'][0]}" if n == 1 else f"ics:{sid}:undo")]]


def ics_undo(sid):
    p = ICS_PENDING.pop(sid, None)
    if not p or not p["ids"]:
        return "Das geht nicht mehr.", False
    ok = all(_api("DELETE", f"/api/events/{i}")[0] < 400 for i in p["ids"])
    return ("↩︎ Rückgängig gemacht." if ok else "Das ging nicht ganz."), ok


def create_from_text(con, text):
    trip = A.parse_trip(text)                     # geteilte Reise aus der DB-App
    if trip:
        return trip_from_text(con, trip)
    # Kalender am Anfang erkennen („Uni Vorlesung …“), sonst der Standardkalender
    cal_id, text = A.match_calendar(con, text)
    found = cal_id is not None
    p = parse_quick(text)
    if not p["title"]:
        return "Das habe ich nicht verstanden. /hilfe zeigt Beispiele.", None
    cal_id = cal_id or A.default_calendar_id(con)
    cal = con.execute("SELECT id, name FROM calendars WHERE id=?", (cal_id,)).fetchone() if cal_id else None
    if not cal:
        return "Es gibt keinen Kalender.", None
    bits = [f"🗂 {esc(cal['name'])}"] if found or len(A.db_user_cals(con)) > 1 else []
    if p["due_date"]:
        d = date.fromisoformat(p["due_date"])
        bits.append(f"{WD[d.weekday()]}, {d.day}.{d.month}." + (f" {p['due_time']}" + (f"–{p['end_time']}" if p["end_time"] else "") if p["due_time"] else ""))
    if p["repeat"]:
        bits.append("↻ " + repeat_label(p["repeat"]))
    if p["priority"]:
        bits.append("wichtig")
    if p["tags"]:
        bits.append(" ".join("#" + x for x in p["tags"]))
    if p.get("location"):
        bits.append("📍 " + esc(p["location"]))
    if p["kind"] == "event":
        status, r = _api("POST", "/api/events", {
            "title": p["title"], "calendar_id": cal["id"], "date": p["due_date"] or A.local_now().date().isoformat(),
            "end_date": p["due_date"] or A.local_now().date().isoformat(), "time": p["due_time"],
            "end_time": p["end_time"] if p["due_time"] else "", "reminder": 10 if p["due_time"] else -1,
            "description": "", "location": p.get("location", ""), "repeat": p["repeat"]})
        what, back = "📅 Termin angelegt", ("ev", r and r.get("id"))
        if p["due_time"]:
            bits.append("Erinnerung 10 Min. vorher")
    else:
        status, r = _api("POST", "/api/tasks", {
            "title": p["title"], "due_date": p["due_date"], "due_time": p["due_time"], "priority": 1 if p["priority"] else 0,
            "tags": p["tags"], "repeat": p["repeat"], "calendar_id": cal["id"],
            "description": ("Ort: " + p["location"]) if p.get("location") else ""})
        what, back = "✅ Aufgabe angelegt", ("tk", r and r.get("id"))
    if status >= 400 or not back[1]:
        return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", None
    text = f"{what}: <b>{esc(p['title'])}</b>" + ("\n" + " · ".join(bits) if bits else "")
    return text, [[("↩︎ Rückgängig", f"undo:{back[0]}:{back[1]}")]]


def _kb(buttons):
    return {"inline_keyboard": [[{"text": t, "callback_data": d} for t, d in row] for row in buttons]} if buttons else None


def mark_done(con, tid):
    """Aufgabe abhaken (mit denselben Regeln wie in der App: Wiederholungen rücken zum nächsten Termin)."""
    row = con.execute("SELECT title FROM tasks WHERE id=? AND deleted_at=''", (tid,)).fetchone()
    if not row:
        return "Diese Aufgabe gibt es nicht mehr.", None, False
    status, r = _api("PUT", f"/api/tasks/{tid}", {"done": True})
    if status >= 400:
        return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", None, False
    if (r or {}).get("rolled"):
        d = date.fromisoformat(r["due_date"])
        return (f"✓ <b>{esc(row['title'])}</b> erledigt.\n↻ Nächster Termin: {WD[d.weekday()]}, {d.day}.{d.month}."
                + (f" {r['due_time']}" if r.get("due_time") else ""), None, True)
    return f"✓ <b>{esc(row['title'])}</b> erledigt.", [[("↩︎ Wieder öffnen", f"reopen:{tid}")]], True


def pick_tasks(con, query=""):
    """Offene Aufgaben für die Auswahl; mit Suchtext nur Treffer (genauer Titel zuerst)."""
    rows = open_tasks(con)
    q = query.strip().casefold()
    if q:
        exact = [r for r in rows if r["title"].casefold() == q]
        rows = exact or [r for r in rows if q in r["title"].casefold()]
    return rows


def done_command(con, query):
    rows = pick_tasks(con, query)
    if not rows:
        return ("Keine offene Aufgabe mit „" + esc(query.strip()) + "“ gefunden. /aufgaben zeigt die offenen." if query.strip()
                else "Keine offenen Aufgaben. 🎉"), None
    if query.strip() and len(rows) == 1:
        text, buttons, _ = mark_done(con, rows[0]["id"])
        return text, buttons
    shown = rows[:10]
    buttons = [[((("⭐ " if r["priority"] else "") + r["title"])[:48], f"done:{r['id']}")] for r in shown]
    head = "Welche Aufgabe ist erledigt?" if not query.strip() else f"Mehrere Treffer für „{esc(query.strip())}“. Welche?"
    return head + (f"\n(Zeige die ersten 10 von {len(rows)}; mit /erledigt Text kannst du suchen.)" if len(rows) > 10 else ""), buttons


# ---------------------------------------------------------------- Verschieben, Löschen, Notizen, Einkaufsliste

def _item_label(kind, r):
    d = date.fromisoformat(r["due_date"] if kind == "tk" else r["date"]) if (r["due_date"] if kind == "tk" else r["date"]) else None
    t = r["due_time"] if kind == "tk" else r["time"]
    when = f" ({WD[d.weekday()]} {d.day}.{d.month}.{' ' + t if t else ''})" if d else ""
    return ("✅ " if kind == "tk" else "📅 ") + r["title"] + (" ↻" if kind == "ev" and r["recur"] else "") + when


def find_items(con, query, movable=False):
    """Offene Aufgaben und kommende Termine mit dem Suchtext im Titel. Genaue Treffer gehen vor."""
    q, today = query.strip().casefold(), A.local_now().date().isoformat()
    if not q:
        return []
    items = [("tk", r) for r in open_tasks(con)]
    for r in con.execute("SELECT * FROM events WHERE deleted_at='' AND calendar_id IN (SELECT id FROM calendars WHERE kind='user') "
                         "AND (recur<>'' OR COALESCE(NULLIF(end_date,''), date) >= ?) ORDER BY date, time", (today,)).fetchall():
        if not (movable and r["recur"]):
            items.append(("ev", r))
    exact = [x for x in items if x[1]["title"].casefold() == q]
    return exact or [x for x in items if q in x[1]["title"].casefold()]


def _when_text(d, t):
    dd = date.fromisoformat(d)
    return f"{WD[dd.weekday()]}, {dd.day}.{dd.month}." + (f" {t}" if t else "")


def apply_move(con, kind, iid, d, t):
    """Aufgabe oder Termin auf Datum d (und Uhrzeit t, falls angegeben) setzen."""
    if kind == "tk":
        row = con.execute("SELECT * FROM tasks WHERE id=? AND deleted_at=''", (iid,)).fetchone()
        if not row:
            return "Das gibt es nicht mehr.", False
        body = {"due_date": d}
        if t:
            body["due_time"] = t
        status, r = _api("PUT", f"/api/tasks/{iid}", body)
        title, when = row["title"], _when_text(d, t or row["due_time"])
    else:
        row = con.execute("SELECT * FROM events WHERE id=? AND deleted_at=''", (iid,)).fetchone()
        if not row:
            return "Das gibt es nicht mehr.", False
        if row["recur"]:
            return "Wiederholende Termine verschiebe ich nicht per Chat. Bitte in der App ändern.", False
        delta = date.fromisoformat(d) - date.fromisoformat(row["date"])
        end_d = (date.fromisoformat(row["end_date"] or row["date"]) + delta).isoformat()
        time, end_t = row["time"], row["end_time"]
        if t:
            if row["time"] and row["end_time"]:
                a = int(row["time"][:2]) * 60 + int(row["time"][3:])
                b = int(row["end_time"][:2]) * 60 + int(row["end_time"][3:])
                n = int(t[:2]) * 60 + int(t[3:]) + (b - a)
                end_t = f"{min(n, 1439) // 60:02d}:{min(n, 1439) % 60:02d}" if n > 0 else ""
            else:
                end_t = ""
            time = t
        status, r = _api("PUT", f"/api/events/{iid}", {
            "title": row["title"], "calendar_id": row["calendar_id"], "date": d, "end_date": end_d, "time": time,
            "end_time": end_t, "description": row["description"], "reminders": json.loads(row["reminders"] or "[]"), "repeat": None,
            "location": row["location"]})
        title, when = row["title"], _when_text(d, time)
    if status >= 400:
        return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", False
    return f"📆 <b>{esc(title)}</b> verschoben auf {when}.", True


def move_command(con, args):
    p = parse_quick(args)
    if p["repeat"]:
        return "Wiederholungen kann ich so nicht verschieben. Bitte in der App ändern.", None
    if not p["title"] or not (p["due_date"] and ("morgen" in args.casefold() or re.search(r"\d|heute|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag", args, re.I))):
        return "Was soll wohin? Zum Beispiel: <code>/verschiebe Zahnarzt freitag 11:00</code> oder <code>/verschiebe Milch morgen</code>", None
    items = find_items(con, p["title"], movable=True)
    if not items:
        return f"Nichts mit „{esc(p['title'])}“ gefunden.", None
    d, t = p["due_date"], p["due_time"]
    if len(items) == 1:
        text, _ok = apply_move(con, items[0][0], items[0][1]["id"], d, t)
        return text, None
    buttons = [[(_item_label(k, r)[:48], f"mv:{k}:{r['id']}:{d}:{t.replace(':', '') or '-'}")] for k, r in items[:10]]
    return f"Mehrere Treffer für „{esc(p['title'])}“. Was soll auf {_when_text(d, t)}?", buttons


def delete_ask(kind, row):
    what = _item_label(kind, row)
    return (f"{'Ganze Serie' if kind == 'ev' and row['recur'] else 'Das'} löschen?\n<b>{esc(what)}</b>\n(Es landet im Papierkorb.)",
            [[("🗑 Ja, löschen", f"dy:{kind}:{row['id']}"), ("Abbrechen", "nop")]])


def delete_command(con, query):
    if not query.strip():
        return "Was soll gelöscht werden? Zum Beispiel: <code>/loesche Milch</code>", None
    items = find_items(con, query)
    if not items:
        return f"Nichts mit „{esc(query.strip())}“ gefunden.", None
    if len(items) == 1:
        return delete_ask(*items[0])
    return (f"Mehrere Treffer für „{esc(query.strip())}“. Welcher?",
            [[(_item_label(k, r)[:48], f"dq:{k}:{r['id']}")] for k, r in items[:10]])


def snooze_task(con, tid, mode):
    row = con.execute("SELECT * FROM tasks WHERE id=? AND deleted_at=''", (tid,)).fetchone()
    if not row:
        return "Diese Aufgabe gibt es nicht mehr.", False
    now = A.local_now()
    if mode == "d":
        d, t = (now.date() + timedelta(days=1)).isoformat(), row["due_time"]
    else:
        n = now + timedelta(minutes=int(mode))
        d, t = n.date().isoformat(), n.strftime("%H:%M")
    status, r = _api("PUT", f"/api/tasks/{tid}", {"due_date": d, "due_time": t})
    if status >= 400:
        return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", False
    return f"⏰ <b>{esc(row['title'])}</b> verschoben auf {_when_text(d, t)}.", True


def snooze_event(con, eid, day, minutes):
    row = con.execute("SELECT title FROM events WHERE id=? AND deleted_at=''", (eid,)).fetchone()
    if not row:
        return "Diesen Termin gibt es nicht mehr.", False
    until = (A.local_now() + timedelta(minutes=minutes)).replace(microsecond=0)
    con.execute("INSERT INTO tg_snooze (key, until) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET until=excluded.until",
                (f"{eid}:{day}", until.isoformat()))
    con.commit()
    return f"⏰ <b>{esc(row['title'])}</b>: Ich erinnere dich um {until.strftime('%H:%M')} Uhr noch einmal.", True


def note_from_text(con, text):
    text = text.strip()
    tags = []

    def tg_(m):
        tags.append(m.group(1))
        return " "
    text = re.sub(r"(?<!\S)#([\wäöüÄÖÜß-]+)", tg_, text).strip()
    if not text:
        return "Was soll in die Notiz? Zum Beispiel: <code>/notiz Idee: Lofoten im Sommer</code>", None
    first, _, rest = text.partition("\n")
    title, body = first.strip(), rest.strip()
    if len(title) > 80:
        cut = title[:80].rsplit(" ", 1)[0] or title[:80]
        body = (title + ("\n" + body if body else "")).strip()
        title = cut + "…"
    status, r = _api("POST", "/api/notes", {"title": title, "body": body, "tags": tags})
    if status >= 400 or not (r or {}).get("id"):
        return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", None
    return (f"📝 Notiz gespeichert: <b>{esc(title)}</b>" + (" · " + " ".join("#" + x for x in tags) if tags else ""),
            [[("↩︎ Rückgängig", f"undo:nt:{r['id']}")]])


def _shop_note(con, create=False):
    row = con.execute("SELECT * FROM notes WHERE deleted_at='' AND title=? COLLATE NOCASE ORDER BY id LIMIT 1", (SHOP_TITLE,)).fetchone()
    if row or not create:
        return row
    status, r = _api("POST", "/api/notes", {"title": SHOP_TITLE, "body": ""})
    return con.execute("SELECT * FROM notes WHERE id=?", ((r or {}).get("id"),)).fetchone() if status < 400 else None


ITEM_RX = re.compile(r"^(\s*[-*]\s+\[)([ xX])(\]\s+)(.*)$")


def shop_content(con, prefix=""):
    row = _shop_note(con)
    lines = (row["body"] if row else "").split("\n")
    openi = [(i, ITEM_RX.match(x).group(4)) for i, x in enumerate(lines) if ITEM_RX.match(x) and ITEM_RX.match(x).group(2) == " "]
    done = sum(1 for x in lines if ITEM_RX.match(x) and ITEM_RX.match(x).group(2) != " ")
    head = prefix + "🛒 <b>Einkaufsliste</b>"
    if not openi:
        text = head + "\nAlles besorgt, die Liste ist leer." if row else head + "\nNoch leer. Mit <code>/einkauf Milch, Brot</code> fügst du etwas hinzu."
    else:
        text = head + f" ({len(openi)} offen)\nTippe auf einen Eintrag, um ihn abzuhaken:"
    shown = openi[:30]
    buttons = []
    for k in range(0, len(shown), 2):
        buttons.append([(("☐ " + t)[:30], f"sh:{row['id']}:{i}") for i, t in shown[k:k + 2]])
    if len(openi) > 30:
        text += f"\n(Die ersten 30 von {len(openi)} sind abhakbar.)"
    if done:
        buttons.append([(f"🧹 {done} erledigte entfernen", f"shc:{row['id']}")])
    return text, buttons or None


def shop_command(con, args):
    items = []
    for part in re.split(r"[,\n]", args):
        part = re.sub(r"^\s*(?:[-*•]\s+(?:\[[ xX]\]\s+)?)?", "", part).strip()
        if part:
            items.append(part[:120])
    if not items:
        return shop_content(con)
    row = _shop_note(con, create=True)
    if not row:
        return "Die Einkaufsliste konnte nicht angelegt werden.", None
    lines = row["body"].rstrip("\n").split("\n") if row["body"].strip() else []
    have = {ITEM_RX.match(x).group(4).strip().casefold() for x in lines if ITEM_RX.match(x) and ITEM_RX.match(x).group(2) == " "}
    added = []
    for it in items[:30]:
        if it.casefold() not in have:
            have.add(it.casefold())
            added.append(it)
            lines.append(f"- [ ] {it}")
    if added:
        status, r = _api("PUT", f"/api/notes/{row['id']}", {"body": "\n".join(lines)})
        if status >= 400:
            return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", None
    pre = (f"Hinzugefügt: {esc(', '.join(added))}\n\n" if added else "Das steht schon auf der Liste.\n\n")
    return shop_content(con, pre)


def shop_tick(con, nid, idx):
    row = con.execute("SELECT * FROM notes WHERE id=? AND deleted_at=''", (nid,)).fetchone()
    if not row:
        return False
    lines = row["body"].split("\n")
    m = ITEM_RX.match(lines[idx]) if 0 <= idx < len(lines) else None
    if m and m.group(2) == " ":
        lines[idx] = m.group(1) + "x" + m.group(3) + m.group(4)
        _api("PUT", f"/api/notes/{nid}", {"body": "\n".join(lines)})
        return True
    return False


def shop_clear(con, nid):
    row = con.execute("SELECT * FROM notes WHERE id=? AND deleted_at=''", (nid,)).fetchone()
    if row:
        lines = [x for x in row["body"].split("\n") if not (ITEM_RX.match(x) and ITEM_RX.match(x).group(2) != " ")]
        _api("PUT", f"/api/notes/{nid}", {"body": "\n".join(lines)})



# ---------------------------------------------------------------- Notiz ergänzen

def _notes(con):
    return con.execute("SELECT id, title, body FROM notes WHERE deleted_at='' ORDER BY pinned DESC, updated_at DESC, id DESC").fetchall()


def append_split(con, args):
    """Zerlegt „Titel Text“: Ein genau passender Titel geht vor, sonst der längste Wortanfang, der in einem Titel vorkommt.
    Bei mehreren Zeilen ist die erste Zeile der Titel. Gibt (Treffer, Titelsuche, Text) zurück."""
    args = args.strip()
    notes = _notes(con)
    if "\n" in args:
        q, _, text = args.partition("\n")
        cands = [(q.strip(), text.strip())]
    else:
        words = args.split()
        cands = [(" ".join(words[:k]), " ".join(words[k:])) for k in range(len(words) - 1, 0, -1)]
    for q, text in cands:                       # zuerst ein genau passender Titel (der längste) …
        exact = [n for n in notes if q and (n["title"] or "").strip().casefold() == q.casefold()]
        if exact:
            return exact, q, text
    for q, text in cands:                       # … sonst der längste Wortanfang, der in einem Titel vorkommt
        hits = [n for n in notes if q and q.casefold() in (n["title"] or "").casefold()]
        if hits:
            return hits, q, text
    first = cands[-1] if cands else ("", "")
    return [], first[0], first[1]


def _pending(con, title, text):
    pid = str(int(_time.time() * 1000) % 100000000)
    _set(con, "tg_append", json.dumps({"pid": pid, "title": title, "text": text}))
    return pid


def append_to(con, nid, text):
    row = con.execute("SELECT * FROM notes WHERE id=? AND deleted_at=''", (nid,)).fetchone()
    if not row:
        return "Diese Notiz gibt es nicht mehr.", None
    body = row["body"] or ""
    lines = [x.strip() for x in text.split("\n") if x.strip()]
    checklist = any(ITEM_RX.match(x) for x in body.split("\n"))
    if checklist:
        add = "\n".join("- [ ] " + re.sub(r"^[-*•]\s+(?:\[[ xX]\]\s+)?", "", x) for x in lines)
    else:
        add = "\n".join(lines)
    new = (body.rstrip("\n") + "\n" + add) if body.strip() else add
    status, r = _api("PUT", f"/api/notes/{nid}", {"body": new})
    if status >= 400:
        return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", None
    _set(con, "tg_append_undo", json.dumps({"nid": nid, "old": body, "new": new}))
    shown = esc(add if len(add) <= 300 else add[:300] + "…")
    return (f"📝 Ergänzt in <b>{esc(row['title'] or 'Ohne Titel')}</b>:\n{shown}",
            [[("↩︎ Rückgängig", f"au:{nid}")]])


def append_command(con, args):
    if not args.strip():
        return ("Was soll wohin? Zum Beispiel: <code>/ergaenze Urlaub Lofoten im Sommer</code>\n"
                "Bei mehreren Zeilen ist die erste Zeile der Titel der Notiz."), None
    hits, q, text = append_split(con, args)
    if not text:
        return f"Was soll in „{esc(q)}“ ergänzt werden? Schreib den Text hinter den Titel.", None
    if len(hits) == 1:
        return append_to(con, hits[0]["id"], text)
    pid = _pending(con, q, text)
    if hits:
        return (f"Mehrere Notizen passen zu „{esc(q)}“. In welche soll der Text?",
                [[((n["title"] or "Ohne Titel")[:48], f"ap:{n['id']}:{pid}")] for n in hits[:10]])
    title = q.split()[0] if "\n" not in args else q
    return (f"Keine Notiz mit „{esc(q)}“ im Titel gefunden.",
            [[(f"➕ Neue Notiz „{title[:30]}“", f"ap:new:{pid}")], [("Abbrechen", "nop")]])


def append_choose(con, target, pid):
    try:
        pend = json.loads(_get(con, "tg_append", "{}") or "{}")
    except ValueError:
        pend = {}
    if pend.get("pid") != pid:
        return "Diese Auswahl ist abgelaufen. Bitte noch einmal schicken.", None
    _del(con, "tg_append")
    if target == "new":
        q, text = pend["title"], pend["text"]
        title = q if "\n" in q or " " not in q else q.split()[0]
        status, r = _api("POST", "/api/notes", {"title": title, "body": text})
        if status >= 400:
            return f"Das hat nicht geklappt: {esc((r or {}).get('error', 'Fehler'))}", None
        return f"📝 Neue Notiz <b>{esc(title)}</b> angelegt.", [[("↩︎ Rückgängig", f"undo:nt:{r['id']}")]]
    return append_to(con, int(target), pend["text"])


def append_undo(con, nid):
    try:
        u = json.loads(_get(con, "tg_append_undo", "{}") or "{}")
    except ValueError:
        u = {}
    row = con.execute("SELECT * FROM notes WHERE id=? AND deleted_at=''", (nid,)).fetchone()
    if not row or str(u.get("nid")) != str(nid):
        return "Das lässt sich nicht mehr rückgängig machen."
    if row["body"] != u.get("new"):
        return "Die Notiz wurde inzwischen geändert, daher mache ich nichts rückgängig."
    _api("PUT", f"/api/notes/{nid}", {"body": u.get("old", "")})
    _del(con, "tg_append_undo")
    return "↩︎ Rückgängig gemacht."


def handle_command(con, cmd, chat, args=""):
    now = A.local_now().date()
    cmd = CMD_ALIASES.get(cmd, cmd)
    if cmd == "/hilfe":
        return HELP, None
    if cmd == "/heute":
        return agenda(con, now, now, day_label(now, now)) or "Heute ist nichts eingetragen. 🎉", None
    if cmd == "/morgen":
        d = now + timedelta(days=1)
        return agenda(con, d, d, day_label(d, now)) or "Morgen ist nichts eingetragen.", None
    if cmd == "/woche":
        return agenda(con, now, now + timedelta(days=6), "Die nächsten 7 Tage") or "In den nächsten 7 Tagen ist nichts eingetragen.", None
    if cmd == "/erledigt":
        return done_command(con, args)
    if cmd == "/verschiebe":
        return move_command(con, args)
    if cmd == "/lösche":
        return delete_command(con, args)
    if cmd == "/notiz":
        return note_from_text(con, args)
    if cmd == "/einkauf":
        return shop_command(con, args)
    if cmd == "/ergänze":
        return append_command(con, args)
    if cmd == "/aufgaben":
        rows = open_tasks(con)
        if not rows:
            return "Keine offenen Aufgaben. 🎉", None
        late = [r for r in rows if r["due_date"] and r["due_date"] < now.isoformat()]
        today = [r for r in rows if r["due_date"] == now.isoformat()]
        soon = [r for r in rows if r["due_date"] and now.isoformat() < r["due_date"] <= (now + timedelta(days=7)).isoformat()]
        rest = [r for r in rows if r not in late + today + soon]
        parts = ["<b>Offene Aufgaben</b>"]
        for name, lst in (("⚠️ Überfällig", late), ("Heute", today), ("Diese Woche", soon), ("Später / ohne Datum", rest)):
            if lst:
                parts.append(f"\n<b>{name}</b>\n" + "\n".join(task_line(r, name != "Heute") for r in lst[:15]) +
                             (f"\n… und {len(lst) - 15} weitere" if len(lst) > 15 else ""))
        parts.append("\nZum Abhaken: /erledigt")
        return "\n".join(parts), None
    return "Diesen Befehl kenne ich nicht. /hilfe zeigt, was geht.", None


def handle_update(upd):
    con = _con()
    try:
        token = _get(con, "tg_token")
        if "callback_query" in upd:
            cq = upd["callback_query"]
            chat = str((cq.get("message") or {}).get("chat", {}).get("id", ""))
            if chat != _get(con, "tg_chat"):
                return
            data, msg = cq.get("data", ""), cq.get("message") or {}
            note, new_text = "", None
            keyboard = None
            m = re.match(r"^done:(\d+)$", data)
            if m:
                new_text, buttons, good = mark_done(con, int(m.group(1)))
                note, keyboard = ("Erledigt ✓" if good else "Das ging nicht."), _kb(buttons)
            m = re.match(r"^reopen:(\d+)$", data)
            if m:
                status, _r = _api("PUT", f"/api/tasks/{m.group(1)}", {"done": False})
                note = "Wieder offen" if status < 400 else "Das ging nicht."
                if status < 400:
                    new_text = "↩︎ Wieder geöffnet."
            m = re.match(r"^sn:tk:(\d+):(10|60|d)$", data)
            if m:
                new_text, good = snooze_task(con, int(m.group(1)), m.group(2))
                note = "Verschoben" if good else "Das ging nicht."
            m = re.match(r"^sn:ev:(\d+):(\d{4}-\d\d-\d\d):(10|60)$", data)
            if m:
                new_text, good = snooze_event(con, m.group(1), m.group(2), int(m.group(3)))
                note = "Okay" if good else "Das ging nicht."
            m = re.match(r"^mv:(tk|ev):(\d+):(\d{4}-\d\d-\d\d):(\d{4}|-)$", data)
            if m:
                t = "" if m.group(4) == "-" else m.group(4)[:2] + ":" + m.group(4)[2:]
                new_text, good = apply_move(con, m.group(1), int(m.group(2)), m.group(3), t)
                note = "Verschoben" if good else "Das ging nicht."
            m = re.match(r"^dq:(tk|ev):(\d+)$", data)
            if m:
                tbl = "tasks" if m.group(1) == "tk" else "events"
                row = con.execute(f"SELECT * FROM {tbl} WHERE id=? AND deleted_at=''", (int(m.group(2)),)).fetchone()
                if row:
                    new_text, buttons = delete_ask(m.group(1), row)
                    keyboard = _kb(buttons)
                else:
                    new_text, note = "Das gibt es nicht mehr.", "Das ging nicht."
            m = re.match(r"^dy:(tk|ev):(\d+)$", data)
            if m:
                status, _ = _api("DELETE", f"/api/{'events' if m.group(1) == 'ev' else 'tasks'}/{m.group(2)}")
                note = "Gelöscht" if status < 400 else "Das ging nicht."
                new_text = "🗑 Gelöscht. Im Papierkorb der App kannst du es wiederherstellen." if status < 400 else "Das ging nicht."
            if data == "nop":
                note, new_text = "Abgebrochen", "Abgebrochen."
            m = re.match(r"^sh:(\d+):(\d+)$", data)
            if m:
                note = "Abgehakt ✓" if shop_tick(con, int(m.group(1)), int(m.group(2))) else "Schon erledigt"
                new_text, b = shop_content(con)
                keyboard = _kb(b)
            m = re.match(r"^shc:(\d+)$", data)
            if m:
                shop_clear(con, int(m.group(1)))
                note = "Aufgeräumt"
                new_text, b = shop_content(con)
                keyboard = _kb(b)
            m = re.match(r"^(rv|im):(done|tm):(\d+)$", data)
            if m:
                if m.group(2) == "done":
                    mark_done(con, int(m.group(3)))
                    note = "Erledigt ✓"
                else:
                    snooze_task(con, int(m.group(3)), "d")
                    note = "Auf morgen verschoben"
                if m.group(1) == "rv":
                    new_text, b = review_content(con, A.local_now().date())
                    new_text, keyboard = new_text or "🌙 Alles erledigt für heute. 🎉", _kb(b)
                else:
                    new_text, b = interim_content(con, A.local_now())
                    new_text, keyboard = new_text or "🕑 Für heute ist alles erledigt. 🎉", _kb(b)
            m = re.match(r"^ap:(\d+|new):(\d+)$", data)
            if m:
                new_text, b = append_choose(con, m.group(1), m.group(2))
                keyboard = _kb(b)
                note = "Ergänzt" if b else ""
            m = re.match(r"^au:(\d+)$", data)
            if m:
                new_text = append_undo(con, m.group(1))
                note = "Rückgängig"
            m = re.match(r"^ics:([0-9a-f]{8}):(\d+|x|undo)$", data)
            if m:
                if m.group(2) == "undo":
                    new_text, good = ics_undo(m.group(1))
                    note = "Rückgängig gemacht" if good else "Das ging nicht."
                else:
                    new_text, b = ics_choose(con, m.group(1), m.group(2))
                    keyboard = _kb(b)
                    note = "Abgebrochen" if m.group(2) == "x" else ("Angelegt" if b else "")
            m = re.match(r"^undo:(ev|tk|nt):(\d+)$", data)
            if m:
                path = f"/api/{ {'ev': 'events', 'tk': 'tasks', 'nt': 'notes'}[m.group(1)] }/{m.group(2)}"
                status, _ = _api("DELETE", path)
                note = "Rückgängig gemacht" if status < 400 else "Das ging nicht."
                if status < 400:
                    new_text = "↩︎ Rückgängig gemacht."
            try:
                tg(token, "answerCallbackQuery", {"callback_query_id": cq["id"], "text": note})
                if new_text:
                    p = {"chat_id": chat, "message_id": msg.get("message_id"), "text": new_text, "parse_mode": "HTML"}
                    if keyboard:
                        p["reply_markup"] = keyboard
                    tg(token, "editMessageText", p)
            except TgError:
                pass
            return
        msg = upd.get("message") or upd.get("edited_message")
        if msg and "document" in msg and upd.get("message"):
            chat = str(msg["chat"]["id"])
            if chat == _get(con, "tg_chat"):
                reply, buttons = ics_from_document(con, msg["document"])
                send(con, reply, buttons, chat)
            return
        if not msg or "text" not in msg:
            return
        chat, text = str(msg["chat"]["id"]), msg["text"].strip()
        paired = _get(con, "tg_chat")
        if not paired or chat != paired:
            m = re.match(r"^/start(?:@\w+)?\s+(\S+)$", text)
            if m:
                _try_pair(con, chat, m.group(1), msg.get("from") or {})
            return                                                  # fremde Chats bekommen keine Antwort
        if text.startswith("/"):
            parts = text.split(None, 1)
            cmd = parts[0].split("@")[0].lower().rstrip(":")
            reply, buttons = handle_command(con, cmd, chat, parts[1] if len(parts) > 1 else "")
        elif re.match(r"^erledigt\b", text, re.I):
            reply, buttons = done_command(con, re.sub(r"^erledigt\b[:\s]*", "", text, flags=re.I))
        elif re.match(r"^notiz\b:?\s*\S", text, re.I):
            reply, buttons = note_from_text(con, re.sub(r"^notiz\b:?\s*", "", text, flags=re.I))
        elif re.match(r"^einkauf:\s*\S", text, re.I):
            reply, buttons = shop_command(con, re.sub(r"^einkauf:\s*", "", text, flags=re.I))
        else:
            reply, buttons = create_from_text(con, text)
        send(con, reply, buttons, chat)
    except TgError as e:
        _state["error"] = str(e)
    finally:
        con.close()


def _try_pair(con, chat, code, user):
    try:
        pend = json.loads(_get(con, "tg_pair", "{}") or "{}")
    except ValueError:
        pend = {}
    token = _get(con, "tg_token")
    if not pend or pend.get("code") != code.upper() or pend.get("until", 0) < _time.time():
        try:
            tg(token, "sendMessage", {"chat_id": chat, "text": "Der Kopplungscode stimmt nicht oder ist abgelaufen. Bitte in den Einstellungen des Organizers neu koppeln."})
        except TgError:
            pass
        return
    _set(con, "tg_chat", chat)
    _del(con, "tg_pair")
    name = esc(user.get("first_name") or "")
    send(con, f"✅ Gekoppelt{', ' + name if name else ''}! Ab jetzt schicke ich dir Erinnerungen.\n\n" + HELP, None, chat)


# ---------------------------------------------------------------- Threads

def _poll_loop():
    while True:
        try:
            con = _con()
            token, offset = _get(con, "tg_token"), int(_get(con, "tg_offset", "0") or 0)
            con.close()
            if not token:
                _time.sleep(5)
                continue
            ensure_commands(token)
            ups = tg(token, "getUpdates", {"offset": offset, "timeout": POLL, "allowed_updates": ["message", "edited_message", "callback_query"]},
                     timeout=POLL + 10)
            for u in ups:
                try:
                    handle_update(u)
                except Exception as e:                              # eine kaputte Nachricht darf nichts blockieren
                    print("Telegram: Fehler bei Update:", e, flush=True)
                offset = max(offset, u["update_id"] + 1)
                c = _con(); _set(c, "tg_offset", str(offset)); c.close()
            _state["error"] = "" if ups is not None else _state["error"]
        except TgError as e:
            _state["error"] = str(e)
            _time.sleep(60 if e.code in (401, 404) else 8)
        except Exception as e:
            print("Telegram-Abfrage:", e, flush=True)
            _time.sleep(10)


def _tick_loop():
    last_clean = 0
    while True:
        try:
            tick()
            try:                                             # tägliche Sicherung auch ohne Besuch der App
                import backup
                backup.maybe_auto_backup()
            except Exception as e:
                print("Sicherung:", e, flush=True)
            if _time.time() - last_clean > 6 * 3600:
                c = _con(); cleanup(c); c.close(); last_clean = _time.time()
        except Exception as e:
            print("Telegram-Planer:", e, flush=True)
        _time.sleep(TICK)


# ---------------------------------------------------------------- Einstellungen (API)

def _status(con):
    token, chat = _get(con, "tg_token"), _get(con, "tg_chat")
    try:
        pend = json.loads(_get(con, "tg_pair", "{}") or "{}")
    except ValueError:
        pend = {}
    code = pend.get("code") if pend and pend.get("until", 0) > _time.time() else None
    return {"configured": bool(token), "bot": _get(con, "tg_bot") or None, "paired": bool(chat), "pair_code": code,
            "prefs": _prefs(con), "error": _state["error"]}


@bp.get("/api/telegram")
def api_status():
    con = _con()
    try:
        return jsonify(_status(con))
    finally:
        con.close()


@bp.put("/api/telegram")
def api_save():
    data = request.get_json(silent=True) or {}
    con = _con()
    try:
        tok = str(data.get("token") or "").strip()
        if tok:
            if not re.match(r"^\d{5,}:[\w-]{20,}$", tok):
                return jsonify(error="Das sieht nicht wie ein Bot-Token aus (Beispiel: 123456789:ABC…)."), 400
            try:
                me = tg(tok, "getMe")
                try:
                    tg(tok, "deleteWebhook")                         # sonst liefert Telegram keine Nachrichten per Abfrage
                except TgError:
                    pass
            except TgError as e:
                return jsonify(error=f"Telegram lehnt den Token ab: {e}"), 400
            if tok != _get(con, "tg_token"):
                _del(con, "tg_chat", "tg_pair", "tg_offset")
            _set(con, "tg_token", tok)
            _set(con, "tg_bot", me.get("username", ""))
            _state["error"] = ""
        if isinstance(data.get("prefs"), dict):
            cur = _prefs(con)
            for k, v in data["prefs"].items():
                if k in BOOL_PREFS:
                    cur[k] = bool(v)
                elif k in TIME_PREFS and TIME_RX.match(str(v)):
                    cur[k] = v
                elif k == "interim_every":
                    try:
                        if int(v) in INTERIM_STEPS:
                            cur[k] = int(v)
                    except (TypeError, ValueError):
                        pass
            _set(con, "tg_prefs", json.dumps(cur))
        return jsonify(_status(con))
    finally:
        con.close()


@bp.post("/api/telegram/pair")
def api_pair():
    con = _con()
    try:
        if not _get(con, "tg_token"):
            return jsonify(error="Zuerst den Bot-Token eintragen."), 400
        code = secrets.token_hex(3).upper()
        _set(con, "tg_pair", json.dumps({"code": code, "until": _time.time() + 600}))
        return jsonify(_status(con))
    finally:
        con.close()


@bp.post("/api/telegram/test")
def api_test():
    con = _con()
    try:
        if not _get(con, "tg_chat"):
            return jsonify(error="Noch nicht gekoppelt."), 400
        try:
            send(con, "🔔 Testnachricht vom Organizer. Die Benachrichtigungen funktionieren.")
        except TgError as e:
            return jsonify(error=str(e)), 400
        return jsonify(ok=True)
    finally:
        con.close()


@bp.delete("/api/telegram")
def api_disconnect():
    con = _con()
    try:
        _del(con, "tg_token", "tg_chat", "tg_bot", "tg_pair", "tg_offset")
        _state["error"] = ""
        return jsonify(_status(con))
    finally:
        con.close()


def start(app_module, threads=True):
    """Wird am Ende von app.py aufgerufen."""
    global A
    A = app_module
    con = _con()
    con.execute("CREATE TABLE IF NOT EXISTS tg_notified (key TEXT PRIMARY KEY, at TEXT NOT NULL)")
    con.execute("CREATE TABLE IF NOT EXISTS tg_snooze (key TEXT PRIMARY KEY, until TEXT NOT NULL)")
    con.commit()
    con.close()
    A.app.register_blueprint(bp)
    if not threads or _state["started"]:
        return
    # Bei mehreren Gunicorn-Workern darf nur einer die Threads starten
    try:
        lock = open(os.path.join(os.path.dirname(A.DB_PATH), "telegram.lock"), "w")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        _state["lock"] = lock
    except OSError:
        return
    _state["started"] = True
    threading.Thread(target=_tick_loop, daemon=True, name="tg-tick").start()
    threading.Thread(target=_poll_loop, daemon=True, name="tg-poll").start()
