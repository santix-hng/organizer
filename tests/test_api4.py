import os, sys, json
S=os.path.dirname(os.path.abspath(__file__))
os.environ["APP_PASSWORD"]="test"; os.environ["DB_PATH"]=S+"/api4.db"
if os.path.exists(S+"/api4.db"): os.remove(S+"/api4.db")
sys.path.insert(0,S+"/v2")
from app import app
c=app.test_client(); H={"X-Requested-With":"fetch"}
c.post("/login",data={"password":"test"})
bad=0
def ck(cond,msg):
    global bad
    print(("  ok: " if cond else "  FEHLER: ")+msg); bad+= (not cond)
def j(m,u,d=None):
    r=getattr(c,m)(u,json=d,headers=H); return r.status_code,(r.get_json() if r.data else None)
st,n=j("post","/api/notes",{"title":"Plan","body":"x","folder":"  Arbeit  "})
ck(n["folder"]=="Arbeit","Notiz-Ordner gespeichert")
st,n2=j("put",f"/api/notes/{n['id']}",{"folder":"Privat"}); ck(n2["folder"]=="Privat","Ordner ändern")
st,n3=j("put",f"/api/notes/{n['id']}",{"title":"Plan2"}); ck(n3["folder"]=="Privat","Ordner bleibt bei anderem Update")
st,t=j("post","/api/tasks",{"title":"Müll","due_date":"2026-11-13","repeat":{"freq":"weekly","interval":1,"byweekday":[4]},"priority":1,"subtasks":[{"t":"a","done":True},{"t":" ","done":False}],"note_id":n["id"]})
ck(st==201 and t["priority"]==1 and t["repeat"]["freq"]=="weekly" and len(t["subtasks"])==1 and t["note_id"]==n["id"],"Aufgabe mit Wiederholung/Prio/Unteraufgaben/Notiz")
st,r=j("put",f"/api/tasks/{t['id']}",{"done":True})
ck(r["rolled"] and r["due_date"]=="2026-11-20" and not r["done"] and not r["subtasks"][0]["done"],"Erledigen rückt zum nächsten Termin vor")
st,al=j("get","/api/tasks")
ck(sum(1 for x in al if x["done"] and x["title"]=="Müll")==1,"erledigte Kopie im Verlauf")
st,e=j("post","/api/tasks",{"title":"Ende","due_date":"2026-11-13","repeat":{"freq":"daily","interval":1,"count":1}})
st,r=j("put",f"/api/tasks/{e['id']}",{"done":True}); ck(r["done"] and not r["rolled"],"count=1 endet")
st,e=j("post","/api/tasks",{"title":"Bis","due_date":"2026-11-13","repeat":{"freq":"daily","interval":1,"until":"2026-11-14"}})
st,r=j("put",f"/api/tasks/{e['id']}",{"done":True}); ck(r["due_date"]=="2026-11-14","until: erster Schritt")
st,r=j("put",f"/api/tasks/{e['id']}",{"done":True}); ck(r["done"] and not r["rolled"],"until überschritten endet")
st,e=j("post","/api/tasks",{"title":"x","note_id":99999}); ck(st==400,"unbekannte Notiz abgelehnt")
st,e=j("post","/api/tasks",{"title":"ohne Datum","repeat":{"freq":"daily","interval":1}}); ck(e["repeat"] is None,"Wiederholung ohne Datum entfällt")
ics=c.get("/api/settings") 
st,s=j("get","/api/search?q=plan"); ck(len(s["notes"])==1 and not s["tasks"],"Suche Notiz")
st,s=j("get","/api/search?q=müll"); ck(len(s["tasks"])>=1,"Suche Aufgabe")
st,s=j("get","/api/search?q="); ck(s=={"notes":[],"events":[],"tasks":[]},"leere Suche")
st,t=j("post","/api/tasks",{"title":"Tagged","due_date":"2026-11-16","tags":["#Haushalt","haushalt","Uni"],"repeat":{"freq":"weekly","interval":1,"until":"2026-12-07"}})
ck(t["tags"]==["Haushalt","Uni"],"Aufgaben-Tags bereinigt")
ck(t["occurrences"]==["2026-11-23","2026-11-30","2026-12-07"],"Vorkommen bis Enddatum: "+str(t["occurrences"]))
st,t2=j("put",f"/api/tasks/{t['id']}",{"title":"Tagged2"}); ck(t2["tags"]==["Haushalt","Uni"],"Tags bleiben")
st,s=j("get","/api/search?q=haushalt"); ck(any(x["title"]=="Tagged2" for x in s["tasks"]),"Suche findet Tag")
st,t3=j("post","/api/tasks",{"title":"C","due_date":"2026-11-16","repeat":{"freq":"daily","interval":1,"count":3}})
ck(len(t3["occurrences"])==2,"count begrenzt Vorkommen")
print("FEHLER" if bad else "API4 ok"); sys.exit(1 if bad else 0)
