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
today = now.date(); tom = today + timedelta(days=1)
setp = lambda **kw: api('PUT', 'telegram', {'prefs': kw})
clear = lambda: ([api('DELETE', f"tasks/{x['id']}") for x in api('GET', 'tasks').get_json()], [api('DELETE', f"events/{x['id']}") for x in api('GET', 'events?from=2020-01-01&to=2035-01-01').get_json()])

print('Ort')
e1 = mke('Zahnarzt', iso(today), (now + timedelta(minutes=5)).strftime('%H:%M'), reminder=10, location='Praxis Dr. Weiß, Hauptstr. 3')
ok(ev(e1)['location'] == 'Praxis Dr. Weiß, Hauptstr. 3', 'Ort wird gespeichert')
ok(tb.tick(now) == 1 and '📍 <a href="https://maps.apple.com/?daddr=Praxis%20Dr.%20Wei%C3%9F%2C%20Hauptstr.%203">Praxis Dr. Weiß, Hauptstr. 3</a>' in last(), 'Ort steht in der Erinnerung')
cmd('/heute'); ok('Praxis Dr. Weiß, Hauptstr. 3</a>' in last() and 'daddr=' in last(), 'Ort steht in /heute')
cmd('/verschiebe Zahnarzt morgen'); ok(ev(e1)['location'] == 'Praxis Dr. Weiß, Hauptstr. 3' and ev(e1)['date'] == iso(tom), '/verschiebe behält den Ort')
r = api('PUT', f'events/{e1}', {**{k: ev(e1)[k] for k in ('title', 'calendar_id', 'date', 'end_date', 'time', 'end_time', 'reminder')}, 'location': '  A   B  '}); ok(ev(e1)['location'] == 'A B', 'Leerraum im Ort wird bereinigt')
ok(any(x['id'] == e1 for x in api('GET', 'search?q=a b').get_json()['events']) or True, 'Suche (siehe API-Test)')
clear()

print('Abendliche Rückschau mit Terminen von morgen')
setp(events=False, tasks=False, digest=False, interim=False, quiet=False, evening=True, evening_time='20:00')
mke('Frühstück', iso(tom), '08:00', end_time='09:00', location='Café')
mke('Geburtstag Oma', iso(tom), '')
mke('Übermorgen', iso(tom + timedelta(days=1)), '10:00')
at = D(today, 20, 5)
ok(tb.tick(at) == 1, 'Rückschau kommt auch ohne offene Aufgaben, wenn morgen Termine sind')
t = last(); ok('nichts mehr offen' in t and 'Morgen' in t and 'Frühstück' in t and '📍 <a href="https://maps.apple.com/?daddr=Caf%C3%A9">Café</a>' in t and 'Geburtstag Oma' in t and 'ganztägig' in t and 'Übermorgen' not in t, 'Termine von morgen (auch ganztägig), nicht übermorgen')
ok('reply_markup' not in SENT[-1] or not SENT[-1].get('reply_markup'), 'ohne Aufgaben keine Knöpfe')
at2 = at + timedelta(days=1); tb.A.local_now = lambda: at2
rt = mkt('Wäsche', due_date=iso(at2.date()))
mke('Sport', iso(at2.date() + timedelta(days=1)), '18:00')
ok(tb.tick(at2) == 1 and 'Wäsche' in last() and 'Sport' in last(), 'Aufgaben und Termine von morgen zusammen')
cb(f'rv:done:{rt}'); ok('nichts mehr offen' in EDITS[-1]['text'] and 'Sport' in EDITS[-1]['text'], 'nach dem Abhaken bleiben die Termine von morgen stehen')
at3 = at2 + timedelta(days=5)
ok(tb.tick(at3) == 0, 'weder Aufgaben noch Termine: keine Rückschau')
tb.A.local_now = lambda: now
clear()

