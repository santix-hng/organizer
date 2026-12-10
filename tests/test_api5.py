import os, sys, json, sqlite3
S=os.path.dirname(os.path.abspath(__file__))
os.environ["APP_PASSWORD"]="test"; os.environ["DB_PATH"]=S+"/api5.db"
for f in (S+"/api5.db",):
    if os.path.exists(f): os.remove(f)
# Alte Datenbank ohne Spalte „position“ anlegen, die Migration muss sie ergänzen
con=sqlite3.connect(S+"/api5.db")
con.executescript("CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, due_date TEXT NOT NULL DEFAULT '', due_time TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, done_at TEXT NOT NULL DEFAULT '', calendar_id INTEGER, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT '', deleted_at TEXT NOT NULL DEFAULT '');"
                  "INSERT INTO tasks (title) VALUES ('alt');")
con.commit(); con.close()
sys.path.insert(0,S+"/../organizer/app")
from app import app
c=app.test_client(); H={"X-Requested-With":"fetch"}
c.post("/login",data={"password":"test"})
bad=0
def ck(cond,msg):
    global bad
    print(("  ok: " if cond else "  FEHLER: ")+msg); bad+= (not cond)
def j(m,u,d=None):
    r=getattr(c,m)(u,json=d,headers=H); return r.status_code,(r.get_json() if r.data else None)
