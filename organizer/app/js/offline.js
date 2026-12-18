'use strict';
// Offline-Speicher.
// Lesen:   Jede erfolgreiche Antwort für Kalender, Aufgaben, Notizen und Termine wird auf dem Gerät (IndexedDB) abgelegt.
//          Ohne Verbindung zum Server kommen die Daten von dort.
// Schreiben: Änderungen ohne Verbindung werden sofort lokal angezeigt und in eine Warteschlange gelegt.
//          Sobald der Server wieder erreichbar ist, werden sie der Reihe nach gesendet. Neue Einträge bekommen
//          vorläufig eine negative Nummer, die beim Senden durch die echte ersetzt wird.
// Nur mit Verbindung gehen: Anhänge, Papierkorb, Suche, Import/Export, Kalender anlegen oder löschen sowie
//          Änderungen an einzelnen Vorkommen von Serienterminen.

const OFF = (() => {
  const mem = { tasks: null, notes: null, calendars: null, events: null, queue: [], map: {}, seq: 0 };
  const KEYS = Object.keys(mem);
  const TIMEOUT = 5000, RETRY = 6000;
  let idb = null, down = 0, flushing = null, badge = null;

  const clone = x => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
  const nowIso = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const only = msg => Object.assign(new Error(msg || 'Das geht nur mit Verbindung zum Server.'), { offlineOnly: true });

  /* ---------- Speicher auf dem Gerät ---------- */
  const open = () => new Promise(res => {
    try {
      const r = indexedDB.open('organizer-offline', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = r.onblocked = () => res(null);
    } catch (_) { res(null); }
  });
  const idbGet = k => new Promise(res => {
    try { const q = idb.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); } catch (_) { res(undefined); }
  });
  function persist(k) {
    if (!idb) return;
    try { idb.transaction('kv', 'readwrite').objectStore('kv').put(mem[k], k); } catch (_) { /* Speicher voll oder gesperrt */ }
  }
  function wipe() {
    for (const k of KEYS) mem[k] = k === 'queue' ? [] : k === 'map' ? {} : k === 'seq' ? 0 : null;
    if (idb) try { idb.transaction('kv', 'readwrite').objectStore('kv').clear(); } catch (_) { /* egal */ }
    notify();
  }
  const ready = (async () => {
    idb = await open();
    if (!idb) return;
    for (const k of KEYS) { const v = await idbGet(k); if (v !== undefined && v !== null) mem[k] = v; }
    notify();
  })();

  /* ---------- Netzwerk ---------- */
  async function raw(path, opts = {}) {
    const method = opts.method || 'GET';
    const offline = () => { down = Date.now(); notify(); return Object.assign(new Error('Keine Verbindung'), { offline: true }); };
    if (navigator.onLine === false) throw offline();
    const init = { method, headers: { 'X-Requested-With': 'fetch' } };
    if (opts.form) init.body = opts.form;
    else if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    let timer = null;
    if (!opts.form) { const ac = new AbortController(); init.signal = ac.signal; timer = setTimeout(() => ac.abort(), TIMEOUT); }
    let res;
    try { res = await fetch('/api/' + path, init); } catch (_) { throw offline(); } finally { clearTimeout(timer); }
    if ([502, 503, 504].includes(res.status)) throw offline();
    if (down) { down = 0; notify(); }
    if (res.status === 401) { location.replace('/login'); throw Object.assign(new Error('Nicht angemeldet'), { auth: true }); }
    if (!res.ok) {
      let msg = 'Fehler ' + res.status;
      try { const j = await res.json(); if (j.error) msg = j.error; } catch (_) { /* kein JSON */ }
      throw new Error(msg);
    }
    return res.status === 204 ? null : res.json();
  }

  // Der Weg aller Anfragen der App
  async function request(path, opts = {}) {
    await ready;
    const method = opts.method || 'GET';
    if (mem.queue.length && !(down && Date.now() - down < RETRY)) await flush().catch(() => {});
    const known = down && Date.now() - down < RETRY;
    if (!known && !(method !== 'GET' && mem.queue.length)) {
      try {
        const data = await raw(path, opts);
        if (method === 'GET') remember(path, data);
        return data;
      } catch (e) { if (!e.offline) throw e; }
    }
    return fallback(path, opts, method);
  }

  function remember(path, data) {
    const p = path.split('?')[0];
    if (['tasks', 'notes', 'calendars', 'events'].includes(p) && Array.isArray(data)) { mem[p] = data; persist(p); }
  }

  /* ---------- Ohne Verbindung ---------- */
  const find = (list, id) => (list || []).find(x => x.id === id);
  const tmpId = () => -(Date.now() * 1000 + (++mem.seq % 1000));

  function enqueue(method, path, body, tmp) {
    const q = mem.queue, m = path.match(/^(?:tasks|notes|events)\/(-?\d+)$/);
    if (m) {
      const target = +m[1];
      if (method === 'PUT') {
        const mk = q.find(x => x.tmp === target);
        if (mk) { mk.body = { ...mk.body, ...body }; return; }
        const last = q[q.length - 1];
        if (last && last.method === 'PUT' && last.path === path) { last.body = { ...last.body, ...body }; return; }
      } else if (method === 'DELETE' && target < 0) {   // war noch gar nicht beim Server
        mem.queue = q.filter(x => x.tmp !== target && x.path !== path);
        return;
      }
    }
    q.push({ method, path, body: clone(body), tmp });
  }

  function fallback(path, opts, method) {
    const [p, qs] = path.split('?'), seg = p.split('/'), body = opts.body || {};
    const touched = new Set(['queue']);
    let out = null, queue = true;
    const coll = name => { if (!Array.isArray(mem[name])) throw only('Dafür liegen noch keine gespeicherten Daten vor.'); touched.add(name); return mem[name]; };

    if (method === 'GET') {
      if (['tasks', 'notes', 'calendars', 'events'].includes(p) && Array.isArray(mem[p])) return clone(mem[p]);
      throw only();
    }

    if (p === 'tasks' && method === 'POST') {
      const title = String(body.title || '').trim().slice(0, 200);
      if (!title) throw new Error('Titel fehlt');
      const t = { id: tmpId(), title, due_date: '', due_time: '', done: false, done_at: '', priority: 0, repeat: null, subtasks: [], note_id: null, tags: [],
        calendar_id: null, description: '', created_at: nowIso(), position: null, occurrences: [], ...clone(body), title };
      t.priority = +t.priority || 0; t.done = !!t.done; t.occurrences = [];
      coll('tasks').push(t); out = clone(t); enqueue('POST', p, body, t.id);
      persistAll(touched); notify(); return out;
    }
    if (p === 'tasks' && method === 'DELETE') {
      mem.tasks = coll('tasks').filter(t => !t.done);
    } else if (seg[0] === 'tasks' && seg.length === 2) {
      const id = +seg[1], list = coll('tasks'), t = find(list, id);
      if (!t) throw new Error('Aufgabe nicht gefunden');
      if (method === 'PUT') {
        const b = clone(body);
        if ('title' in b) { b.title = String(b.title).trim().slice(0, 200); if (!b.title) throw new Error('Titel fehlt'); }
        if ('priority' in b) b.priority = +b.priority || 0;
        if ('done' in b) { b.done = !!b.done; b.done_at = b.done ? nowIso() : ''; }
        if ('due_date' in b || 'repeat' in b) b.occurrences = [];
        Object.assign(t, b); out = { ...clone(t), rolled: false };
      } else if (method === 'DELETE') mem.tasks = list.filter(x => x.id !== id);
      else throw only();
    } else if (p === 'notes' && method === 'POST') {
      const n = { id: tmpId(), title: String(body.title || '').slice(0, 200), body: String(body.body || ''), tags: clone(body.tags) || [], pinned: !!body.pinned,
        folder: body.folder || '', event_id: null, updated_at: nowIso() };
      coll('notes').unshift(n); out = clone(n); enqueue('POST', p, body, n.id);
      persistAll(touched); notify(); return out;
    } else if (seg[0] === 'notes' && seg.length === 2) {
      const id = +seg[1], list = coll('notes'), n = find(list, id);
      if (!n) throw new Error('Nicht gefunden');
      if (method === 'PUT') {
        for (const k of ['title', 'body', 'tags', 'folder', 'event_id']) if (k in body) n[k] = clone(body[k]);
        if ('pinned' in body) n.pinned = !!body.pinned;
        if (['title', 'body', 'tags'].some(k => k in body)) n.updated_at = nowIso();
        out = clone(n);
      } else if (method === 'DELETE') mem.notes = list.filter(x => x.id !== id);
      else throw only();
    } else if (p === 'events' && method === 'POST') {
      const date = body.date, title = String(body.title || '').trim();
      if (!title) throw new Error('Titel fehlt');
      if (!date) throw new Error('Datum fehlt');
      const e = { id: tmpId(), calendar_id: body.calendar_id, title, description: body.description || '', location: body.location || '', date, end_date: body.end_date || date, time: body.time || '',
        end_time: body.end_time || '', reminder: body.reminder == null ? -1 : body.reminder, reminders: clone(body.reminders) || [], recurring: !!body.repeat, repeat: clone(body.repeat) || null,
        base_date: date, base_end_date: body.end_date || date };
      const list = coll('events'); list.push(e); list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      out = { id: e.id }; enqueue('POST', p, body, e.id);
      persistAll(touched); notify(); return out;
    } else if (seg[0] === 'events' && seg.length === 2) {
      const id = +seg[1], list = coll('events'), mine = list.filter(x => x.id === id);
      if (!mine.length) throw new Error('Nicht gefunden');
      if (method === 'PUT') {
        if (mine.some(x => x.recurring)) throw only('Serientermine lassen sich nur mit Verbindung ändern.');
        const e = mine[0], b = clone(body);
        for (const k of ['calendar_id', 'title', 'description', 'location', 'date', 'end_date', 'time', 'end_time', 'reminder', 'reminders']) if (k in b) e[k] = b[k];
        if (!e.end_date) e.end_date = e.date;
        e.repeat = b.repeat || null; e.recurring = !!e.repeat; e.base_date = e.date; e.base_end_date = e.end_date;
        list.sort((a, c) => (a.date + a.time).localeCompare(c.date + c.time));
        out = { id };
      } else if (method === 'DELETE') {
        if (qs && /(^|&)(occ|from)=/.test(qs)) throw only('Einzelne oder folgende Termine einer Serie lassen sich nur mit Verbindung löschen.');
        mem.events = list.filter(x => x.id !== id);
      } else throw only();
    } else if (seg[0] === 'calendars' && seg.length === 2 && method === 'PUT') {
      const c = find(coll('calendars'), +seg[1]);
      if (!c) throw new Error('Nicht gefunden');
      Object.assign(c, clone(body)); out = clone(c);
    } else throw only();

    if (queue) enqueue(method, qs ? `${p}?${qs}` : p, body);
    persistAll(touched); notify();
    return out;
  }
  const persistAll = set => set.forEach(persist);

  /* ---------- Senden, sobald der Server wieder da ist ---------- */
  const remap = (v, map) => {
    if (typeof v === 'number') return map[v] !== undefined ? map[v] : v;
    if (Array.isArray(v)) return v.map(x => remap(x, map));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x, map)]));
    return v;
  };

  function flush() {
    if (flushing) return flushing;
    if (!mem.queue.length) return Promise.resolve(0);
    flushing = (async () => {
      let sent = 0; const lost = [];
      while (mem.queue.length) {
        const it = mem.queue[0];
        const path = it.path.replace(/-\d{12,}/g, m => (mem.map[m] !== undefined ? mem.map[m] : m));
        try {
          const r = await raw(path, { method: it.method, body: it.body === undefined ? undefined : remap(it.body, mem.map) });
          if (it.tmp && r && r.id) mem.map[it.tmp] = r.id;
          sent++;
        } catch (e) {
          if (e.offline || e.auth) break;                 // später noch einmal versuchen
          lost.push(e.message);                           // der Server lehnt es ab (z. B. inzwischen gelöscht)
        }
        mem.queue.shift();
        persist('queue'); persist('map');
      }
      if (!mem.queue.length) { relink(); mem.map = {}; persist('map'); }
      if (lost.length) toast(`${lost.length} Änderung${lost.length > 1 ? 'en' : ''} konnten nicht übernommen werden: ${[...new Set(lost)].join(', ')}`, { error: true });
      return sent;
    })().finally(() => { flushing = null; notify(); });
    return flushing;
  }

  // Ist gerade ein Eintrag offen, der eine vorläufige Nummer trug, auf die echte umstellen
  function relink() {
    if (typeof state === 'undefined') return;
    for (const k of ['selNote', 'selTask']) {
      if (state[k] && mem.map[state[k]] !== undefined) { state[k] = mem.map[state[k]]; if (k === 'selNote') store.set('selNote', state[k]); }
    }
  }

  async function sync(force) {
    await ready;
    if (force) down = 0;
    if (!down && !mem.queue.length) return;
    const wasDown = !!down;
    let n = 0;
    try { n = mem.queue.length ? await flush() : await raw('calendars'); } catch (_) { return; }
    if (!mem.queue.length && (wasDown || n)) {
      await reload();
      toast(n ? 'Wieder online – deine Änderungen wurden übertragen.' : 'Wieder online.');
    }
  }

  /* ---------- Anzeige ---------- */
  function notify() {
    if (!badge) return;
    const n = mem.queue.length, off = !!down;
    badge.hidden = !off && !n;
    badge.classList.toggle('off', off);
    badge.textContent = off ? (n ? `Offline · ${n} Änderung${n > 1 ? 'en' : ''} warten` : 'Offline') : `${n} Änderung${n > 1 ? 'en' : ''} werden gesendet …`;
    badge.title = off ? 'Keine Verbindung zum Server. Tippen, um es erneut zu versuchen.' : '';
  }
  function mountBadge() {
    badge = document.createElement('button');
    badge.id = 'net-badge'; badge.hidden = true; badge.type = 'button';
    badge.addEventListener('click', () => sync(true));
    document.body.appendChild(badge);
    notify();
  }
  if (document.body) mountBadge(); else document.addEventListener('DOMContentLoaded', mountBadge);

  // Beim Abmelden die Kopie der Daten vom Gerät entfernen (vorher noch offene Änderungen senden)
  document.addEventListener('click', async e => {
    const a = e.target.closest && e.target.closest('a[href="/logout"]');
    if (!a) return;
    e.preventDefault();
    try { await flush(); } catch (_) { /* egal */ }
    if (mem.queue.length && !confirm('Es warten noch nicht gesendete Änderungen. Trotzdem abmelden und sie verwerfen?')) return;
    wipe();
    location.href = '/logout';
  });

  window.addEventListener('online', () => sync(true));
  window.addEventListener('offline', () => { down = Date.now(); notify(); });
  setInterval(() => sync(), 15000);

  return { request, sync, wipe, ready, pending: () => mem.queue.length, isDown: () => !!down };
})();
