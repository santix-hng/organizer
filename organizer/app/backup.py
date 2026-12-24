"""Sicherungen und Notizen-Import/-Export.

Sicherungen
- Einmal am Tag legt der Server automatisch eine Kopie der Datenbank an (Ordner `backups` neben der Datenbank).
  Die letzten BACKUP_KEEP Stände bleiben, ältere werden gelöscht.
- In den Einstellungen lassen sich Sicherungen herunterladen, sofort anlegen und wiederherstellen.
- „Alles herunterladen“ liefert eine ZIP-Datei mit Datenbank und allen Anhängen.
- Wiederherstellen geht aus einer automatischen Sicherung oder aus einer hochgeladenen .db- oder .zip-Datei.
  Vorher wird der aktuelle Stand gesichert („vor-wiederherstellung“).

Notizen
- Export: ZIP mit einer Markdown-Datei je Notiz (Titel, Tags, Ordner im Kopf), Anhänge im Ordner „Anhänge“;
  auch für einen Ordner (mit Unterordnern als Verzeichnissen) oder eine einzelne Notiz (.md, mit Anhängen als ZIP).
- Import: Markdown- oder Textdateien, einzeln, mehrere oder als ZIP (auch der eigene Export). Verweise auf
  mitgelieferte Dateien werden zu Anhängen.

Anhänge
- Übersicht mit Größe und Notiz, einzeln löschbar (der Verweis verschwindet aus der Notiz).
- Nach der täglichen Sicherung werden Dateien gelöscht, auf die seit ORPHAN_DAYS Tagen keine Notiz mehr verweist.
"""
import io
import json
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import threading
import time
import unicodedata
import zipfile
from datetime import date, datetime, timedelta

from flask import Blueprint, Response, abort, jsonify, request, send_file

bp = Blueprint("backup", __name__)
A = None                                  # das App-Modul (wird in init gesetzt)
BACKUP_KEEP = int(os.environ.get("BACKUP_KEEP", "14"))
NAME_RX = re.compile(r"^organizer-(\d{4}-\d\d-\d\d)_(\d{4})(?:-([a-z0-9-]+))?\.db$")
STORED_RX = re.compile(r"^[0-9a-f]{32}\.[a-z0-9]{1,8}$")
MAX_IMPORT = 60 * 1024 * 1024
_lock = threading.Lock()
_last_check = [0.0]


def backup_dir():
    return os.path.join(os.path.dirname(A.DB_PATH), "backups")


# ---------------------------------------------------------------- Sicherungen

def _snapshot(dest):
    """Konsistente Kopie der laufenden Datenbank (SQLite-Backup-Schnittstelle)."""
    src = sqlite3.connect(A.DB_PATH, timeout=30)
    try:
        out = sqlite3.connect(dest)
        try:
            src.backup(out)
        finally:
            out.close()
    finally:
        src.close()


def create_backup(tag=""):
    with _lock:
        os.makedirs(backup_dir(), exist_ok=True)
        stamp = A.local_now().strftime("%Y-%m-%d_%H%M")
        tag = tag or "manuell"
        name, n = f"organizer-{stamp}-{tag}.db", 1
        while os.path.exists(os.path.join(backup_dir(), name)):          # mehrere Sicherungen in derselben Minute
            n += 1
            name = f"organizer-{stamp}-{tag}-{n}.db"
        path = os.path.join(backup_dir(), name)
        tmp = path + ".tmp"
        _snapshot(tmp)
        os.replace(tmp, path)
        _prune()
        return name


def _prune():
    """Nur die letzten BACKUP_KEEP automatischen Sicherungen behalten (manuelle und Sicherheitskopien zählen extra, max. 10)."""
    items = list_backups()
    auto = [b for b in items if b["kind"] == "auto"]
    other = [b for b in items if b["kind"] != "auto"]
    for b in auto[BACKUP_KEEP:] + other[10:]:
        try:
            os.remove(os.path.join(backup_dir(), b["name"]))
        except OSError:
            pass


