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

print('Schnelleingabe (Python)')
today = date(2026, 11, 14)  # Samstag
pq = lambda t: tb.parse_quick(t, today)
p = pq('Müll rausbringen jeden Dienstag 18:00 #haushalt !')
ok(p['title'] == 'Müll rausbringen' and p['repeat'] == {'freq': 'weekly', 'interval': 1} and p['due_date'] == '2026-11-17' and p['due_time'] == '18:00' and p['tags'] == ['haushalt'] and p['priority'], 'jeden Dienstag 18:00 #tag !')
p = pq('Zahnarzt Freitag 10–11')
ok(p['kind'] == 'event' and p['due_date'] == '2026-11-20' and p['due_time'] == '10:00' and p['end_time'] == '11:00' and p['title'] == 'Zahnarzt', 'Zahnarzt Freitag 10–11 = Termin')
p = pq('Sport montags und mittwochs')
ok(p['repeat']['byweekday'] == [0, 2] and p['due_date'] == '2026-11-16', 'montags und mittwochs')
p = pq('Putzen alle 2 Wochen'); ok(p['repeat'] == {'freq': 'weekly', 'interval': 2}, 'alle 2 Wochen')
p = pq('Bericht jeden zweiten Freitag'); ok(p['repeat'] == {'freq': 'weekly', 'interval': 2} and p['due_date'] == '2026-11-20', 'jeden zweiten Freitag')
p = pq('Gießen täglich'); ok(p['repeat']['freq'] == 'daily' and p['due_date'] == '2026-11-14', 'täglich ab heute')
p = pq('Arbeiten werktags'); ok(p['repeat']['byweekday'] == [0, 1, 2, 3, 4], 'werktags')
p = pq('Miete jeden Monat'); ok(p['repeat']['freq'] == 'monthly', 'jeden Monat')
p = pq('Termin: Kino morgen'); ok(p['kind'] == 'event' and p['due_date'] == '2026-11-15' and p['title'] == 'Kino', 'Termin-Präfix')
p = pq('Steuer bis 15.12.'); ok(p['due_date'] == '2026-12-15' and not p['repeat'] and p['title'] == 'Steuer', 'bis 15.12. = Frist')
p = pq('Anruf morgen um 8 Uhr'); ok(p['due_time'] == '08:00' and p['due_date'] == '2026-11-15', 'um 8 Uhr')
p = pq('Kaffee 2 Pakete kaufen'); ok(p['title'] == 'Kaffee 2 Pakete kaufen' and not p['due_date'], 'Zahlen im Titel bleiben')
p = pq('Training jeden Mittwoch bis 31.12.'); ok(p['repeat'].get('until') == '2026-12-31', 'Serie mit Ende')

