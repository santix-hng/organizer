import json, os, sys, threading, time, http.server, socketserver
from datetime import date, datetime, timedelta
S = os.path.dirname(os.path.abspath(__file__))
for f in ('tgt.db', 'tgt.db-journal', 'tgt.db-wal', 'tgt.db-shm', 'telegram.lock', 'secret.key'):
    try: os.remove(os.path.join(S, f))
    except OSError: pass
os.environ.setdefault('TEST_NOW', '2026-11-18T08:07:00')   # feste Testuhr; TEST_NOW='' für die echte Zeit
if not os.environ['TEST_NOW']: del os.environ['TEST_NOW']
os.environ.update(APP_PASSWORD='x', DB_PATH=os.path.join(S, 'tgt.db'), TELEGRAM_API_BASE='http://127.0.0.1:9911', TG_THREADS='0', TG_POLL='1', TZ='Europe/Berlin')
sys.path.insert(0, os.path.join(S, '..', 'organizer', 'app'))

# ---------- falscher Telegram-Server ----------
SENT, EDITS, ANSWERS, QUEUE = [], [], [], []
FAIL = {'sendMessage': 0}
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        tok, method = self.path[4:].split('/', 1)
        def out(code, obj):
            raw = json.dumps(obj).encode(); self.send_response(code); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(raw)
        if tok.startswith('999'): return out(401, {'ok': False, 'error_code': 401, 'description': 'Unauthorized'})
        if method == 'getMe': return out(200, {'ok': True, 'result': {'username': 'orgbot'}})
        if method == 'deleteWebhook': return out(200, {'ok': True, 'result': True})
        if method == 'sendMessage':
            if FAIL['sendMessage'] > 0:
                FAIL['sendMessage'] -= 1; return out(500, {'ok': False, 'description': 'kaputt'})
            SENT.append(body); return out(200, {'ok': True, 'result': {'message_id': len(SENT)}})
        if method == 'editMessageText': EDITS.append(body); return out(200, {'ok': True, 'result': True})
        if method == 'answerCallbackQuery': ANSWERS.append(body); return out(200, {'ok': True, 'result': True})
        if method == 'getUpdates':
            end = time.time() + 1
            while time.time() < end and not QUEUE: time.sleep(0.05)
            items = [QUEUE.pop(0) for _ in range(len(QUEUE))]
            return out(200, {'ok': True, 'result': items})
        out(404, {'ok': False, 'description': 'unbekannt'})