def list_backups():
    d = backup_dir()
    out = []
    if os.path.isdir(d):
        for name in os.listdir(d):
            m = NAME_RX.match(name)
            if not m:
                continue
            st = os.stat(os.path.join(d, name))
            tag = m.group(3) or ""
            kind = "auto" if tag.startswith("auto") else "safety" if tag.startswith("vor") else "manual"
            out.append({"name": name, "size": st.st_size, "date": m.group(1),
                        "time": m.group(2)[:2] + ":" + m.group(2)[2:], "kind": kind})
    out.sort(key=lambda b: b["name"], reverse=True)
    return out


def maybe_auto_backup(force_check=False):
    """Höchstens alle 10 Minuten prüfen, ob es heute schon eine automatische Sicherung gibt."""
    t = time.time()
    if not force_check and t - _last_check[0] < 600:
        return None
    _last_check[0] = t
    today = A.local_now().date().isoformat()
    if any(b["kind"] == "auto" and b["date"] == today for b in list_backups()):
        return None
    try:
        made = create_backup("auto")
    except Exception as e:                                   # eine fehlgeschlagene Sicherung darf die App nicht stören
        print("Sicherung fehlgeschlagen:", e, flush=True)
        return None
    try:                                                     # danach (also mit Sicherung) verwaiste Anhänge aufräumen
        cleanup_attachments()
    except Exception as e:
        print("Anhänge aufräumen fehlgeschlagen:", e, flush=True)
    return made


def _valid_db(path):
    try:
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            if con.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                return False
            names = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            return {"events", "tasks", "notes", "calendars"} <= names
        finally:
            con.close()
    except sqlite3.DatabaseError:
        return False


def _restore_from(path):
    """Stand aus einer Datenbankdatei übernehmen (vorher den aktuellen Stand sichern)."""
    if not _valid_db(path):
        return "Das ist keine gültige Sicherung des Organizers."
    create_backup("vor-wiederherstellung")
    with _lock:
        src = sqlite3.connect(path)
        try:
            dst = sqlite3.connect(A.DB_PATH, timeout=30)
            try:
                src.backup(dst)
            finally:
                dst.close()
        finally:
            src.close()
    A.init_db()                                              # ältere Sicherungen auf den aktuellen Aufbau bringen
    return None


@bp.get("/api/backups")
def api_list():
    return jsonify(backups=list_backups(), keep=BACKUP_KEEP)


@bp.post("/api/backups")
def api_create():
    name = create_backup("manuell")
    return jsonify(name=name, backups=list_backups()), 201


@bp.get("/api/backups/<name>")
def api_download(name):
    if not NAME_RX.match(name) or not os.path.exists(os.path.join(backup_dir(), name)):
        abort(404)
    return send_file(os.path.join(backup_dir(), name), as_attachment=True, download_name=name,
                     mimetype="application/vnd.sqlite3")


@bp.get("/api/backup/full")
def api_full():
    """ZIP mit Datenbank und allen Anhängen."""
    tmpdir = tempfile.mkdtemp()
    try:
        dbfile = os.path.join(tmpdir, "organizer.db")
        _snapshot(dbfile)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            z.write(dbfile, "organizer.db")
            if os.path.isdir(A.UPLOAD_DIR):
                for f in sorted(os.listdir(A.UPLOAD_DIR)):
                    if STORED_RX.match(f):
                        z.write(os.path.join(A.UPLOAD_DIR, f), "uploads/" + f, compress_type=zipfile.ZIP_STORED)
            z.writestr("LIESMICH.txt", "Sicherung des Organizers vom " + A.local_now().strftime("%d.%m.%Y %H:%M") +
                       ".\nWiederherstellen: Einstellungen → Sicherung → „Aus Datei wiederherstellen“ und diese ZIP-Datei wählen.\n")
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
    buf.seek(0)
    name = f"organizer-sicherung-{A.local_now().strftime('%Y-%m-%d')}.zip"
    return send_file(buf, as_attachment=True, download_name=name, mimetype="application/zip")


