import base64
import ipaddress
import threading
import calendar
import hashlib
import hmac
import itertools
import json
import os
import re
import secrets
import sqlite3
import struct
import sys
import time as _time
from calendar import monthrange
from collections import deque
from datetime import date, datetime, timedelta, timezone

from flask.sessions import SecureCookieSessionInterface
from flask import (
    Flask, Response, abort, g, jsonify, make_response, redirect, render_template_string, request,
    send_from_directory, session, has_request_context,
)

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DB_PATH", os.path.join(BASE, "data", "organizer.db"))

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

REGIONS = {"BW", "BY", "BE", "BB", "HB", "HH", "HE", "MV",
           "NI", "NW", "RP", "SL", "SN", "ST", "SH", "TH"}
FREQS = ("daily", "weekly", "monthly", "yearly")

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024

APP_TZ_NAME = os.environ.get("APP_TZ") or os.environ.get("TZ") or "Europe/Berlin"
UPLOAD_DIR = os.path.join(os.path.dirname(DB_PATH), "uploads")
MAX_UPLOAD = 15 * 1024 * 1024
TRASH_DAYS = 30

PASSWORD = os.environ.get("APP_PASSWORD", "")
USERNAME = os.environ.get("APP_USERNAME", "").strip()           # leer = nur Passwort (wie bisher)
RESET_2FA = os.environ.get("APP_RESET_2FA") == "1"              # Notfall: Zwei-Faktor beim Start abschalten


def load_secret():
    env = os.environ.get("SECRET_KEY")
    if env:
        return env
    path = os.path.join(os.path.dirname(DB_PATH), "secret.key")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not os.path.exists(path):
        with open(path, "w") as f:
            f.write(secrets.token_hex(32))
    with open(path) as f:
        return f.read().strip()


app.secret_key = load_secret()
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE") == "1",
    PERMANENT_SESSION_LIFETIME=timedelta(days=30),
)

# ---------- Sicherheits-Kopfzeilen ----------

def _from_proxy():
    """Anfrage kommt von einem Proxy im eigenen Netz (Cloudflare-Tunnel, Reverse Proxy) oder vom Rechner selbst."""
    try:
        a = ipaddress.ip_address(request.remote_addr or "")
        return a.is_private or a.is_loopback
    except ValueError:
        return False


def _is_https():
    if request.is_secure:
        return True
    if not _from_proxy():
        return False
    return (request.headers.get("X-Forwarded-Proto", "").split(",")[0].strip().lower() == "https"
            or '"scheme":"https"' in request.headers.get("CF-Visitor", "").replace(" ", ""))


def _csp_nonce():
    if "csp_nonce" not in g:
        g.csp_nonce = secrets.token_urlsafe(16)
    return g.csp_nonce


@app.context_processor
def _inject_nonce():
    return {"csp_nonce": _csp_nonce()}


@app.after_request
def security_headers(resp):
    h = resp.headers
    h.setdefault("X-Content-Type-Options", "nosniff")
    h.setdefault("X-Frame-Options", "DENY")
    h.setdefault("Referrer-Policy", "same-origin")          # Adressen (z. B. Kalender-Token) nie an fremde Seiten
    script = "'self'" + (f" 'nonce-{g.csp_nonce}'" if "csp_nonce" in g else "")
    h.setdefault("Content-Security-Policy",
                 "default-src 'self'; "
                 f"script-src {script}; "
                 "style-src 'self' 'unsafe-inline'; "
                 "img-src 'self' data: blob: https:; "
                 "font-src 'self' data:; "
                 "connect-src 'self'; "
                 "frame-src 'self' blob:; "
                 "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
    return resp


class _SessionInterface(SecureCookieSessionInterface):
    """Über https (deine Domain) wird das Sitzungs-Cookie nur verschlüsselt gesendet; lokal über http klappt es weiter."""
    def get_cookie_secure(self, app):
        return bool(app.config["SESSION_COOKIE_SECURE"]) or (has_request_context() and _is_https())


app.session_interface = _SessionInterface()


# ---------- Anmeldung ----------

FAILS = {}       # Absender → Zeitpunkte fehlgeschlagener Anmeldungen
ALL_FAILS = deque()  # alle Fehlversuche (Bremse gegen viele wechselnde Absender)
MAX_FAILS = 10       # pro Absender in WINDOW
MAX_ALL_FAILS = 100  # insgesamt in WINDOW
WINDOW = 600  # Sekunden
_AUTH_LOCK = threading.Lock()

LOGIN_HTML = """<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Anmelden</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f4f6;
       font:15px system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c1f26}
  form{background:#fff;padding:28px;border-radius:14px;width:min(380px,92vw);box-sizing:border-box;
       box-shadow:0 4px 20px rgba(0,0,0,.08)}
  h1{margin:0 0 16px;font-size:20px}
  input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d1d5db;border-radius:8px;font:inherit}
  button{margin-top:12px;width:100%;padding:10px;border:0;border-radius:8px;background:#4f7cff;
         color:#fff;font:inherit;cursor:pointer}
  .err{color:#e5484d;margin:10px 0 0;font-size:13px}
  input+input{margin-top:10px}
  .hint{margin:-6px 0 12px;font-size:13px;color:#6b7280;line-height:1.4}
  input[name=code]{font-size:20px;letter-spacing:.15em;text-align:center}
  .back{display:block;text-align:center;margin-top:12px;font-size:13px;color:#6b7280}
  @media (prefers-color-scheme:dark){
    body{background:#14161a;color:#e8eaee}
    form{background:#1d2026}
    input{background:#23272e;border-color:#2f343c;color:#e8eaee}
  }
</style>
<script nonce="{{ csp_nonce }}">try{var t=localStorage.getItem('theme');if(t==='dark'){document.documentElement.style.colorScheme='dark';}}catch(e){}</script>
</head>
<body>
<form method="post" id="lf" data-step="{{ step }}">
  <h1>Organizer</h1>
  {% if step == 'code' %}
  <p class="hint">Code aus deiner Authenticator-App – oder einer deiner Notfall-Codes.</p>
  <input type="text" name="code" placeholder="123 456" inputmode="numeric" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="12" autofocus required>
  <button type="submit">Bestätigen</button>
  <a class="back" href="/logout">Abbrechen</a>
  {% else %}
  {% if need_user %}<input type="text" name="username" placeholder="Benutzername" autocomplete="username" autocapitalize="off" spellcheck="false" autofocus required>{% endif %}
  <input type="password" name="password" placeholder="Passwort" autocomplete="current-password" {% if not need_user %}autofocus {% endif %}required>
  <button type="submit">Anmelden</button>
  {% endif %}
  {% if error %}<p class="err">{{ error }}</p>{% endif %}
</form>
<script nonce="{{ csp_nonce }}">
// Anmelden ohne neuen Verlaufseintrag: sonst führt die Zurück-Wischgeste (iPhone) wieder zur Login-Seite.
(function(){
  var f=document.getElementById('lf');
  window.addEventListener('pageshow',function(e){ if(e.persisted) location.reload(); });
  if(!window.fetch) return;
  f.addEventListener('submit',function(ev){
    ev.preventDefault();
    var btn=f.querySelector('button'); btn.disabled=true;
    var msg=f.querySelector('.err'); if(!msg){ msg=document.createElement('p'); msg.className='err'; f.appendChild(msg); }
    fetch('/login',{method:'POST',credentials:'same-origin',headers:{'X-Requested-With':'fetch','Accept':'application/json'},
      body:new URLSearchParams(new FormData(f))})
      .then(function(r){ return r.json().catch(function(){ return {error:'Anmeldung fehlgeschlagen.'}; }); })
      .then(function(d){
        if(d.ok){ location.replace('/'); }
        else if(d.need_code){ location.replace('/login'); }
        else { if(d.restart){ location.replace('/login'); return; } msg.textContent=d.error||'Anmeldung fehlgeschlagen.'; btn.disabled=false; var i=f.code||f.password; i.select(); }
      })
      .catch(function(){ msg.textContent='Keine Verbindung zum Server.'; btn.disabled=false; });
  });
})();
</script>
</body></html>"""


@app.before_request
def guard():
    if request.endpoint in ("login", "logout", "ical_feed", "pwa_file"):
        return None
    if not PASSWORD:
        return "APP_PASSWORD ist nicht gesetzt (siehe docker-compose.yml).", 503
    if session.get("auth") and session.get("ep", 0) != session_epoch():
        session.clear()                                  # abgemeldet (z. B. beim Einschalten der Zwei-Faktor-Anmeldung)
    if session.get("auth"):
        if (
            request.path.startswith("/api/")
            and request.method not in ("GET", "HEAD")
            and request.headers.get("X-Requested-With") != "fetch"
        ):
            abort(400)
        return None
    if request.path.startswith("/api/"):
        return jsonify(error="Nicht angemeldet"), 401
    return redirect("/login")


PRE_AUTH_SECS = 300   # so lange gilt Schritt 1 (Passwort), bis der Code kommen muss


def _client_ip():
    """Absender der Anfrage. Hinter einem Proxy im eigenen Netz (Cloudflare-Tunnel, Reverse Proxy) zählt die
    Adresse, die der Proxy weiterreicht; direkt aus dem Internet kommende Anfragen können sie nicht fälschen."""
    remote = request.remote_addr or ""
    if _from_proxy():
        fwd = request.headers.get("CF-Connecting-IP") or (request.headers.get("X-Forwarded-For") or "").split(",")[0]
        fwd = fwd.strip()
        try:
            return str(ipaddress.ip_address(fwd))
        except ValueError:
            pass
    return remote


def _prune(q, cutoff):
    while q and q[0] < cutoff:
        q.popleft()


def _too_many():
    """Gesperrt wird nur der Absender mit zu vielen Fehlversuchen – Fremde können dich so nicht aussperren."""
    cutoff = _time.time() - WINDOW
    with _AUTH_LOCK:
        for ip in [k for k, q in FAILS.items() if (_prune(q, cutoff) or not q)]:
            del FAILS[ip]
        _prune(ALL_FAILS, cutoff)
        mine = FAILS.get(_client_ip())
        return (mine is not None and len(mine) >= MAX_FAILS) or len(ALL_FAILS) >= MAX_ALL_FAILS


def _fail():
    now = _time.time()
    with _AUTH_LOCK:
        FAILS.setdefault(_client_ip(), deque()).append(now)
        ALL_FAILS.append(now)
    _time.sleep(1)


def _pre_ok():
    return bool(session.get("pre")) and _time.time() - session["pre"] < PRE_AUTH_SECS


def _grant():
    session.clear()
    session.permanent = True
    session["auth"] = True
    session["ep"] = session_epoch()


@app.route("/login", methods=["GET", "POST"])
def login():
    if not PASSWORD:
        return "APP_PASSWORD ist nicht gesetzt (siehe docker-compose.yml).", 503
    error = ""
    wants_json = request.headers.get("X-Requested-With") == "fetch"
    if request.method == "GET" and session.get("auth") and session.get("ep", 0) == session_epoch():
        return redirect("/")                       # schon angemeldet (z. B. über die Zurück-Geste hierher geraten)
    step = "code" if _pre_ok() else "pw"

    def answer(err, code=401, **extra):
        if wants_json:
            return jsonify(error=err, **extra), code
        return render_template_string(LOGIN_HTML, error=err, step=step, need_user=bool(USERNAME)), code

    if request.method == "POST":
        if _too_many():
            return answer("Zu viele Versuche. Bitte in ein paar Minuten erneut probieren.", 429)
        if "code" in request.form:
            # Schritt 2: Code aus der Authenticator-App oder Notfall-Code
            if not _pre_ok():
                session.pop("pre", None)
                step = "pw"
                return answer("Die Zeit ist abgelaufen. Bitte noch einmal anmelden.", 401, restart=True)
            if check_second_factor(db(), request.form.get("code", "")):
                _grant()
                return jsonify(ok=True) if wants_json else redirect("/")
            _fail()
            return answer("Der Code stimmt nicht.")
        # Schritt 1: Benutzername (falls eingerichtet) und Passwort
        user_ok = not USERNAME or hmac.compare_digest(
            request.form.get("username", "").strip().casefold().encode(), USERNAME.casefold().encode())
        pw_ok = hmac.compare_digest(request.form.get("password", "").encode(), PASSWORD.encode())
        if user_ok and pw_ok:
            if totp_enabled(db()):
                session.clear()
                session["pre"] = _time.time()
                if wants_json:
                    return jsonify(need_code=True)
                return redirect("/login")
            _grant()
            return jsonify(ok=True) if wants_json else redirect("/")
        _fail()
        step = "pw"
        return answer("Benutzername oder Passwort falsch." if USERNAME else "Falsches Passwort.")
    resp = make_response(render_template_string(LOGIN_HTML, error=error, step=step, need_user=bool(USERNAME)))
    resp.headers["Cache-Control"] = "no-store"
    return resp


# ---------- Zwei-Faktor-Anmeldung (TOTP, RFC 6238) ----------

TOTP_STEP = 30
RECOVERY_N = 10
_EPOCH = None


def session_epoch():
    """Zähler für Sitzungen: erhöht → alle bisherigen Anmeldungen ungültig."""
    global _EPOCH
    if _EPOCH is None:
        con = sqlite3.connect(DB_PATH)
        try:
            row = con.execute("SELECT value FROM settings WHERE key='session_epoch'").fetchone()
        except sqlite3.OperationalError:
            row = None
        con.close()
        _EPOCH = int(row[0]) if row and str(row[0]).isdigit() else 0
    return _EPOCH


def bump_epoch(con):
    global _EPOCH
    _EPOCH = session_epoch() + 1
    set_setting(con, "session_epoch", str(_EPOCH))
    return _EPOCH


def totp_code(secret, step):
    key = base64.b32decode(secret.upper() + "=" * (-len(secret) % 8))
    mac = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    o = mac[-1] & 15
    return f"{(struct.unpack('>I', mac[o:o + 4])[0] & 0x7FFFFFFF) % 1000000:06d}"


def totp_match(secret, code, after=-1):
    """→ Zeitschritt des passenden Codes (±30 s Spielraum) oder None. Ein Code gilt nur einmal (after)."""
    code = re.sub(r"\s", "", str(code or ""))
    if not re.fullmatch(r"\d{6}", code) or not secret:
        return None
    now = int(_time.time()) // TOTP_STEP
    for st in (now, now - 1, now + 1):
        if st > after and hmac.compare_digest(totp_code(secret, st), code):
            return st
    return None


def totp_enabled(con):
    return bool(get_setting(con, "totp_secret"))


def _norm_recovery(code):
    return re.sub(r"[^a-z0-9]", "", str(code or "").lower())


def new_recovery_codes(con):
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    codes = ["".join(secrets.choice(alphabet) for _ in range(4)) + "-" + "".join(secrets.choice(alphabet) for _ in range(4))
             for _ in range(RECOVERY_N)]
    set_setting(con, "totp_recovery", json.dumps([hashlib.sha256(_norm_recovery(c).encode()).hexdigest() for c in codes]))
    return codes


def recovery_left(con):
    try:
        return len(json.loads(get_setting(con, "totp_recovery") or "[]"))
    except ValueError:
        return 0


def check_second_factor(con, code, allow_recovery=True):
    """App-Code oder (einmal verwendbarer) Notfall-Code. → True/False (gleichzeitige Anfragen nacheinander)"""
    with _AUTH_LOCK:
        return _check_second_factor(con, code, allow_recovery)


def _check_second_factor(con, code, allow_recovery):
    secret = get_setting(con, "totp_secret")
    if not secret:
        return False
    last = int(get_setting(con, "totp_last") or -1)
    st = totp_match(secret, code, last)
    if st is not None:
        set_setting(con, "totp_last", str(st))
        con.commit()                 # sofort festschreiben, solange die Sperre gilt
        return True
    if not allow_recovery:
        return False
    n = _norm_recovery(code)
    if len(n) != 8:
        return False
    h = hashlib.sha256(n.encode()).hexdigest()
    try:
        left = json.loads(get_setting(con, "totp_recovery") or "[]")
    except ValueError:
        left = []
    if h not in left:
        return False
    left.remove(h)
    set_setting(con, "totp_recovery", json.dumps(left))
    con.commit()
    return True


def clear_totp(con):
    for k in ("totp_secret", "totp_pending", "totp_recovery", "totp_last"):
        con.execute("DELETE FROM settings WHERE key=?", (k,))
    con.commit()


@app.get("/api/account")
def account_info():
    con = db()
    return jsonify(username=USERNAME, totp=totp_enabled(con), recovery_left=recovery_left(con), reset_active=RESET_2FA)


@app.post("/api/account/totp/setup")
def totp_setup():
    if RESET_2FA:
        return jsonify(error="Die Add-on-Option „reset_2fa“ ist noch eingeschaltet. Bitte erst ausschalten und das Add-on neu starten."), 400
    con = db()
    if totp_enabled(con):
        return jsonify(error="Die Zwei-Faktor-Anmeldung ist schon eingeschaltet."), 400
    secret = base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")
    set_setting(con, "totp_pending", secret)
    from urllib.parse import quote
    label = quote(f"Organizer:{USERNAME or 'Organizer'}")
    return jsonify(secret=secret, uri=f"otpauth://totp/{label}?secret={secret}&issuer=Organizer&algorithm=SHA1&digits=6&period=30")


@app.post("/api/account/totp/enable")
def totp_enable():
    con = db()
    pending = get_setting(con, "totp_pending")
    if not pending:
        return jsonify(error="Bitte die Einrichtung neu starten."), 400
    st = totp_match(pending, (request.get_json(silent=True) or {}).get("code"))
    if st is None:
        _fail()
        return jsonify(error="Der Code stimmt nicht. Prüfe, ob die Uhrzeit am Handy stimmt, und nimm den aktuellen Code."), 400
    set_setting(con, "totp_secret", pending)
    set_setting(con, "totp_last", str(st))
    con.execute("DELETE FROM settings WHERE key='totp_pending'")
    con.commit()
    codes = new_recovery_codes(con)
    session["ep"] = bump_epoch(con)                      # alle anderen Geräte abmelden, dieses bleibt angemeldet
    return jsonify(ok=True, codes=codes)


@app.post("/api/account/totp/disable")
def totp_disable():
    con = db()
    if not check_second_factor(con, (request.get_json(silent=True) or {}).get("code")):
        _fail()
        return jsonify(error="Der Code stimmt nicht."), 400
    clear_totp(con)
    return jsonify(ok=True)


@app.post("/api/account/totp/recovery")
def totp_new_recovery():
    con = db()
    if not check_second_factor(con, (request.get_json(silent=True) or {}).get("code"), allow_recovery=False):
        _fail()
        return jsonify(error="Der Code stimmt nicht."), 400
    return jsonify(ok=True, codes=new_recovery_codes(con))


@app.get("/logout")
def logout():
    session.clear()
    return redirect("/login")


@app.post("/api/account/logout-others")
def logout_others():
    session["ep"] = bump_epoch(db())
    return jsonify(ok=True)


# ---------- Datenbank ----------

def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS calendars (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#4f7cff',
            visible INTEGER NOT NULL DEFAULT 1,
            kind TEXT NOT NULL DEFAULT 'user',
            region TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            calendar_id INTEGER,
            title TEXT NOT NULL,
            date TEXT NOT NULL,
            end_date TEXT NOT NULL DEFAULT '',
            time TEXT NOT NULL DEFAULT '',
            end_time TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '#4f7cff',
            description TEXT NOT NULL DEFAULT '',
            recur TEXT NOT NULL DEFAULT '',
            exdates TEXT NOT NULL DEFAULT '[]'
        );
        CREATE TABLE IF NOT EXISTS notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            tags TEXT NOT NULL DEFAULT '[]'
        );
        CREATE TABLE IF NOT EXISTS attachments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            note_id INTEGER,
            name TEXT NOT NULL,
            stored TEXT NOT NULL,
            mime TEXT NOT NULL,
            size INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            due_date TEXT NOT NULL DEFAULT '',
            due_time TEXT NOT NULL DEFAULT '',
            done INTEGER NOT NULL DEFAULT 0,
            done_at TEXT NOT NULL DEFAULT '',
            calendar_id INTEGER,
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT '',
            deleted_at TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )
    cal_cols = {r[1] for r in con.execute("PRAGMA table_info(calendars)")}
    for name, ddl in (("aliases", "TEXT NOT NULL DEFAULT ''"), ("keep_alias", "INTEGER NOT NULL DEFAULT 0")):
        if name not in cal_cols:
            con.execute(f"ALTER TABLE calendars ADD COLUMN {name} {ddl}")
    task_cols = {r[1] for r in con.execute("PRAGMA table_info(tasks)")}
    for name, ddl in (
        ("priority", "INTEGER NOT NULL DEFAULT 0"),
        ("recur", "TEXT NOT NULL DEFAULT ''"),
        ("subtasks", "TEXT NOT NULL DEFAULT '[]'"),
        ("note_id", "INTEGER"),
        ("tags", "TEXT NOT NULL DEFAULT '[]'"),
        ("position", "REAL"),
    ):
        if name not in task_cols:
            con.execute(f"ALTER TABLE tasks ADD COLUMN {name} {ddl}")
    note_cols = {r[1] for r in con.execute("PRAGMA table_info(notes)")}
    for name, ddl in (
        ("folder", "TEXT NOT NULL DEFAULT ''"),
        ("tags", "TEXT NOT NULL DEFAULT '[]'"),
        ("pinned", "INTEGER NOT NULL DEFAULT 0"),
        ("event_id", "INTEGER"),
        ("deleted_at", "TEXT NOT NULL DEFAULT ''"),
    ):
        if name not in note_cols:
            con.execute(f"ALTER TABLE notes ADD COLUMN {name} {ddl}")
    att_cols = {r[1] for r in con.execute("PRAGMA table_info(attachments)")}
    if "orphan_since" not in att_cols:                     # seit wann keine Notiz mehr auf die Datei verweist
        con.execute("ALTER TABLE attachments ADD COLUMN orphan_since TEXT NOT NULL DEFAULT ''")
    # Ältere Datenbanken (erste Version) um neue Spalten erweitern
    cols = {r[1] for r in con.execute("PRAGMA table_info(events)")}
    for name, ddl in (
        ("calendar_id", "INTEGER"),
        ("end_date", "TEXT NOT NULL DEFAULT ''"),
        ("end_time", "TEXT NOT NULL DEFAULT ''"),
        ("recur", "TEXT NOT NULL DEFAULT ''"),
        ("exdates", "TEXT NOT NULL DEFAULT '[]'"),
        ("reminder", "INTEGER NOT NULL DEFAULT -1"),
        ("deleted_at", "TEXT NOT NULL DEFAULT ''"),
        ("uid", "TEXT NOT NULL DEFAULT ''"),
        ("location", "TEXT NOT NULL DEFAULT ''"),
        ("reminders", "TEXT"),
    ):
        if name not in cols:
            con.execute(f"ALTER TABLE events ADD COLUMN {name} {ddl}")
    # Mehrere Erinnerungen (Minuten vor Beginn; bei Ganztägigem vor 0:00 Uhr, negativ = am Tag selbst).
    # Die alte Einzel-Erinnerung bezog sich bei Ganztägigem auf 9:00 Uhr.
    con.execute("UPDATE events SET reminders = CASE WHEN reminder < 0 THEN '[]' "
                "WHEN time = '' THEN '[' || (reminder - 540) || ']' ELSE '[' || reminder || ']' END WHERE reminders IS NULL")

    if not con.execute("SELECT 1 FROM calendars WHERE kind='user'").fetchone():
        con.execute("INSERT INTO calendars (name, color, kind) VALUES ('Meine Termine', '#4f7cff', 'user')")
    if not con.execute("SELECT 1 FROM calendars WHERE kind='holidays'").fetchone():
        con.execute("INSERT INTO calendars (name, color, kind) VALUES ('Feiertage', '#e5484d', 'holidays')")

    first_user = con.execute(
        "SELECT id FROM calendars WHERE kind='user' ORDER BY id LIMIT 1"
    ).fetchone()[0]
    con.execute(
        "UPDATE events SET calendar_id=? WHERE calendar_id IS NULL "
        "OR calendar_id NOT IN (SELECT id FROM calendars)",
        (first_user,),
    )
    con.execute("UPDATE events SET end_date=date WHERE end_date=''")
    con.execute("CREATE INDEX IF NOT EXISTS idx_events_date ON events(date)")
    con.commit()
    con.close()


