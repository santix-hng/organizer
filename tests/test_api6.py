import os, sys, json, sqlite3, io, zipfile, shutil
S=os.path.dirname(os.path.abspath(__file__))
D=S+"/api6"
shutil.rmtree(D, ignore_errors=True); os.makedirs(D)
os.environ["APP_PASSWORD"]="test"; os.environ["DB_PATH"]=D+"/organizer.db"; os.environ["TG_THREADS"]="0"
# Alte Datenbank ohne Spalte „location“ – die Migration muss sie ergänzen
con=sqlite3.connect(D+"/organizer.db")
con.executescript("CREATE TABLE calendars (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'user', visible INTEGER NOT NULL DEFAULT 1, region TEXT NOT NULL DEFAULT '');"
                  "INSERT INTO calendars (name,color) VALUES ('Alt','#123456');"
                  "CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, calendar_id INTEGER NOT NULL, title TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '');"
                  "INSERT INTO events (calendar_id,title,date,time) VALUES (1,'Alter Termin','2026-11-20','10:00');")
con.commit(); con.close()
sys.path.insert(0,S+"/../organizer/app")
import app as A
c=A.app.test_client(); H={"X-Requested-With":"fetch"}
c.post("/login",data={"password":"test"})
bad=0
def ck(cond,msg):
    global bad
    print(("  ok: " if cond else "  FEHLER: ")+msg); bad+= (not cond)
def j(m,u,d=None):
    r=getattr(c,m)(u,json=d,headers=H); return r.status_code,(r.get_json() if r.data else None)
import backup as B

print("Ort")
st,evs=j("get","/api/events?from=2026-11-01&to=2026-11-30")
ck(st==200 and evs[0]["location"]=="", "Migration: alter Termin hat leeren Ort")
st,r=j("post","/api/events",{"title":"Zahnarzt","calendar_id":1,"date":"2026-11-21","time":"09:00","location":"Praxis  Weiß,\n Hauptstr. 3"})
eid=r["id"]
st,evs=j("get","/api/events?from=2026-11-21&to=2026-11-21")
ck(evs[0]["location"]=="Praxis Weiß, Hauptstr. 3","Ort gespeichert und bereinigt")
st,r=j("put",f"/api/events/{eid}",{"title":"Zahnarzt","calendar_id":1,"date":"2026-11-22","time":"09:00"})
st,evs=j("get","/api/events?from=2026-11-22&to=2026-11-22"); ck(evs[0]["location"]=="","PUT ohne Ort leert ihn (Oberfläche schickt ihn immer mit)")
j("put",f"/api/events/{eid}",{"title":"Zahnarzt","calendar_id":1,"date":"2026-11-22","time":"09:00","location":"Hauptstr. 3, Köln"})
st,r=j("get","/api/search?q=köln"); ck(any(e["id"]==eid for e in r["events"]),"Suche findet den Ort")
st,r=j("get","/api/events/search?q=hauptstr"); ck(any(e["id"]==eid for e in r),"Terminsuche findet den Ort")
st,s=j("post","/api/events",{"title":"Serie","calendar_id":1,"date":"2026-11-02","time":"08:00","location":"Halle","repeat":{"freq":"weekly","interval":1}})
st,r=j("post",f"/api/events/{s['id']}/detach",{"occ_date":"2026-11-09","event":{"title":"Serie","calendar_id":1,"date":"2026-11-09","time":"09:00","location":"Halle 2"}})
st,evs=j("get","/api/events?from=2026-11-09&to=2026-11-09"); ck([e["location"] for e in evs if e["title"]=="Serie"]==["Halle 2"],"Einzeltermin aus Serie behält eigenen Ort")
st,ic=j("get","/api/ical"); feed=c.get(ic["path"]).data.decode()
ck("LOCATION:Hauptstr. 3\\, Köln" in feed,"iCal-Abo enthält LOCATION")
ics="BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x1\r\nDTSTART:20261201T100000\r\nDTEND:20261201T110000\r\nSUMMARY:Import\r\nLOCATION:Rathaus\\, Saal 2\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
r=c.post("/api/ical/import",data={"file":(io.BytesIO(ics.encode()),"a.ics"),"calendar_id":"1"},headers=H,content_type="multipart/form-data")
st,evs=j("get","/api/events?from=2026-12-01&to=2026-12-01"); ck(evs and evs[0]["location"]=="Rathaus, Saal 2","iCal-Import übernimmt den Ort")

