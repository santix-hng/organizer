import os, sys, json, sqlite3, io, shutil
S=os.path.dirname(os.path.abspath(__file__)); D=S+"/api7"
shutil.rmtree(D, ignore_errors=True); os.makedirs(D)
os.environ.update(APP_PASSWORD="test", DB_PATH=D+"/organizer.db", TG_THREADS="0")
# alte Datenbank mit Einzel-Erinnerungen
con=sqlite3.connect(D+"/organizer.db")
con.executescript("CREATE TABLE calendars (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'user', visible INTEGER NOT NULL DEFAULT 1, region TEXT NOT NULL DEFAULT '');"
  "INSERT INTO calendars (name,color) VALUES ('Alt','#123456');"
  "CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, calendar_id INTEGER NOT NULL, title TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', reminder INTEGER NOT NULL DEFAULT -1);"
  "INSERT INTO events (calendar_id,title,date,time,reminder) VALUES (1,'Mit Zeit','2026-11-20','10:00',30),(1,'Ganztags','2026-11-21','',1440),(1,'Ohne','2026-11-22','10:00',-1);")
con.commit(); con.close()
sys.path.insert(0,S+"/../organizer/app"); import app as A
c=A.app.test_client(); H={"X-Requested-With":"fetch"}; c.post("/login",data={"password":"test"})
bad=0
def ck(cond,msg):
    global bad; print(("  ok: " if cond else "  FEHLER: ")+msg); bad+=(not cond)
def j(m,u,d=None):
    r=getattr(c,m)(u,json=d,headers=H); return r.status_code,(r.get_json() if r.data else None)
evs=lambda a,b: j("get",f"/api/events?from={a}&to={b}")[1]
byt=lambda a,b,t: [e for e in evs(a,b) if e["title"]==t]

print("Mehrere Erinnerungen")
e=evs("2026-11-20","2026-11-22"); m={x["title"]:x["reminders"] for x in e}
ck(m=={"Mit Zeit":[30],"Ganztags":[900],"Ohne":[]},"Migration: alte Erinnerung übernommen, ganztägig bezog sich auf 9:00 → Vortag 9:00 "+str(m))
st,r=j("post","/api/events",{"title":"Viele","calendar_id":1,"date":"2026-12-01","time":"10:00","reminders":[10,1440,10,0]})
ck(st==201 and byt("2026-12-01","2026-12-01","Viele")[0]["reminders"]==[1440,10,0],"mehrere gespeichert, doppelt entfernt, sortiert")
ck(j("post","/api/events",{"title":"x","calendar_id":1,"date":"2026-12-01","time":"10:00","reminders":[1,2,3,4,5,6]})[0]==400,"höchstens 5")
ck(j("post","/api/events",{"title":"x","calendar_id":1,"date":"2026-12-01","time":"10:00","reminders":[-60]})[0]==400,"bei Zeitterminen nichts nach Beginn")
ck(j("post","/api/events",{"title":"x","calendar_id":1,"date":"2026-12-01","time":"10:00","reminders":[60*24*36]})[0]==400,"höchstens 5 Wochen vorher")
st,r=j("post","/api/events",{"title":"GT","calendar_id":1,"date":"2026-12-02","reminders":[-480,360]})
ck(st==201 and byt("2026-12-02","2026-12-02","GT")[0]["reminders"]==[360,-480],"ganztägig: am Tag 8:00 und Vortag 18:00")
st,r=j("post","/api/events",{"title":"Alt-Client","calendar_id":1,"date":"2026-12-03","time":"09:00","reminder":15})
ck(byt("2026-12-03","2026-12-03","Alt-Client")[0]["reminders"]==[15],"altes Feld „reminder“ wird verstanden")
st,ic=j("get","/api/ical"); feed=c.get(ic["path"]).data.decode()
blk=feed.split("SUMMARY:GT")[0].rsplit("BEGIN:VEVENT",1)[1]+feed.split("SUMMARY:GT")[1].split("END:VEVENT")[0]
ck("TRIGGER:-PT360M" in blk and "TRIGGER:PT480M" in blk,"iCal-Abo: ein VALARM je Erinnerung")
ics="BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a1\r\nDTSTART:20261210T100000\r\nDTEND:20261210T110000\r\nSUMMARY:Imp\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\nBEGIN:VALARM\r\nTRIGGER:-P1D\r\nEND:VALARM\r\nEND:VEVENT\r\n" \
    "BEGIN:VEVENT\r\nUID:a2\r\nDTSTART;VALUE=DATE:20261211\r\nSUMMARY:ImpGT\r\nBEGIN:VALARM\r\nTRIGGER:PT9H\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