def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH, timeout=10)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    con = g.pop("db", None)
    if con is not None:
        con.close()


def _real_now():
    tz = get_tz(APP_TZ_NAME)
    return datetime.now(tz).replace(tzinfo=None) if tz else datetime.now()


# Nur für Tests: TEST_NOW="2026-11-18T13:07" lässt die Uhr ab diesem Zeitpunkt laufen (Ortszeit)
_NOW_SHIFT = []


def local_now():
    """Aktuelle Ortszeit (Zeitzone aus APP_TZ bzw. TZ, Standard Europe/Berlin)."""
    if not _NOW_SHIFT:
        fake = os.environ.get("TEST_NOW")
        _NOW_SHIFT.append(datetime.fromisoformat(fake) - _real_now() if fake else timedelta(0))
    return _real_now() + _NOW_SHIFT[0]


def now():
    return local_now().isoformat(timespec="seconds")


def valid_date(s):
    if not isinstance(s, str) or not DATE_RE.match(s):
        return None
    try:
        return date.fromisoformat(s)
    except ValueError:
        return None


# ---------- Frontend ----------

@app.get("/")
def index():
    return send_from_directory(BASE, "index.html")


@app.get("/<name>")
def static_files(name):
    if name in ("style.css", "holidays.js"):
        return send_from_directory(BASE, name)
    abort(404)


JS_FILES = ("offline", "util", "icons", "repeat", "editor", "table", "calpick", "data", "today", "calendar", "tasks", "notes", "dialogs", "main")


@app.get("/js/<name>.js")
def js_files(name):
    if name not in JS_FILES:
        abort(404)
    return send_from_directory(os.path.join(BASE, "js"), name + ".js")


PWA_FILES = {
    "sw.js": "application/javascript",
    "manifest.webmanifest": "application/manifest+json",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
    "icon-maskable.png": "image/png",
    "apple-touch-icon.png": "image/png",
    "icon.svg": "image/svg+xml",
}


@app.get("/sw.js", defaults={"name": "sw.js"})
@app.get("/manifest.webmanifest", defaults={"name": "manifest.webmanifest"})
@app.get("/icons/<name>")
def pwa_file(name):
    """App-Dateien für die Installation als Web-App. Bewusst ohne Anmeldung (enthalten nichts Privates)."""
    if name not in PWA_FILES:
        abort(404)
    folder = BASE if name in ("sw.js", "manifest.webmanifest") else os.path.join(BASE, "icons")
    resp = send_from_directory(folder, name, mimetype=PWA_FILES[name])
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/favicon.ico")
def favicon():
    return "", 204


@app.get("/vendor/<name>")
def vendor_files(name):
    if name in ("marked.umd.js", "purify.min.js", "turndown.js", "turndown-gfm.js", "qrcode.js"):
        return send_from_directory(os.path.join(BASE, "vendor"), name)
    abort(404)


# ---------- Kalender ----------

def cal_aliases(r):
    return [x for x in (r["aliases"] or "").split(",") if x]


def cal_dict(r, default_id=None):
    return {
        "id": r["id"],
        "name": r["name"],
        "color": r["color"],
        "visible": bool(r["visible"]),
        "kind": r["kind"],
        "region": r["region"],
        "aliases": cal_aliases(r),
        "keep_alias": bool(r["keep_alias"]),
        "is_default": r["id"] == default_id,
    }


def default_calendar_id(con):
    """Standardkalender (Einstellung), sonst der erste eigene Kalender."""
    ids = [r["id"] for r in con.execute("SELECT id FROM calendars WHERE kind='user' ORDER BY id")]
    try:
        want = int(get_setting(con, "default_cal") or 0)
    except ValueError:
        want = 0
    return want if want in ids else (ids[0] if ids else None)