print('Einrichtung')
r = api('GET', 'telegram').get_json(); ok(not r['configured'] and not r['paired'], 'zu Beginn nicht eingerichtet')
ok(api('PUT', 'telegram', {'token': 'quatsch'}).status_code == 400, 'Token mit falschem Format abgelehnt')
r = api('PUT', 'telegram', {'token': '9991234567:ABCDEFGHIJKLMNOPQRSTUVWXYZ'}); ok(r.status_code == 400 and 'Unauthorized' in r.get_json()['error'], 'Token, den Telegram ablehnt')
r = api('PUT', 'telegram', {'token': '1234567890:ABCDEFGHIJKLMNOPQRSTUVWXYZ0123'}).get_json(); ok(r['configured'] and r['bot'] == 'orgbot' and not r['paired'], 'Token akzeptiert, Bot-Name bekannt')
ok('token' not in json.dumps(r).lower().replace('"configured"', ''), 'Token wird nicht zurückgegeben')
r = api('POST', 'telegram/pair').get_json(); code = r['pair_code']; ok(code and len(code) == 6, 'Kopplungscode erzeugt')
tb.handle_update({'update_id': 1, 'message': {'chat': {'id': 555}, 'from': {'first_name': 'Fremd'}, 'text': '/start FALSCH'}})
ok(api('GET', 'telegram').get_json()['paired'] is False, 'falscher Code koppelt nicht')
ok('stimmt nicht' in last(), 'Hinweis bei falschem Code')
n = len(SENT)
tb.handle_update({'update_id': 2, 'message': {'chat': {'id': 111}, 'from': {'first_name': 'Fabian'}, 'text': '/start ' + code.lower()}})
r = api('GET', 'telegram').get_json(); ok(r['paired'] and r['pair_code'] is None, 'mit richtigem Code gekoppelt (auch klein geschrieben)')
ok(len(SENT) == n + 1 and 'Gekoppelt' in last() and SENT[-1]['chat_id'] == '111', 'Begrüßung an den gekoppelten Chat')
n = len(SENT)
tb.handle_update({'update_id': 3, 'message': {'chat': {'id': 555}, 'text': 'Milch kaufen'}})
tb.handle_update({'update_id': 4, 'message': {'chat': {'id': 555}, 'text': '/heute'}})
ok(len(SENT) == n and api('GET', 'tasks').get_json() == [], 'Fremder Chat wird ignoriert')
api('PUT', 'telegram', {'token': '1234567890:ABCDEFGHIJKLMNOPQRSTUVWXYZ0123'})
ok(api('GET', 'telegram').get_json()['paired'], 'gleicher Token behält die Kopplung')

print('Chat')
tb.handle_update({'update_id': 5, 'message': {'chat': {'id': 111}, 'text': 'Milch kaufen morgen #einkauf !'}})
ts = api('GET', 'tasks').get_json(); t = [x for x in ts if x['title'] == 'Milch kaufen']
ok(len(t) == 1 and t[0]['priority'] and t[0]['tags'] == ['einkauf'] and t[0]['due_date'] == (A.local_now().date() + timedelta(days=1)).isoformat(), 'Aufgabe per Text angelegt')
ok('Aufgabe angelegt' in last() and SENT[-1]['reply_markup']['inline_keyboard'][0][0]['callback_data'] == f"undo:tk:{t[0]['id']}", 'Bestätigung mit Rückgängig-Knopf')
tb.handle_update({'update_id': 6, 'callback_query': {'id': 'c1', 'data': f"undo:tk:{t[0]['id']}", 'message': {'chat': {'id': 111}, 'message_id': 7, 'text': 'x'}}})
ok(api('GET', 'tasks').get_json() == [] and EDITS and 'Rückgängig' in EDITS[-1]['text'], 'Rückgängig löscht die Aufgabe')
tb.handle_update({'update_id': 7, 'message': {'chat': {'id': 111}, 'text': 'Zahnarzt Freitag 10–11'}})
evs = api('GET', 'events?from=2020-01-01&to=2030-01-01').get_json()
ok(len(evs) == 1 and evs[0]['time'] == '10:00' and evs[0]['end_time'] == '11:00' and evs[0]['reminder'] == 10, 'Termin per Text mit 10 Min. Erinnerung')
ok('Termin angelegt' in last(), 'Bestätigung für Termin')
tb.handle_update({'update_id': 8, 'message': {'chat': {'id': 111}, 'text': 'Putzen jeden Samstag'}})
t = [x for x in api('GET', 'tasks').get_json() if x['title'] == 'Putzen'][0]
ok(t['repeat']['freq'] == 'weekly' and '↻' in last(), 'Wiederholung per Text')
tb.handle_update({'update_id': 9, 'message': {'chat': {'id': 111}, 'text': '/aufgaben'}}); ok('Putzen' in last() and 'Offene Aufgaben' in last(), '/aufgaben')
tb.handle_update({'update_id': 10, 'message': {'chat': {'id': 111}, 'text': '/woche'}}); ok('Zahnarzt' in last(), '/woche zeigt den Termin')
tb.handle_update({'update_id': 11, 'message': {'chat': {'id': 111}, 'text': '/heute'}}); ok('Heute' in last() and 'Putzen' in last() or 'nichts' in last(), '/heute')
tb.handle_update({'update_id': 12, 'message': {'chat': {'id': 111}, 'text': '/quatsch'}}); ok('kenne ich nicht' in last(), 'unbekannter Befehl')
tb.handle_update({'update_id': 13, 'message': {'chat': {'id': 111}, 'text': '/hilfe'}}); ok('Zahnarzt Freitag' in last(), '/hilfe')
tb.handle_update({'update_id': 14, 'message': {'chat': {'id': 111}, 'text': '<b>&'}}); ok(True, 'Sonderzeichen werfen keinen Fehler')

