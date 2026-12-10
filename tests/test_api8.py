import os, sys, json, sqlite3, io, shutil, zipfile
from datetime import timedelta
S = os.path.dirname(os.path.abspath(__file__)); D = S + "/api8"
shutil.rmtree(D, ignore_errors=True); os.makedirs(D)
os.environ.setdefault('TEST_NOW', '2026-11-18T08:07:00')
os.environ.update(APP_PASSWORD="test", DB_PATH=D + "/organizer.db", TG_THREADS="0")
sys.path.insert(0, S + "/../organizer/app"); import app as A, backup as B
c = A.app.test_client(); H = {"X-Requested-With": "fetch"}; c.post("/login", data={"password": "test"})
bad = 0
def ck(cond, msg):
    global bad; print(("  ok: " if cond else "  FEHLER: ") + msg); bad += (not cond)
def j(m, u, d=None):
    r = getattr(c, m)(u, json=d, headers=H); return r.status_code, (r.get_json() if r.data and r.is_json else r)
def up(name, data, nid=None):
    d = {"file": (io.BytesIO(data), name)}
    if nid: d["note_id"] = str(nid)
    return c.post("/api/uploads", data=d, headers=H, content_type="multipart/form-data").get_json()
notes = lambda: j("get", "/api/notes")[1]
nb = lambda t: [n for n in notes() if n["title"] == t][0]

print("Ordner")
ck(A.parse_folder(" Uni /  Elektro  technik / ") == "Uni/Elektro technik", "Pfad wird gesäubert")
ck(len(A.parse_folder("x" * 200)) == 80, "höchstens 80 Zeichen")
for t, f in (("A1", "Uni"), ("A2", "Uni/ET"), ("A3", "Uni/ET/Labor"), ("A4", "Unikat"), ("A5", "")):
    j("post", "/api/notes", {"title": t, "body": "Text " + t, "folder": f})
ck(nb("A2")["folder"] == "Uni/ET", "Unterordner gespeichert")
st, r = j("post", "/api/note-folders", {"path": "Leer/Neu"}); ck(st == 201 and "Leer/Neu" in r, "leerer Ordner wird gespeichert")
ck(j("post", "/api/note-folders", {"path": " / "})[0] == 400, "leerer Name abgelehnt")
st, r = j("post", "/api/note-folders/rename", {"from": "Uni", "to": "Studium"})
ck(st == 200 and r["moved"] == 3 and nb("A3")["folder"] == "Studium/ET/Labor" and nb("A4")["folder"] == "Unikat", "Umbenennen mit Unterordnern, „Unikat“ bleibt")
st, r = j("post", "/api/note-folders/rename", {"from": "Leer", "to": "Studium/Leer"})
ck("Studium/Leer/Neu" in r["folders"] and "Leer/Neu" not in r["folders"], "leere Ordner wandern mit")
st, r = j("post", "/api/note-folders/delete", {"path": "Studium/ET"})
ck(r["moved"] == 2 and nb("A2")["folder"] == "" and nb("A3")["folder"] == "" and nb("A1")["folder"] == "Studium", "Löschen: Notizen landen in „Ohne Ordner“")

print("Export")
r = c.get("/api/notes/%d/export" % nb("A1")["id"])
ck(r.status_code == 200 and "A1.md" in r.headers["Content-Disposition"] and b"folder: Studium" in r.data and b"Text A1" in r.data, "einzelne Notiz als .md")
png = b"\x89PNG\r\n\x1a\n" + b"0" * 50
n6 = j("post", "/api/notes", {"title": "Mit Bild", "folder": "Studium/Bilder"})[1]
a = up("foto.png", png, n6["id"])
j("put", f"/api/notes/{n6['id']}", {"body": f"Hallo\n\n![foto.png]({a['url']})"})
r = c.get(f"/api/notes/{n6['id']}/export"); z = zipfile.ZipFile(io.BytesIO(r.data))
ck("Mit Bild.zip" in r.headers["Content-Disposition"] and "Mit Bild.md" in z.namelist() and any(x.startswith("Anhänge/Mit Bild/") for x in z.namelist()), "mit Anhang als ZIP")
r = c.get("/api/notes/export?folder=Studium"); z = zipfile.ZipFile(io.BytesIO(r.data)); names = sorted(z.namelist())
ck("Studium.zip" in r.headers["Content-Disposition"] and "Studium/A1.md" in names and "Studium/Bilder/Mit Bild.md" in names
   and any(x.startswith("Studium/Bilder/Anhänge/Mit Bild/") for x in names) and not any("A4" in x or "A5" in x for x in names), "Ordner-Export mit Struktur " + str(names))