# ---------- Bahnreise aus dem geteilten Text der DB-App ----------
# Beispiel (englische App):
#   Darmstadt Hbf → Rathaus, Vellmar / 11.12.2026 / ICE 1670 / To Bremen Hbf / From 9:58 Darmstadt Hbf, Platform 5 /
#   To 12:27 Kassel-Wilhelmshöhe, Platform 3 / … / View journey: https://…
# Die deutschen Wörter (Von/Ab, Nach/An, Richtung, Gleis, Steig) werden ebenso erkannt.

TRIP_DEP = re.compile(r"^(?:from|von|ab|dep\.?|departure|abfahrt)\s+(\d{1,2})[:.](\d{2})(?:\s*(?:uhr|h))?\s+(.+)$", re.I)
TRIP_ARR = re.compile(r"^(?:to|nach|an|arr\.?|arrival|ankunft)\s+(\d{1,2})[:.](\d{2})(?:\s*(?:uhr|h))?\s+(.+)$", re.I)
TRIP_DIR = re.compile(r"^(?:to|nach|richtung|towards|direction)\s+(?!\d{1,2}[:.]\d{2}\b)(.+)$", re.I)
TRIP_PLAT = re.compile(r"^(.*?),\s*((?:platform|track|gleis|bus stop|bussteig|steig|stop|haltestelle|pier)\b.*)$", re.I)
TRIP_PLAT_DE = (("bus stop", "Steig"), ("bussteig", "Steig"), ("platform", "Gleis"), ("track", "Gleis"), ("stop", "Steig"), ("pier", "Anleger"))
TRIP_MONTHS = {m: i + 1 for i, ms in enumerate((
    "jan januar january", "feb februar february", "mar mär märz march", "apr april", "may mai", "jun juni june",
    "jul juli july", "aug august", "sep sept september", "oct okt oktober october", "nov november", "dec dez dezember december"))
    for m in ms.split()}


def _trip_date(line):
    m = re.search(r"\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b", line)
    if m:
        d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    else:
        m = re.search(r"\b(\d{4})-(\d{2})-(\d{2})\b", line)
        if m:
            y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        else:
            m = re.search(r"\b(\d{1,2})\.?\s+([A-Za-zÄÖÜäöü]{3,})\.?,?\s+(\d{4})\b", line) or None
            m2 = None if m else re.search(r"\b([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})\b", line)
            if m and m.group(2).lower() in TRIP_MONTHS:
                d, mo, y = int(m.group(1)), TRIP_MONTHS[m.group(2).lower()], int(m.group(3))
            elif m2 and m2.group(1).lower() in TRIP_MONTHS:
                d, mo, y = int(m2.group(2)), TRIP_MONTHS[m2.group(1).lower()], int(m2.group(3))
            else:
                return None
    try:
        return date(y, mo, d)
    except ValueError:
        return None


def _trip_place(rest):
    rest = rest.strip()
    m = TRIP_PLAT.match(rest)
    if not m:
        return rest, ""
    plat = m.group(2).strip()
    low = plat.lower()
    for en, de in TRIP_PLAT_DE:
        if low.startswith(en):
            plat = de + plat[len(en):]
            break
    return m.group(1).strip(), plat


# ---------- Strecke aus einer Nahverkehrs-App (RMVgo u. ä.): Uhrzeit vor jeder Haltestelle ----------
# Beispiel:  My journey with RMVgo on 2026-12-04 / 09:14 - Walk to Darmstadt Luisenplatz, duration 4 min /
#            Bus H towards Darmstadt-Kranichstein Kesselhutweg / 09:18 Darmstadt Luisenplatz /
#            09:29 Darmstadt Hauptbahnhof, Stop 4 Ost / RMVgo trip planner: https://… / Date: 2026-12-04, Duration: 15 min
TL_WALK = re.compile(r"^(\d{1,2})[:.](\d{2})\s*[-–]\s*(?:walk|fu(?:ß|ss)weg|zu fu(?:ß|ss)|gehen)\s+(?:to|zu|nach|bis)\s+(.+?)"
                     r"(?:,\s*(?:duration|dauer):?\s*(\d+)\s*(?:min|minutes|minuten)\.?)?$", re.I)
TL_LINE = re.compile(r"^(.{1,40}?)\s+(?:towards|richtung|direction|in richtung)\s+(.+)$", re.I)
TL_STOP = re.compile(r"^(\d{1,2})[:.](\d{2})\s+(?![-–])(.+)$")
TL_MODES = ((r"^(?:bus|nachtbus|ast|ruftaxi|on-demand)\b|^[a-z]?bus\b", "🚌"), (r"^(?:str|tram|stra(?:ß|ss)enbahn)\b", "🚋"),
            (r"^(?:u\s?\d|u-bahn|subway|metro)\b", "🚇"), (r"^(?:f(?:ä|ae)hre|ferry|schiff|boot)\b", "⛴"),
            (r"^(?:s\s?\d|s-bahn|rb|re|ice|ic|ec|nj|flx|zug|train|regional)", "🚆"))


def _tl_mode(name):
    n = name.strip().lower()
    for rx, sym in TL_MODES:
        if re.search(rx, n):
            return sym
    return "🚆"


def parse_timeline_trip(lines):
    """→ dict wie parse_trip oder None. Abschnitte: Fußwege und Fahrten mit Haltestellen (erste = Abfahrt, letzte = Ankunft)."""
    day, link, segs, cur = None, "", [], None
    for l in lines:
        w = TL_WALK.match(l)
        if w:
            cur = None
            segs.append({"kind": "walk", "time": f"{int(w.group(1))}:{w.group(2)}", "to": w.group(3).strip(),
                         "min": int(w.group(4)) if w.group(4) else None})
            continue
        url = re.search(r"https?://\S+", l)
        if url:
            link = link or url.group(0)
            continue
        st = TL_STOP.match(l)
        if st and cur is not None:
            place, plat = _trip_place(st.group(3))
            cur["stops"].append({"time": f"{int(st.group(1))}:{st.group(2)}", "name": place, "pl": plat})
            continue
        ln = TL_LINE.match(l)
        if ln and not st:
            cur = {"kind": "ride", "name": ln.group(1).strip(), "direction": ln.group(2).strip(), "stops": []}
            segs.append(cur)
            continue
        if day is None and _trip_date(l):
            day = _trip_date(l)
    rides = [x for x in segs if x["kind"] == "ride" and len(x["stops"]) >= 2]
    if not rides or not (link or day or any(x["kind"] == "walk" for x in segs)):
        return None
    if day is None:
        return {"error": "In der Strecke fehlt das Datum."}
    segs = [x for x in segs if x["kind"] == "walk" or x in rides]
    mins = lambda hm: int(hm.split(":")[0]) * 60 + int(hm.split(":")[1])
    pad = lambda hm: hm.zfill(5)
    # Uhrzeiten der Reihe nach; kleiner als die vorige → nächster Tag
    cur_day, last, times = day, None, []
    def stamp(hm):
        nonlocal cur_day, last
        t = mins(hm)
        if last is not None and t < last:
            cur_day += timedelta(days=1)
        last = t
        return cur_day
    for x in segs:
        if x["kind"] == "walk":
            x["date"] = stamp(x["time"])
        else:
            for sp in x["stops"]:
                sp["date"] = stamp(sp["time"])
    first, final = rides[0], rides[-1]
    start = segs[0]
    start_time, start_date = (start["time"], start["date"]) if start["kind"] == "walk" else (first["stops"][0]["time"], first["stops"][0]["date"])
    end_time, end_date = final["stops"][-1]["time"], final["stops"][-1]["date"]
    tail = segs[-1]
    if tail["kind"] == "walk" and tail["min"] and tail is not start:   # Fußweg am Ende: Ankunft danach
        t = datetime.combine(tail["date"], datetime.strptime(pad(tail["time"]), "%H:%M").time()) + timedelta(minutes=tail["min"])
        end_time, end_date = t.strftime("%H:%M"), t.date()
    fmt = lambda s_, p_: s_ + (f" ({p_})" if p_ else "")
    desc = []
    for x in segs:
        if x["kind"] == "walk":
            desc.append(f"{x['time']} Fußweg" + (f" ({x['min']} Min.)" if x["min"] else "") + f" zu {x['to']}")
        else:
            a, b = x["stops"][0], x["stops"][-1]
            desc.append(f"{x['name']} Richtung {x['direction']}\n{a['time']} {fmt(a['name'], a['pl'])} → {b['time']} {fmt(b['name'], b['pl'])}"
                        + (f" (+{(b['date'] - day).days} Tag)" if b["date"] != day else ""))
    o0 = first["stops"][0]
    return {"title": f"{_tl_mode(first['name'])} {o0['name']} → {final['stops'][-1]['name']}", "date": start_date.isoformat(),
            "time": pad(start_time), "end_date": end_date.isoformat(), "end_time": pad(end_time),
            "location": o0["name"] + (f", {o0['pl']}" if o0["pl"] else ""),
            "description": "\n\n".join(desc) + (f"\n\nFahrplanauskunft: {link}" if link else ""),
            "legs": rides, "changes": len(rides) - 1, "walks": sum(1 for x in segs if x["kind"] == "walk"), "link": link}


def parse_trip(text):
    """Geteilte Reise der DB-App → dict (title, date, time, end_date, end_time, location, description, legs, changes)
    oder None, wenn es keine Reise ist. Fehlt nur das Datum, kommt {"error": …}."""
    lines = [l.strip() for l in str(text or "").replace("\r", "").split("\n") if l.strip()]
    if any(TL_WALK.match(l) for l in lines) or (any(TL_LINE.match(l) for l in lines) and sum(1 for l in lines if TL_STOP.match(l)) >= 2
                                                and not any(TRIP_DEP.match(l) for l in lines)):
        return parse_timeline_trip(lines)          # Nahverkehrs-App (RMVgo …)
    route, day, link, legs = None, None, "", []
    name, direction, leg = "", "", None
    arrow = re.compile(r"\s(?:→|->|–>|⟶|➔)\s")
    for l in lines:
        dm, am = TRIP_DEP.match(l), TRIP_ARR.match(l)
        if dm and not (leg and not leg.get("arr")):
            fs, fp = _trip_place(dm.group(3))
            leg = {"name": name, "direction": direction, "dep": f"{int(dm.group(1))}:{dm.group(2)}", "from": fs, "from_pl": fp}
            name, direction = "", ""
            continue
        if am and leg and not leg.get("arr"):
            ts, tp = _trip_place(am.group(3))
            leg.update(arr=f"{int(am.group(1))}:{am.group(2)}", to=ts, to_pl=tp)
            legs.append(leg)
            continue
        url = re.search(r"https?://\S+", l)
        if url:
            link = link or url.group(0)
            continue
        if not route and arrow.search(l):
            parts = arrow.split(l, maxsplit=1)
            route = (parts[0].strip(), parts[1].strip())
            continue
        if day is None and _trip_date(l):
            day = _trip_date(l)
            continue
        dr = TRIP_DIR.match(l)
        if dr and name and not direction:
            direction = dr.group(1).strip()
            continue
        name, direction = l, ""
    if not legs or not (route or link or len(legs) > 1 or day):
        return None
    if day is None:
        return {"error": "In der Reise fehlt das Datum."}
    mins = lambda hm: int(hm.split(":")[0]) * 60 + int(hm.split(":")[1])
    # Über Mitternacht: jede Uhrzeit, die kleiner als die vorige ist, liegt am nächsten Tag
    cur_day, last = day, None
    for lg in legs:
        for k in ("dep", "arr"):
            t = mins(lg[k])
            if last is not None and t < last:
                cur_day += timedelta(days=1)
            last = t
            lg[k + "_date"] = cur_day
    first, final = legs[0], legs[-1]
    origin, dest = route or (first["from"], final["to"])
    fmt = lambda s, p: s + (f" ({p})" if p else "")
    desc = []
    for lg in legs:
        head = lg["name"] + (f" Richtung {lg['direction']}" if lg["direction"] else "")
        desc.append(((head + "\n") if head else "") + f"{lg['dep']} {fmt(lg['from'], lg['from_pl'])} → {lg['arr']} {fmt(lg['to'], lg['to_pl'])}"
                    + (f" (+{(lg['arr_date'] - day).days} Tag)" if lg["arr_date"] != day else ""))
    description = "\n\n".join(desc) + (f"\n\nBuchung: {link}" if link else "")
    pad = lambda hm: hm.zfill(5)
    return {"title": f"🚆 {origin} → {dest}", "date": first["dep_date"].isoformat(), "time": pad(first["dep"]),
            "end_date": final["arr_date"].isoformat(), "end_time": pad(final["arr"]),
            "location": first["from"] + (f", {first['from_pl']}" if first["from_pl"] else ""),
            "description": description, "legs": legs, "changes": len(legs) - 1, "link": link}


def match_calendar(con, text):
    """Beginnt der Text mit dem Namen oder einem Kürzel eines eigenen Kalenders? Rückgabe: (Kalender-ID, Text),
    der Text ohne das Wort, außer der Kalender soll es im Titel behalten. Längster Treffer gewinnt."""
    t = (text or "").lstrip()
    best = None
    for r in con.execute("SELECT * FROM calendars WHERE kind='user'"):
        for w in [r["name"]] + cal_aliases(r):
            w = w.strip()
            if w and t[:len(w)].casefold() == w.casefold() and (len(t) == len(w) or not t[len(w)].isalnum()) \
                    and (best is None or len(w) > len(best[1])):
                best = (r, w)
    if not best:
        return None, text
    r, w = best
    rest = t if r["keep_alias"] else t[len(w):].lstrip(" :–-,").lstrip()
    return r["id"], rest


def db_user_cals(con):
    return con.execute("SELECT id, name FROM calendars WHERE kind='user' ORDER BY id").fetchall()