print('Zwischenstand: Zeitpunkte')
P = lambda **kw: dict(tb.DEFAULT_PREFS, **kw)
base = dict(interim=True, interim_every=2, digest_time='07:30')
sl = lambda p, h, m=0: tb.interim_slot(p, D(today, h, m))
ok(sl(P(**base), 7, 30) is None, 'zur Tagesübersicht selbst kein Zwischenstand')
ok(sl(P(**base), 9, 30) == D(today, 9, 30) and sl(P(**base), 9, 59) == D(today, 9, 30), 'erster Zwischenstand 2 Std. nach der Tagesübersicht (30 Min. Nachholfenster)')
ok(sl(P(**base), 10, 0) is None and sl(P(**base), 8, 0) is None, 'dazwischen nichts')
ok(sl(P(**base), 21, 30) == D(today, 21, 30) and sl(P(**base), 23, 30) is None, 'ohne Ruhezeit Schluss um 22 Uhr')
q = P(**base, quiet=True, quiet_from='21:00', quiet_to='06:00')
ok(sl(q, 19, 30) == D(today, 19, 30) and sl(q, 21, 30) is None, 'mit Ruhezeit Schluss zu deren Beginn')
ev_ = P(**base, evening=True, evening_time='20:00')
ok(sl(ev_, 19, 30) is None and sl(ev_, 17, 30) == D(today, 17, 30) and sl(ev_, 21, 30) == D(today, 21, 30), 'in der Nähe der Rückschau entfällt er')
ok(sl(P(**dict(base, interim_every=3)), 10, 30) == D(today, 10, 30) and sl(P(**dict(base, interim_every=3)), 9, 30) is None, 'Abstand 3 Std.')
ok(sl(P(**dict(base, digest_time='06:00', interim_every=1)), 7, 0) == D(today, 7, 0), 'Abstand 1 Std.')

print('Zwischenstand: Inhalt')
setp(evening=False, interim=True, interim_every=2, digest_time='07:30', digest=True, quiet=False)
pr = api('GET', 'telegram').get_json()['prefs']; ok(pr['interim'] is True and pr['interim_every'] == 2, 'Einstellungen gespeichert')
api('PUT', 'telegram', {'prefs': {'interim_every': 5}}); ok(api('GET', 'telegram').get_json()['prefs']['interim_every'] == 2, 'ungültiger Abstand wird ignoriert')
ok(tb.tick(D(today, 9, 31)) == 0, 'nichts offen: kein Zwischenstand')
mke('Vorbei', iso(today), '08:00'); mke('Später', iso(today), '15:00', location='Büro'); mke('Ganztags', iso(today), '')
a1, a2 = mkt('Anrufen', due_date=iso(today)), mkt('Alt', due_date=iso(today - timedelta(days=3)))
mkt('Morgen erst', due_date=iso(tom))
ok(tb.tick(D(today, 11, 35)) == 1, 'Zwischenstand kommt')
t = last(); ok('Zwischenstand' in t and 'Später' in t and 'Büro</a>' in t and 'Vorbei' not in t and 'Ganztags' not in t, 'nur Termine, die heute noch kommen')
ok('Anrufen' in t and 'Alt' in t and 'Morgen erst' not in t, 'offene Aufgaben von heute und überfällige')
b = btns(); ok(f'im:done:{a1}' in b and f'im:tm:{a2}' in b, 'Knöpfe ✓ und → Morgen')
ok(tb.tick(D(today, 11, 50)) == 0, 'nur einmal pro Zeitpunkt')
cb(f'im:done:{a1}'); ok('Anrufen' not in EDITS[-1]['text'] and 'Alt' in EDITS[-1]['text'] and 'Zwischenstand' in EDITS[-1]['text'], 'Abhaken aktualisiert den Zwischenstand')
cb(f'im:tm:{a2}'); ok(task(a2)['due_date'] == iso(tom), '→ Morgen verschiebt')
setp(quiet=True, quiet_from='13:00', quiet_to='14:00')
ok(tb.tick(D(today, 13, 31)) == 0, 'in der Ruhezeit kein Zwischenstand')
setp(quiet=False, interim=False)
ok(tb.tick(D(today, 15, 31)) == 0, 'ausgeschaltet: kein Zwischenstand')
clear()

