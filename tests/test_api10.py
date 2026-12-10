import os, sys, shutil, json, threading
from datetime import date
from http.server import BaseHTTPRequestHandler, HTTPServer
S = os.path.dirname(os.path.abspath(__file__)); D = S + "/api10"
shutil.rmtree(D, ignore_errors=True); os.makedirs(D)
os.environ.setdefault('TEST_NOW', '2026-11-18T08:07:00')
# nachgebautes Home Assistant
GOT, AUTH = [], {"code": 200}
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0)); body = json.loads(self.rfile.read(n))
        GOT.append((self.path, self.headers.get("Authorization"), body))
        self.send_response(AUTH["code"] if self.headers.get("Authorization") == "Bearer geheim" else 401); self.end_headers(); self.wfile.write(b"{}")
    def log_message(self, *a): pass
srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
os.environ.update(APP_PASSWORD="test", DB_PATH=D + "/organizer.db", TG_THREADS="0", HA_URL=f"http://127.0.0.1:{srv.server_port}", HA_TOKEN="geheim")
sys.path.insert(0, S + "/../organizer/app"); import app as A, telegram_bot as TB, ha_sensors as HS
c = A.app.test_client(); HDR = {"X-Requested-With": "fetch"}; c.post("/login", data={"password": "test"})
bad = 0
def ck(cond, msg):
    global bad; print(("  ok: " if cond else "  FEHLER: ") + msg); bad += (not cond)
j = lambda m, u, d=None: getattr(c, m)(u, json=d, headers=HDR)

print("Wiederholung ab Erledigung")
ck(A.add_interval(date(2027, 1, 31), "monthly", 1) == date(2027, 2, 28) and A.add_interval(date(2024, 2, 29), "yearly", 1) == date(2025, 2, 28), "Monats-/Jahresende wird abgefangen")
t = j("post", "/api/tasks", {"title": "Filter wechseln", "due_date": "2026-11-01", "repeat": {"freq": "monthly", "interval": 3, "from_done": True}}).get_json()
ck(t["repeat"] == {"freq": "monthly", "interval": 3, "from_done": True} and t["occurrences"] == [], "gespeichert, keine vorausberechneten Termine")
r = j("put", f"/api/tasks/{t['id']}", {"done": True}).get_json()
ck(r["rolled"] and r["due_date"] == "2027-02-18" and not r["done"], "abgehakt am 18.11. → nächstes Mal 18.2. (nicht 1.2.) " + r["due_date"])
hist = [x for x in j("get", "/api/tasks").get_json() if x["title"] == "Filter wechseln" and x["done"]]
ck(len(hist) == 1 and hist[0]["due_date"] == "2026-11-01", "erledigte Kopie im Verlauf")
w = j("post", "/api/tasks", {"title": "Pflanzen", "due_date": "2026-11-25", "repeat": {"freq": "weekly", "interval": 2, "byweekday": [0, 3], "from_done": True}}).get_json()
ck(w["repeat"] == {"freq": "weekly", "interval": 2, "from_done": True}, "Wochentage entfallen bei „ab Erledigung“")
ck(j("put", f"/api/tasks/{w['id']}", {"done": True}).get_json()["due_date"] == "2026-12-02", "früher erledigt (18.11.) → 2 Wochen danach")
k = j("post", "/api/tasks", {"title": "Kurs", "due_date": "2026-11-18", "repeat": {"freq": "daily", "interval": 1, "count": 2, "from_done": True}}).get_json()
r1 = j("put", f"/api/tasks/{k['id']}", {"done": True}).get_json(); r2 = j("put", f"/api/tasks/{k['id']}", {"done": True}).get_json()
ck(r1["due_date"] == "2026-11-19" and r2["done"] and not r2.get("rolled"), "Anzahl wird eingehalten")
n = j("post", "/api/tasks", {"title": "Normal", "due_date": "2026-11-01", "repeat": {"freq": "monthly", "interval": 1}}).get_json()
ck(j("put", f"/api/tasks/{n['id']}", {"done": True}).get_json()["due_date"] == "2026-12-01", "ohne „ab Erledigung“ wie bisher")
ev = j("post", "/api/events", {"title": "Ev", "date": "2026-11-20", "calendar_id": 1, "repeat": {"freq": "weekly", "interval": 1, "from_done": True}}).get_json()
ck("from_done" not in (ev.get("repeat") or {}), "bei Terminen ignoriert")
p = TB.parse_quick("Filter wechseln alle 3 Monate nach Erledigung", date(2026, 11, 18))
ck(p["title"] == "Filter wechseln" and p["repeat"] == {"freq": "monthly", "interval": 3, "from_done": True}, "Bot versteht „alle 3 Monate nach Erledigung“")
ck(TB.repeat_label({"freq": "monthly", "interval": 3, "from_done": True}) == "3 Monate nach Erledigung" and TB.repeat_label({"freq": "weekly", "interval": 1, "from_done": True}) == "1 Woche nach Erledigung", "Bot-Text")

print("Ort → Karte (Bot)")
ck(TB.loc_text("Praxis Müller, Kassel") == '\n📍 <a href="https://maps.apple.com/?daddr=Praxis%20M%C3%BCller%2C%20Kassel">Praxis Müller, Kassel</a>', "Ort als Link mit Route")
ck('href="https://maps.apple.com/?daddr=Park"' in TB.ev_line({"time": "18:00", "end_time": "", "title": "Lauf", "date": "2026-11-18", "location": "Park"}), "Tagesübersicht ebenso")