md = z.read("Studium/Bilder/Mit Bild.md").decode()
ck("](<Anhänge/Mit Bild/" in md, "Link zeigt relativ auf den Anhang")
# wieder importieren
r = c.post("/api/notes/import", data={"file": (io.BytesIO(c.get("/api/notes/export?folder=Studium").data), "Studium.zip")}, headers=H, content_type="multipart/form-data").get_json()
imp = [n for n in notes() if n["title"] == "Mit Bild"]
ck(r["imported"] == 2 and r["files"] == 1 and len(imp) == 2 and all(n["folder"] == "Studium/Bilder" for n in imp) and "/api/files/" in imp[0]["body"] + imp[1]["body"], "Ordner-Export lässt sich wieder importieren")
r = c.get("/api/notes/export?folder=Gibtsnicht"); ck(r.status_code == 200 and zipfile.ZipFile(io.BytesIO(r.data)).namelist() == [], "leerer Ordner → leere ZIP")
ck(c.get("/api/notes/9999/export").status_code == 404, "unbekannte Notiz")

print("Anhänge")
n7 = j("post", "/api/notes", {"title": "Dokumente"})[1]
p1 = up("a.pdf", b"%PDF-1.4 eins", n7["id"]); p2 = up("b.pdf", b"%PDF-1.4 zwei", n7["id"]); p3 = up("c.pdf", b"%PDF-1.4 drei", n7["id"])
j("put", f"/api/notes/{n7['id']}", {"body": f"[a.pdf]({p1['url']})\n\n[b.pdf]({p2['url']})\n\nEnde"})
st, r = j("get", "/api/attachments"); it = {x["id"]: x for x in r["items"]}
ck(it[p1["id"]]["used"] and it[p1["id"]]["note_title"] == "Dokumente" and not it[p3["id"]]["used"] and r["total"] == sum(x["size"] for x in r["items"]) and r["keep_days"] == 7, "Liste: verwendet, Notiz, Summe")
ck(r["items"][0]["used"] is False, "nicht verwendete stehen oben")
st, r = j("delete", f"/api/attachments/{p2['id']}")
body = nb("Dokumente")["body"]
ck(st == 200 and r["notes_changed"] == 1 and "b.pdf" not in body and "a.pdf" in body and "\n\n\n" not in body, "Löschen nimmt den Verweis aus der Notiz")
ck(c.get(p2["url"]).status_code == 404, "Datei ist weg")
ck(j("delete", "/api/attachments/99999")[0] == 404, "unbekannter Anhang")
# Aufräumen: c.pdf ist verwaist
now = A.local_now()
gone = B.cleanup_attachments(now=now)
ck(gone == 0 and c.get(p3["url"]).status_code == 200, "am ersten Tag nur markiert")
j("put", f"/api/notes/{n7['id']}", {"body": "nichts mehr"})       # a.pdf nun auch verwaist
ck(B.cleanup_attachments(now=now + timedelta(days=3)) == 0, "nach 3 Tagen noch da")
# a.pdf wird wieder verwendet (Rückgängig)
j("put", f"/api/notes/{n7['id']}", {"body": f"[a.pdf]({p1['url']})"})
gone = B.cleanup_attachments(now=now + timedelta(days=7, minutes=1))
ck(gone == 1 and c.get(p3["url"]).status_code == 404 and c.get(p1["url"]).status_code == 200, "nach 7 Tagen gelöscht, wieder verwendete bleibt")
j("put", f"/api/notes/{n7['id']}", {"body": "weg"})
B.cleanup_attachments(now=now + timedelta(days=8))
ck(B.cleanup_attachments(now=now + timedelta(days=14)) == 0, "Frist beginnt nach dem Zurückholen neu")
ck(B.cleanup_attachments(now=now + timedelta(days=15, minutes=1)) == 1, "… und läuft dann ab")
# Papierkorb zählt als Verweis
n8 = j("post", "/api/notes", {"title": "Papierkorb"})[1]; p4 = up("d.pdf", b"%PDF-1.4 vier", n8["id"])
j("put", f"/api/notes/{n8['id']}", {"body": f"[d.pdf]({p4['url']})"}); j("delete", f"/api/notes/{n8['id']}")
B.cleanup_attachments(now=now); ck(B.cleanup_attachments(now=now + timedelta(days=30)) == 0 and c.get(p4["url"]).status_code == 200, "Notiz im Papierkorb hält den Anhang")
st, r = j("get", "/api/attachments"); x = [i for i in r["items"] if i["id"] == p4["id"]][0]
ck(x["used"] and x["note_trashed"], "Liste zeigt „im Papierkorb“")
print("ALLES OK" if not bad else f"FEHLER: {bad}")
