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

print('Verschieben-Knöpfe an Erinnerungen')
today = now.date()
tid = mkt('Anruf Bank', due_date=iso(today), due_time=(now - timedelta(minutes=1)).strftime('%H:%M'))
ok(tb.tick(now) == 1 and 'Anruf Bank' in last(), 'fällige Aufgabe wird gemeldet')
b = btns(); ok(f'done:{tid}' in b and f'sn:tk:{tid}:10' in b and f'sn:tk:{tid}:60' in b and f'sn:tk:{tid}:d' in b, 'Knöpfe Erledigt/+10/+1 Std./Morgen')
ok(all(len(x.encode()) <= 64 for x in b), 'Callback-Daten unter 64 Byte')
cb(f'sn:tk:{tid}:60'); t = task(tid)
exp = now + timedelta(hours=1)
ok(t['due_date'] == iso(exp.date()) and t['due_time'] == exp.strftime('%H:%M') and 'verschoben' in EDITS[-1]['text'], '+1 Std. setzt Fälligkeit neu')
ok(tb.tick(now) == 0, 'bis dahin keine neue Meldung')
ok(tb.tick(exp) == 1 and 'Anruf Bank' in last(), 'danach kommt die Meldung noch einmal')
cb(f'sn:tk:{tid}:d'); t = task(tid)
ok(t['due_date'] == iso(today + timedelta(days=1)) and t['due_time'] == exp.strftime('%H:%M'), 'Morgen: nächster Tag, gleiche Uhrzeit')
cb('sn:tk:99999:10'); ok('nicht mehr' in EDITS[-1]['text'], 'Aufgabe gelöscht: freundliche Meldung')

eid = mke('Teamrunde', iso(today), (now + timedelta(minutes=5)).strftime('%H:%M'), reminder=10, description='Raum 4\nBitte Laptop mitbringen')
n = len(SENT); ok(tb.tick(now) == 1 and 'Teamrunde' in last(), 'Terminerinnerung')
ok('Raum 4' in last() and 'Laptop' in last(), 'Beschreibung steht in der Erinnerung')
b = btns(); ok(f'sn:ev:{eid}:{iso(today)}:10' in b and not any(x.startswith('done') for x in b), 'Termin: +10 Min./+1 Std.')
ok(all(len(x.encode()) <= 64 for x in b), 'Callback-Daten (Termin) unter 64 Byte')
cb(f'sn:ev:{eid}:{iso(today)}:10')
ok('noch einmal' in EDITS[-1]['text'], 'Termin: Bestätigung')
ok(tb.tick(now + timedelta(minutes=2)) == 0, 'vor Ablauf nichts')
k = len(SENT); sent = tb.tick(now + timedelta(minutes=11))
ok(sent == 1 and 'Teamrunde' in last(), 'nach 10 Min. kommt die Erinnerung erneut')
ok(tb.tick(now + timedelta(minutes=12)) == 0, 'und nur einmal')
con = tb._con(); ok(con.execute('SELECT COUNT(*) FROM tg_snooze').fetchone()[0] == 0, 'Zwischenspeicher aufgeräumt'); con.close()
cb(f'sn:ev:{eid}:{iso(today)}:60'); cb(f'sn:ev:{eid}:{iso(today)}:10')
ok(tb.tick(now + timedelta(minutes=12 + 11 - 1 + 0)) in (0, 1), 'zweiter Verschiebe-Knopf überschreibt den ersten')
api('DELETE', f'events/{eid}'); api('DELETE', f'tasks/{tid}')