@bp.post("/api/backups/restore")
def api_restore():
    tmpdir = tempfile.mkdtemp()
    try:
        name = (request.get_json(silent=True) or {}).get("name") if request.is_json else None
        if name:
            if not NAME_RX.match(name) or not os.path.exists(os.path.join(backup_dir(), name)):
                return jsonify(error="Sicherung nicht gefunden"), 404
            path = os.path.join(tmpdir, "r.db")
            shutil.copy(os.path.join(backup_dir(), name), path)
            files = []
        else:
            f = request.files.get("file")
            if not f:
                return jsonify(error="Keine Datei"), 400
            raw = f.read(MAX_IMPORT * 4 + 1)
            if len(raw) > MAX_IMPORT * 4:
                return jsonify(error="Die Datei ist zu groß."), 413
            path, files = os.path.join(tmpdir, "r.db"), []
            if raw[:4] == b"PK\x03\x04":
                try:
                    z = zipfile.ZipFile(io.BytesIO(raw))
                    names = z.namelist()
                    dbn = next((n for n in names if n.endswith(".db")), None)
                    if not dbn:
                        return jsonify(error="In der ZIP-Datei ist keine Datenbank."), 400
                    # Größe nach dem Entpacken begrenzen (Python entpackt nie mehr als die angegebene Größe)
                    if sum(i.file_size for i in z.infolist()) > MAX_IMPORT * 8:
                        return jsonify(error="Die ZIP-Datei ist entpackt zu groß."), 413
                    with open(path, "wb") as out:
                        out.write(z.read(dbn))
                    files = [(n.split("/")[-1], z.read(n)) for n in names
                             if n.startswith("uploads/") and STORED_RX.match(n.split("/")[-1])]
                except zipfile.BadZipFile:
                    return jsonify(error="Die ZIP-Datei ist beschädigt."), 400
            else:
                with open(path, "wb") as out:
                    out.write(raw)
        err = _restore_from(path)
        if err:
            return jsonify(error=err), 400
        if files:
            os.makedirs(A.UPLOAD_DIR, exist_ok=True)
            for fn, data in files:
                dest = os.path.join(A.UPLOAD_DIR, fn)
                if not os.path.exists(dest):
                    with open(dest, "wb") as out:
                        out.write(data)
        return jsonify(ok=True, files=len(files), backups=list_backups())
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


# ---------------------------------------------------------------- Notizen exportieren / importieren

def _safe_name(s, fallback="Notiz"):
    s = unicodedata.normalize("NFC", str(s or "")).strip()
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "-", s)
    s = re.sub(r"\s+", " ", s).strip(" .-")[:80]
    return s or fallback


def _yaml_str(s):
    s = str(s)
    return json.dumps(s, ensure_ascii=False) if (not s or re.search(r'[:#\[\]{},"\'\n]|^\s|\s$|^[-?!&*|>%@`]', s)) else s


def _note_md(n, body):
    head = ["---", "title: " + _yaml_str(n["title"] or "")]
    if n["tags"]:
        head.append("tags: [" + ", ".join(_yaml_str(t) for t in n["tags"]) + "]")
    if n.get("folder"):
        head.append("folder: " + _yaml_str(n["folder"]))
    if n["pinned"]:
        head.append("pinned: true")
    head.append("updated: " + _yaml_str(n.get("updated_at") or ""))
    head.append("---")
    return "\n".join(head) + "\n\n" + body.rstrip() + "\n"


def _write_notes(z, rows, atts, dir_of=lambda n: ""):
    """Notizen als Markdown in die ZIP schreiben; Anhänge liegen in „Anhänge/<Notiz>/“ neben der Datei."""
    used = set()
    for r in rows:
        n = A.note_dict(r)
        d = dir_of(n)
        pre = d + "/" if d else ""
        base = _safe_name(n["title"], f"Notiz {r['id']}")
        stem, k = base, 2
        while (pre + stem).casefold() in used:
            stem, k = f"{base} ({k})", k + 1
        used.add((pre + stem).casefold())

        def relink(m):
            a = atts.get(int(m.group(2)))
            if not a or not STORED_RX.match(a["stored"]):
                return m.group(0)
            rel = f"Anhänge/{stem}/{a['id']}-{_safe_name(a['name'], 'datei')}"
            src = os.path.join(A.UPLOAD_DIR, a["stored"])
            if os.path.exists(src) and pre + rel not in z.namelist():
                z.write(src, pre + rel)
            return m.group(1) + "<" + rel + ">)"
        body = re.sub(r"(\]\()/api/files/(\d+)\)", relink, n["body"] or "")
        z.writestr(pre + stem + ".md", _note_md(n, body))


