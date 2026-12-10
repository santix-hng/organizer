import os, sys, shutil, time, importlib, sqlite3
S = os.path.dirname(os.path.abspath(__file__)); D = S + "/api9"
shutil.rmtree(D, ignore_errors=True); os.makedirs(D)
os.environ.setdefault('TEST_NOW', '2026-11-18T08:07:00')
os.environ.update(APP_PASSWORD="geheim123", APP_USERNAME="Max", DB_PATH=D + "/organizer.db", TG_THREADS="0", APP_RESET_2FA="0")
sys.path.insert(0, S + "/../organizer/app"); import app as A
H = {"X-Requested-With": "fetch"}
bad = 0
def ck(cond, msg):
    global bad; print(("  ok: " if cond else "  FEHLER: ") + msg); bad += (not cond)
now_code = lambda secret, d=0: A.totp_code(secret, int(time.time()) // 30 + d)
A._time.sleep = lambda s: None          # Wartezeit bei Fehlversuchen im Test überspringen

print("Benutzername")
c = A.app.test_client()
r = c.get("/login"); ck(b'name="username"' in r.data and b'autocomplete="current-password"' in r.data, "Login fragt Benutzername ab")
r = c.post("/login", data={"username": "max", "password": "geheim123"}, headers=H); ck(r.get_json() == {"ok": True}, "Benutzername ohne Groß-/Kleinschreibung")
ck(c.get("/api/account").get_json()["username"] == "Max", "Konto zeigt Benutzernamen")
c2 = A.app.test_client()
r = c2.post("/login", data={"username": "moritz", "password": "geheim123"}, headers=H); ck(r.status_code == 401 and "Benutzername oder Passwort" in r.get_json()["error"], "falscher Benutzername")
r = c2.post("/login", data={"username": "Max", "password": "falsch"}, headers=H); ck(r.status_code == 401 and "Benutzername oder Passwort" in r.get_json()["error"], "falsches Passwort, gleiche Meldung")
A.FAILS.clear()

print("Zwei-Faktor einrichten")
ck(c.get("/api/account").get_json()["totp"] is False, "anfangs aus")
r = c.post("/api/account/totp/setup", json={}, headers=H).get_json(); sec = r["secret"]
ck(len(sec) == 32 and r["uri"].startswith("otpauth://totp/Organizer%3AMax?secret=" + sec) and "issuer=Organizer" in r["uri"], "Schlüssel und otpauth-Adresse")
r = c.post("/api/account/totp/enable", json={"code": "000000" if now_code(sec) != "000000" else "111111"}, headers=H)
ck(r.status_code == 400 and c.get("/api/account").get_json()["totp"] is False, "falscher Code: bleibt aus")
A.FAILS.clear()
other = A.app.test_client(); other.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H)
ck(other.get("/api/tasks").status_code == 200, "zweites Gerät angemeldet")
r = c.post("/api/account/totp/enable", json={"code": now_code(sec)}, headers=H).get_json()
codes = r["codes"]
ck(r["ok"] and len(codes) == 10 and all(len(x) == 9 and x[4] == "-" for x in codes) and len(set(codes)) == 10, "eingeschaltet, 10 Notfall-Codes")
ck(c.get("/api/tasks").status_code == 200, "dieses Gerät bleibt angemeldet")
ck(other.get("/api/tasks").status_code == 401, "anderes Gerät ist abgemeldet")
con = sqlite3.connect(D + "/organizer.db")
ck(not any(x in (con.execute("SELECT value FROM settings WHERE key='totp_recovery'").fetchone()[0]) for x in codes), "Notfall-Codes nur als Prüfsumme gespeichert")
con.close()
a = c.get("/api/account").get_json(); ck(a["totp"] and a["recovery_left"] == 10, "Konto: an, 10 Codes")

print("Anmelden mit Code")
d = A.app.test_client()
r = d.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H); ck(r.get_json() == {"need_code": True}, "nach Passwort: Code nötig")
ck(d.get("/api/tasks").status_code == 401, "ohne Code nicht angemeldet")
r = d.get("/login"); ck(b'name="code"' in r.data and b'one-time-code' in r.data and b'name="password"' not in r.data, "Login-Seite zeigt Code-Schritt")
r = d.post("/login", data={"code": "12345"}, headers=H); ck(r.status_code == 401 and "Code stimmt nicht" in r.get_json()["error"], "falscher Code")
A.FAILS.clear()
# derselbe Code wie beim Einrichten gilt nicht noch einmal
time.sleep(0)
r = d.post("/login", data={"code": now_code(sec)}, headers=H)
used_again = r.status_code == 401
if used_again:
    A.FAILS.clear()
    # beim nächsten Zeitschritt geht es; im Test den Code des nächsten Schritts (+30 s Spielraum) verwenden
    r = d.post("/login", data={"code": now_code(sec, 1)}, headers=H)