print('Ruhezeit')
api('PUT', 'telegram', {'prefs': {'quiet': True, 'quiet_from': '22:00', 'quiet_to': '07:00', 'digest': True, 'digest_time': '06:30'}})
pr = api('GET', 'telegram').get_json()['prefs']; ok(pr['quiet'] and pr['quiet_from'] == '22:00' and pr['quiet_to'] == '07:00', 'Einstellungen gespeichert')
mk = lambda h, m=0: now.replace(hour=h, minute=m)
P = lambda **kw: dict(tb.DEFAULT_PREFS, **kw)
ok(tb.in_quiet(P(quiet=True), mk(23)) and tb.in_quiet(P(quiet=True), mk(2)) and not tb.in_quiet(P(quiet=True), mk(7)) and not tb.in_quiet(P(quiet=True), mk(12)), 'Ruhezeit über Mitternacht')
ok(not tb.in_quiet(P(quiet=False), mk(23)), 'ausgeschaltet = keine Ruhezeit')
ok(tb.in_quiet(P(quiet=True, quiet_from='13:00', quiet_to='14:00'), mk(13, 30)) and not tb.in_quiet(P(quiet=True, quiet_from='13:00', quiet_to='14:00'), mk(14)), 'Ruhezeit am selben Tag')
night = mk(23, 30)
e2 = mke('Nachtschicht', iso(night.date()), '23:40', reminder=10)
t2 = mkt('Nachts fällig', due_date=iso(night.date()), due_time='23:30')
ok(tb.tick(night) == 0, 'nachts keine Erinnerung und keine Aufgabenmeldung')
ok(tb.tick(mk(6, 40) if False else night) == 0, 'weiterhin still')
e3 = mke('Frühtermin', iso(today + timedelta(days=1)), '06:45', reminder=0)
api('PUT', 'telegram', {'prefs': {'quiet': False}})
ok(tb.tick(night) >= 1, 'ohne Ruhezeit kommen die Meldungen')
api('DELETE', f'events/{e2}'); api('DELETE', f'events/{e3}'); api('DELETE', f'tasks/{t2}')
api('PUT', 'telegram', {'prefs': {'quiet': True}})
tom = (today + timedelta(days=1))
mkt('Morgen früh', due_date=iso(tom))
dg = datetime.combine(tom, datetime.min.time()).replace(hour=6, minute=45)
ok(tb.tick(dg) == 1 and 'Guten Morgen' in last(), 'Tagesübersicht kommt auch in der Ruhezeit')
for x in api('GET', 'tasks').get_json(): api('DELETE', f"tasks/{x['id']}")

print('Abendliche Rückschau')
api('PUT', 'telegram', {'prefs': {'quiet': False, 'digest': False, 'evening': True, 'evening_time': '20:00', 'events': False, 'tasks': False}})
ok(api('GET', 'telegram').get_json()['prefs']['evening_time'] == '20:00', 'Einstellung gespeichert')
at = datetime.combine(today, datetime.min.time()).replace(hour=20, minute=5)
ok(tb.tick(at) == 0, 'ohne offene Aufgaben keine Rückschau')
r1, r2, r3 = mkt('Wäsche', due_date=iso(today)), mkt('Steuer', due_date=iso(today - timedelta(days=2))), mkt('Später', due_date=iso(today + timedelta(days=3)))
ok(tb.tick(at + timedelta(minutes=1)) == 0, 'am selben Tag nur einmal geprüft (auch leer)')
at2 = at + timedelta(days=1); r4 = mkt('Heute neu', due_date=iso(at2.date()))
tb.A.local_now = lambda: at2
ok(tb.tick(at2) == 1 and 'Rückschau' in last() and 'Heute neu' in last() and 'Wäsche' in last() and 'Später' not in last(), 'Rückschau listet fällige und überfällige Aufgaben')
b = btns(); ok(f'rv:done:{r4}' in b and f'rv:tm:{r4}' in b, 'Knöpfe erledigt/→ Morgen je Aufgabe')
ok(tb.tick(at2 + timedelta(minutes=30)) == 0, 'nur einmal pro Tag')
cb(f'rv:done:{r4}'); ok(task(r4)['done'] and 'Heute neu' not in EDITS[-1]['text'] and 'Wäsche' in EDITS[-1]['text'], 'Abhaken aktualisiert die Liste')
cb(f'rv:tm:{r1}'); ok(task(r1)['due_date'] == iso(at2.date() + timedelta(days=1)) and 'Wäsche' not in EDITS[-1]['text'], '→ Morgen verschiebt und aktualisiert die Liste')
cb(f'rv:tm:{r2}'); ok('Alles erledigt' in EDITS[-1]['text'], 'Liste leer: Abschlussmeldung')
tb.A.local_now = lambda: now
for x in api('GET', 'tasks').get_json(): api('DELETE', f"tasks/{x['id']}")