class T(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True; allow_reuse_address = True
srv = T(('127.0.0.1', 9911), H); threading.Thread(target=srv.serve_forever, daemon=True).start()

import app as A, telegram_bot as tb
bad = 0
def ok(c, m):
    global bad
    print(('  ok: ' if c else '  FEHLER: ') + m)
    if not c: bad = 1
c = A.app.test_client()
with c.session_transaction() as s: s['auth'] = True
H_ = {'X-Requested-With': 'fetch'}
api = lambda m, p, b=None: c.open('/api/' + p, method=m, json=b, headers=H_)
def last(): return SENT[-1]['text'] if SENT else ''
c = A.app.test_client()
with c.session_transaction() as s: s['auth'] = True
api = lambda m, p, b=None: c.open('/api/' + p, method=m, json=b, headers=H_)
con = tb._con(); tb._set(con, 'tg_token', '1234567890:ABCDEFGHIJKLMNOPQRSTUVWXYZ0123'); tb._set(con, 'tg_chat', '111'); tb._set(con, 'tg_prefs', json.dumps({'digest': False})); con.close()
cal = [x for x in api('GET', 'calendars').get_json() if x['kind'] == 'user'][0]['id']
now = A.local_now().replace(second=0, microsecond=0)
iso = lambda d: d.isoformat()
cmd = lambda t, uid=[200]: (uid.__setitem__(0, uid[0] + 1), tb.handle_update({'update_id': uid[0], 'message': {'chat': {'id': 111}, 'text': t}}))
cb = lambda d, uid=[300]: (uid.__setitem__(0, uid[0] + 1), tb.handle_update({'update_id': uid[0], 'callback_query': {'id': 'k', 'data': d, 'message': {'chat': {'id': 111}, 'message_id': 5, 'text': 'x'}}}))
mkt = lambda title, **kw: api('POST', 'tasks', {'title': title, 'calendar_id': cal, **kw}).get_json()['id']
mke = lambda title, d, t='', **kw: api('POST', 'events', {'title': title, 'calendar_id': cal, 'date': d, 'end_date': kw.pop('end_date', d), 'time': t, **kw}).get_json()['id']
task = lambda i: [x for x in api('GET', 'tasks').get_json() if x['id'] == i][0]
ev = lambda i: [x for x in api('GET', 'events?from=2020-01-01&to=2035-01-01').get_json() if x['id'] == i][0]
btns = lambda m=None: [b['callback_data'] for row in (m or SENT[-1])['reply_markup']['inline_keyboard'] for b in row]


D = lambda d, h, m=0: datetime.combine(d, datetime.min.time()).replace(hour=h, minute=m)
today = now.date(); tom = today + timedelta(days=1); d5 = today + timedelta(days=5)
api('PUT', 'telegram', {'prefs': {'events': True, 'tasks': False, 'digest': False, 'evening': False, 'interim': False, 'quiet': False}})
print('Mehrere Erinnerungen')
e1 = api('POST', 'events', {'title': 'Arzt', 'calendar_id': cal, 'date': iso(d5), 'time': '10:00', 'reminders': [1440, 60, 0]}).get_json()['id']
ok(tb.tick(D(d5 - timedelta(days=1), 10, 0)) == 1 and 'Arzt' in last() and 'Morgen' in last(), '1 Tag vorher')
ok(tb.tick(D(d5 - timedelta(days=1), 10, 30)) == 0, 'nur einmal')
ok(tb.tick(D(d5, 9, 0)) == 1 and 'in 60 Min.' in last(), '1 Std. vorher')
ok(tb.tick(D(d5, 10, 0)) == 1 and 'beginnt jetzt' in last(), 'zum Beginn')
ok(tb.tick(D(d5, 10, 5)) == 0, 'alle drei je einmal')
e2 = api('POST', 'events', {'title': 'Spät', 'calendar_id': cal, 'date': iso(d5 + timedelta(days=1)), 'time': '10:00', 'reminders': [1440]}).get_json()['id']
ok(tb.tick(D(d5 + timedelta(days=1), 9, 0)) == 0, 'verpasste Erinnerung vom Vortag kommt nicht einen Tag später')
print('Ganztägig')
g = d5 + timedelta(days=3)
api('POST', 'events', {'title': 'Geburtstag Max', 'calendar_id': cal, 'date': iso(g), 'reminders': [360, -480]})
ok(tb.tick(D(g - timedelta(days=1), 17, 59)) == 0, 'vor 18:00 nichts')
ok(tb.tick(D(g - timedelta(days=1), 18, 2)) == 1 and 'Geburtstag Max' in last() and 'ganztägig' in last() and 'Morgen' in last(), 'Vortag 18:00')
ok(tb.tick(D(g, 8, 0)) == 1 and 'Heute' in last(), 'am Tag selbst 8:00')
ok(tb.tick(D(g, 9, 30)) == 0, 'danach nichts mehr')
w = today + timedelta(days=30)
api('POST', 'events', {'title': 'Weit weg', 'calendar_id': cal, 'date': iso(w), 'time': '12:00', 'reminders': [4 * 10080]})
ok(tb.tick(D(w - timedelta(days=28), 12, 0)) == 1 and 'Weit weg' in last(), 'auch 4 Wochen vorher')
print('Ort per @')
cmd('Zahnarzt Freitag 10 Uhr @ Praxis Dr. Weiß, Hauptstr. 3')
e = [x for x in api('GET', 'events?from=2020-01-01&to=2035-01-01').get_json() if x['title'] == 'Zahnarzt']
ok(len(e) == 1 and e[0]['location'] == 'Praxis Dr. Weiß, Hauptstr. 3' and e[0]['time'] == '10:00' and '📍 Praxis Dr. Weiß' in last(), 'Termin mit Ort aus „@ …“')
cmd('Milch kaufen @ Rewe morgen')
t = [x for x in api('GET', 'tasks').get_json() if x['title'] == 'Milch kaufen']
ok(len(t) == 1 and t[0]['description'] == 'Ort: Rewe' and t[0]['due_date'], 'ohne Uhrzeit: Aufgabe, Ort in der Beschreibung')
cmd('Mail an max@web.de schreiben'); ok(any(x['title'] == 'Mail an max@web.de schreiben' for x in api('GET', 'tasks').get_json()), 'E-Mail-Adresse bleibt im Titel')
cmd('/hilfe'); ok('@ Praxis Müller' in last(), 'Hilfe zeigt das Beispiel')
print('Kalender per Name oder Kürzel')
uni = api('POST', 'calendars', {'name': 'Universität', 'color': '#8e4ec6', 'aliases': 'Uni'}).get_json()['id']
arb = api('POST', 'calendars', {'name': 'Arbeit', 'color': '#e5484d'}).get_json()['id']
api('PUT', f'calendars/{arb}', {'default': True})
cmd('Uni Vorlesung Elektrotechnik mittwochs 10–12 Uhr')
e = [x for x in api('GET', 'events?from=2020-01-01&to=2035-01-01').get_json() if 'Elektrotechnik' in x['title']]
ok(e and e[0]['title'] == 'Vorlesung Elektrotechnik' and e[0]['calendar_id'] == uni and e[0]['recurring'] and '🗂 Universität' in last(), 'Bot: Kürzel am Anfang → Kalender Universität, Wort entfernt')
cmd('Präsentation vorbereiten morgen')
t = [x for x in api('GET', 'tasks').get_json() if x['title'] == 'Präsentation vorbereiten']
ok(t and t[0]['calendar_id'] == arb and '🗂 Arbeit' in last(), 'Bot: ohne Treffer → Standardkalender')
cmd('universität Mensa-Karte aufladen'); t = [x for x in api('GET', 'tasks').get_json() if x['title'] == 'Mensa-Karte aufladen']
ok(t and t[0]['calendar_id'] == uni, 'Bot: voller Name, klein geschrieben')
print('Englische und kurze Befehle')
COMMANDS = []
for cc in ('/today', '/h', '/heute', '/tomorrow', '/m', '/week', '/w', '/todo', '/tasks', '/a', '/help', '/hilfe', '/H@orgbot'):
    cmd(cc); ok('kenne ich nicht' not in last(), f'{cc} bekannt')
cmd('/today'); t1 = last(); cmd('/heute'); ok(t1 == last(), '/today = /heute')
cmd('/w'); t1 = last(); cmd('/woche'); ok(t1 == last(), '/w = /woche')
cmd('/a'); ok('Offene Aufgaben' in last(), '/a zeigt Aufgaben')
cmd('/shop Hafer, Eier'); cmd('/e'); _all = last() + json.dumps(SENT[-1].get('reply_markup', {}), ensure_ascii=False); ok('Hafer' in _all and 'Eier' in _all, '/shop und /e = Einkaufsliste')
cmd('/note Reise'); ok(any(n['title'] == 'Reise' for n in api('GET', 'notes').get_json()), '/note legt Notiz an')
cmd('/n Packliste'); ok(any(n['title'] == 'Packliste' for n in api('GET', 'notes').get_json()), '/n legt Notiz an')
cmd('/add Reise Zelt mitnehmen'); n = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Reise']
ok(n and 'Zelt mitnehmen' in ([x for x in api('GET', 'notes').get_json() if x['id'] == n[0]['id']][0].get('body') or ''), '/add hängt an')
cmd('/p Reise Kocher'); ok('Kocher' in ([x for x in api('GET', 'notes').get_json() if x['id'] == n[0]['id']][0].get('body') or ''), '/p hängt an')
cmd('Kurzbefehl testen morgen'); cmd('/d Kurzbefehl'); ok(not any(x['title'] == 'Kurzbefehl testen' and not x['done'] for x in api('GET', 'tasks').get_json()), '/d hakt ab')
cmd('Zweiter Test morgen'); cmd('/move Zweiter übermorgen'); t = [x for x in api('GET', 'tasks').get_json() if x['title'] == 'Zweiter Test']
ok(t and t[0]['due_date'] == (today + timedelta(days=2)).isoformat(), '/move verschiebt')
cmd('/v Zweiter morgen'); t = [x for x in api('GET', 'tasks').get_json() if x['title'] == 'Zweiter Test']
ok(t and t[0]['due_date'] == (today + timedelta(days=1)).isoformat(), '/v verschiebt')
cmd('/x Zweiter'); ok('Zweiter' in last(), '/x fragt nach dem Löschen')
cmd('/delete Zweiter'); ok('Zweiter' in last(), '/delete fragt nach dem Löschen')
cmd('/hilfe'); ok('/today' in last() and '/h ' in last() and '/add' in last(), 'Hilfe nennt englische und kurze Befehle')
cmd('/quatsch'); ok('kenne ich nicht' in last(), 'unbekannter Befehl')
SM = []
_orig = tb.tg
def fake_tg(tok, method, params=None, timeout=15):
    if method == 'setMyCommands': SM.append(params); return True
    return _orig(tok, method, params, timeout)
tb.tg = fake_tg
tb.ensure_commands('123:abc'); tb.ensure_commands('123:abc')
ok(len(SM) == 1 and [c['command'] for c in SM[0]['commands']][:3] == ['today', 'tomorrow', 'week'] and all(len(c['command']) <= 32 for c in SM[0]['commands']), 'Befehlsmenü einmal je Token, englisch')
tb.tg = _orig
print('Bahnreise aus der DB-App')
TRIP = """Darmstadt Hbf → Rathaus, Vellmar
11.12.2026  

ICE 1670
To Bremen Hbf
From 9:58 Darmstadt Hbf, Platform 5
To 12:27 Kassel-Wilhelmshöhe, Platform 3

STR 1
To Vellmar
From 12:33 Bahnhof Wilhelmshöhe, Kassel, Bus stop E
To 13:07 Rathaus, Vellmar

View journey:
https://int.bahn.de/en/buchung/start?vbid=00000000%2D0000%2D0000%2D0000%2D000000000000"""
def trips():
    k = tb._con(); r = [dict(x) for x in k.execute("SELECT * FROM events WHERE title LIKE '🚆%' AND deleted_at='' ORDER BY id")]; k.close(); return r
cmd(TRIP); ev = trips()
ok(len(ev) == 1, 'Reise wird ein Termin')
e = ev[-1]
ok(e['title'] == '🚆 Darmstadt Hbf → Rathaus, Vellmar' and e['date'] == '2026-12-11' and e['time'] == '09:58' and e['end_date'] == '2026-12-11' and e['end_time'] == '13:07', 'Titel und Zeiten')
ok(e['location'] == 'Darmstadt Hbf, Gleis 5', 'Ort mit Gleis: ' + e['location'])
ok('ICE 1670 Richtung Bremen Hbf\n9:58 Darmstadt Hbf (Gleis 5) → 12:27 Kassel-Wilhelmshöhe (Gleis 3)' in e['description'] and 'STR 1 Richtung Vellmar\n12:33 Bahnhof Wilhelmshöhe, Kassel (Steig E) → 13:07 Rathaus, Vellmar' in e['description'] and 'Buchung: https://int.bahn.de/' in e['description'], 'Beschreibung mit Abschnitten und Link')
ok(e['calendar_id'] == A.default_calendar_id(tb._con()), 'im Standardkalender')
ok('Bahnreise angelegt' in last() and '1 Umstieg' in last() and '11.12.2026 09:58–13:07' in last() and 'Erinnerung 10 Min.' in last(), 'Bestätigung: ' + last().replace('\n', ' / '))
ok(json.loads(e['reminders']) == [10], 'Standard-Erinnerung 10 Min.')
ok(btns() == [f"undo:ev:{e['id']}"], 'mit Rückgängig')
cb(f"undo:ev:{e['id']}"); ok(not trips(), 'Rückgängig löscht den Termin')
# ohne Leerzeilen (z. B. beim Weiterleiten)
cmd('\n'.join(l for l in TRIP.split('\n') if l.strip())); ev = trips()
ok(len(ev) == 1 and ev[0]['end_time'] == '13:07' and 'STR 1 Richtung Vellmar' in ev[0]['description'], 'auch ohne Leerzeilen')
# deutsch und über Mitternacht
DE = """Berlin Hbf → München Hbf
Fr., 18.12.2026

ICE 1009
Richtung München Hbf
Ab 22:15 Berlin Hbf (tief), Gleis 1
An 05:40 München Hbf, Gleis 22

Reise ansehen:
https://www.bahn.de/buchung/start?vbid=abc"""
cmd(DE); e = trips()[-1]
ok(e['date'] == '2026-12-18' and e['time'] == '22:15' and e['end_date'] == '2026-12-19' and e['end_time'] == '05:40', 'deutsch, über Mitternacht: endet am nächsten Tag')
ok(e['location'] == 'Berlin Hbf (tief), Gleis 1' and 'ICE 1009 Richtung München Hbf' in e['description'] and '(+1 Tag)' in e['description'], 'deutsche Wörter erkannt')
ok('direkt' in last() and 'Sa, 19.12.' in last(), 'Bestätigung: direkt, Ankunftstag ' + last().replace('\n', ' / '))
# ohne Datum
n0 = len(trips())
cmd(TRIP.replace('11.12.2026', '')); ok(len(trips()) == n0 and 'fehlt das Datum' in last(), 'ohne Datum: nichts angelegt, Hinweis')
# normaler Text bleibt normal
cmd('Zugticket kaufen morgen'); ok('Aufgabe angelegt' in last(), 'normale Eingabe unverändert')
cmd('Fahrt nach Kassel von 10 bis 12 Uhr morgen'); ok('Bahnreise' not in last(), 'kein Fehlalarm bei „von … nach“')
print('Kalendereinladung (.ics) an den Bot')
ICS1 = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:einladung-42@firma.de\r\nDTSTART;TZID=Europe/Berlin:20261210T140000\r\nDTEND;TZID=Europe/Berlin:20261210T153000\r\nSUMMARY:Projektbesprechung\r\nLOCATION:Raum 3.14\r\nDESCRIPTION:Agenda folgt\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
FILES = {}
tb.download_file = lambda token, fid: FILES[fid]
doc = lambda fid, name='invite.ics', uid=[400]: (uid.__setitem__(0, uid[0] + 1), tb.handle_update({'update_id': uid[0], 'message': {'chat': {'id': 111}, 'document': {'file_id': fid, 'file_name': name, 'mime_type': 'text/calendar', 'file_size': 500}}}))
uni = api('POST', 'calendars', {'name': 'Weiterbildung', 'color': '#e0a100'}).get_json()['id']
FILES['f1'] = ICS1.encode()
n0 = len(SENT); doc('f1')
ok(len(SENT) == n0 + 1 and 'Projektbesprechung' in last() and 'Do, 10.12.2026 14:00–15:30' in last() and 'Raum 3.14' in last() and 'In welchen Kalender?' in last(), 'Bot fragt nach dem Kalender: ' + last().replace('\n', ' / '))
b = btns(); sid = b[0].split(':')[1]
ok(len(b) >= 3 and b[0] == f'ics:{sid}:{A.default_calendar_id(tb._con())}' and f'ics:{sid}:{uni}' in b and b[-1] == f'ics:{sid}:x', 'Standardkalender zuerst, Abbrechen ' + str(b))
evcount = lambda: len([x for x in api('GET', 'events?from=2026-12-01&to=2026-12-31').get_json() if x['title'] == 'Projektbesprechung'])
ok(evcount() == 0, 'noch nichts angelegt')
cb(f'ics:{sid}:{uni}')
e = [x for x in api('GET', 'events?from=2026-12-01&to=2026-12-31').get_json() if x['title'] == 'Projektbesprechung']
ok(len(e) == 1 and e[0]['calendar_id'] == uni and e[0]['time'] == '14:00' and e[0]['end_time'] == '15:30' and e[0]['location'] == 'Raum 3.14' and e[0]['reminders'] == [15], 'im gewählten Kalender angelegt, mit Erinnerung aus der Datei')
ok('Angelegt in 🗂 Weiterbildung' in EDITS[-1]['text'] and EDITS[-1]['reply_markup']['inline_keyboard'][0][0]['callback_data'] == f"undo:ev:{e[0]['id']}", 'Bestätigung mit Rückgängig')
doc('f1'); ok('gibt es schon' in last() and 'reply_markup' not in SENT[-1], 'gleiche Einladung nochmal: schon vorhanden')
cb(f"undo:ev:{e[0]['id']}"); ok(evcount() == 0, 'Rückgängig')
doc('f1'); sid = btns()[0].split(':')[1]; cb(f'ics:{sid}:x')
ok(evcount() == 0 and 'Abgebrochen' in EDITS[-1]['text'], 'Abbrechen legt nichts an')
cb(f'ics:{sid}:{uni}'); ok('abgelaufen' in EDITS[-1]['text'] and evcount() == 0, 'nach Abbrechen: Knopf wirkungslos')
# mehrere Termine
ICS3 = "BEGIN:VCALENDAR\r\n" + "".join(f"BEGIN:VEVENT\r\nUID:kurs-{i}@vhs\r\nDTSTART;VALUE=DATE:2026121{i}\r\nSUMMARY:Kurs {i}\r\nEND:VEVENT\r\n" for i in range(1, 4)) + "END:VCALENDAR\r\n"
FILES['f3'] = ICS3.encode(); doc('f3', 'kurs.ics')
ok('3 Termine' in last() and 'Kurs 1' in last() and 'ganztägig' in last(), 'mehrere: Anzahl und Liste')
sid = btns()[0].split(':')[1]; cb(f'ics:{sid}:{uni}')
kurse = lambda: [x for x in api('GET', 'events?from=2026-12-01&to=2026-12-31').get_json() if x['title'].startswith('Kurs ')]
ok(len(kurse()) == 3 and '3 Termine in 🗂 Weiterbildung' in EDITS[-1]['text'], 'alle drei angelegt')
cb(EDITS[-1]['reply_markup']['inline_keyboard'][0][0]['callback_data']); ok(len(kurse()) == 0, 'Rückgängig für alle')
FILES['bad'] = b'kein Kalender'; doc('bad'); ok('keinen Termin' in last(), 'Datei ohne Termin')
doc('f1', 'foto.jpg'); SENT[-1]  # anderer Dateityp
tb.handle_update({'update_id': 499, 'message': {'chat': {'id': 111}, 'document': {'file_id': 'x', 'file_name': 'foto.jpg', 'mime_type': 'image/jpeg'}}})
ok('.ics' in last(), 'andere Datei: Hinweis')
n1 = len(SENT); tb.handle_update({'update_id': 498, 'message': {'chat': {'id': 222}, 'document': {'file_id': 'f1', 'file_name': 'a.ics'}}}); ok(len(SENT) == n1, 'fremder Chat wird ignoriert')
print('Strecke aus RMVgo')
RMV = """My journey with RMVgo on 2026-12-04

09:14 - Walk to Darmstadt Luisenplatz, duration 4 min

Bus H towards Darmstadt-Kranichstein Kesselhutweg
09:18 Darmstadt Luisenplatz
09:29 Darmstadt Hauptbahnhof, Stop 4 Ost

RMVgo trip planner: https://www.rmv.de/shu/abc12

Date: 2026-12-04, Duration: 15 min"""
def strecken():
    k = tb._con(); r = [dict(x) for x in k.execute("SELECT * FROM events WHERE deleted_at='' AND (title LIKE '🚌%' OR title LIKE '🚋%' OR title LIKE '🚆 Darmstadt%' OR title LIKE '🚇%') ORDER BY id")]; k.close(); return r
cmd(RMV); e = strecken()[-1]
ok(e['title'] == '🚌 Darmstadt Luisenplatz → Darmstadt Hauptbahnhof' and e['date'] == '2026-12-04' and e['time'] == '09:14' and e['end_time'] == '09:29', 'Titel und Zeit ab Losgehen')
ok(e['location'] == 'Darmstadt Luisenplatz', 'Ort: Abfahrtshaltestelle')
ok(e['description'] == '9:14 Fußweg (4 Min.) zu Darmstadt Luisenplatz\n\nBus H Richtung Darmstadt-Kranichstein Kesselhutweg\n9:18 Darmstadt Luisenplatz → 9:29 Darmstadt Hauptbahnhof (Steig 4 Ost)\n\nFahrplanauskunft: https://www.rmv.de/shu/abc12', 'Beschreibung: ' + repr(e['description']))
ok('🚌 Strecke angelegt' in last() and 'direkt' in last() and '1 Fußweg' in last() and 'Fr, 4.12.2026 09:14–09:29' in last(), 'Bestätigung: ' + last().replace('\n', ' / '))
ok(btns() == [f"undo:ev:{e['id']}"], 'mit Rückgängig')
# Umstieg, Fußweg dazwischen und am Ende, Straßenbahn zuerst
RMV2 = """My journey with RMVgo on 2026-12-05
08:02 - Walk to Darmstadt Schloss, duration 2 min
Tram 4 towards Darmstadt Hauptbahnhof
08:05 Darmstadt Schloss
08:12 Darmstadt Hauptbahnhof, Platform 9
08:12 - Walk to Darmstadt Hauptbahnhof, duration 3 min
S3 towards Frankfurt (Main) Hauptbahnhof
08:21 Darmstadt Hauptbahnhof, Platform 2
08:55 Frankfurt (Main) Hauptwache, Platform 1
08:55 - Walk to Frankfurt Zeil 10, duration 6 min
RMVgo trip planner: https://www.rmv.de/shu/abc"""
cmd(RMV2); e = strecken()[-1]
ok(e['title'] == '🚋 Darmstadt Schloss → Frankfurt (Main) Hauptwache' and e['time'] == '08:02' and e['end_time'] == '09:01', 'Straßenbahn, Ende nach letztem Fußweg (09:01)')
ok('S3 Richtung Frankfurt (Main) Hauptbahnhof\n8:21 Darmstadt Hauptbahnhof (Gleis 2) → 8:55 Frankfurt (Main) Hauptwache (Gleis 1)' in e['description'] and e['description'].count('Fußweg') == 3, 'zwei Fahrten, drei Fußwege')
ok('1 Umstieg' in last() and '3 Fußwege' in last(), 'Bestätigung zählt Umstiege und Fußwege')
# deutsch, über Mitternacht, U-Bahn
DE = """Meine Verbindung mit RMVgo am 19.12.2026
23:50 - Fußweg zu Frankfurt Konstablerwache, Dauer 3 Min.
U4 Richtung Frankfurt Bockenheimer Warte
23:55 Frankfurt Konstablerwache, Gleis 1
00:07 Frankfurt Bockenheimer Warte
RMVgo Fahrplanauskunft: https://www.rmv.de/shu/x"""
cmd(DE); e = strecken()[-1]
ok(e['title'].startswith('🚇 ') and e['date'] == '2026-12-19' and e['time'] == '23:50' and e['end_date'] == '2026-12-20' and e['end_time'] == '00:07', 'deutsch, U-Bahn, über Mitternacht')
ok(e['location'] == 'Frankfurt Konstablerwache, Gleis 1' and '(+1 Tag)' in e['description'], 'Gleis und +1 Tag')
n0 = len(strecken())
cmd(RMV.replace('My journey with RMVgo on 2026-12-04\n', '').replace('Date: 2026-12-04, Duration: 15 min', ''))
ok(len(strecken()) == n0 and 'fehlt das Datum' in last(), 'ohne Datum: Hinweis, nichts angelegt')
cmd('Bus nach Richtung klären\n10:00 Zahnarzt\n11:00 Friseur'); ok('Strecke' not in last(), 'kein Fehlalarm bei Uhrzeit-Listen')
print('ALLES OK' if not bad else 'FEHLER')