def parse_aliases(raw):
    items = raw if isinstance(raw, list) else str(raw or "").split(",")
    out = []
    for x in items:
        x = re.sub(r"\s+", " ", str(x)).strip().strip(",")[:30]
        if x and x.casefold() not in [y.casefold() for y in out]:
            out.append(x)
    return out[:10]


def alias_conflict(con, cal_id, name, aliases):
    """Name oder Kürzel schon bei einem anderen Kalender vergeben? Gibt das Wort zurück."""
    mine = {w.casefold() for w in [name] + aliases}
    for r in con.execute("SELECT * FROM calendars WHERE kind='user' AND id<>?", (cal_id or 0,)):
        for w in [r["name"]] + cal_aliases(r):
            if w.casefold() in mine:
                return w
    return None


@app.get("/api/calendars")
def list_calendars():
    con = db()
    rows = con.execute(
        "SELECT * FROM calendars ORDER BY CASE kind WHEN 'user' THEN 0 ELSE 1 END, id"
    ).fetchall()
    d = default_calendar_id(con)
    return jsonify([cal_dict(r, d) for r in rows])


@app.post("/api/calendars")
def create_calendar():
    data = request.get_json(silent=True) or {}
    name = str(data.get("name", "")).strip()[:60]
    color = str(data.get("color", "") or "#30a46c")
    if not name:
        return jsonify(error="Name fehlt"), 400
    if not COLOR_RE.match(color):
        color = "#30a46c"
    con = db()
    aliases = parse_aliases(data.get("aliases"))
    clash = alias_conflict(con, None, name, aliases)
    if clash:
        return jsonify(error=f"„{clash}“ gehört schon zu einem anderen Kalender."), 400
    cur = con.execute(
        "INSERT INTO calendars (name, color, kind, aliases, keep_alias) VALUES (?, ?, 'user', ?, ?)",
        (name, color, ",".join(aliases), 1 if data.get("keep_alias") else 0),
    )
    con.commit()
    row = con.execute("SELECT * FROM calendars WHERE id=?", (cur.lastrowid,)).fetchone()
    return jsonify(cal_dict(row, default_calendar_id(con))), 201


@app.put("/api/calendars/<int:cal_id>")
def update_calendar(cal_id):
    data = request.get_json(silent=True) or {}
    con = db()
    row = con.execute("SELECT * FROM calendars WHERE id=?", (cal_id,)).fetchone()
    if not row:
        return jsonify(error="Nicht gefunden"), 404
    name = str(data.get("name", row["name"])).strip()[:60]
    if not name:
        return jsonify(error="Name fehlt"), 400
    color = str(data.get("color", row["color"]))
    if not COLOR_RE.match(color):
        return jsonify(error="Ungültige Farbe"), 400
    visible = 1 if data.get("visible", bool(row["visible"])) else 0
    region = row["region"]
    if row["kind"] == "holidays":
        region = str(data.get("region", region) or "")
        if region and region not in REGIONS:
            return jsonify(error="Ungültiges Bundesland"), 400
    aliases, keep = cal_aliases(row), row["keep_alias"]
    if row["kind"] == "user":
        if "aliases" in data:
            aliases = parse_aliases(data["aliases"])
        if "keep_alias" in data:
            keep = 1 if data["keep_alias"] else 0
        clash = alias_conflict(con, cal_id, name, aliases)
        if clash:
            return jsonify(error=f"„{clash}“ gehört schon zu einem anderen Kalender."), 400
        if data.get("default"):
            set_setting(con, "default_cal", str(cal_id))
    con.execute(
        "UPDATE calendars SET name=?, color=?, visible=?, region=?, aliases=?, keep_alias=? WHERE id=?",
        (name, color, visible, region, ",".join(aliases), keep, cal_id),
    )
    con.commit()
    row = con.execute("SELECT * FROM calendars WHERE id=?", (cal_id,)).fetchone()
    return jsonify(cal_dict(row, default_calendar_id(con)))


@app.delete("/api/calendars/<int:cal_id>")
def delete_calendar(cal_id):
    con = db()
    row = con.execute("SELECT * FROM calendars WHERE id=?", (cal_id,)).fetchone()
    if not row:
        return "", 204
    if row["kind"] != "user":
        return jsonify(error="Dieser Kalender kann nicht gelöscht werden (nur ausblenden)."), 400
    n_user = con.execute("SELECT COUNT(*) FROM calendars WHERE kind='user'").fetchone()[0]
    if n_user <= 1:
        return jsonify(error="Der letzte Kalender kann nicht gelöscht werden."), 400
    con.execute("UPDATE notes SET event_id=NULL WHERE event_id IN (SELECT id FROM events WHERE calendar_id=?)", (cal_id,))
    con.execute("DELETE FROM events WHERE calendar_id=?", (cal_id,))
    con.execute("UPDATE tasks SET calendar_id=NULL WHERE calendar_id=?", (cal_id,))
    con.execute("DELETE FROM calendars WHERE id=?", (cal_id,))
    con.commit()
    return "", 204


# ---------- Termine ----------

def parse_rule(raw, allow_done=False):
    """Wiederholungsregel prüfen. Rückgabe: (json-string oder '', Fehler).
    allow_done: bei Aufgaben auch „ab Erledigung“ (from_done) – das nächste Datum zählt vom Tag des Abhakens."""
    if not raw:
        return "", None
    if not isinstance(raw, dict) or raw.get("freq") not in FREQS:
        return None, "Ungültige Wiederholung"
    try:
        interval = int(raw.get("interval", 1))
    except (TypeError, ValueError):
        return None, "Ungültiges Intervall"
    if not 1 <= interval <= 99:
        return None, "Ungültiges Intervall"
    rule = {"freq": raw["freq"], "interval": interval}
    from_done = bool(allow_done and raw.get("from_done"))
    if from_done:
        rule["from_done"] = True
    if raw["freq"] == "weekly" and not from_done:
        try:
            days = sorted({int(d) for d in (raw.get("byweekday") or [])})
        except (TypeError, ValueError):
            return None, "Ungültige Wochentage"
        if any(d < 0 or d > 6 for d in days):
            return None, "Ungültige Wochentage"
        if days:
            rule["byweekday"] = days
    if raw.get("until"):
        if not valid_date(raw["until"]):
            return None, "Ungültiges Ende der Wiederholung"
        rule["until"] = raw["until"]
    if raw.get("count") not in (None, ""):
        try:
            count = int(raw["count"])
        except (TypeError, ValueError):
            return None, "Ungültige Anzahl"
        if not 1 <= count <= 999:
            return None, "Ungültige Anzahl"
        rule["count"] = count
    return json.dumps(rule), None


def parse_event(data, con):
    title = str(data.get("title", "")).strip()[:200]
    if not title:
        return None, "Titel fehlt"
    start_s = str(data.get("date", "")).strip()
    end_s = str(data.get("end_date") or start_s).strip()
    start, end = valid_date(start_s), valid_date(end_s)
    if not start or not end:
        return None, "Ungültiges Datum"
    if end < start:
        return None, "Das Ende liegt vor dem Beginn"
    time = str(data.get("time") or "").strip()
    end_time = str(data.get("end_time") or "").strip()
    for t in (time, end_time):
        if t and not TIME_RE.match(t):
            return None, "Ungültige Uhrzeit"
    if not time:
        end_time = ""
    if end == start and time and end_time and end_time < time:
        return None, "Das Ende liegt vor dem Beginn"
    try:
        cal_id = int(data.get("calendar_id"))
    except (TypeError, ValueError):
        return None, "Kalender fehlt"
    cal = con.execute("SELECT kind FROM calendars WHERE id=?", (cal_id,)).fetchone()
    if not cal or cal["kind"] != "user":
        return None, "Ungültiger Kalender"
    rule, err = parse_rule(data.get("repeat"))
    if err:
        return None, err
    rems, err = parse_reminders(data, bool(time))
    if err:
        return None, err
    return {
        "reminder": (max(rems) if rems else -1) if time else -1,      # alte Einzel-Erinnerung (Kompatibilität)
        "reminders": json.dumps(rems),
        "calendar_id": cal_id,
        "title": title,
        "date": start_s,
        "end_date": end_s,
        "time": time,
        "end_time": end_time,
        "recur": rule,
        "description": str(data.get("description") or "")[:5000],
        "location": re.sub(r"\s+", " ", str(data.get("location") or "")).strip()[:300],
    }, None


REM_MAX = 5 * 7 * 1440          # höchstens 5 Wochen vorher


def parse_reminders(data, timed):
    """Liste der Erinnerungen in Minuten vor Beginn. Bei Ganztägigem ist der Beginn 0:00 Uhr,
    negative Werte bedeuten dann „am Tag selbst um …“. Ältere Aufrufer schicken nur `reminder`."""
    raw = data.get("reminders")
    if raw is None:
        r = data.get("reminder")
        try:
            r = -1 if r is None else int(r)
        except (TypeError, ValueError):
            return None, "Ungültige Erinnerung"
        if r < -1:
            return None, "Ungültige Erinnerung"
        raw = [] if r < 0 else [r if timed else r - 540]
    if not isinstance(raw, list) or len(raw) > 5:
        return None, "Höchstens 5 Erinnerungen"
    out = set()
    for v in raw:
        try:
            v = int(v)
        except (TypeError, ValueError):
            return None, "Ungültige Erinnerung"
        if not ((0 if timed else -1439) <= v <= REM_MAX):
            return None, "Ungültige Erinnerung"
        out.add(v)
    return sorted(out, reverse=True), None


def iter_starts(base, rule):
    """Erzeugt die Startdaten einer Serie in aufsteigender Reihenfolge."""
    freq, step = rule["freq"], rule.get("interval", 1)
    if freq == "daily":
        k = 0
        while True:
            yield base + timedelta(days=k * step)
            k += 1
    elif freq == "weekly":
        days = rule.get("byweekday") or [base.weekday()]
        monday = base - timedelta(days=base.weekday())
        w = 0
        while True:
            week_start = monday + timedelta(weeks=w * step)
            for wd in days:
                d = week_start + timedelta(days=wd)
                if d >= base:
                    yield d
            w += 1
    elif freq == "monthly":
        k = 0
        while True:
            y, m = divmod(base.year * 12 + base.month - 1 + k * step, 12)
            m += 1
            yield date(y, m, min(base.day, monthrange(y, m)[1]))
            k += 1
    else:  # yearly
        k = 0
        while True:
            y = base.year + k * step
            yield date(y, base.month, min(base.day, monthrange(y, base.month)[1]))
            k += 1


def expand(row, win_start, win_end):
    """Wandelt einen Termin (ggf. Serie) in die Vorkommen innerhalb des Zeitfensters um."""
    base = date.fromisoformat(row["date"])
    last = date.fromisoformat(row["end_date"] or row["date"])
    span = last - base
    rule = json.loads(row["recur"]) if row["recur"] else None
    starts = []
    if not rule:
        if base <= win_end and last >= win_start:
            starts.append(base)
    else:
        exd = set(json.loads(row["exdates"] or "[]"))
        until = date.fromisoformat(rule["until"]) if rule.get("until") else None
        count = rule.get("count")
        try:
            for i, d in enumerate(iter_starts(base, rule)):
                if i > 100000 or d > win_end:
                    break
                if until and d > until:
                    break
                if count and i >= count:
                    break
                if d.isoformat() in exd:
                    continue
                if d + span >= win_start:
                    starts.append(d)
        except (OverflowError, ValueError):
            pass
    out = []
    for d in starts:
        out.append({
            "id": row["id"],
            "calendar_id": row["calendar_id"],
            "title": row["title"],
            "description": row["description"],
            "location": row["location"],
            "date": d.isoformat(),
            "end_date": (d + span).isoformat(),
            "time": row["time"],
            "end_time": row["end_time"],
            "reminder": row["reminder"],
            "reminders": json.loads(row["reminders"] or "[]"),
            "recurring": rule is not None,
            "repeat": rule,
            "base_date": row["date"],
            "base_end_date": row["end_date"] or row["date"],
        })
    return out


@app.get("/api/events")
def list_events():
    start_s = request.args.get("from", "0001-01-01")
    end_s = request.args.get("to", "9999-12-31")
    win_start, win_end = valid_date(start_s), valid_date(end_s)
    if not win_start or not win_end:
        return jsonify(error="Ungültiger Zeitraum"), 400
    rows = db().execute(
        "SELECT * FROM events WHERE deleted_at='' AND date <= ? "
        "AND (recur <> '' OR COALESCE(NULLIF(end_date, ''), date) >= ?)",
        (end_s, start_s),
    ).fetchall()
    out = []
    for r in rows:
        out.extend(expand(r, win_start, win_end))
    out.sort(key=lambda o: (o["date"], o["time"], o["id"]))
    return jsonify(out)


@app.post("/api/events")
def create_event():
    con = db()
    vals, err = parse_event(request.get_json(silent=True) or {}, con)
    if err:
        return jsonify(error=err), 400
    vals["uid"] = str((request.get_json(silent=True) or {}).get("uid") or "").strip()[:200]   # z. B. aus einer .ics-Einladung
    cur = con.execute(
        "INSERT INTO events (calendar_id, title, date, end_date, time, end_time, recur, exdates, description, reminder, reminders, location, uid) "
        "VALUES (:calendar_id, :title, :date, :end_date, :time, :end_time, :recur, '[]', :description, :reminder, :reminders, :location, :uid)",
        vals,
    )
    con.commit()
    return jsonify(id=cur.lastrowid), 201


@app.put("/api/events/<int:event_id>")
def update_event(event_id):
    con = db()
    row = con.execute("SELECT * FROM events WHERE id=? AND deleted_at=''", (event_id,)).fetchone()
    if not row:
        return jsonify(error="Nicht gefunden"), 404
    vals, err = parse_event(request.get_json(silent=True) or {}, con)
    if err:
        return jsonify(error=err), 400
    exd = json.loads(row["exdates"] or "[]")
    if vals["recur"]:
        # Wird die Serie verschoben, wandern die Ausnahmen mit
        delta = date.fromisoformat(vals["date"]) - date.fromisoformat(row["date"])
        if delta:
            exd = [(date.fromisoformat(x) + delta).isoformat() for x in exd]
    else:
        exd = []
    vals["exdates"] = json.dumps(exd)
    vals["id"] = event_id
    con.execute(
        "UPDATE events SET calendar_id=:calendar_id, title=:title, date=:date, end_date=:end_date, "
        "time=:time, end_time=:end_time, recur=:recur, exdates=:exdates, description=:description, "
        "reminder=:reminder, reminders=:reminders, location=:location WHERE id=:id",
        vals,
    )
    con.commit()
    return jsonify(id=event_id)