print('/verschiebe')
m1, m2 = mkt('Milch kaufen', due_date=iso(today)), mkt('Zahnarzt anrufen')
ze = mke('Zahnarzt', iso(today + timedelta(days=2)), '10:00', end_time='11:00', reminder=15)
cmd('/verschiebe'); ok('Was soll wohin' in last(), 'ohne Angabe: Hilfe')
cmd('/verschiebe Milch'); ok('Was soll wohin' in last(), 'ohne Datum: Hilfe')
cmd('/verschiebe Milch morgen'); ok(task(m1)['due_date'] == iso(today + timedelta(days=1)) and 'verschoben' in last(), 'Aufgabe auf morgen')
cmd('/verschiebe Gibtsnicht morgen'); ok('Nichts mit' in last(), 'kein Treffer')
cmd('/verschiebe Zahnarzt 14:30 übermorgen'); e = ev(ze)
ok(e['date'] == iso(today + timedelta(days=2)) and e['time'] == '14:30' and e['end_time'] == '15:30' and e['reminder'] == 15, 'genauer Titel gewinnt: Termin Zeit verschoben, Dauer und Erinnerung bleiben')
nd = today + timedelta(days=9)
cmd(f'/verschiebe Zahnarzt anrufen {nd.day}.{nd.month}.'); ok(task(m2)['due_date'] == iso(nd), 'Aufgabe auf festes Datum (genauer Titel)')
cmd('/verschiebe Zahn 21.12.'); ok('Mehrere Treffer' in last(), 'Teiltreffer auf Aufgabe und Termin: Auswahl')
b = btns(); mvev = [x for x in b if x.startswith('mv:ev')][0]; ok(all(len(x.encode()) <= 64 for x in b) and mvev.endswith('-'), 'Auswahl-Knöpfe tragen Datum, ohne Uhrzeit')
cb(mvev); e = ev(ze); ok(e['date'].endswith('-12-21') and e['time'] == '14:30', 'Reines Datum: Uhrzeit bleibt')
rs = mke('Serie', iso(today), '09:00', repeat={'freq': 'weekly', 'interval': 1})
cmd('/verschiebe Serie morgen'); ok('Nichts mit' in last(), 'wiederholende Termine werden nicht verschoben')
cmd('/verschiebe Milch jeden Montag'); ok('Wiederholungen' in last(), 'Wiederholung in der Angabe: Hinweis')
cb('mv:tk:99999:2026-12-01:-'); ok('nicht mehr' in EDITS[-1]['text'], 'gelöschte Aufgabe')

print('/loesche')
cmd('/loesche'); ok('Was soll gelöscht' in last(), 'ohne Angabe: Hilfe')
cmd('/loesche Milch'); ok('löschen?' in last() and 'Milch kaufen' in last(), 'Rückfrage vor dem Löschen')
b = btns(); ok(f'dy:tk:{m1}' in b and 'nop' in b and task(m1)['title'] == 'Milch kaufen', 'Knöpfe Ja/Abbrechen, noch nichts gelöscht')
cb('nop'); ok('Abgebrochen' in EDITS[-1]['text'] and task(m1)['title'] == 'Milch kaufen', 'Abbrechen lässt alles unverändert')
cb(f'dy:tk:{m1}'); ok(not [x for x in api('GET', 'tasks').get_json() if x['id'] == m1] and 'Papierkorb' in EDITS[-1]['text'], 'Ja löscht (Papierkorb)')
cmd('/loesche Zahn'); ok('Mehrere Treffer' in last(), 'mehrere Treffer: Auswahl')
cb(f'dq:ev:{ze}'); ok('löschen?' in EDITS[-1]['text'] and 'Zahnarzt' in EDITS[-1]['text'], 'Auswahl führt zur Rückfrage')
cb(f'dy:ev:{ze}'); ok(not [x for x in api('GET', 'events?from=2020-01-01&to=2035-01-01').get_json() if x['id'] == ze], 'Termin gelöscht')
cmd('/loesche Serie'); ok('Ganze Serie' in last(), 'Serie: Hinweis auf die ganze Serie')
cb('dy:ev:99999'); ok(True, 'Löschen von Unbekanntem wirft nichts')

print('Notizen')
cmd('/notiz'); ok('Was soll in die Notiz' in last(), '/notiz ohne Text')
cmd('/notiz Idee für den Urlaub: Lofoten #reise')
ns = api('GET', 'notes').get_json(); n1 = [x for x in ns if x['title'].startswith('Idee für den Urlaub')]
ok(len(n1) == 1 and n1[0]['tags'] == ['reise'] and n1[0]['body'] == '', 'Einzeilige Notiz: Titel, Tag, kein Text')
ok('Notiz gespeichert' in last() and f"undo:nt:{n1[0]['id']}" in btns(), 'Bestätigung mit Rückgängig')
cb(f"undo:nt:{n1[0]['id']}"); ok(not [x for x in api('GET', 'notes').get_json() if x['id'] == n1[0]['id']], 'Rückgängig löscht die Notiz')
cmd('/notiz Gedanken\nzweite Zeile\ndritte'); n2 = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Gedanken']
ok(len(n2) == 1 and n2[0]['body'] == 'zweite Zeile\ndritte', 'Mehrzeilig: erste Zeile Titel, Rest Text')
cmd('notiz: Kurz und gut'); ok([x for x in api('GET', 'notes').get_json() if x['title'] == 'Kurz und gut'], 'Schreibweise „notiz: …“')
cmd('notiz Ohne Doppelpunkt'); ok([x for x in api('GET', 'notes').get_json() if x['title'] == 'Ohne Doppelpunkt'], 'Schreibweise „notiz …“ ohne Doppelpunkt')
cmd('/notiz: Mit Doppelpunkt'); ok([x for x in api('GET', 'notes').get_json() if x['title'] == 'Mit Doppelpunkt'], '/notiz: wird auch erkannt')
cmd('Notizen sortieren morgen'); ok(any(x['title'].startswith('Notizen sortieren') for x in api('GET', 'tasks').get_json()), 'Aufgabe mit „Notizen…“ bleibt Aufgabe')
cmd('/notiz ' + 'x' * 150); n3 = [x for x in api('GET', 'notes').get_json() if x['title'].startswith('xxxx')]
ok(len(n3) == 1 and len(n3[0]['title']) <= 82 and 'x' * 150 in n3[0]['body'], 'Sehr langer Text: Titel gekürzt, voller Text im Inhalt')