c.post("/api/ical/import",data={"file":(io.BytesIO(ics.encode()),"a.ics"),"calendar_id":"1"},headers=H,content_type="multipart/form-data")
ck(byt("2026-12-10","2026-12-10","Imp")[0]["reminders"]==[1440,15] and byt("2026-12-11","2026-12-11","ImpGT")[0]["reminders"]==[-540],"iCal-Import: mehrere und „am Tag um 9:00“")

print("Diesen und alle folgenden")
rep={"freq":"weekly","interval":1}
st,r=j("post","/api/events",{"title":"Kurs","calendar_id":1,"date":"2026-11-02","time":"18:00","end_time":"19:00","repeat":rep,"reminders":[30]}); sid=r["id"]
j("delete",f"/api/events/{sid}?occ=2026-11-30")       # Ausnahme nach dem Schnitt
j("delete",f"/api/events/{sid}?occ=2026-11-09")       # Ausnahme vor dem Schnitt
st,r=j("post",f"/api/events/{sid}/split",{"occ_date":"2026-11-23","event":{"title":"Kurs neu","calendar_id":1,"date":"2026-11-23","time":"19:00","end_time":"20:00","repeat":rep,"reminders":[60]}})
ck(st==201,"Teilen ab 23.11.")
al=evs("2026-11-01","2026-12-31"); t=[(e["date"],e["title"],e["time"]) for e in al if e["title"].startswith("Kurs")]
ck(t[:2]==[("2026-11-02","Kurs","18:00"),("2026-11-16","Kurs","18:00")] and ("2026-11-09","Kurs","18:00") not in t,"vorher unverändert, alte Ausnahme bleibt")
ck(("2026-11-23","Kurs neu","19:00") in t and ("2026-11-23","Kurs","18:00") not in t and ("2026-12-07","Kurs neu","19:00") in t,"ab dem Termin neue Serie mit Änderungen")
ck(("2026-11-30","Kurs neu","19:00") not in t,"Ausnahme nach dem Schnitt gilt in der neuen Serie")
new=[e for e in al if e["title"]=="Kurs neu"][0]; ck(new["reminders"]==[60] and new["id"]!=sid,"neue Serie hat eigene Erinnerung")
# Anzahl
st,r=j("post","/api/events",{"title":"Zehnmal","calendar_id":1,"date":"2026-11-02","time":"08:00","repeat":{"freq":"daily","interval":1,"count":10}}); zid=r["id"]
j("post",f"/api/events/{zid}/split",{"occ_date":"2026-11-06","event":{"title":"Zehnmal","calendar_id":1,"date":"2026-11-06","time":"09:00","repeat":{"freq":"daily","interval":1,"count":10}}})
z=[e["date"]+e["time"] for e in evs("2026-11-01","2026-12-31") if e["title"]=="Zehnmal"]
ck(len(z)==10 and z[3]=="2026-11-0508:00" and z[4]=="2026-11-0609:00" and z[-1]=="2026-11-1109:00","bei „Anzahl“ bleibt die Gesamtzahl erhalten")
# erster Termin = ganze Serie
st,r=j("post","/api/events",{"title":"Erst","calendar_id":1,"date":"2026-11-03","time":"08:00","repeat":rep}); fid=r["id"]
j("post",f"/api/events/{fid}/split",{"occ_date":"2026-11-03","event":{"title":"Erst2","calendar_id":1,"date":"2026-11-03","time":"08:30","repeat":rep}})
e=[x for x in evs("2026-11-01","2026-11-30") if x["title"].startswith("Erst")]
ck(all(x["title"]=="Erst2" for x in e) and len(e)==4,"ab dem ersten Termin = ganze Serie")
# Löschen ab
st,r=j("post","/api/events",{"title":"Weg","calendar_id":1,"date":"2026-11-04","time":"08:00","repeat":rep}); wid=r["id"]
st,_=j("delete",f"/api/events/{wid}?from=2026-11-18")
w=[x["date"] for x in evs("2026-11-01","2026-12-31") if x["title"]=="Weg"]
ck(st==204 and w==["2026-11-04","2026-11-11"],"Löschen ab: Serie endet am Vortag")
ck(j("post",f"/api/events/{wid}/split",{"occ_date":"bla","event":{}})[0]==400,"ungültiges Datum")
print("ALLES OK" if not bad else f"FEHLER: {bad}")