def _zip_response(rows, name, dir_of=lambda n: ""):
    con = A.db()
    atts = {r["id"]: r for r in con.execute("SELECT * FROM attachments").fetchall()}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        _write_notes(z, rows, atts, dir_of)
    buf.seek(0)
    return send_file(buf, as_attachment=True, download_name=name, mimetype="application/zip")


@bp.get("/api/notes/export")
def notes_export():
    con = A.db()
    rows = con.execute("SELECT * FROM notes WHERE deleted_at='' ORDER BY id").fetchall()
    folder = A.parse_folder(request.args.get("folder"))
    if not folder:
        return _zip_response(rows, f"notizen-{A.local_now().strftime('%Y-%m-%d')}.zip")
    # Ein Ordner samt Unterordnern; in der ZIP steht dieselbe Ordnerstruktur, beginnend mit dem Ordner selbst
    rows = [r for r in rows if A.in_folder(r["folder"], folder)]
    parent = folder.rsplit("/", 1)[0] + "/" if "/" in folder else ""
    dir_of = lambda n: "/".join(_safe_name(p, "Ordner") for p in n["folder"][len(parent):].split("/"))
    return _zip_response(rows, _safe_name(folder.rsplit("/", 1)[-1], "Ordner") + ".zip", dir_of)


@bp.get("/api/notes/<int:note_id>/export")
def note_export(note_id):
    con = A.db()
    r = con.execute("SELECT * FROM notes WHERE id=? AND deleted_at=''", (note_id,)).fetchone()
    if not r:
        abort(404)
    n = A.note_dict(r)
    stem = _safe_name(n["title"], f"Notiz {r['id']}")
    ids = [int(x) for x in re.findall(r"\]\(/api/files/(\d+)\)", n["body"] or "")]
    if not ids:
        resp = Response(_note_md(n, n["body"] or ""), mimetype="text/markdown; charset=utf-8")
        from urllib.parse import quote
        resp.headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(stem + '.md')}"
        return resp
    return _zip_response([r], stem + ".zip")


# ---------- Anhänge: Übersicht und Aufräumen ----------

ORPHAN_DAYS = 7
FILE_REF = re.compile(r"/api/files/(\d+)")


def used_attachment_ids(con):
    """Alle Anhänge, auf die irgendeine Notiz verweist (auch im Papierkorb)."""
    ids = set()
    for (body,) in con.execute("SELECT body FROM notes"):
        ids.update(int(x) for x in FILE_REF.findall(body or ""))
    return ids


def _drop_file(con, a):
    if STORED_RX.match(a["stored"]):
        try:
            os.remove(os.path.join(A.UPLOAD_DIR, a["stored"]))
        except OSError:
            pass
    con.execute("DELETE FROM attachments WHERE id=?", (a["id"],))


def cleanup_attachments(con=None, now=None, delete=True):
    """Verwaiste Anhänge markieren und nach ORPHAN_DAYS Tagen ohne Verweis löschen. → Zahl der gelöschten."""
    own = con is None
    if own:
        con = sqlite3.connect(A.DB_PATH, timeout=10)
        con.row_factory = sqlite3.Row
    try:
        now = now or A.local_now()
        stamp = now.isoformat(timespec="seconds")
        cutoff = (now - timedelta(days=ORPHAN_DAYS)).isoformat(timespec="seconds")
        used = used_attachment_ids(con)
        gone = 0
        for a in con.execute("SELECT * FROM attachments").fetchall():
            if a["id"] in used:
                if a["orphan_since"]:
                    con.execute("UPDATE attachments SET orphan_since='' WHERE id=?", (a["id"],))
            elif not a["orphan_since"]:
                con.execute("UPDATE attachments SET orphan_since=? WHERE id=?", (stamp, a["id"]))
            elif delete and a["orphan_since"] <= cutoff:
                _drop_file(con, a)
                gone += 1
        con.commit()
        return gone
    finally:
        if own:
            con.close()


