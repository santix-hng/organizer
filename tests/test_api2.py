import io, json, os
from app import app
c = app.test_client(); H = {'X-Requested-With': 'fetch'}
def j(r): return r.get_json()
assert c.post('/login', data={'password': 'test'}).status_code == 302
cals = j(c.get('/api/calendars')); user = [x for x in cals if x['kind']=='user'][0]
def mk(**kw):
    d = dict(title='T', calendar_id=user['id'], date='2026-11-20'); d.update(kw)
    return c.post('/api/events', json=d, headers=H)

# Erinnerung
r = mk(title='Mit Erinnerung', time='10:00', end_time='11:00', reminder=15); assert r.status_code == 201
eid = j(r)['id']
ev = [e for e in j(c.get('/api/events?from=2026-11-20&to=2026-11-20')) if e['id']==eid][0]
assert ev['reminder'] == 15
assert mk(reminder=-5).status_code == 400 and mk(reminder='x').status_code == 400
assert j(c.get('/api/events?from=2026-11-20&to=2026-11-20'))[0]['reminder'] in (-1, 15)
print('Erinnerung ok')

# Suche / brief
r = j(c.get('/api/events/search?q=erinnerung')); assert len(r)==1 and r[0]['id']==eid
assert j(c.get('/api/events/search?q=ERINNERUNG mit'))[0]['id']==eid
assert j(c.get('/api/events/search?q=zzz'))==[] and j(c.get('/api/events/search?q='))==[]
b = j(c.get(f'/api/events/brief?ids={eid},9999')); assert len(b)==1 and b[0]['title']=='Mit Erinnerung'
print('Suche ok')

# Notiz pin/link
n = j(c.post('/api/notes', json={'title':'A','body':'x'}, headers=H))
m = j(c.put(f"/api/notes/{n['id']}", json={'pinned': True, 'event_id': eid}, headers=H))
assert m['pinned'] is True and m['event_id']==eid and m['updated_at']==n['updated_at']
assert c.put(f"/api/notes/{n['id']}", json={'event_id': 99999}, headers=H).status_code == 400
n2 = j(c.post('/api/notes', json={'title':'B'}, headers=H))
lst = j(c.get('/api/notes')); assert lst[0]['id']==n['id'], 'angeheftet zuerst'
m = j(c.put(f"/api/notes/{n['id']}", json={'event_id': None, 'pinned': False}, headers=H)); assert m['event_id'] is None and m['pinned'] is False
print('Pin/Link ok')

# Anhänge
png = b'\x89PNG\r\n\x1a\n' + b'0'*50
r = c.post('/api/uploads', data={'file': (io.BytesIO(png), 'bild.png'), 'note_id': str(n['id'])}, headers=H, content_type='multipart/form-data')
assert r.status_code == 201, r.data; a = j(r); assert a['image'] and a['url']==f"/api/files/{a['id']}"
g = c.get(a['url']); assert g.status_code==200 and g.data==png and g.headers['Content-Type']=='image/png' and g.headers['X-Content-Type-Options']=='nosniff' and 'attachment' not in g.headers.get('Content-Disposition','')
r = c.post('/api/uploads', data={'file': (io.BytesIO(b'<script>'), 'x.html')}, headers=H, content_type='multipart/form-data'); assert r.status_code==400
r = c.post('/api/uploads', data={'file': (io.BytesIO(b'GIF89'), 'x.png')}, headers=H, content_type='multipart/form-data'); assert r.status_code==400
r = c.post('/api/uploads', data={'file': (io.BytesIO(b'a,b'), '../../evil.csv')}, headers=H, content_type='multipart/form-data'); assert r.status_code==201 and j(r)['name']=='evil.csv'
g = c.get(j(r)['url']); assert 'attachment' in g.headers['Content-Disposition']
assert c.post('/api/uploads', data={'file': (io.BytesIO(png), 'a.png')}, content_type='multipart/form-data').status_code == 400  # ohne Header
print('Anhänge ok')