print("Home-Assistant-Sensoren")
cal = j("get", "/api/calendars").get_json(); mine = next(x for x in cal if x["kind"] == "user")
j("post", "/api/events", {"title": "Zahnarzt", "date": "2026-11-18", "time": "10:00", "end_time": "11:00", "calendar_id": mine["id"], "location": "Praxis"})
j("post", "/api/events", {"title": "Frühsport", "date": "2026-11-18", "time": "07:00", "end_time": "07:30", "calendar_id": mine["id"]})
j("post", "/api/events", {"title": "Urlaub", "date": "2026-11-17", "end_date": "2026-11-19", "calendar_id": mine["id"]})
j("post", "/api/tasks", {"title": "Steuer", "due_date": "2026-11-10"}); j("post", "/api/tasks", {"title": "Milch", "due_date": "2026-11-18", "priority": 1})
GOT.clear()
sent = HS.push(force=True)
st = {p.rsplit("/", 1)[1]: b for p, a, b in GOT}
ck(sent == 6 and all(p.startswith("/api/states/sensor.organizer_") for p, a, b in GOT) and all(a == "Bearer geheim" for p, a, b in GOT), "6 Sensoren gesendet, mit Token")
nx = st["sensor.organizer_naechster_termin"]
ck(nx["state"] == "Zahnarzt" and nx["attributes"]["beginn"] == "2026-11-18T10:00:00+01:00" and nx["attributes"]["ort"] == "Praxis" and nx["attributes"]["kalender"] == mine["name"], "nächster Termin (Frühsport ist schon vorbei) " + nx["state"])
ck(st["sensor.organizer_naechster_termin_beginn"]["state"] == "2026-11-18T10:00:00+01:00" and st["sensor.organizer_naechster_termin_beginn"]["attributes"]["device_class"] == "timestamp", "Beginn als Zeitstempel")
th = st["sensor.organizer_termine_heute"]
ck(th["state"] == 3 and [x["titel"] for x in th["attributes"]["termine"]] == ["Urlaub", "Frühsport", "Zahnarzt"], "Termine heute (mit mehrtägigem Urlaub) " + str([x["titel"] for x in th["attributes"]["termine"]]))
say = th["attributes"]["ansage"]
ck(say.startswith("Heute stehen 3 Termine an: ganztägig Urlaub, um 7 Uhr Frühsport und um 10 Uhr Zahnarzt.") and "Dazu eine Aufgabe: Milch." in say and "überfällig" in say, "Ansage: " + say)
ck(st["sensor.organizer_aufgaben_heute"]["state"] == 1 and st["sensor.organizer_aufgaben_heute"]["attributes"]["aufgaben"][0]["wichtig"], "Aufgaben heute")
ck(st["sensor.organizer_aufgaben_ueberfaellig"]["state"] == 1 and st["sensor.organizer_aufgaben_ueberfaellig"]["attributes"]["text"] == "Steuer", "überfällig")
ck(st["sensor.organizer_aufgaben_offen"]["state"] >= 4, "offen gesamt")
GOT.clear(); ck(HS.push() == 0 and not GOT, "ohne Änderung: nichts gesendet")
j("post", "/api/tasks", {"title": "Brot", "due_date": "2026-11-18"})
ck(HS._wake.is_set(), "Änderung weckt den Sender")
GOT.clear(); HS.push()
ck({p.rsplit("/", 1)[1] for p, a, b in GOT} == {"sensor.organizer_aufgaben_heute", "sensor.organizer_aufgaben_offen", "sensor.organizer_termine_heute"}, "nur geänderte Sensoren: " + str(sorted(p.rsplit('/', 1)[1] for p, a, b in GOT)))
s = j("get", "/api/ha/status").get_json(); ck(s["enabled"] and s["ok"] and len(s["entities"]) == 6, "Status: verbunden")
os.environ["HA_TOKEN"] = "falsch"; HS.push(force=True)
s = j("get", "/api/ha/status").get_json(); ck(s["ok"] is False and "401" in s["error"] and "Token" in s["error"], "falsches Token: Fehler im Status " + s["error"])
os.environ["HA_TOKEN"] = "geheim"; ck(j("post", "/api/ha/push").get_json()["sent"] == 6, "„Jetzt senden“ schickt alles")
# kein nächster Termin
con = A.sqlite3.connect(D + "/organizer.db"); con.execute("UPDATE events SET deleted_at='x'"); con.commit(); con.close()
GOT.clear(); HS.push(force=True); st = {p.rsplit("/", 1)[1]: b for p, a, b in GOT}
ck(st["sensor.organizer_naechster_termin"]["state"] == "keiner" and st["sensor.organizer_naechster_termin_beginn"]["state"] == "unknown" and st["sensor.organizer_termine_heute"]["attributes"]["ansage"].startswith("Heute stehen keine Termine an."), "ohne Termine")
os.environ["HA_SENSORS"] = "0"; ck(HS.push() == 0 and not j("get", "/api/ha/status").get_json()["enabled"], "abschaltbar")
print("ALLES OK" if not bad else f"FEHLER: {bad}")