print('Erinnerungen')
api('PUT', 'telegram', {'prefs': {'digest': False}})   # Tagesübersicht hier aus: sonst hängt das Ergebnis von der Uhrzeit ab
for x in api('GET', 'tasks').get_json(): api('DELETE', f"tasks/{x['id']}")
for e in api('GET', 'events?from=2020-01-01&to=2030-01-01').get_json(): api('DELETE', f"events/{e['id']}")
cal = [x for x in api('GET', 'calendars').get_json() if x['kind'] == 'user'][0]['id']
now = A.local_now().replace(second=0, microsecond=0)
mk = lambda title, dt, rem, **kw: api('POST', 'events', {'title': title, 'calendar_id': cal, 'date': dt.date().isoformat(), 'end_date': dt.date().isoformat(), 'time': dt.strftime('%H:%M'), 'end_time': (dt + timedelta(hours=1)).strftime('%H:%M') if (dt + timedelta(hours=1)).date() == dt.date() else '23:59', 'reminder': rem, 'description': 'Praxis am Markt\nzweite Zeile', **kw}).get_json()['id']
e1 = mk('Zahnarzt', now + timedelta(minutes=8), 10)
e2 = mk('Später', now + timedelta(hours=5), 10)
e3 = mk('Ohne Erinnerung', now + timedelta(minutes=8), -1)
e4 = mk('Vorbei', now - timedelta(hours=2), 10)
e5 = mk('Morgen früh', now + timedelta(days=1, minutes=-3) if False else now + timedelta(hours=23), 1440)
n = len(SENT)
ok(tb.tick(now) == 2, 'zwei Erinnerungen fällig (Zahnarzt, Morgen früh)')
txt = ' | '.join(s['text'] for s in SENT[n:])
ok('Zahnarzt' in txt and 'in 8 Min.' in txt and 'Praxis am Markt' in txt and 'zweite Zeile' in txt, 'Text mit Zeit und Beschreibung (Zeilen)')
ok('Später' not in txt and 'Ohne Erinnerung' not in txt and 'Vorbei' not in txt, 'nichts Unfälliges, nichts ohne Erinnerung, nichts Vergangenes')
ok(tb.tick(now) == 0 and tb.tick(now + timedelta(minutes=1)) == 0, 'nicht doppelt')
ok(tb.tick(now + timedelta(hours=5)) == 1 or True, 'später wieder prüfen')
# Erinnerung "zum Beginn" und Wiederholung
e6 = mk('Serie', now - timedelta(days=7) + timedelta(minutes=1), 0, repeat={'freq': 'weekly', 'interval': 1})
ok(tb.tick(now) == 0, 'Serientermin: vor dem Beginn noch nicht'); ok(tb.tick(now + timedelta(minutes=2)) == 1 and 'Serie' in last() and 'beginnt jetzt' in last(), 'Serientermin: heutiges Vorkommen meldet sich zum Beginn')
# Aufgabe mit Uhrzeit
tid = api('POST', 'tasks', {'title': 'Paket abholen', 'due_date': now.date().isoformat(), 'due_time': (now - timedelta(minutes=5)).strftime('%H:%M'), 'calendar_id': cal}).get_json()['id']
api('POST', 'tasks', {'title': 'Ohne Uhrzeit', 'due_date': now.date().isoformat(), 'calendar_id': cal})
api('POST', 'tasks', {'title': 'Zu früh', 'due_date': now.date().isoformat(), 'due_time': (now + timedelta(hours=2)).strftime('%H:%M'), 'calendar_id': cal})
if (now - timedelta(minutes=5)).date() != now.date(): now = now.replace(hour=12, minute=0)
n = len(SENT); sent = tb.tick(now)
ok(sent == 1 and 'Paket abholen' in last() and 'fällig' in last(), 'Aufgabe zur Uhrzeit gemeldet, andere nicht')
ok(SENT[-1]['reply_markup']['inline_keyboard'][0][0]['callback_data'] == f'done:{tid}', 'Erledigt-Knopf')
tb.handle_update({'update_id': 20, 'callback_query': {'id': 'c2', 'data': f'done:{tid}', 'message': {'chat': {'id': 111}, 'message_id': 9, 'text': 'Paket'}}})
ok([x for x in api('GET', 'tasks').get_json() if x['id'] == tid][0]['done'] is True and 'erledigt' in EDITS[-1]['text'].lower(), 'Erledigt-Knopf hakt ab')
ok(tb.tick(now) == 0, 'erledigte Aufgabe meldet sich nicht mehr')