print("Sicherung")
import time; time.sleep(0.8)
st,r=j("get","/api/backups"); autos=[b for b in r["backups"] if b["kind"]=="auto"]
ck(st==200 and len(autos)==1 and r["keep"]==14,"nach der Anmeldung entsteht von selbst die Tagessicherung")
name=autos[0]["name"]
ck(B.maybe_auto_backup(force_check=True) is None,"am selben Tag keine zweite automatische")
os.remove(os.path.join(B.backup_dir(),name)); n2=B.maybe_auto_backup(force_check=True); ck(n2 and "-auto" in n2,"fehlt sie, wird sie angelegt"); name=n2
st,r=j("post","/api/backups"); ck(st==201 and len(r["backups"])==2 and any(b["kind"]=="manual" for b in r["backups"]),"Jetzt sichern")
st,r=j("post","/api/backups"); ck(len(r["backups"])==3,"zweimal in derselben Minute geht")
dl=c.get("/api/backups/"+name); ck(dl.status_code==200 and dl.data[:15]==b"SQLite format 3","Sicherung herunterladen")
ck(c.get("/api/backups/..%2Forganizer.db").status_code==404 and c.get("/api/backups/secret.key").status_code==404,"nur Sicherungsdateien abrufbar")
# Anhang anlegen
st,n=j("post","/api/notes",{"title":"Mit Bild","body":"x"})
png=b"\x89PNG\r\n\x1a\n"+b"0"*100
up=c.post("/api/uploads",data={"file":(io.BytesIO(png),"bild.png"),"note_id":str(n["id"])},headers=H,content_type="multipart/form-data").get_json()
j("put",f"/api/notes/{n['id']}",{"body":f"Text\n\n![bild.png]({up['url']})"})
full=c.get("/api/backup/full"); z=zipfile.ZipFile(io.BytesIO(full.data))
ck(full.status_code==200 and "organizer.db" in z.namelist() and any(x.startswith("uploads/") for x in z.namelist()),"ZIP mit Datenbank und Anhängen")
# Wiederherstellen aus Sicherung
j("post","/api/notes",{"title":"Später angelegt","body":""})
j("delete",f"/api/events/{eid}")
st,r=j("post","/api/backups/restore",{"name":name})
ck(st==200,"Wiederherstellen aus automatischer Sicherung")
st,ns=j("get","/api/notes"); ck(not any(x["title"]=="Später angelegt" for x in ns) and not any(x["title"]=="Mit Bild" for x in ns),"Stand der Sicherung ist zurück")
st,evs=j("get","/api/events?from=2026-11-22&to=2026-11-22"); ck(any(e["id"]==eid for e in evs),"gelöschter Termin ist wieder da")
ck(any(b["kind"]=="safety" for b in r["backups"]),"vorher wurde der aktuelle Stand gesichert")
# Wiederherstellen aus ZIP (mit Anhang)
os.remove(os.path.join(A.UPLOAD_DIR, os.listdir(A.UPLOAD_DIR)[0]))
r=c.post("/api/backups/restore",data={"file":(io.BytesIO(full.data),"s.zip")},headers=H,content_type="multipart/form-data")
ck(r.status_code==200 and r.get_json()["files"]==1,"Wiederherstellen aus ZIP")
st,ns=j("get","/api/notes"); nb=[x for x in ns if x["title"]=="Mit Bild"]
ck(nb and c.get(up["url"]).status_code==200,"Notiz und Anhang aus der ZIP sind zurück")
r=c.post("/api/backups/restore",data={"file":(io.BytesIO(b"kaputt"),"x.db")},headers=H,content_type="multipart/form-data")
ck(r.status_code==400,"ungültige Datei wird abgelehnt")
st,ns2=j("get","/api/notes"); ck(len(ns2)==len(ns),"und nichts geändert")
# Aufräumen: nur 14 automatische
os.makedirs(B.backup_dir(),exist_ok=True)
for d in range(1,20):
    shutil.copy(os.path.join(B.backup_dir(),name),os.path.join(B.backup_dir(),f"organizer-2025-01-{d:02d}_0300-auto.db"))
B._prune(); ck(len([b for b in B.list_backups() if b["kind"]=="auto"])==14,"nur die letzten 14 automatischen bleiben")
ck(c.post("/api/backups",headers={}).status_code==400,"ohne Kopfzeile kein Anlegen (CSRF-Schutz)")