@app.delete("/api/events/<int:event_id>")
def delete_event(event_id):
    con = db()
    occ, frm = request.args.get("occ"), request.args.get("from")
    if frm:
        # „Dieser und alle folgenden“: die Serie endet am Vortag (ab dem ersten Termin = ganze Serie)
        if not valid_date(frm):
            return jsonify(error="Ungültiges Datum"), 400
        row = con.execute("SELECT * FROM events WHERE id=? AND deleted_at=''", (event_id,)).fetchone()
        if row and row["recur"] and frm > row["date"]:
            end_series(con, row, frm)
            con.commit()
            return "", 204
    if occ:
        if not valid_date(occ):
            return jsonify(error="Ungültiges Datum"), 400
        row = con.execute("SELECT * FROM events WHERE id=?", (event_id,)).fetchone()
        if row and row["recur"]:
            exd = json.loads(row["exdates"] or "[]")
            if occ not in exd:
                exd.append(occ)
            con.execute("UPDATE events SET exdates=? WHERE id=?", (json.dumps(exd), event_id))
            con.commit()
            return "", 204
    # Ganze Termine/Serien wandern zunächst in den Papierkorb
    con.execute("UPDATE events SET deleted_at=? WHERE id=?", (now(), event_id))
    con.commit()
    return "", 204


def end_series(con, row, frm):
    """Serie am Tag vor `frm` enden lassen; Ausnahmen ab `frm` fallen weg."""
    rule = json.loads(row["recur"])
    rule.pop("count", None)
    rule["until"] = (date.fromisoformat(frm) - timedelta(days=1)).isoformat()
    exd = [x for x in json.loads(row["exdates"] or "[]") if x < frm]
    con.execute("UPDATE events SET recur=?, exdates=? WHERE id=?", (json.dumps(rule), json.dumps(exd), row["id"]))
    return [x for x in json.loads(row["exdates"] or "[]") if x >= frm]


@app.post("/api/events/<int:event_id>/split")
def split_event(event_id):
    """„Dieser und alle folgenden Termine“ ändern: Die alte Serie endet am Vortag des gewählten Termins,
    ab dort beginnt eine neue Serie mit den Änderungen. Beim ersten Termin wird die ganze Serie geändert."""
    con = db()
    data = request.get_json(silent=True) or {}
    row = con.execute("SELECT * FROM events WHERE id=? AND deleted_at=''", (event_id,)).fetchone()
    if not row or not row["recur"]:
        return jsonify(error="Nicht gefunden"), 404
    occ = data.get("occ_date")
    if not valid_date(occ):
        return jsonify(error="Ungültiges Datum"), 400
    vals, err = parse_event(dict(data.get("event") or {}), con)
    if err:
        return jsonify(error=err), 400
    old_rule = json.loads(row["recur"])
    if vals["recur"] and old_rule.get("count") is not None:
        # Anzahl: die neue Serie bekommt die verbleibenden Termine
        done = sum(1 for d in itertools.takewhile(lambda d: d.isoformat() < occ, iter_starts(date.fromisoformat(row["date"]), old_rule)))
        rule = json.loads(vals["recur"])
        if rule.get("count") == old_rule["count"]:
            rule["count"] = max(1, old_rule["count"] - done)
            vals["recur"] = json.dumps(rule)
    if occ <= row["date"]:
        con.execute("UPDATE events SET deleted_at=? WHERE id=?", (now(), event_id))
        later = json.loads(row["exdates"] or "[]")
    else:
        later = end_series(con, row, occ)
    delta = date.fromisoformat(vals["date"]) - date.fromisoformat(occ)
    vals["exdates"] = json.dumps([(date.fromisoformat(x) + delta).isoformat() for x in later] if vals["recur"] else [])
    cur = con.execute(
        "INSERT INTO events (calendar_id, title, date, end_date, time, end_time, recur, exdates, description, reminder, reminders, location) "
        "VALUES (:calendar_id, :title, :date, :end_date, :time, :end_time, :recur, :exdates, :description, :reminder, :reminders, :location)",
        vals,
    )
    con.commit()
    return jsonify(id=cur.lastrowid), 201


@app.post("/api/events/<int:event_id>/detach")
def detach_event(event_id):
    """Ein einzelnes Vorkommen einer Serie ändern: Es wird aus der Serie herausgenommen
    und als eigener, nicht wiederholter Termin neu angelegt."""
    con = db()
    data = request.get_json(silent=True) or {}
    row = con.execute("SELECT * FROM events WHERE id=? AND deleted_at=''", (event_id,)).fetchone()
    if not row or not row["recur"]:
        return jsonify(error="Nicht gefunden"), 404
    occ = data.get("occ_date")
    if not valid_date(occ):
        return jsonify(error="Ungültiges Datum"), 400
    event = dict(data.get("event") or {})
    event["repeat"] = None
    vals, err = parse_event(event, con)
    if err:
        return jsonify(error=err), 400
    exd = json.loads(row["exdates"] or "[]")
    if occ not in exd:
        exd.append(occ)
    con.execute("UPDATE events SET exdates=? WHERE id=?", (json.dumps(exd), event_id))
    cur = con.execute(
        "INSERT INTO events (calendar_id, title, date, end_date, time, end_time, recur, exdates, description, reminder, reminders, location) "
        "VALUES (:calendar_id, :title, :date, :end_date, :time, :end_time, '', '[]', :description, :reminder, :reminders, :location)",
        vals,
    )
    con.commit()
    return jsonify(id=cur.lastrowid), 201


# ---------- Terminsuche / Kurzinfo ----------

def event_brief(row, today):
    """Kurzbeschreibung eines Termins: bei Serien das nächste Vorkommen ab heute."""
    d, e = row["date"], row["end_date"] or row["date"]
    if row["recur"]:
        occ = expand(row, today, today + timedelta(days=3660))
        if occ:
            d, e = occ[0]["date"], occ[0]["end_date"]
    return {
        "id": row["id"],
        "title": row["title"],
        "date": d,
        "end_date": e,
        "time": row["time"],
        "end_time": row["end_time"],
        "calendar_id": row["calendar_id"],
        "location": row["location"],
        "recurring": bool(row["recur"]),
        "base_date": row["date"],
        "deleted": bool(row["deleted_at"]),
    }


def fold_text(s):
    return re.sub(r"\s+", " ", str(s or "")).casefold()


@app.get("/api/events/search")
def search_events():
    words = fold_text(request.args.get("q", "")).split()
    if not words:
        return jsonify([])
    today = local_now().date()
    out = []
    for r in db().execute("SELECT * FROM events WHERE deleted_at=''").fetchall():
        hay = fold_text(r["title"] + " " + r["description"] + " " + r["location"])
        if all(w in hay for w in words):
            out.append(event_brief(r, today))
    t = today.isoformat()
    upcoming = sorted((o for o in out if o["end_date"] >= t), key=lambda o: (o["date"], o["time"], o["id"]))
    past = sorted((o for o in out if o["end_date"] < t), key=lambda o: (o["date"], o["time"]), reverse=True)
    return jsonify((upcoming + past)[:40])


@app.get("/api/search")
def global_search():
    words = fold_text(request.args.get("q", "")).split()
    if not words:
        return jsonify(notes=[], events=[], tasks=[])
    con = db()
    today = local_now().date()
    notes, tasks, events = [], [], []
    for r in con.execute("SELECT * FROM notes WHERE deleted_at='' ORDER BY pinned DESC, id DESC"):
        hay = fold_text(r["title"] + " " + r["body"] + " " + r["tags"] + " " + r["folder"])
        if all(w in hay for w in words):
            notes.append({"id": r["id"], "title": r["title"], "body": r["body"][:160], "folder": r["folder"]})
    for r in con.execute("SELECT * FROM tasks WHERE deleted_at='' ORDER BY done, id DESC"):
        hay = fold_text(r["title"] + " " + r["description"] + " " + r["subtasks"] + " " + r["tags"])
        if all(w in hay for w in words):
            tasks.append({"id": r["id"], "title": r["title"], "due_date": r["due_date"], "done": bool(r["done"])})
    for r in con.execute("SELECT * FROM events WHERE deleted_at=''"):
        hay = fold_text(r["title"] + " " + r["description"] + " " + r["location"])
        if all(w in hay for w in words):
            events.append(event_brief(r, today))
    t = today.isoformat()
    events.sort(key=lambda o: (o["end_date"] < t, o["date"] if o["end_date"] >= t else "", o["id"]))
    return jsonify(notes=notes[:15], tasks=tasks[:15], events=events[:15])


@app.get("/api/events/brief")
def brief_events():
    ids = []
    for part in request.args.get("ids", "").split(","):
        if part.strip().isdigit():
            ids.append(int(part))
    ids = ids[:100]
    if not ids:
        return jsonify([])
    marks = ",".join("?" * len(ids))
    today = local_now().date()
    rows = db().execute(f"SELECT * FROM events WHERE id IN ({marks})", ids).fetchall()
    return jsonify([event_brief(r, today) for r in rows])


# ---------- Notizen ----------

MAX_TAGS = 20
MAX_TAG_LEN = 30


def parse_tags(raw):
    """Tags bereinigen: Text, ohne führendes '#', ohne Duplikate (Groß-/Kleinschreibung egal)."""
    if not isinstance(raw, list):
        return []
    out, seen = [], set()
    for t in raw:
        t = re.sub(r"\s+", " ", str(t or "")).strip().lstrip("#").strip()[:MAX_TAG_LEN]
        if not t or t.casefold() in seen:
            continue
        seen.add(t.casefold())
        out.append(t)
        if len(out) >= MAX_TAGS:
            break
    return out


FOLDER_MAX = 80


def parse_folder(raw):
    """Ordnerpfad säubern: „ Uni / Elektrotechnik “ → „Uni/Elektrotechnik“ (Unterordner mit /)."""
    parts = [re.sub(r"\s+", " ", p).strip() for p in str(raw or "").replace("\\", "/").split("/")]
    return "/".join(p for p in parts if p)[:FOLDER_MAX].strip("/ ")


def in_folder(folder, path):
    return folder == path or folder.startswith(path + "/")


def stored_folders(con):
    try:
        v = json.loads(get_setting(con, "note_folders") or "[]")
    except ValueError:
        v = []
    return [f for f in (parse_folder(x) for x in v if isinstance(x, str)) if f]


def save_folders(con, folders):
    set_setting(con, "note_folders", json.dumps(sorted(set(folders)), ensure_ascii=False))


@app.get("/api/note-folders")
def list_note_folders():
    return jsonify(stored_folders(db()))


@app.post("/api/note-folders")
def add_note_folder():
    path = parse_folder((request.get_json(silent=True) or {}).get("path"))
    if not path:
        return jsonify(error="Bitte einen Namen eingeben."), 400
    con = db()
    save_folders(con, stored_folders(con) + [path])
    return jsonify(stored_folders(con)), 201


@app.post("/api/note-folders/rename")
def rename_note_folder():
    data = request.get_json(silent=True) or {}
    old, new = parse_folder(data.get("from")), parse_folder(data.get("to"))
    if not old or not new:
        return jsonify(error="Bitte einen Namen eingeben."), 400
    if new == old:
        return jsonify(moved=0, folders=stored_folders(db()))
    con = db()
    moved = 0
    for r in con.execute("SELECT id, folder FROM notes").fetchall():
        if in_folder(r["folder"], old):
            con.execute("UPDATE notes SET folder=? WHERE id=?", (parse_folder(new + r["folder"][len(old):]), r["id"]))
            moved += 1
    keep = [f for f in stored_folders(con) if not in_folder(f, old)]
    moved_dirs = [parse_folder(new + f[len(old):]) for f in stored_folders(con) if in_folder(f, old)]
    save_folders(con, keep + moved_dirs + [new])
    return jsonify(moved=moved, folders=stored_folders(con))


@app.post("/api/note-folders/delete")
def delete_note_folder():
    path = parse_folder((request.get_json(silent=True) or {}).get("path"))
    if not path:
        return jsonify(error="Kein Ordner angegeben."), 400
    con = db()
    moved = 0
    for r in con.execute("SELECT id, folder FROM notes").fetchall():
        if in_folder(r["folder"], path):
            con.execute("UPDATE notes SET folder='' WHERE id=?", (r["id"],))
            moved += 1
    save_folders(con, [f for f in stored_folders(con) if not in_folder(f, path)])
    return jsonify(moved=moved, folders=stored_folders(con))


def note_dict(row):
    d = dict(row)
    try:
        tags = json.loads(d.get("tags") or "[]")
    except ValueError:
        tags = []
    d["tags"] = tags if isinstance(tags, list) else []
    d["pinned"] = bool(d.get("pinned"))
    d.pop("deleted_at", None)
    return d


@app.get("/api/notes")
def list_notes():
    rows = db().execute(
        "SELECT * FROM notes WHERE deleted_at='' ORDER BY pinned DESC, id DESC"
    ).fetchall()
    return jsonify([note_dict(r) for r in rows])


@app.post("/api/notes")
def create_note():
    data = request.get_json(silent=True) or {}
    title = str(data.get("title", ""))[:200]
    body = str(data.get("body", ""))[:100000]
    tags = parse_tags(data.get("tags"))
    folder = parse_folder(data.get("folder"))
    con = db()
    cur = con.execute(
        "INSERT INTO notes (title, body, updated_at, tags, pinned, folder) VALUES (?,?,?,?,?,?)",
        (title, body, now(), json.dumps(tags, ensure_ascii=False), 1 if data.get("pinned") else 0, folder),
    )
    con.commit()
    row = con.execute("SELECT * FROM notes WHERE id=?", (cur.lastrowid,)).fetchone()
    return jsonify(note_dict(row)), 201