# Papierkorb
assert c.delete(f"/api/notes/{n['id']}", headers=H).status_code == 204
assert all(x['id']!=n['id'] for x in j(c.get('/api/notes')))
t = j(c.get('/api/trash')); assert any(x['id']==n['id'] for x in t['notes'])
assert c.post('/api/trash/restore', json={'type':'note','id':n['id']}, headers=H).status_code==200
assert any(x['id']==n['id'] for x in j(c.get('/api/notes')))
assert c.delete(f"/api/events/{eid}", headers=H).status_code==204
assert all(e['id']!=eid for e in j(c.get('/api/events?from=2026-11-20&to=2026-11-20')))
assert j(c.get('/api/events/search?q=erinnerung'))==[]
t = j(c.get('/api/trash')); assert [e['id'] for e in t['events']]==[eid]
assert c.put(f"/api/events/{eid}", json={'title':'x','calendar_id':user['id'],'date':'2026-11-20'}, headers=H).status_code==404
assert c.post('/api/trash/restore', json={'type':'event','id':eid}, headers=H).status_code==200
assert any(e['id']==eid for e in j(c.get('/api/events?from=2026-11-20&to=2026-11-20')))
# endgültig + Anhänge löschen
c.put(f"/api/notes/{n['id']}", json={'event_id': eid}, headers=H)
c.delete(f"/api/notes/{n['id']}", headers=H)
assert c.delete(f"/api/trash/note/{n['id']}", headers=H).status_code==204
assert c.get(a['url']).status_code==404
c.delete(f"/api/events/{eid}", headers=H); c.delete('/api/trash', headers=H)
t = j(c.get('/api/trash')); assert t['notes']==[] and t['events']==[]
print('Papierkorb ok')

# iCal
mk(title='Ganztag, mit; Sonderzeichen', date='2026-12-24', end_date='2026-12-26', description='Zeile1\nZeile2')
mk(title='Sport', date='2026-11-03', time='18:00', end_time='19:00', repeat={'freq':'weekly','byweekday':[1,3],'count':5}, reminder=30)
path = j(c.get('/api/ical'))['path']
cc = app.test_client()
assert cc.get(path).status_code == 200 and cc.get('/calendar/falsch.ics').status_code == 404
txt = cc.get(path).data.decode()
assert 'DTSTART;VALUE=DATE:20261224' in txt and 'DTEND;VALUE=DATE:20261227' in txt and 'RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TU,TH;COUNT=5;WKST=MO' in txt and 'TRIGGER:-PT30M' in txt
assert 'Ganztag\\, mit\; Sonderzeichen' in txt and 'Zeile1\\nZeile2' in txt
assert all(len(l.encode())<=75 for l in txt.split('\r\n'))
new = j(c.post('/api/ical/regenerate', headers=H))['path']; assert new != path and cc.get(path).status_code == 404 and cc.get(new).status_code == 200
# Roundtrip-Import
user2 = j(c.post('/api/calendars', json={'name':'Import'}, headers=H))
r = c.post('/api/ical/import', data={'file': (io.BytesIO(cc.get(new).data), 'x.ics'), 'calendar_id': str(user2['id'])}, headers=H, content_type='multipart/form-data')
assert r.status_code==200
res = j(r); print(res)
ics = """BEGIN:VCALENDAR\r
BEGIN:VEVENT\r
UID:abc-1\r
DTSTART;TZID=Europe/Berlin:20270105T090000\r
DTEND;TZID=Europe/Berlin:20270105T100000\r
SUMMARY:Berlin Termin\r
RRULE:FREQ=MONTHLY;BYDAY=1MO\r
BEGIN:VALARM\r
TRIGGER:-PT1H\r
ACTION:DISPLAY\r
END:VALARM\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:abc-2\r
DTSTART:20270106T080000Z\r
DTEND:20270106T090000Z\r
SUMMARY:UTC Termin\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:abc-3\r
DTSTART;VALUE=DATE:20270201\r
DTEND;VALUE=DATE:20270203\r
SUMMARY:Zwei Tage\r
RRULE:FREQ=YEARLY\r
EXDATE;VALUE=DATE:20280201\r
END:VEVENT\r
END:VCALENDAR\r
"""
r = j(c.post('/api/ical/import', data={'file': (io.BytesIO(ics.encode()), 'y.ics'), 'calendar_id': str(user['id'])}, headers=H, content_type='multipart/form-data'))
assert r['imported']==3 and r['simplified']==1, r
r2 = j(c.post('/api/ical/import', data={'file': (io.BytesIO(ics.encode()), 'y.ics'), 'calendar_id': str(user['id'])}, headers=H, content_type='multipart/form-data')); assert r2['duplicates']==3 and r2['imported']==0
evs = {e['title']:e for e in j(c.get('/api/events?from=2027-01-01&to=2027-02-28'))}
assert evs['Berlin Termin']['time']=='09:00' and evs['Berlin Termin']['reminder']==60 and not evs['Berlin Termin']['recurring']
assert evs['UTC Termin']['time']=='09:00' and evs['Zwei Tage']['end_date']=='2027-02-02' and evs['Zwei Tage']['recurring']
assert c.post('/api/ical/import', data={'file': (io.BytesIO(b'nix'), 'z.ics'), 'calendar_id': str(user['id'])}, headers=H, content_type='multipart/form-data').status_code==400
print('iCal ok')

# PWA öffentlich
for p in ('/sw.js','/manifest.webmanifest'):
    pass
print('Alles ok (ohne PWA-Dateien)')