print("Notizen exportieren und importieren")
j("post","/api/notes",{"title":"Rezept: Pfannkuchen/Crêpes","body":"Mehl, Eier\n\n| a | b |\n| - | - |\n| 1 | 2 |","tags":["kochen","süß"],"folder":"Küche"})
j("post","/api/notes",{"title":"Rezept: Pfannkuchen/Crêpes","body":"zweite mit gleichem Titel"})
j("post","/api/notes",{"title":"","body":"ohne Titel"})
ex=c.get("/api/notes/export"); z=zipfile.ZipFile(io.BytesIO(ex.data)); names=z.namelist()
ck(ex.status_code==200 and "Rezept- Pfannkuchen-Crêpes.md" in names and "Rezept- Pfannkuchen-Crêpes (2).md" in names,"eine Datei je Notiz, eindeutige Namen ohne verbotene Zeichen")
md=z.read("Rezept- Pfannkuchen-Crêpes.md").decode()
ck(md.startswith('---\ntitle: "Rezept: Pfannkuchen/Crêpes"\ntags: [kochen, süß]\nfolder: Küche') and "| 1 | 2 |" in md,"Kopf mit Titel, Tags, Ordner; Inhalt unverändert")
mb=z.read("Mit Bild.md").decode(); att=[x for x in names if x.startswith("Anhänge/Mit Bild/")]
ck(att and f"](<{att[0]}>)" in mb and z.read(att[0])==png,"Anhang liegt im Ordner und ist verlinkt")
before=len(j("get","/api/notes")[1])
r=c.post("/api/notes/import",data={"file":(io.BytesIO(ex.data),"notizen.zip")},headers=H,content_type="multipart/form-data").get_json()
ck(r["imported"]==len(names)-len(att) and r["files"]==1,"eigener Export lässt sich wieder importieren")
st,ns=j("get","/api/notes"); ck(len(ns)==before+r["imported"],"alle Notizen dazugekommen")
imp=[x for x in ns if x["title"]=="Rezept: Pfannkuchen/Crêpes" and x["folder"]=="Küche"]
ck(len(imp)==2 and imp[0]["tags"]==["kochen","süß"],"Titel, Tags und Ordner kommen zurück")
mi=[x for x in ns if x["title"]=="Mit Bild"][0]
import re as _re
fid=_re.search(r"/api/files/(\d+)",mi["body"]); ck(fid and fid.group(1)!=str(up["id"]) and c.get("/api/files/"+fid.group(1)).data==png,"Anhang wurde neu angelegt und verlinkt")
files=[("file",(io.BytesIO("# Einkauf\n\n- [ ] Milch".encode()),"egal.md")),("file",(io.BytesIO("Nur Text".encode("cp1252")+" äöü".encode("cp1252")),"Merkzettel.txt")),
       ("file",(io.BytesIO(b"\x00\x01"),"bild.exe"))]
r=c.post("/api/notes/import",data={"file":[f[1] for f in files]},headers=H,content_type="multipart/form-data").get_json()
ck(r["imported"]==2 and r["skipped"]==1,"Markdown und Text einzeln, Unbekanntes übersprungen")
st,ns=j("get","/api/notes")
ck(any(x["title"]=="Einkauf" and x["body"]=="- [ ] Milch" for x in ns),"Überschrift wird zum Titel")
ck(any(x["title"]=="Merkzettel" and x["body"]=="Nur Text äöü" for x in ns),"Dateiname wird Titel, Windows-Zeichensatz erkannt")
zz=io.BytesIO(); 
with zipfile.ZipFile(zz,"w") as w:
    w.writestr("Reise/Packliste.md","Zelt ![k](karte.png) [x](../evil.png) [w](https://x.de/a.png)"); w.writestr("Reise/karte.png",png); w.writestr("__MACOSX/._Packliste.md","x"); w.writestr("evil.png",png)
r=c.post("/api/notes/import",data={"file":(io.BytesIO(zz.getvalue()),"r.zip")},headers=H,content_type="multipart/form-data").get_json()
st,ns=j("get","/api/notes"); pk=[x for x in ns if x["title"]=="Packliste"]
ck(r["imported"]==1 and pk and pk[0]["folder"]=="Reise","Unterordner wird zum Ordner, Mac-Reste ignoriert")
ck(pk and "/api/files/" in pk[0]["body"] and "https://x.de/a.png" in pk[0]["body"],"relative Bilder werden Anhänge, Webadressen bleiben")
ck(c.get("/api/notes/export").status_code==200,"Export erneut")
print("ALLES OK" if not bad else f"FEHLER: {bad}")