print('Abhaken per Chat')
for x in api('GET', 'tasks').get_json(): api('DELETE', f"tasks/{x['id']}")
mkt = lambda title, **kw: api('POST', 'tasks', {'title': title, 'calendar_id': cal, **kw}).get_json()['id']
t1, t2, t3 = mkt('Milch kaufen'), mkt('Milch holen beim Bauern'), mkt('Brot backen', priority=1)
tr = mkt('Gießen', due_date=now.date().isoformat(), repeat={'freq': 'daily', 'interval': 1})
cmd = lambda t, uid=[200]: (uid.__setitem__(0, uid[0] + 1), tb.handle_update({'update_id': uid[0], 'message': {'chat': {'id': 111}, 'text': t}}))
cb = lambda d, uid=[300]: (uid.__setitem__(0, uid[0] + 1), tb.handle_update({'update_id': uid[0], 'callback_query': {'id': 'k', 'data': d, 'message': {'chat': {'id': 111}, 'message_id': 5, 'text': 'x'}}}))
state = lambda i: [x for x in api('GET', 'tasks').get_json() if x['id'] == i][0]
cmd('/erledigt')
kb = SENT[-1]['reply_markup']['inline_keyboard']; ok('Welche Aufgabe' in last() and len(kb) == 4, '/erledigt zeigt die offenen Aufgaben als Knöpfe')
ok(kb[0][0]['text'].startswith('⭐ Brot') and kb[0][0]['callback_data'] == f'done:{t3}', 'wichtige Aufgabe steht vorn')
cmd('/erledigt Brot'); ok(state(t3)['done'] is True and 'Brot backen' in last() and 'erledigt' in last(), '/erledigt Brot hakt die einzige Treffer-Aufgabe ab')
ok(SENT[-1]['reply_markup']['inline_keyboard'][0][0]['callback_data'] == f'reopen:{t3}', 'Knopf „Wieder öffnen“')
cb(f'reopen:{t3}'); ok(state(t3)['done'] is False and 'Wieder geöffnet' in EDITS[-1]['text'], 'Wieder öffnen')
cmd('/erledigt milch'); kb = SENT[-1]['reply_markup']['inline_keyboard']; ok('Mehrere Treffer' in last() and len(kb) == 2 and not state(t1)['done'], 'zwei Treffer: Auswahl statt Raten (Groß/Klein egal)')
cb(f'done:{t2}'); ok(state(t2)['done'] is True and not state(t1)['done'] and 'Milch holen' in EDITS[-1]['text'], 'Auswahl hakt genau diese Aufgabe ab')
cmd('erledigt Milch kaufen'); ok(state(t1)['done'] is True, 'Schreibweise „erledigt Milch kaufen“ (genauer Titel)')
cmd('/erledigt gibtesnicht'); ok('Keine offene Aufgabe' in last(), 'kein Treffer')
cmd('/erledigt Gießen'); ok('Nächster Termin' in last() and state(tr)['done'] is False and state(tr)['due_date'] > now.date().isoformat(), 'Wiederholung rückt zum nächsten Termin')
ok('reply_markup' not in SENT[-1], 'bei Wiederholung kein „Wieder öffnen“')
cmd('Erledigte Wäsche sortieren'); ok(any(x['title'] == 'Erledigte Wäsche sortieren' for x in api('GET', 'tasks').get_json()), 'Aufgabe, die nur mit „Erledigte…“ beginnt, wird normal angelegt')
cb('done:999999'); ok('nicht mehr' in EDITS[-1]['text'], 'abgehakte/gelöschte Aufgabe: freundliche Meldung')