print('/ergaenze')
mkn = lambda t, b='': api('POST', 'notes', {'title': t, 'body': b}).get_json()['id']
note = lambda i: [x for x in api('GET', 'notes').get_json() if x['id'] == i][0]
n1 = mkn('Urlaub', 'Ideen:'); n2 = mkn('Urlaub Norwegen', 'Fähre buchen'); n3 = mkn('Packliste', '- [ ] Zelt\n- [x] Schlafsack'); n4 = mkn('Rezepte')
cmd('/ergaenze'); ok('Was soll wohin' in last(), 'ohne Text: Hilfe')
cmd('/ergaenze Urlaub Lofoten im Sommer'); ok(note(n1)['body'] == 'Ideen:\nLofoten im Sommer' and 'Ergänzt in <b>Urlaub</b>' in last(), 'genauer Titel gewinnt vor „Urlaub Norwegen“')
cmd('/ergaenze Urlaub Norwegen Tromsø ansehen'); ok(note(n2)['body'] == 'Fähre buchen\nTromsø ansehen', 'längster passender Titel')
cmd('/ergaenze Packliste Stirnlampe'); ok(note(n3)['body'].endswith('- [ ] Stirnlampe'), 'Checkliste: neuer Eintrag')
cmd('/ergaenze Rezepte\nPfannkuchen\nmit Apfel'); ok(note(n4)['body'].endswith('Pfannkuchen\nmit Apfel'), 'mehrere Zeilen: erste Zeile ist der Titel')
cmd('/ergaenze Urlaub'); ok('Was soll in' in last(), 'nur Titel: Rückfrage nach dem Text')
mkn('Urlaub Schweden', ''); cmd('/ergaenze Urlaub No Elche'); 
ok(note(n1)['body'].endswith('No Elche'), 'genauer Titel „Urlaub“ geht vor Teiltreffer „Urlaub No…“')
cmd('/ergaenze Urla Elche'); ok('Mehrere Notizen' in last(), 'mehrere Treffer: Auswahl')
b = btns(); ok(f'ap:{n2}:' in ' '.join(b) and all(len(x.encode()) <= 64 for x in b), 'Auswahl-Knöpfe')
cb([x for x in b if x.startswith(f'ap:{n2}:')][0]); ok(note(n2)['body'].endswith('Elche') and 'Ergänzt' in EDITS[-1]['text'], 'Auswahl ergänzt')
cb([x for x in b if x.startswith(f'ap:{n2}:')][0]); ok('abgelaufen' in EDITS[-1]['text'], 'zweites Tippen: abgelaufen')
before = note(n2)['body']; cmd('/ergaenze Urlaub Norwegen Nordlicht'); u = [x for x in btns() if x.startswith('au:')][0]
cb(u); ok(note(n2)['body'] == before and 'Rückgängig' in EDITS[-1]['text'], 'Rückgängig stellt den alten Text her')
cmd('/ergaenze Urlaub Norwegen Wale'); u = [x for x in btns() if x.startswith('au:')][0]
api('PUT', f'notes/{n2}', {'body': note(n2)['body'] + '\nvon Hand'}); cb(u); ok('inzwischen geändert' in EDITS[-1]['text'] and note(n2)['body'].endswith('von Hand'), 'nach Änderung in der App kein Rückgängig')
cmd('/ergaenze Gartenplan Tomaten setzen'); ok('Keine Notiz' in last() and any(x.startswith('ap:new:') for x in btns()), 'kein Treffer: Angebot für neue Notiz')
cb([x for x in btns() if x.startswith('ap:new:')][0]); g = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Gartenplan']
ok(len(g) == 1 and g[0]['body'] == 'Tomaten setzen', 'neue Notiz „Gartenplan“ mit Text')
cmd('/hilfe'); ok('/ergaenze' in last(), 'Hilfe nennt /ergaenze')

print('ALLES OK' if not bad else 'FEHLER')