st,al=j("get","/api/tasks")
ck(st==200 and al[0]["title"]=="alt" and al[0]["position"] is None,"Migration: alte Aufgabe hat position=null")
st,t=j("post","/api/tasks",{"title":"A","due_date":"2026-11-16"})
ck(st==201 and t["position"] is None,"neue Aufgabe ohne Position")
st,r=j("put",f"/api/tasks/{t['id']}",{"position":2.5}); ck(r["position"]==2.5,"Position setzen")
st,r=j("put",f"/api/tasks/{t['id']}",{"title":"A2"}); ck(r["position"]==2.5,"Position bleibt bei anderem Update")
st,r=j("put",f"/api/tasks/{t['id']}",{"position":-3}); ck(r["position"]==-3,"negative Position erlaubt")
st,r=j("put",f"/api/tasks/{t['id']}",{"position":"x"}); ck(st==400,"ungültige Position abgelehnt")
st,r=j("put",f"/api/tasks/{t['id']}",{"position":"nan"}); ck(st==400,"NaN abgelehnt")
st,r=j("put",f"/api/tasks/{t['id']}",{"position":1e12}); ck(st==400,"riesige Position abgelehnt")
st,r=j("put",f"/api/tasks/{t['id']}",{"position":None}); ck(st==200 and r["position"] is None,"Position zurücksetzen")
# Wiederholung mit mehreren Wochentagen und Intervall
st,t=j("post","/api/tasks",{"title":"Sport","due_date":"2026-11-16","repeat":{"freq":"weekly","interval":2,"byweekday":[0,2]}})  # Mo 16.11.2026
ck(st==201 and t["repeat"]["byweekday"]==[0,2] and t["repeat"]["interval"]==2,"Aufgabe: Intervall 2, Mo+Mi")
ck(t["occurrences"][:3]==["2026-11-18","2026-11-30","2026-12-02"],"Vorschau der Termine: "+str(t["occurrences"][:3]))
st,r=j("put",f"/api/tasks/{t['id']}",{"done":True}); ck(r["rolled"] and r["due_date"]=="2026-11-18","Erledigen: nächster Wochentag der Woche")
st,r=j("put",f"/api/tasks/{t['id']}",{"done":True}); ck(r["rolled"] and r["due_date"]=="2026-11-30","… danach zwei Wochen weiter")
st,t2=j("post","/api/tasks",{"title":"Leer","due_date":"2026-11-16","repeat":{"freq":"weekly","interval":1,"byweekday":[]}})
ck("byweekday" not in t2["repeat"],"leere Wochentagsliste wird nicht gespeichert")
st,t3=j("post","/api/tasks",{"title":"Zahl","due_date":"2026-11-16","repeat":{"freq":"weekly","interval":1,"byweekday":[7]}}); ck(st==400,"Wochentag 7 abgelehnt")
# Termine mit Intervall/Wochentagen
cal=j("get","/api/calendars")[1][0]["id"]
st,e=j("post","/api/events",{"title":"Yoga","calendar_id":cal,"date":"2026-11-16","end_date":"2026-11-16","time":"18:00","end_time":"19:00","repeat":{"freq":"weekly","interval":2,"byweekday":[0,4],"count":4}})
st,evs=j("get","/api/events?from=2026-11-01&to=2027-01-31")
ds=[x["date"] for x in evs if x["title"]=="Yoga"]
ck(ds==["2026-11-16","2026-11-20","2026-11-30","2026-12-04"],"Termin-Serie: Mo+Fr alle 2 Wochen, 4× → "+str(ds))
# Serie verschieben wie im Kalender: +1 Tag, Wochentage mit
st,r=j("put",f"/api/events/{e['id']}",{"title":"Yoga","calendar_id":cal,"date":"2026-11-17","end_date":"2026-11-17","time":"18:00","end_time":"19:00","repeat":{"freq":"weekly","interval":2,"byweekday":[1,5],"count":4}})
st,evs=j("get","/api/events?from=2026-11-01&to=2027-01-31")
ds=[x["date"] for x in evs if x["title"]=="Yoga"]
ck(ds==["2026-11-17","2026-11-21","2026-12-01","2026-12-05"],"verschobene Serie: Di+Sa → "+str(ds))
# iCal-Export enthält die Regel
r=c.get("/api/ical"); tok=r.get_json()["path"]
ics=c.get(tok).get_data(as_text=True)
ck("BYDAY=TU,SA" in ics and "INTERVAL=2" in ics and "COUNT=4" in ics,"iCal-Feed: BYDAY, INTERVAL, COUNT")
ck("BYDAY=MO,WE" in ics and "INTERVAL=2" in ics,"iCal-Feed (Aufgabe): BYDAY")
# Statische Dateien
for p in ("/js/icons.js","/js/repeat.js","/js/util.js","/js/notes.js"): ck(c.get(p).status_code==200,p+" wird ausgeliefert")
ck(c.get("/js/nope.js").status_code==404,"unbekannte Skripte: 404")
# Anhang hochladen und lesen
import io
png=bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf5f0f0005850180a4a98c210000000049454e44ae426082")
st,n=j("post","/api/notes",{"title":"mit Bild","body":""})
r=c.post("/api/uploads",data={"file":(io.BytesIO(png),"p.png"),"note_id":str(n["id"])},headers=H,content_type="multipart/form-data")
ck(r.status_code==201 and r.get_json()["image"],"Bild-Upload")
fr=c.get(r.get_json()["url"]); ck(fr.status_code==200 and fr.headers["Content-Type"].startswith("image/") and fr.headers.get("X-Content-Type-Options")=="nosniff","Bild wird sicher ausgeliefert")
r=c.post("/api/uploads",data={"file":(io.BytesIO(b"MZ"),"x.exe")},headers=H,content_type="multipart/form-data"); ck(r.status_code==400,"exe wird abgelehnt")
# Notiz mit Termin verknüpfen / lösen
st,r=j("put",f"/api/notes/{n['id']}",{"event_id":e["id"]}); ck(r["event_id"]==e["id"],"Notiz mit Termin verknüpft")
st,r=j("put",f"/api/notes/{n['id']}",{"event_id":None}); ck(r["event_id"] is None,"Verknüpfung gelöst")
st,r=j("put",f"/api/notes/{n['id']}",{"event_id":99999}); ck(st==400,"unbekannter Termin abgelehnt")
st,b=j("get",f"/api/events/brief?ids={e['id']}"); ck(b[0]["title"]=="Yoga","events/brief liefert Titel")
st,s=j("get","/api/events/search?q=yog"); ck(s and s[0]["title"]=="Yoga","events/search findet Termine")
print("FEHLER:",bad) if bad else print("ALLES OK")