@app.put("/api/notes/<int:note_id>")
def update_note(note_id):
    data = request.get_json(silent=True) or {}
    con = db()
    row = con.execute("SELECT * FROM notes WHERE id=? AND deleted_at=''", (note_id,)).fetchone()
    if not row:
        return jsonify(error="Nicht gefunden"), 404
    title = str(data.get("title", row["title"]))[:200]
    body = str(data.get("body", row["body"]))[:100000]
    tags = parse_tags(data["tags"]) if "tags" in data else note_dict(row)["tags"]
    pinned = (1 if data["pinned"] else 0) if "pinned" in data else row["pinned"]
    event_id = row["event_id"]
    if "event_id" in data:
        ev = data["event_id"]
        if ev in (None, "", 0):
            event_id = None
        else:
            try:
                event_id = int(ev)
            except (TypeError, ValueError):
                return jsonify(error="Ungültiger Termin"), 400
            if not con.execute("SELECT 1 FROM events WHERE id=? AND deleted_at=''", (event_id,)).fetchone():
                return jsonify(error="Termin nicht gefunden"), 400
    # Reine Statusänderungen (anheften, verknüpfen) ändern das Bearbeitungsdatum nicht
    touched = any(k in data for k in ("title", "body", "tags"))
    folder = parse_folder(data["folder"]) if "folder" in data else row["folder"]
    con.execute(
        "UPDATE notes SET title=?, body=?, updated_at=?, tags=?, pinned=?, event_id=?, folder=? WHERE id=?",
        (title, body, now() if touched else row["updated_at"],
         json.dumps(tags, ensure_ascii=False), pinned, event_id, folder, note_id),
    )
    con.commit()
    row = con.execute("SELECT * FROM notes WHERE id=?", (note_id,)).fetchone()
    return jsonify(note_dict(row))


@app.delete("/api/notes/<int:note_id>")
def delete_note(note_id):
    con = db()
    con.execute("UPDATE notes SET deleted_at=? WHERE id=? AND deleted_at=''", (now(), note_id))
    con.commit()
    return "", 204


# ---------- Aufgaben ----------

def parse_subtasks(raw):
    if not isinstance(raw, list):
        return []
    out = []
    for it in raw[:50]:
        if not isinstance(it, dict):
            continue
        t = str(it.get("t") or "").strip()[:200]
        if t:
            out.append({"t": t, "done": bool(it.get("done"))})
    return out


def add_interval(d, freq, n):
    """Datum + n Tage/Wochen/Monate/Jahre (31.1. + 1 Monat → 28./29.2.)."""
    if freq == "daily":
        return d + timedelta(days=n)
    if freq == "weekly":
        return d + timedelta(weeks=n)
    months = n if freq == "monthly" else 12 * n
    y, m = divmod(d.month - 1 + months, 12)
    y, m = d.year + y, m + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def next_task_due(rule_json, due, done_day=None):
    """Nächstes Fälligkeitsdatum einer wiederkehrenden Aufgabe (oder None, wenn die Serie endet).
    Bei „ab Erledigung“ (from_done) zählt das Intervall vom Tag des Abhakens."""
    rule = json.loads(rule_json)
    base = date.fromisoformat(due)
    if rule.get("count") is not None and rule["count"] <= 1:
        return None, rule_json
    nxt = None
    if rule.get("from_done"):
        nxt = add_interval(done_day or local_now().date(), rule["freq"], rule.get("interval", 1))
    else:
        for d in iter_starts(base, rule):
            if d > base:
                nxt = d
                break
    if rule.get("until") and nxt.isoformat() > rule["until"]:
        return None, rule_json
    if rule.get("count") is not None:
        rule["count"] -= 1
    return nxt.isoformat(), json.dumps(rule)


def task_occurrences(r, limit=120, days=400):
    """Künftige Termine einer offenen, wiederkehrenden Aufgabe (ohne den aktuellen Fälligkeitstag)."""
    if not r["recur"] or not r["due_date"] or r["done"]:
        return []
    rule = json.loads(r["recur"])
    if rule.get("from_done"):            # hängt vom Tag des Abhakens ab – im Voraus unbekannt
        return []
    base = date.fromisoformat(r["due_date"])
    horizon = max(base, local_now().date()) + timedelta(days=days)
    until = date.fromisoformat(rule["until"]) if rule.get("until") else None
    left = rule["count"] - 1 if rule.get("count") is not None else None
    out = []
    for d in iter_starts(base, rule):
        if d <= base:
            continue
        if d > horizon or (until and d > until) or (left is not None and len(out) >= left) or len(out) >= limit:
            break
        out.append(d.isoformat())
    return out


def task_dict(r):
    try:
        subs = json.loads(r["subtasks"] or "[]")
    except ValueError:
        subs = []
    try:
        tags = json.loads(r["tags"] or "[]")
    except ValueError:
        tags = []
    return {
        "tags": tags, "occurrences": task_occurrences(r),
        "priority": r["priority"], "repeat": json.loads(r["recur"]) if r["recur"] else None,
        "subtasks": subs, "note_id": r["note_id"],
        "id": r["id"], "title": r["title"], "due_date": r["due_date"], "due_time": r["due_time"],
        "done": bool(r["done"]), "done_at": r["done_at"], "calendar_id": r["calendar_id"],
        "description": r["description"], "created_at": r["created_at"],
        "position": r["position"],
    }


def parse_task(data, con, partial_from=None):
    """Prüft Eingaben; bei partial_from (bestehende Zeile) werden fehlende Felder übernommen."""
    base = dict(partial_from) if partial_from else {
        "title": "", "due_date": "", "due_time": "", "calendar_id": None, "description": "", "done": 0,
        "priority": 0, "recur": "", "subtasks": "[]", "note_id": None, "tags": "[]"}
    out = {k: base[k] for k in ("title", "due_date", "due_time", "calendar_id", "description", "done",
                                "priority", "recur", "subtasks", "note_id", "tags")}
    if "title" in data:
        out["title"] = str(data.get("title", "")).strip()[:200]
    if not out["title"]:
        return None, "Titel fehlt"
    if "due_date" in data:
        dd = str(data.get("due_date") or "").strip()
        if dd and not valid_date(dd):
            return None, "Ungültiges Datum"
        out["due_date"] = dd
    if "due_time" in data:
        tt = str(data.get("due_time") or "").strip()
        if tt and not TIME_RE.match(tt):
            return None, "Ungültige Uhrzeit"
        out["due_time"] = tt
    if not out["due_date"]:
        out["due_time"] = ""
    if "description" in data:
        out["description"] = str(data.get("description") or "")[:5000]
    if "calendar_id" in data:
        cid = data.get("calendar_id")
        if cid in (None, ""):
            out["calendar_id"] = None
        else:
            ok = isinstance(cid, int) and con.execute(
                "SELECT 1 FROM calendars WHERE id=? AND kind='user'", (cid,)).fetchone()
            if not ok:
                return None, "Unbekannter Kalender"
            out["calendar_id"] = cid
    if "done" in data:
        out["done"] = 1 if data.get("done") else 0
    if "priority" in data:
        out["priority"] = 1 if data.get("priority") else 0
    if "repeat" in data:
        rule, err = parse_rule(data.get("repeat"), allow_done=True)
        if err:
            return None, err
        out["recur"] = rule
    if not out["due_date"]:
        out["recur"] = ""
    if "tags" in data:
        out["tags"] = json.dumps(parse_tags(data.get("tags")), ensure_ascii=False)
    if "subtasks" in data:
        out["subtasks"] = json.dumps(parse_subtasks(data.get("subtasks")), ensure_ascii=False)
    if "note_id" in data:
        nid = data.get("note_id")
        if nid in (None, "", 0):
            out["note_id"] = None
        else:
            ok = isinstance(nid, int) and con.execute(
                "SELECT 1 FROM notes WHERE id=? AND deleted_at=''", (nid,)).fetchone()
            if not ok:
                return None, "Notiz nicht gefunden"
            out["note_id"] = nid
    return out, None


@app.get("/api/tasks")
def list_tasks():
    con = db()
    rows = con.execute(
        "SELECT * FROM tasks WHERE deleted_at='' ORDER BY done, "
        "CASE WHEN due_date='' THEN 1 ELSE 0 END, due_date, due_time, id"
    ).fetchall()
    return jsonify([task_dict(r) for r in rows])


@app.post("/api/tasks")
def create_task():
    con = db()
    data = request.get_json(silent=True) or {}
    t, err = parse_task(data, con)
    if err:
        return jsonify(error=err), 400
    if "calendar_id" not in data:
        t["calendar_id"] = con.execute(
            "SELECT id FROM calendars WHERE kind='user' ORDER BY id LIMIT 1").fetchone()[0]
    stamp = now()
    cur = con.execute(
        "INSERT INTO tasks (title, due_date, due_time, done, done_at, calendar_id, description, created_at, "
        "priority, recur, subtasks, note_id, tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (t["title"], t["due_date"], t["due_time"], t["done"], stamp if t["done"] else "",
         t["calendar_id"], t["description"], stamp, t["priority"], t["recur"], t["subtasks"], t["note_id"], t["tags"]),
    )
    con.commit()
    row = con.execute("SELECT * FROM tasks WHERE id=?", (cur.lastrowid,)).fetchone()
    return jsonify(task_dict(row)), 201


@app.put("/api/tasks/<int:task_id>")
def update_task(task_id):
    con = db()
    row = con.execute("SELECT * FROM tasks WHERE id=? AND deleted_at=''", (task_id,)).fetchone()
    if not row:
        return jsonify(error="Aufgabe nicht gefunden"), 404
    data = request.get_json(silent=True) or {}
    t, err = parse_task(data, con, partial_from=row)
    if err:
        return jsonify(error=err), 400
    done_at = row["done_at"]
    rolled = False
    if t["done"] and not row["done"]:
        done_at = now()
        # Wiederkehrende Aufgabe: erledigte Kopie als Verlauf ablegen, Original rückt zum nächsten Termin
        if t["recur"] and t["due_date"]:
            nxt, new_rule = next_task_due(t["recur"], t["due_date"], local_now().date())
            if nxt:
                con.execute(
                    "INSERT INTO tasks (title, due_date, due_time, done, done_at, calendar_id, description, "
                    "created_at, priority, recur, subtasks, note_id, tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (t["title"], t["due_date"], t["due_time"], 1, done_at, t["calendar_id"], t["description"],
                     now(), t["priority"], "", t["subtasks"], t["note_id"], t["tags"]))
                t["due_date"], t["recur"], t["done"], done_at, rolled = nxt, new_rule, 0, "", True
                t["subtasks"] = json.dumps([dict(x, done=False) for x in json.loads(t["subtasks"])],
                                           ensure_ascii=False)
    elif not t["done"]:
        done_at = ""
    con.execute(
        "UPDATE tasks SET title=?, due_date=?, due_time=?, done=?, done_at=?, calendar_id=?, description=?, "
        "priority=?, recur=?, subtasks=?, note_id=?, tags=? WHERE id=?",
        (t["title"], t["due_date"], t["due_time"], t["done"], done_at, t["calendar_id"], t["description"],
         t["priority"], t["recur"], t["subtasks"], t["note_id"], t["tags"], task_id),
    )
    if "position" in data:
        try:
            pos = None if data["position"] is None else float(data["position"])
        except (TypeError, ValueError):
            return jsonify(error="Ungültige Position"), 400
        if pos is not None and not -1e9 < pos < 1e9:
            return jsonify(error="Ungültige Position"), 400
        con.execute("UPDATE tasks SET position=? WHERE id=?", (pos, task_id))
    con.commit()
    out = task_dict(con.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())
    out["rolled"] = rolled
    return jsonify(out)


@app.delete("/api/tasks/<int:task_id>")
def delete_task(task_id):
    con = db()
    con.execute("UPDATE tasks SET deleted_at=? WHERE id=? AND deleted_at=''", (now(), task_id))
    con.commit()
    return "", 204


@app.delete("/api/tasks")
def clear_done_tasks():
    """Alle erledigten Aufgaben in den Papierkorb legen."""
    con = db()
    con.execute("UPDATE tasks SET deleted_at=? WHERE done=1 AND deleted_at=''", (now(),))
    con.commit()
    return "", 204


# ---------- Anhänge ----------

# Erlaubte Dateitypen: (MIME-Typ, direkt im Browser anzeigen?)
FILE_TYPES = {
    ".png": ("image/png", True), ".jpg": ("image/jpeg", True), ".jpeg": ("image/jpeg", True),
    ".gif": ("image/gif", True), ".webp": ("image/webp", True), ".pdf": ("application/pdf", True),
    ".txt": ("text/plain", False), ".md": ("text/markdown", False), ".csv": ("text/csv", False),
    ".json": ("application/json", False), ".zip": ("application/zip", False),
    ".doc": ("application/msword", False),
    ".docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", False),
    ".xls": ("application/vnd.ms-excel", False),
    ".xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", False),
    ".ppt": ("application/vnd.ms-powerpoint", False),
    ".pptx": ("application/vnd.openxmlformats-officedocument.presentationml.presentation", False),
    ".odt": ("application/vnd.oasis.opendocument.text", False),
    ".ods": ("application/vnd.oasis.opendocument.spreadsheet", False),
}
IMAGE_MAGIC = {
    ".png": (b"\x89PNG\r\n\x1a\n",), ".jpg": (b"\xff\xd8\xff",), ".jpeg": (b"\xff\xd8\xff",),
    ".gif": (b"GIF87a", b"GIF89a"), ".webp": (b"RIFF",), ".pdf": (b"%PDF",),
}


def clean_filename(name):
    name = os.path.basename(str(name).replace("\\", "/"))
    name = re.sub(r"[\x00-\x1f\x7f<>:\"|?*]", "", name).strip(" .")
    if len(name) > 120:
        stem, ext = os.path.splitext(name)
        name = stem[: 120 - len(ext)] + ext
    return name or "datei"


