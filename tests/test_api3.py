from app import app
c = app.test_client(); H = {'X-Requested-With': 'fetch'}
j = lambda r: r.get_json()
assert c.post('/login', data={'password': 'test'}).status_code == 302
user = [x for x in j(c.get('/api/calendars')) if x['kind']=='user'][0]
assert c.post('/api/tasks', json={'title':'x'}).status_code in (400, 403)  # ohne Header
r = c.post('/api/tasks', json={'title':'  Steuer  ','due_date':'2026-12-01','due_time':'09:00'}, headers=H); assert r.status_code==201
t = j(r); assert t['title']=='Steuer' and t['calendar_id']==user['id'] and not t['done'] and t['due_time']=='09:00'
assert c.post('/api/tasks', json={'title':''}, headers=H).status_code==400
assert c.post('/api/tasks', json={'title':'a','due_date':'2026-13-45'}, headers=H).status_code==400
assert c.post('/api/tasks', json={'title':'a','due_date':'2026-12-01','due_time':'25:00'}, headers=H).status_code==400
assert c.post('/api/tasks', json={'title':'a','calendar_id':9999}, headers=H).status_code==400
cal = [x for x in j(c.get('/api/calendars')) if x['kind']=='holidays'][0]
assert c.post('/api/tasks', json={'title':'a','calendar_id':cal['id']}, headers=H).status_code==400
n = j(c.post('/api/tasks', json={'title':'ohne Datum'}, headers=H)); assert n['due_date']==''
j2 = j(c.post('/api/tasks', json={'title':'früh','due_date':'2026-11-01'}, headers=H))
lst = j(c.get('/api/tasks')); assert [x['title'] for x in lst]==['früh','Steuer','ohne Datum'], lst
# Erledigen
d = j(c.put(f"/api/tasks/{t['id']}", json={'done':True}, headers=H)); assert d['done'] and d['done_at'] and d['title']=='Steuer' and d['due_date']=='2026-12-01'
assert j(c.get('/api/tasks'))[-1]['id']==t['id']        # erledigte ans Ende
d = j(c.put(f"/api/tasks/{t['id']}", json={'done':False}, headers=H)); assert not d['done'] and d['done_at']==''
d = j(c.put(f"/api/tasks/{t['id']}", json={'due_date':''}, headers=H)); assert d['due_time']==''
assert c.put('/api/tasks/9999', json={'title':'x'}, headers=H).status_code==404
# ical
tok = j(c.get('/api/ical'))['url'].split('/')[-1] if 'url' in j(c.get('/api/ical')) else None
print(j(c.get('/api/ical')))
path = j(c.get('/api/ical'))['path']
feed = c.get(path).get_data(as_text=True)
assert 'BEGIN:VTODO' in feed and 'SUMMARY:Steuer' in feed and 'SUMMARY:ohne Datum' in feed
assert 'DUE;VALUE=DATE:20261101' in feed
# Papierkorb
assert c.delete(f"/api/tasks/{t['id']}", headers=H).status_code==204
assert all(x['id']!=t['id'] for x in j(c.get('/api/tasks')))
tr = j(c.get('/api/trash')); assert [x['id'] for x in tr['tasks']]==[t['id']]
assert 'SUMMARY:Steuer' not in c.get(path).get_data(as_text=True)
assert c.post('/api/trash/restore', json={'type':'task','id':t['id']}, headers=H).status_code==200
assert any(x['id']==t['id'] for x in j(c.get('/api/tasks')))
# erledigte löschen
c.put(f"/api/tasks/{n['id']}", json={'done':True}, headers=H)
assert c.delete('/api/tasks', headers=H).status_code==204
assert all(x['id']!=n['id'] for x in j(c.get('/api/tasks')))
assert c.delete(f"/api/trash/task/{n['id']}", headers=H).status_code==204
assert j(c.get('/api/trash'))['tasks']==[]
# Kalender löschen -> calendar_id NULL
c2 = j(c.post('/api/calendars', json={'name':'Zwei','color':'#123456'}, headers=H))
k = j(c.post('/api/tasks', json={'title':'k','calendar_id':c2['id']}, headers=H)); assert k['calendar_id']==c2['id']
assert c.delete(f"/api/calendars/{c2['id']}", headers=H).status_code==204
assert [x for x in j(c.get('/api/tasks')) if x['id']==k['id']][0]['calendar_id'] is None
print('Aufgaben-API ok')