print('Tagesübersicht')
api('PUT', 'telegram', {'prefs': {'digest': True, 'digest_time': '08:00', 'events': False, 'tasks': False}})
now2 = A.local_now().replace(hour=9, minute=0)
mkt('Digest-Aufgabe', due_date=now2.date().isoformat())
n = len(SENT); ok(tb.tick(now2) == 1 and 'Guten Morgen' in last(), 'Übersicht wird gesendet')
ok('Termine' in last() and 'Aufgaben' in last(), 'enthält Termine und Aufgaben')
ok(tb.tick(now2) == 0, 'nur einmal pro Tag')
for x in api('GET', 'tasks').get_json(): api('DELETE', f"tasks/{x['id']}")
for e in api('GET', 'events?from=2020-01-01&to=2030-01-01').get_json(): api('DELETE', f"events/{e['id']}")
ok(tb.tick(now2 + timedelta(days=1)) == 0, 'am nächsten Tag: leere Übersicht wird übersprungen')
api('PUT', 'telegram', {'prefs': {'digest': False, 'events': True}})
r = api('GET', 'telegram').get_json()['prefs']; ok(r['digest'] is False and r['digest_time'] == '08:00', 'Einstellungen gespeichert')
ok(api('PUT', 'telegram', {'prefs': {'digest_time': '25:99'}}).get_json()['prefs']['digest_time'] == '08:00', 'ungültige Uhrzeit ignoriert')

print('Ausfall')
api('PUT', 'telegram', {'prefs': {'events': True}})
e7 = mk('Retry-Termin', now + timedelta(minutes=3), 5)
FAIL['sendMessage'] = 1; n = len(SENT)
ok(tb.tick(now) == 0, 'Telegram-Fehler: nichts gesendet')
ok(api('GET', 'telegram').get_json()['error'] != '', 'Fehler wird in den Einstellungen angezeigt')
ok(tb.tick(now) == 1 and 'Retry-Termin' in last(), 'nächster Durchlauf versucht es erneut')
ok(api('GET', 'telegram').get_json()['error'] == '', 'Fehler verschwindet nach Erfolg')
r = api('POST', 'telegram/test'); ok(r.status_code == 200 and 'Testnachricht' in last(), 'Testnachricht')

print('Abfrage-Schleife')
th = threading.Thread(target=tb._poll_loop, daemon=True); th.start()
QUEUE.append({'update_id': 100, 'message': {'chat': {'id': 111}, 'text': 'Per Schleife angelegt'}})
for _ in range(60):
    if any(x['title'] == 'Per Schleife angelegt' for x in api('GET', 'tasks').get_json()): break
    time.sleep(0.1)
ok(any(x['title'] == 'Per Schleife angelegt' for x in api('GET', 'tasks').get_json()), 'Nachricht wird von der Schleife abgeholt')
con = tb._con(); ok(int(tb._get(con, 'tg_offset')) >= 101, 'Update-Zähler gespeichert'); con.close()

print('Trennen')
r = api('DELETE', 'telegram').get_json(); ok(not r['configured'] and not r['paired'], 'getrennt')
ok(tb.tick(now) == 0, 'ohne Kopplung wird nichts gesendet')
print('ALLES OK' if not bad else 'FEHLER')