@bp.get("/api/attachments")
def list_attachments():
    con = A.db()
    cleanup_attachments(con, delete=False)                  # Frist für neu verwaiste Dateien beginnt jetzt
    used = used_attachment_ids(con)
    titles = {}
    for r in con.execute("SELECT id, title, body, deleted_at FROM notes"):
        for x in FILE_REF.findall(r["body"] or ""):
            titles.setdefault(int(x), (r["id"], r["title"] or "Ohne Titel", bool(r["deleted_at"])))
    items = []
    for a in con.execute("SELECT * FROM attachments").fetchall():
        nid, title, trashed = titles.get(a["id"], (None, "", False))
        items.append({**A.attachment_dict(a), "created_at": a["created_at"], "used": a["id"] in used,
                      "note_id": nid, "note_title": title, "note_trashed": trashed,
                      "orphan_since": "" if a["id"] in used else a["orphan_since"]})
    items.sort(key=lambda x: (x["used"], x["note_title"].casefold(), x["name"].casefold()))
    return jsonify(items=items, total=sum(x["size"] for x in items), keep_days=ORPHAN_DAYS)


@bp.delete("/api/attachments/<int:att_id>")
def delete_attachment(att_id):
    con = A.db()
    a = con.execute("SELECT * FROM attachments WHERE id=?", (att_id,)).fetchone()
    if not a:
        abort(404)
    # Verweise aus den Notizen nehmen (Bild oder Link, ggf. als eigener Absatz)
    rx = re.compile(r"!?\[[^\]\n]*\]\(/api/files/" + str(att_id) + r"\)")
    changed = 0
    for r in con.execute("SELECT id, body FROM notes").fetchall():
        if rx.search(r["body"] or ""):
            body = re.sub(r"\n{3,}", "\n\n", rx.sub("", r["body"])).strip("\n")
            con.execute("UPDATE notes SET body=?, updated_at=? WHERE id=?", (body, A.now(), r["id"]))
            changed += 1
    _drop_file(con, a)
    con.commit()
    return jsonify(notes_changed=changed)


def _front_matter(text):
    """Einfacher Kopfbereich (--- … ---) mit title, tags, folder, pinned."""
    meta = {}
    m = re.match(r"^﻿?---\s*\n(.*?)\n---\s*(?:\n|$)", text, re.S)
    if not m:
        return meta, text.lstrip("﻿")
    for line in m.group(1).splitlines():
        k, sep, v = line.partition(":")
        if not sep:
            continue
        k, v = k.strip().lower(), v.strip()
        if k in ("tags", "keywords"):
            v = v.strip("[]")
            meta["tags"] = [x.strip().strip("'\"").lstrip("#") for x in v.split(",") if x.strip()]
        else:
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                try:
                    v = json.loads(v) if v[0] == '"' else v[1:-1]
                except ValueError:
                    v = v[1:-1]
            meta[k] = v
    return meta, text[m.end():]