ck(used_again, "ein schon benutzter Code gilt nicht noch einmal")
ck(r.get_json() == {"ok": True} and d.get("/api/tasks").status_code == 200, "mit gültigem Code angemeldet")
e = A.app.test_client(); e.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H)
r = e.post("/login", data={"code": codes[0].upper().replace("-", " ")}, headers=H); ck(r.get_json() == {"ok": True}, "Notfall-Code (auch groß/mit Leerzeichen)")
f = A.app.test_client(); f.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H)
r = f.post("/login", data={"code": codes[0]}, headers=H); ck(r.status_code == 401, "Notfall-Code nur einmal")
ck(c.get("/api/account").get_json()["recovery_left"] == 9, "9 Notfall-Codes übrig")
A.FAILS.clear()
g = A.app.test_client(); r = g.post("/login", data={"code": now_code(sec)}, headers=H); ck(r.status_code == 401 and r.get_json().get("restart"), "Code ohne Passwort-Schritt: neu anmelden")
h = A.app.test_client(); h.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H)
with h.session_transaction() as s: s["pre"] = time.time() - 400
r = h.post("/login", data={"code": codes[1]}, headers=H); ck(r.status_code == 401 and "abgelaufen" in r.get_json()["error"], "nach 5 Minuten abgelaufen")
A.FAILS.clear()
for i in range(10):
    k = A.app.test_client(); k.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H); k.post("/login", data={"code": "999999"}, headers=H)
k = A.app.test_client(); r = k.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H)
ck(r.status_code == 429, "Sperre nach vielen falschen Codes")
A.FAILS.clear()

print("Neue Notfall-Codes, andere Geräte abmelden, ausschalten")
ck(c.post("/api/account/totp/recovery", json={"code": codes[2]}, headers=H).status_code == 400, "neue Codes nur mit App-Code")
A.FAILS.clear()
con = sqlite3.connect(D + "/organizer.db"); con.execute("UPDATE settings SET value='-1' WHERE key='totp_last'"); con.commit(); con.close()
r = c.post("/api/account/totp/recovery", json={"code": now_code(sec)}, headers=H).get_json()
ck(r["ok"] and len(r["codes"]) == 10 and r["codes"][0] not in codes, "neue Notfall-Codes, alte ungültig")
new_codes = r["codes"]
ck(d.get("/api/tasks").status_code == 200, "anderes Gerät noch angemeldet")
c.post("/api/account/logout-others", json={}, headers=H)
ck(d.get("/api/tasks").status_code == 401 and c.get("/api/tasks").status_code == 200, "„Alle anderen abmelden“")
ck(c.post("/api/account/totp/disable", json={"code": "123"}, headers=H).status_code == 400, "Ausschalten nur mit Code")
A.FAILS.clear()
ck(c.post("/api/account/totp/disable", json={"code": new_codes[0]}, headers=H).get_json()["ok"], "mit Notfall-Code ausgeschaltet")
r = A.app.test_client().post("/login", data={"username": "Max", "password": "geheim123"}, headers=H); ck(r.get_json() == {"ok": True}, "danach wieder nur Passwort")

print("Bot unberührt")
import telegram_bot as tb
st, _ = tb._api("GET", "/api/tasks"); ck(st == 200, "Bot-Anfragen funktionieren nach Abmelden anderer Geräte")

print("Notfall-Option reset_2fa")
r = c.post("/api/account/totp/setup", json={}, headers=H).get_json(); sec2 = r["secret"]
c.post("/api/account/totp/enable", json={"code": now_code(sec2)}, headers=H)
ck(c.get("/api/account").get_json()["totp"], "wieder an")
os.environ["APP_RESET_2FA"] = "1"
for m in ("app", "backup", "telegram_bot"): sys.modules.pop(m, None)
import app as A2
con = sqlite3.connect(D + "/organizer.db"); con.row_factory = sqlite3.Row
ck(not A2.totp_enabled(con), "nach Neustart mit reset_2fa: aus"); con.close()
c3 = A2.app.test_client(); r = c3.post("/login", data={"username": "Max", "password": "geheim123"}, headers=H); ck(r.get_json() == {"ok": True}, "Anmeldung nur mit Passwort")
r = c3.post("/api/account/totp/setup", json={}, headers=H); ck(r.status_code == 400 and "reset_2fa" in r.get_json()["error"], "Einrichten gesperrt, solange reset_2fa an ist")
ck(c3.get("/api/account").get_json()["reset_active"], "Konto meldet reset_2fa")

print("Ohne Benutzername (wie bisher)")
os.environ.update(APP_USERNAME="", APP_RESET_2FA="0")
for m in ("app", "backup", "telegram_bot"): sys.modules.pop(m, None)
import app as A3
c4 = A3.app.test_client()
ck(b'name="username"' not in c4.get("/login").data, "kein Benutzername-Feld")
ck(c4.post("/login", data={"password": "geheim123"}, headers=H).get_json() == {"ok": True}, "nur Passwort")
print("ALLES OK" if not bad else f"FEHLER: {bad}")