def attachment_dict(r):
    ext = os.path.splitext(r["name"])[1].lower()
    return {
        "id": r["id"], "name": r["name"], "mime": r["mime"], "size": r["size"],
        "url": f"/api/files/{r['id']}",
        "image": r["mime"].startswith("image/"),
        "inline": FILE_TYPES.get(ext, ("", False))[1],
    }


@app.post("/api/uploads")
def upload_file():
    f = request.files.get("file")
    if not f or not f.filename:
        return jsonify(error="Keine Datei"), 400
    name = clean_filename(f.filename)
    ext = os.path.splitext(name)[1].lower()
    if ext not in FILE_TYPES:
        return jsonify(error="Dateityp nicht erlaubt (Bilder, PDF, Office- und Textdateien, ZIP)."), 400
    data = f.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        return jsonify(error="Datei ist zu groß (maximal 15 MB)."), 413
    if not data:
        return jsonify(error="Datei ist leer"), 400
    magics = IMAGE_MAGIC.get(ext)
    if magics and not any(data.startswith(m) for m in magics):
        return jsonify(error="Der Dateiinhalt passt nicht zur Endung."), 400
    if ext == ".webp" and data[8:12] != b"WEBP":
        return jsonify(error="Der Dateiinhalt passt nicht zur Endung."), 400
    note_id = request.form.get("note_id", type=int)
    con = db()
    if note_id is not None and not con.execute("SELECT 1 FROM notes WHERE id=?", (note_id,)).fetchone():
        note_id = None
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    stored = secrets.token_hex(16) + ext
    with open(os.path.join(UPLOAD_DIR, stored), "wb") as out:
        out.write(data)
    cur = con.execute(
        "INSERT INTO attachments (note_id, name, stored, mime, size, created_at) VALUES (?,?,?,?,?,?)",
        (note_id, name, stored, FILE_TYPES[ext][0], len(data), now()),
    )
    con.commit()
    row = con.execute("SELECT * FROM attachments WHERE id=?", (cur.lastrowid,)).fetchone()
    return jsonify(attachment_dict(row)), 201


@app.get("/api/files/<int:file_id>")
def get_file(file_id):
    row = db().execute("SELECT * FROM attachments WHERE id=?", (file_id,)).fetchone()
    if not row:
        abort(404)
    ext = os.path.splitext(row["name"])[1].lower()
    inline = FILE_TYPES.get(ext, ("", False))[1]
    resp = send_from_directory(
        UPLOAD_DIR, row["stored"], mimetype=row["mime"],
        as_attachment=not inline, download_name=row["name"],
    )
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Cache-Control"] = "private, max-age=86400"
    return resp


def drop_attachments(con, note_ids):
    """Dateien endgültig gelöschter Notizen entfernen (außer eine andere Notiz verweist noch darauf)."""
    if not note_ids:
        return
    drop = set(note_ids)
    keep = set()
    for r in con.execute("SELECT id, body FROM notes").fetchall():
        if r["id"] not in drop:
            keep.update(int(x) for x in re.findall(r"/api/files/(\d+)", r["body"] or ""))
    for nid in note_ids:
        for a in con.execute("SELECT * FROM attachments WHERE note_id=?", (nid,)).fetchall():
            if a["id"] in keep:
                continue
            try:
                os.remove(os.path.join(UPLOAD_DIR, a["stored"]))
            except OSError:
                pass
            con.execute("DELETE FROM attachments WHERE id=?", (a["id"],))


# ---------- Papierkorb ----------

def purge_trash(con, everything=False):
    cutoff = (local_now() - timedelta(days=TRASH_DAYS)).isoformat(timespec="seconds")
    cond = "deleted_at <> ''" if everything else "deleted_at <> '' AND deleted_at < ?"
    args = () if everything else (cutoff,)
    ids = [r[0] for r in con.execute(f"SELECT id FROM notes WHERE {cond}", args)]
    drop_attachments(con, ids)
    con.execute(f"DELETE FROM notes WHERE {cond}", args)
    ev = [r[0] for r in con.execute(f"SELECT id FROM events WHERE {cond}", args)]
    for eid in ev:
        con.execute("UPDATE notes SET event_id=NULL WHERE event_id=?", (eid,))
    con.execute(f"DELETE FROM events WHERE {cond}", args)
    con.execute(f"DELETE FROM tasks WHERE {cond}", args)
    con.commit()


@app.get("/api/trash")
def list_trash():
    con = db()
    purge_trash(con)
    notes = [
        {"id": r["id"], "title": r["title"], "snippet": r["body"][:120], "deleted_at": r["deleted_at"]}
        for r in con.execute("SELECT * FROM notes WHERE deleted_at <> '' ORDER BY deleted_at DESC")
    ]
    events = [
        {"id": r["id"], "title": r["title"], "date": r["date"], "time": r["time"],
         "recurring": bool(r["recur"]), "deleted_at": r["deleted_at"]}
        for r in con.execute("SELECT * FROM events WHERE deleted_at <> '' ORDER BY deleted_at DESC")
    ]
    tasks = [
        {"id": r["id"], "title": r["title"], "due_date": r["due_date"], "done": bool(r["done"]),
         "deleted_at": r["deleted_at"]}
        for r in con.execute("SELECT * FROM tasks WHERE deleted_at <> '' ORDER BY deleted_at DESC")
    ]
    return jsonify(notes=notes, events=events, tasks=tasks, days=TRASH_DAYS)


@app.post("/api/trash/restore")
def restore_trash():
    data = request.get_json(silent=True) or {}
    kind, ident = data.get("type"), data.get("id")
    if kind not in ("note", "event", "task") or not isinstance(ident, int):
        return jsonify(error="Ungültige Angabe"), 400
    con = db()
    table = {"note": "notes", "event": "events", "task": "tasks"}[kind]
    cur = con.execute(f"UPDATE {table} SET deleted_at='' WHERE id=? AND deleted_at <> ''", (ident,))
    con.commit()
    if not cur.rowcount:
        return jsonify(error="Nicht gefunden"), 404
    return jsonify(ok=True)


@app.delete("/api/trash/<kind>/<int:ident>")
def delete_trash_item(kind, ident):
    if kind not in ("note", "event", "task"):
        abort(404)
    con = db()
    if kind == "task":
        con.execute("DELETE FROM tasks WHERE id=? AND deleted_at <> ''", (ident,))
    elif kind == "note":
        if con.execute("SELECT 1 FROM notes WHERE id=? AND deleted_at <> ''", (ident,)).fetchone():
            drop_attachments(con, [ident])
            con.execute("DELETE FROM notes WHERE id=?", (ident,))
    else:
        if con.execute("SELECT 1 FROM events WHERE id=? AND deleted_at <> ''", (ident,)).fetchone():
            con.execute("UPDATE notes SET event_id=NULL WHERE event_id=?", (ident,))
            con.execute("DELETE FROM events WHERE id=?", (ident,))
    con.commit()
    return "", 204


@app.delete("/api/trash")
def empty_trash():
    purge_trash(db(), everything=True)
    return "", 204


# ---------- iCalendar: Feed und Import ----------

def get_setting(con, key):
    r = con.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r[0] if r else None


def set_setting(con, key, value):
    con.execute("INSERT INTO settings (key, value) VALUES (?,?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))
    con.commit()


def ical_token(con, regenerate=False):
    tok = get_setting(con, "ical_token")
    if not tok or regenerate:
        tok = secrets.token_urlsafe(24)
        set_setting(con, "ical_token", tok)
    return tok


def ical_escape(s):
    return (str(s).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
            .replace("\r\n", "\\n").replace("\n", "\\n").replace("\r", ""))


def ical_fold(line):
    if len(line.encode("utf-8")) <= 75:
        return line
    out, cur, limit = [], b"", 75
    for ch in line:
        cb = ch.encode("utf-8")
        if len(cur) + len(cb) > limit:
            out.append(cur.decode("utf-8"))
            cur, limit = cb, 74
        else:
            cur += cb
    out.append(cur.decode("utf-8"))
    return "\r\n ".join(out)


WD_ICAL = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]


def dt_local(d, t):
    return d.strftime("%Y%m%d") + "T" + t.replace(":", "") + "00"


def build_vevent(r, stamp, tzid=None, uid=None, alarms=True):
    d = date.fromisoformat(r["date"])
    e = date.fromisoformat(r["end_date"] or r["date"])
    allday = not r["time"]
    tzp = f";TZID={tzid}" if tzid else ""
    L = ["BEGIN:VEVENT", f"UID:{uid or r['uid'] or str(r['id']) + '@organizer'}", f"DTSTAMP:{stamp}"]
    if allday:
        L.append("DTSTART;VALUE=DATE:" + d.strftime("%Y%m%d"))
        L.append("DTEND;VALUE=DATE:" + (e + timedelta(days=1)).strftime("%Y%m%d"))
    else:
        L.append(f"DTSTART{tzp}:" + dt_local(d, r["time"]))
        if r["end_time"]:
            L.append(f"DTEND{tzp}:" + dt_local(e, r["end_time"]))
        elif e > d:
            L.append(f"DTEND{tzp}:" + dt_local(e, r["time"]))
    L.append("SUMMARY:" + ical_escape(r["title"]))
    if r["description"]:
        L.append("DESCRIPTION:" + ical_escape(r["description"]))
    if r["location"]:
        L.append("LOCATION:" + ical_escape(r["location"]))
    if r["recur"]:
        rule = json.loads(r["recur"])
        parts = ["FREQ=" + rule["freq"].upper(), f"INTERVAL={rule.get('interval', 1)}"]
        if rule["freq"] == "weekly" and rule.get("byweekday"):
            parts.append("BYDAY=" + ",".join(WD_ICAL[i] for i in rule["byweekday"]))
        if rule.get("until"):
            u = date.fromisoformat(rule["until"]).strftime("%Y%m%d")
            if allday:
                parts.append("UNTIL=" + u)
            elif tzid:                                         # mit Zeitzone muss UNTIL in UTC stehen
                end_local = datetime.combine(date.fromisoformat(rule["until"]), datetime.max.time().replace(microsecond=0))
                tz = get_tz(tzid)
                parts.append("UNTIL=" + end_local.replace(tzinfo=tz).astimezone(get_tz("UTC")).strftime("%Y%m%dT%H%M%SZ"))
            else:
                parts.append("UNTIL=" + u + "T235959")
        if rule.get("count"):
            parts.append(f"COUNT={rule['count']}")
        parts.append("WKST=MO")
        L.append("RRULE:" + ";".join(parts))
        for x in json.loads(r["exdates"] or "[]"):
            xd = date.fromisoformat(x)
            L.append("EXDATE;VALUE=DATE:" + xd.strftime("%Y%m%d") if allday
                     else f"EXDATE{tzp}:" + dt_local(xd, r["time"]))
    for m in (json.loads(r["reminders"] or "[]") if alarms else []):
        # Minuten vor Beginn (bei Ganztägigem vor 0:00 Uhr; negativ = danach)
        trig = f"-PT{m}M" if m > 0 else ("PT0M" if m == 0 else f"PT{-m}M")
        L += ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + ical_escape(r["title"]),
              "TRIGGER:" + trig, "END:VALARM"]
    L.append("END:VEVENT")
    return L


def vtimezone(name):
    """VTIMEZONE für die eigene Zeitzone (feste Zone oder EU-Sommerzeit). → Zeilen oder [] (dann ohne Zeitzone)"""
    tz = get_tz(name)
    if not tz:
        return []
    y = local_now().year
    jan, jul = datetime(y, 1, 15, 12, tzinfo=tz).utcoffset(), datetime(y, 7, 15, 12, tzinfo=tz).utcoffset()
    off = lambda td: ("+" if td >= timedelta(0) else "-") + f"{abs(int(td.total_seconds())) // 3600:02d}{abs(int(td.total_seconds())) // 60 % 60:02d}"
    if jan == jul:
        return ["BEGIN:VTIMEZONE", f"TZID:{name}", "BEGIN:STANDARD", "DTSTART:19700101T000000",
                f"TZOFFSETFROM:{off(jan)}", f"TZOFFSETTO:{off(jan)}", "END:STANDARD", "END:VTIMEZONE"]
    if not name.startswith("Europe/") or jul <= jan:
        return []
    # EU: Umstellung am letzten Sonntag im März/Oktober um 01:00 UTC
    h_dst = 1 + int(jan.total_seconds()) // 3600
    h_std = 1 + int(jul.total_seconds()) // 3600
    return ["BEGIN:VTIMEZONE", f"TZID:{name}",
            "BEGIN:DAYLIGHT", f"DTSTART:19700329T{h_dst:02d}0000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
            f"TZOFFSETFROM:{off(jan)}", f"TZOFFSETTO:{off(jul)}", "END:DAYLIGHT",
            "BEGIN:STANDARD", f"DTSTART:19701025T{h_std:02d}0000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
            f"TZOFFSETFROM:{off(jul)}", f"TZOFFSETTO:{off(jan)}", "END:STANDARD", "END:VTIMEZONE"]


@app.get("/api/events/<int:event_id>/ics")
def event_share_ics(event_id):
    """Ein Termin zum Weitergeben: ohne Erinnerungen und Kalendernamen; ?date= nur dieser Termin einer Serie."""
    r = db().execute("SELECT * FROM events WHERE id=? AND deleted_at=''", (event_id,)).fetchone()
    if not r:
        abort(404)
    row = dict(r)
    uid = None
    occ = valid_date(request.args.get("date", "")) if request.args.get("date") else None
    if occ and row["recur"]:
        d0, e0 = date.fromisoformat(row["date"]), date.fromisoformat(row["end_date"] or row["date"])
        row.update(date=occ.isoformat(), end_date=(occ + (e0 - d0)).isoformat(), recur="", exdates="[]")
        base_uid = r["uid"] or f"{r['id']}@organizer"
        local, at, dom = base_uid.partition("@")
        uid = f"{local}-{occ.strftime('%Y%m%d')}{at}{dom}"
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    tzl = vtimezone(APP_TZ_NAME) if row["time"] else []
    L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Organizer//DE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"] + tzl
    L += build_vevent(row, stamp, tzid=APP_TZ_NAME if tzl else None, uid=uid, alarms=False)
    L.append("END:VCALENDAR")
    body = "\r\n".join(ical_fold(x) for x in L) + "\r\n"
    from urllib.parse import quote
    name = re.sub(r"[^\w\- ]+", "", row["title"]).strip()[:60] or "Termin"
    resp = Response(body, mimetype="text/calendar; charset=utf-8")
    resp.headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(name + '.ics')}"
    return resp