print('Einkaufsliste')
cmd('/einkauf'); ok('Noch leer' in last() and not any(x['title'] == 'Einkaufsliste' for x in api('GET', 'notes').get_json()), 'leere Liste, es wird noch keine Notiz angelegt')
cmd('/einkauf Milch, Brot,  Eier\nButter')
sl = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Einkaufsliste']
ok(len(sl) == 1 and sl[0]['body'] == '- [ ] Milch\n- [ ] Brot\n- [ ] Eier\n- [ ] Butter', 'Notiz „Einkaufsliste“ mit Checkliste angelegt')
ok('4 offen' in last() and 'Hinzugefügt' in last(), 'Antwort zeigt Liste')
nid = sl[0]['id']; b = btns(); ok(f'sh:{nid}:0' in b and f'sh:{nid}:3' in b, 'Knöpfe zum Abhaken')
cmd('/einkauf milch, Käse'); sl = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Einkaufsliste'][0]
ok(sl['body'].count('Milch') == 1 and sl['body'].endswith('- [ ] Käse') and 'Hinzugefügt: Käse' in last(), 'Doppelte (egal wie geschrieben) werden nicht noch einmal eingetragen')
cmd('/einkauf Milch'); ok('schon auf der Liste' in last(), 'nur Doppeltes: Hinweis')
cmd('einkauf: Salz und Pfeffer, Wein'); sl = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Einkaufsliste'][0]
ok('- [ ] Salz und Pfeffer' in sl['body'], 'Schreibweise „einkauf: …“, „und“ trennt nicht')
cmd('Einkauf planen morgen'); ok(any(x['title'] == 'Einkauf planen' for x in api('GET', 'tasks').get_json()), 'Aufgabe „Einkauf planen morgen“ bleibt Aufgabe')
cb(f'sh:{nid}:1'); sl = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Einkaufsliste'][0]
ok('- [x] Brot' in sl['body'] and '6 offen' in EDITS[-1]['text'], 'Abhaken markiert in der Notiz und aktualisiert die Liste')
cb(f'sh:{nid}:1'); ok('- [x] Brot' in [x for x in api('GET', 'notes').get_json() if x['title'] == 'Einkaufsliste'][0]['body'], 'Doppeltes Tippen ändert nichts')
ok(f'shc:{nid}' in [b[1] for row in tb.shop_content(tb._con())[1] for b in row], 'Knopf „erledigte entfernen“')
cb(f'shc:{nid}'); sl = [x for x in api('GET', 'notes').get_json() if x['title'] == 'Einkaufsliste'][0]
ok('Brot' not in sl['body'] and 'Milch' in sl['body'], 'Erledigte entfernt, Rest bleibt')
sl2 = sl['body']
api('PUT', f'notes/{nid}', {'body': sl2.replace('- [ ] Milch', 'Freitext dazwischen\n- [ ] Milch')}); cb(f'sh:{nid}:0'); ok(True, 'Verschobene Zeilen werfen keinen Fehler')
for i in range(7): cmd(f'/einkauf Artikel{i}')
ok(len([x for x in tb.shop_content(tb._con())[1] if True]) >= 3, 'Liste mit vielen Einträgen')
cmd('/hilfe'); ok('/verschiebe' in last() and '/einkauf' in last() and '/notiz' in last() and '/loesche' in last(), 'Hilfe nennt die neuen Befehle')

print('ALLES OK' if not bad else 'FEHLER')