def _decode(raw):
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def _import_one(con, filename, raw, zipdata, folder_hint=""):
    text = _decode(raw).replace("\r\n", "\n").replace("\r", "\n")
    meta, body = _front_matter(text)
    title = str(meta.get("title") or "").strip()
    if not title:
        h = re.match(r"^\s*#\s+(.+)\n?", body)
        if h:
            title, body = h.group(1).strip(), body[h.end():]
        else:
            title = os.path.splitext(os.path.basename(filename))[0]
    body = body.strip("\n")
    files = 0
    if zipdata:
        base = os.path.dirname(filename)

        def relink(m):
            nonlocal files
            target = m.group(2).strip()
            if target.startswith("<") and target.endswith(">"):
                target = target[1:-1]
            if re.match(r"^[a-z]+:", target, re.I) or target.startswith("/"):
                return m.group(0)
            from urllib.parse import unquote
            path = os.path.normpath(os.path.join(base, unquote(target))).replace("\\", "/")
            data = zipdata.get(path)
            if data is None:
                return m.group(0)
            name = A.clean_filename(os.path.basename(path).split("-", 1)[-1] if re.match(r"^\d+-", os.path.basename(path)) else os.path.basename(path))
            ext = os.path.splitext(name)[1].lower()
            if ext not in A.FILE_TYPES or len(data) > A.MAX_UPLOAD:
                return m.group(0)
            magics = A.IMAGE_MAGIC.get(ext)                       # Bild muss wirklich ein Bild sein (wie beim Hochladen)
            if magics and not any(data.startswith(x) for x in magics):
                return m.group(0)
            os.makedirs(A.UPLOAD_DIR, exist_ok=True)
            stored = secrets.token_hex(16) + ext
            with open(os.path.join(A.UPLOAD_DIR, stored), "wb") as out:
                out.write(data)
            cur = con.execute("INSERT INTO attachments (note_id, name, stored, mime, size, created_at) VALUES (NULL,?,?,?,?,?)",
                              (name, stored, A.FILE_TYPES[ext][0], len(data), A.now()))
            files += 1
            return f"{m.group(1)}/api/files/{cur.lastrowid})"
        body = re.sub(r"(\]\()(<[^>]+>|[^)\s]+)\)", relink, body)
    tags = A.parse_tags(meta.get("tags") or [])
    folder = A.parse_folder(meta.get("folder") or folder_hint)
    pinned = 1 if str(meta.get("pinned", "")).lower() in ("true", "yes", "1", "ja") else 0
    cur = con.execute("INSERT INTO notes (title, body, updated_at, tags, pinned, folder) VALUES (?,?,?,?,?,?)",
                      (title[:200], body[:100000], A.now(), json.dumps(tags, ensure_ascii=False), pinned, folder))
    nid = cur.lastrowid
    for fid in re.findall(r"\]\(/api/files/(\d+)\)", body):
        con.execute("UPDATE attachments SET note_id=? WHERE id=? AND note_id IS NULL", (nid, int(fid)))
    return files


@bp.post("/api/notes/import")
def notes_import():
    ups = request.files.getlist("file")
    if not ups:
        return jsonify(error="Keine Datei"), 400
    con = A.db()
    res = {"imported": 0, "skipped": 0, "files": 0}
    total = 0
    for f in ups:
        raw = f.read(MAX_IMPORT + 1)
        total += len(raw)
        if total > MAX_IMPORT:
            return jsonify(error="Zu viele Daten auf einmal (höchstens 60 MB)."), 413
        fn = f.filename or "notiz.md"
        if raw[:4] == b"PK\x03\x04":
            try:
                z = zipfile.ZipFile(io.BytesIO(raw))
            except zipfile.BadZipFile:
                res["skipped"] += 1
                continue
            entries = [i for i in z.infolist() if not i.is_dir() and not i.filename.startswith("__MACOSX/")
                       and not os.path.basename(i.filename).startswith(".")]
            if sum(i.file_size for i in entries) > MAX_IMPORT * 2:
                return jsonify(error="Der Inhalt der ZIP-Datei ist zu groß."), 413
            data = {os.path.normpath(i.filename).replace("\\", "/"): z.read(i) for i in entries}
            for name, content in data.items():
                if os.path.splitext(name)[1].lower() in (".md", ".markdown", ".txt"):
                    parts = name.split("/")[:-1]
                    hint = "/".join(parts) if parts and "Anhänge" not in parts else ""
                    res["files"] += _import_one(con, name, content, data, hint)
                    res["imported"] += 1
                elif "Anhänge" not in name.split("/")[:-1]:
                    if os.path.splitext(name)[1].lower() not in A.FILE_TYPES:
                        res["skipped"] += 1
        elif os.path.splitext(fn)[1].lower() in (".md", ".markdown", ".txt", ""):
            res["files"] += _import_one(con, fn, raw, None)
            res["imported"] += 1
        else:
            res["skipped"] += 1
    con.commit()
    return jsonify(res)


def init(app_module):
    global A
    A = app_module
    A.app.register_blueprint(bp)

    @A.app.after_request
    def _auto(resp):
        # Tägliche Sicherung: Prüfung höchstens alle 10 Minuten, im Hintergrund (zusätzlich im Telegram-Takt)
        if time.time() - _last_check[0] >= 600 and A.session.get("auth"):
            _last_check[0] = time.time() - 590                       # verhindert parallele Starts
            threading.Thread(target=maybe_auto_backup, args=(True,), daemon=True).start()
        return resp