def build_vtodo(r, stamp):
    L = ["BEGIN:VTODO", f"UID:task-{r['id']}@organizer", f"DTSTAMP:{stamp}",
         "SUMMARY:" + ical_escape(r["title"])]
    if r["description"]:
        L.append("DESCRIPTION:" + ical_escape(r["description"]))
    if r["due_date"]:
        d = date.fromisoformat(r["due_date"])
        if r["due_time"]:
            L.append("DUE:" + dt_local(d, r["due_time"]))
        else:
            L.append("DUE;VALUE=DATE:" + d.strftime("%Y%m%d"))
    if r["priority"]:
        L.append("PRIORITY:1")
    if r["recur"] and r["due_date"] and not json.loads(r["recur"]).get("from_done"):
        rule = json.loads(r["recur"])
        parts = ["FREQ=" + rule["freq"].upper(), f"INTERVAL={rule.get('interval', 1)}"]
        if rule["freq"] == "weekly" and rule.get("byweekday"):
            parts.append("BYDAY=" + ",".join(["MO", "TU", "WE", "TH", "FR", "SA", "SU"][d] for d in rule["byweekday"]))
        if rule.get("until"):
            parts.append("UNTIL=" + rule["until"].replace("-", ""))
        elif rule.get("count"):
            parts.append(f"COUNT={rule['count']}")
        L.append("RRULE:" + ";".join(parts))
    if r["done"]:
        L.append("STATUS:COMPLETED")
        L.append("PERCENT-COMPLETE:100")
        if r["done_at"]:
            try:
                L.append("COMPLETED:" + datetime.fromisoformat(r["done_at"]).strftime("%Y%m%dT%H%M%S"))
            except ValueError:
                pass
    else:
        L.append("STATUS:NEEDS-ACTION")
    L.append("END:VTODO")
    return L


@app.get("/calendar/<token>.ics")
def ical_feed(token):
    con = db()
    good = ical_token(con)
    if not hmac.compare_digest(token.encode(), good.encode()):
        abort(404)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Organizer//DE", "CALSCALE:GREGORIAN",
         "X-WR-CALNAME:Organizer"]
    for r in con.execute(
        "SELECT e.* FROM events e JOIN calendars c ON c.id=e.calendar_id "
        "WHERE e.deleted_at='' AND c.kind='user' ORDER BY e.id"
    ):
        L += build_vevent(r, stamp)
    for r in con.execute("SELECT * FROM tasks WHERE deleted_at='' ORDER BY id"):
        L += build_vtodo(r, stamp)
    L.append("END:VCALENDAR")
    body = "\r\n".join(ical_fold(x) for x in L) + "\r\n"
    return Response(body, mimetype="text/calendar",
                    headers={"Content-Disposition": 'inline; filename="organizer.ics"',
                             "Cache-Control": "no-cache"})


@app.get("/api/ical")
def ical_info():
    return jsonify(path=f"/calendar/{ical_token(db())}.ics")


@app.post("/api/ical/regenerate")
def ical_regenerate():
    return jsonify(path=f"/calendar/{ical_token(db(), regenerate=True)}.ics")


# --- Import ---

def ical_unfold(text):
    lines = []
    for ln in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if ln[:1] in (" ", "\t") and lines:
            lines[-1] += ln[1:]
        else:
            lines.append(ln)
    return lines


def ical_prop(line):
    head, _, value = line.partition(":")
    parts = head.split(";")
    params = {}
    for p in parts[1:]:
        k, _, v = p.partition("=")
        params[k.upper()] = v.strip('"')
    return parts[0].upper(), params, value


def ical_text(v):
    return re.sub(r"\\(.)", lambda m: "\n" if m.group(1) in "nN" else m.group(1), v)


def get_tz(name):
    if ZoneInfo is None or not name:
        return None
    try:
        return ZoneInfo(name)
    except Exception:
        return None


def ical_dt(value, params):
    """Datum/Uhrzeit lesen. Rückgabe: (date, 'HH:MM' oder '', ist_nur_datum)."""
    v = value.strip()
    m = re.match(r"^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z?))?$", v)
    if not m:
        return None
    y, mo, d = int(m[1]), int(m[2]), int(m[3])
    try:
        day = date(y, mo, d)
    except ValueError:
        return None
    if m[4] is None:
        return day, "", True
    dt = datetime(y, mo, d, int(m[4]), int(m[5]))
    target = get_tz(APP_TZ_NAME)
    src = None
    if m[7] == "Z":
        src = get_tz("UTC")
    elif params.get("TZID"):
        src = get_tz(params["TZID"])
    if target and src:
        dt = dt.replace(tzinfo=src).astimezone(target).replace(tzinfo=None)
    return dt.date(), dt.strftime("%H:%M"), False


def trigger_minutes(v):
    """Minuten vor Beginn aus einem TRIGGER (positiv = vorher, negativ = danach); None, wenn unbrauchbar."""
    m = re.match(r"^([+-]?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$", v.strip())
    if not m or not any(m.groups()[1:]) and "0" not in v:
        return None
    w, d, h, mi = (int(x or 0) for x in m.groups()[1:])
    total = w * 10080 + d * 1440 + h * 60 + mi
    return total if m.group(1) == "-" else -total


def parse_ical(text, con):
    """Termine (VEVENT) einer .ics-Datei lesen, ohne etwas zu speichern. → (Liste, Zähler)"""
    res = {"duplicates": 0, "skipped": 0, "simplified": 0}
    events, cur, alarm = [], None, False
    for line in ical_unfold(text):
        up = line.strip().upper()
        if up == "BEGIN:VEVENT":
            cur, alarm = {"props": [], "triggers": []}, False
        elif up == "END:VEVENT":
            if cur is not None:
                events.append(cur)
            cur = None
        elif cur is not None:
            if up == "BEGIN:VALARM":
                alarm = True
            elif up == "END:VALARM":
                alarm = False
            elif alarm:
                name, _, val = ical_prop(line)
                if name == "TRIGGER" and not re.match(r"^\d{8}T", val.strip()):
                    cur["triggers"].append(val)
            elif line.strip():
                cur["props"].append(ical_prop(line))
    items = []
    for ev in events[:2000]:
        props = {}
        exdates = []
        for name, params, val in ev["props"]:
            if name == "EXDATE":
                for part in val.split(","):
                    r = ical_dt(part, params)
                    if r:
                        exdates.append(r[0].isoformat())
            else:
                props.setdefault(name, (params, val))
        if "RECURRENCE-ID" in props or "DTSTART" not in props:
            res["skipped"] += 1
            continue
        uid = props.get("UID", ({}, ""))[1].strip()[:200]
        start = ical_dt(props["DTSTART"][1], props["DTSTART"][0])
        if not start:
            res["skipped"] += 1
            continue
        sd, st, allday = start
        ed, et = sd, ""
        if "DTEND" in props:
            end = ical_dt(props["DTEND"][1], props["DTEND"][0])
            if end:
                if allday:
                    ed = max(sd, end[0] - timedelta(days=1))
                else:
                    ed, et = end[0], end[1]
                    if ed < sd or (ed == sd and et and et < st):
                        ed, et = sd, ""
        elif "DURATION" in props and not allday:
            dm = re.match(r"^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?", props["DURATION"][1].strip())
            if dm and any(dm.groups()):
                w, dd, hh, mi = (int(x or 0) for x in dm.groups())
                end_dt = datetime.combine(sd, datetime.strptime(st, "%H:%M").time()) + timedelta(weeks=w, days=dd, hours=hh, minutes=mi)
                ed, et = end_dt.date(), end_dt.strftime("%H:%M")
        rule_raw, simplified = None, False
        if "RRULE" in props:
            kv = dict(p.partition("=")[::2] for p in props["RRULE"][1].upper().split(";") if p)
            freq = kv.get("FREQ", "").lower()
            fancy = any(k in kv for k in ("BYMONTHDAY", "BYSETPOS", "BYMONTH", "BYYEARDAY", "BYWEEKNO", "BYHOUR", "BYMINUTE"))
            days = [x for x in kv.get("BYDAY", "").split(",") if x]
            if freq in FREQS and not fancy and (freq == "weekly" or not days) \
                    and all(x in WD_ICAL for x in days):
                rule_raw = {"freq": freq, "interval": kv.get("INTERVAL") or 1}
                if freq == "weekly":
                    rule_raw["byweekday"] = [WD_ICAL.index(x) for x in days]
                if kv.get("COUNT"):
                    rule_raw["count"] = kv["COUNT"]
                if kv.get("UNTIL"):
                    u = ical_dt(kv["UNTIL"], {})
                    if u:
                        rule_raw["until"] = u[0].isoformat()
            else:
                simplified = True
        recur, err = parse_rule(rule_raw)
        if err:
            recur, simplified = "", True
        if simplified:
            res["simplified"] += 1
        title = ical_text(props.get("SUMMARY", ({}, ""))[1]).strip()[:200] or "(ohne Titel)"
        desc = ical_text(props.get("DESCRIPTION", ({}, ""))[1])[:5000]
        loc = re.sub(r"\s+", " ", ical_text(props.get("LOCATION", ({}, ""))[1])).strip()[:300]
        rems = sorted({x for x in (trigger_minutes(t) for t in ev["triggers"]) if x is not None
                       and (-1439 if allday else 0) <= x <= REM_MAX}, reverse=True)[:5]
        exists = None
        if uid:
            row = con.execute("SELECT id FROM events WHERE uid=? AND deleted_at=''", (uid,)).fetchone()
            exists = row["id"] if row else None
        if exists:
            res["duplicates"] += 1
        items.append({
            "title": title, "date": sd.isoformat(), "end_date": ed.isoformat(), "time": st, "end_time": et if st else "",
            "recur": recur, "repeat": json.loads(recur) if recur else None, "exdates": sorted(set(exdates)) if recur else [],
            "description": desc, "location": loc, "uid": uid, "reminders": rems,
            "reminder": (max(rems) if rems else -1) if not allday else -1, "simplified": simplified, "exists": exists,
        })
    res["skipped"] += max(0, len(events) - 2000)
    return items, res


def import_ical(text, cal_id, con):
    items, res = parse_ical(text, con)
    res["imported"] = 0
    ids = []
    for it in items:
        if it["exists"]:
            continue
        cur = con.execute(
            "INSERT INTO events (calendar_id, title, date, end_date, time, end_time, recur, exdates, "
            "description, reminder, reminders, uid, location) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (cal_id, it["title"], it["date"], it["end_date"], it["time"], it["end_time"], it["recur"],
             json.dumps(it["exdates"]), it["description"], it["reminder"], json.dumps(it["reminders"]), it["uid"], it["location"]),
        )
        ids.append(cur.lastrowid)
        res["imported"] += 1
    con.commit()
    res["ids"] = ids
    return res


def _ics_text_from_request():
    """.ics aus einer hochgeladenen Datei oder aus JSON {text}. → (text, Fehlerantwort)"""
    f = request.files.get("file")
    if f:
        raw = f.read(2 * 1024 * 1024 + 1)
    else:
        raw = str((request.get_json(silent=True) or {}).get("text") or "").encode()
    if not raw:
        return None, (jsonify(error="Keine Datei"), 400)
    if len(raw) > 2 * 1024 * 1024:
        return None, (jsonify(error="Datei ist zu groß (maximal 2 MB)."), 413)
    text = raw.decode("utf-8-sig", errors="replace")
    if "BEGIN:VCALENDAR" not in text.upper() and "BEGIN:VEVENT" not in text.upper():
        return None, (jsonify(error="Das ist keine gültige .ics-Datei."), 400)
    return text, None


@app.post("/api/ical/parse")
def ical_parse():
    text, bad = _ics_text_from_request()
    if bad:
        return bad
    items, res = parse_ical(text, db())
    for it in items:
        it.pop("recur", None)
    return jsonify(events=items, **res)


@app.post("/api/ical/import")
def ical_import():
    text, bad = _ics_text_from_request()
    if bad:
        return bad
    con = db()
    cal_id = request.form.get("calendar_id", type=int) or (request.get_json(silent=True) or {}).get("calendar_id")
    cal = con.execute("SELECT kind FROM calendars WHERE id=?", (cal_id,)).fetchone() if cal_id else None
    if not cal or cal["kind"] != "user":
        return jsonify(error="Ungültiger Kalender"), 400
    return jsonify(import_ical(text, cal_id, con))

init_db()
if RESET_2FA:                                                # Notfall-Option des Add-ons
    _c = sqlite3.connect(DB_PATH)
    _c.row_factory = sqlite3.Row
    if _c.execute("SELECT 1 FROM settings WHERE key='totp_secret'").fetchone():
        clear_totp(_c)
        _c.commit()
        print("Zwei-Faktor-Anmeldung wurde über „reset_2fa“ ausgeschaltet. Bitte die Option wieder ausschalten.", flush=True)
    _c.close()
_c = sqlite3.connect(DB_PATH)
_c.row_factory = sqlite3.Row                                # Papierkorb aufräumen braucht Zeilen mit Namen
purge_trash(_c)
_c.commit()
_c.close()

import backup  # noqa: E402  (nach allen Routen laden)
import telegram_bot  # noqa: E402

backup.init(sys.modules[__name__])

telegram_bot.start(sys.modules[__name__], threads=os.environ.get("TG_THREADS", "1") != "0")

import ha_sensors  # noqa: E402
ha_sensors.init(sys.modules[__name__], telegram_bot, threads=os.environ.get("TG_THREADS", "1") != "0")

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=os.environ.get("FLASK_DEBUG") == "1")
