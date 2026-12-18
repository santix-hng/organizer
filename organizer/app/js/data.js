'use strict';
// Zustand, Laden der Daten vom Server und gemeinsame Aktionen (Aufgaben abhaken, verschieben, löschen …)

const PAGES = ['today', 'calendar', 'tasks', 'notes'];
const state = {
  page: PAGES.includes(store.get('page', 'today')) ? store.get('page', 'today') : 'today',
  cals: [], events: [], tasks: [], notes: [],
  days: {},                      // 'YYYY-MM-DD' -> { events: [], tasks: [] }, nur sichtbare Kalender
  loaded: { from: '', to: '' },
  cursor: new Date(),            // Bezugstag für Kalender und Wochenbrett
  calView: ['week', 'month', 'year'].includes(store.get('calView', 'week')) ? store.get('calView', 'week') : 'week',
  taskView: store.get('taskView', 'list') === 'board' ? 'board' : 'list',
  taskTag: '', showDone: false,
  taskSort: ['manual', 'alpha'].includes(store.get('taskSort', 'auto')) ? store.get('taskSort', 'auto') : 'auto',
  selTask: null, selNote: +store.get('selNote', 0) || null,
  noteQ: '', noteFolder: store.get('noteFolder', ''),
  noteFolders: (() => { try { const v = JSON.parse(store.get('noteFolders', '[]')); return Array.isArray(v) ? v : []; } catch (_) { return []; } })(),
};

const calById = id => state.cals.find(c => c.id === id);
const userCals = () => state.cals.filter(c => c.kind === 'user');
const colorOf = x => (calById(x.calendar_id) || {}).color || '#8b8fa3';
const taskById = id => state.tasks.find(t => t.id === id);
// Aufgaben nach Kalendern: ausgeblendete Kalender verstecken auch ihre Aufgaben; Reihenfolge = Standardkalender, dann wie in den Einstellungen
const taskVisible = t => { const c = t.calendar_id == null ? null : state.cals.find(x => x.id === t.calendar_id); return !c || !!c.visible; };
function calRank(t) {
  const def = defaultCal(), cals = userCals();
  if (t.calendar_id === def) return 0;
  const i = cals.findIndex(c => c.id === t.calendar_id);
  return i < 0 ? 999 : i + 1;
}
const byCal = (a, b) => calRank(a) - calRank(b);
// Zeilen einer Gruppe; wo der Kalender wechselt, setzt ein kleiner Abstand die Blöcke voneinander ab
const taskRows = (list, opts = {}) => list.map((t, i) => taskRow(t, { ...opts, gap: i > 0 && list[i - 1].calendar_id !== t.calendar_id })).join('');
const noteById = id => state.notes.find(n => n.id === id);
// Standardkalender (Einstellungen → Kalender), sonst der erste eigene
const defaultCal = () => (userCals().find(c => c.is_default) || userCals()[0] || {}).id;

// Beginnt der Text mit Name oder Kürzel eines Kalenders? → { id, text } (Wort entfernt, außer „im Titel behalten“)
function matchCal(text) {
  const t = String(text || '').replace(/^\s+/, ''), low = t.toLocaleLowerCase('de');
  let best = null;
  for (const c of userCals()) for (const w of [c.name, ...(c.aliases || [])]) {
    const k = w.trim().toLocaleLowerCase('de');
    if (!k || !low.startsWith(k) || (t.length > k.length && /[\p{L}\p{N}]/u.test(t[k.length]))) continue;
    if (!best || k.length > best.k.length) best = { c, k };
  }
  if (!best) return { id: null, text };
  return { id: best.c.id, text: best.c.keep_alias ? t : t.slice(best.k.length).replace(/^[\s:–,-]+/, '') };
}

async function loadCals() { state.cals = await api('calendars'); }
async function loadTasks() { state.tasks = await api('tasks'); }
async function loadNotes() {
  // vorhandene Objekte behalten, damit ein offener Editor weiter auf dieselbe Notiz zeigt
  const old = new Map(state.notes.map(n => [n.id, n]));
  state.notes = (await api('notes')).map(n => {
    n.tags = n.tags || [];
    const o = old.get(n.id);
    return o ? (o === pendingNote ? o : Object.assign(o, n)) : n;
  });
  // zusätzlich gespeicherte (auch leere) Ordner; ohne Verbindung bleibt der letzte Stand
  try { state.noteFolders = await api('note-folders'); store.set('noteFolders', JSON.stringify(state.noteFolders)); } catch (_) { /* egal */ }
}

// Termine für ein Fenster um den Bezugstag und um heute laden
async function loadEvents() {
  const y = state.cursor.getFullYear(), yr = state.calView === 'year';
  const a = [yr ? new Date(y, 0, 1) : addDays(new Date(y, state.cursor.getMonth(), 1), -7), addDays(new Date(), -1)];
  const b = [yr ? new Date(y, 11, 31) : addDays(new Date(y, state.cursor.getMonth() + 1, 1), 14), addDays(new Date(), 15)];
  const from = iso(a[0] < a[1] ? a[0] : a[1]), to = iso(b[0] > b[1] ? b[0] : b[1]);
  state.events = await api(`events?from=${from}&to=${to}`);
  state.loaded = { from, to };
}

function buildDays() {
  const days = {}, { from, to } = state.loaded;
  const slot = k => (days[k] ||= { events: [], tasks: [] });
  const visible = new Set(state.cals.filter(c => c.visible).map(c => c.id));
  for (const e of state.events) {
    if (!visible.has(e.calendar_id)) continue;
    const n = dayDiff(e.date, e.end_date);
    for (let i = 0; i <= n; i++) {
      const k = iso(addDays(parseIso(e.date), i));
      if (k >= from && k <= to) slot(k).events.push(e);
    }
  }
  if (from) {
    for (const c of state.cals) {
      if (c.kind !== 'holidays' || !c.visible) continue;
      for (const h of Holidays.range(+from.slice(0, 4), +to.slice(0, 4), c.region)) {
        if (h.date >= from && h.date <= to) {
          slot(h.date).events.push({ holiday: true, calendar_id: c.id, title: h.name, date: h.date, end_date: h.date, time: '', end_time: '' });
        }
      }
    }
  }
  for (const t of state.tasks) {
    if (t.calendar_id != null && !visible.has(t.calendar_id)) continue;
    if (t.due_date) slot(t.due_date).tasks.push(t);
    if (!t.done) for (const d of t.occurrences || []) slot(d).tasks.push({ ...t, due_date: d, virtual: true });
  }
  for (const k in days) {
    days[k].events.sort((x, y) => (x.holiday ? 0 : x.time ? 2 : 1) - (y.holiday ? 0 : y.time ? 2 : 1) || (x.time || '').localeCompare(y.time || '') || x.title.localeCompare(y.title, 'de'));
    days[k].tasks.sort((x, y) => (x.done - y.done) || byCal(x, y) || (y.priority - x.priority) || (x.due_time || '99').localeCompare(y.due_time || '99') || x.title.localeCompare(y.title, 'de'));
  }
  state.days = days;
}
const dayOf = k => state.days[k] || { events: [], tasks: [] };

async function reload(...what) {
  const all = !what.length;
  try {
    await Promise.all([
      (all || what.includes('cals')) && loadCals(),
      (all || what.includes('events')) && loadEvents(),
      (all || what.includes('tasks')) && loadTasks(),
      (all || what.includes('notes')) && loadNotes(),
    ]);
  } catch (e) { fail(e); }
  buildDays();
  render();
}

/* ---------- Aufgaben: gemeinsame Aktionen ---------- */

async function addTask(fields) {
  if (!fields.title) return null;
  if (fields.calendar_id == null && defaultCal()) fields.calendar_id = defaultCal();
  try {
    const t = await api('tasks', { method: 'POST', body: fields });
    await reload('tasks');
    return t;
  } catch (e) { fail(e); return null; }
}

// Aus einer Schnelleingabe (parseQuick) eine Aufgabe oder einen Termin anlegen
async function createTrip(t) {
  if (t.error) { toast(t.error + ' Es wurde nichts angelegt.'); return null; }
  const cal = defaultCal();
  if (!cal) { fail(new Error('Es gibt keinen Kalender für den Termin.')); return null; }
  try {
    const r = await api('events', { method: 'POST', body: { ...tripEvent(t), calendar_id: cal, reminders: [], repeat: null } });
    await reload('events');
    toast(`${tripKind(t)} am ${fmtDay(t.date)} angelegt`, { action: async () => { await api(`events/${r.id}`, { method: 'DELETE' }); await reload('events'); } });
    return r;
  } catch (e) { fail(e); return null; }
}

async function quickCreate(p, overrides = {}) {
  p = { ...p, ...overrides };
  if (!p.title) return null;
  if (p.kind === 'event') {
    const cal = defaultCal();
    if (!cal) { fail(new Error('Es gibt keinen Kalender für den Termin.')); return null; }
    const date = p.due_date || todayIso();
    try {
      const r = await api('events', { method: 'POST', body: {
        title: p.title, calendar_id: p.calendar_id || cal, date, end_date: date, time: p.due_time || '', end_time: p.due_time ? (p.end_time || '') : '',
        reminders: [], description: '', location: p.location || '', repeat: p.repeat || null } });
      await reload('events');
      toast(`Termin „${p.title}“ angelegt`, { action: async () => { await api(`events/${r.id}`, { method: 'DELETE' }); await reload('events'); } });
      return r;
    } catch (e) { fail(e); return null; }
  }
  return addTask({ title: p.title, due_date: p.due_date, due_time: p.due_time, priority: p.priority, tags: p.tags || [], repeat: p.repeat || null,
    ...(p.calendar_id ? { calendar_id: p.calendar_id } : {}),
    ...(p.location ? { description: 'Ort: ' + p.location } : {}),
    ...(p.calendar_id != null ? { calendar_id: p.calendar_id } : {}) });
}

async function patchTask(id, fields, quiet) {
  try {
    const r = await api(`tasks/${id}`, { method: 'PUT', body: fields });
    if (r.rolled) toast(`Erledigt. Nächster Termin: ${fmtDay(r.due_date)}`);
    await loadTasks();
    buildDays();
    if (!quiet) render();
    return r;
  } catch (e) { fail(e); return null; }
}

const toggleDone = t => patchTask(t.id, { done: !t.done });

async function moveTask(id, date, extra = {}) {
  const t = taskById(id);
  if (!t) return;
  const dateChanged = t.due_date !== date;
  if (!dateChanged && !('position' in extra)) return;
  const prev = { due_date: t.due_date, due_time: t.due_time, position: t.position == null ? null : t.position };
  const fields = { ...extra };
  if (dateChanged) { fields.due_date = date; fields.due_time = date ? t.due_time : ''; }
  if (await patchTask(id, fields) && dateChanged) {
    toast(date ? `„${t.title}“ auf ${fmtDay(date)} gelegt` : `„${t.title}“ hat kein Datum mehr`, { action: () => patchTask(id, prev) });
  }
}

async function deleteTask(t) {
  try {
    await api(`tasks/${t.id}`, { method: 'DELETE' });
    if (state.selTask === t.id) closeDrawer();
    toast(`Aufgabe „${t.title}“ gelöscht`, { action: async () => { await api('trash/restore', { method: 'POST', body: { type: 'task', id: t.id } }); await reload('tasks'); } });
    await reload('tasks');
  } catch (e) { fail(e); }
}

/* ---------- Bausteine für Aufgabenzeilen (Heute, Liste, Brett) ---------- */

function taskMeta(t, showDate = true) {
  const today = todayIso(), parts = [];
  if (showDate && t.due_date) {
    const late = !t.done && !t.virtual && t.due_date < today;
    parts.push(`<span class="${late ? 'late' : t.due_date === today ? 'now' : ''}">${esc(fmtDay(t.due_date))}${t.due_time ? ' ' + esc(t.due_time) : ''}</span>`);
  } else if (t.due_time) parts.push(`<span>${esc(t.due_time)}</span>`);
  if (t.repeat) {
    const nonTrivial = (t.repeat.interval || 1) > 1 || (t.repeat.byweekday || []).length || t.repeat.from_done;
    parts.push(`<span class="rep-tag" title="${esc(repeatLabel(t.repeat))}">${ICON.repeat}${nonTrivial ? esc(repeatLabel(t.repeat).replace(/ · bis.*| · \d+×/, '')) : ''}</span>`);
  }
  const subs = t.subtasks || [];
  if (subs.length) parts.push(`<span title="Unteraufgaben">${subs.filter(s => s.done).length}/${subs.length}</span>`);
  if (t.note_id) parts.push('<span title="Mit einer Notiz verknüpft">Notiz</span>');
  for (const x of t.tags || []) parts.push(`<span class="tag">#${esc(x)}</span>`);
  return parts.join('<i>·</i>');
}

// Ziehen mit der Maus nur, wo es eine Maus gibt; am Touchscreen übernimmt das lange Drücken (unten)
const MOUSE_DRAG = matchMedia('(any-pointer: fine)').matches;
function taskRow(t, opts = {}) {
  const meta = taskMeta(t, opts.date !== false);
  return `<div class="task${t.done ? ' done' : ''}${t.virtual ? ' virtual' : ''}${opts.gap ? ' cal-gap' : ''}${state.selTask === t.id && !t.virtual ? ' sel' : ''}" data-task="${t.id}" style="--cc:${esc(colorOf(t))}"${t.virtual || !MOUSE_DRAG ? '' : ' draggable="true"'}>` +
    (t.virtual ? `<span class="check ghost" style="--c:${esc(colorOf(t))}">${ICON.repeat}</span>`
      : `<button class="check" role="checkbox" aria-checked="${!!t.done}" aria-label="Erledigt" style="--c:${esc(colorOf(t))}"></button>`) +
    `<div class="task-main"><div class="task-title">${t.priority ? `<span class="star" title="Wichtig">${ICON.star}</span>` : ''}${esc(t.title)}</div>` +
    (meta ? `<div class="task-meta">${meta}</div>` : '') + '</div></div>';
}

// Klicks auf Aufgabenzeilen: Haken = erledigen, sonst Details öffnen
document.addEventListener('click', e => {
  const row = e.target.closest('[data-task]');
  if (!row || e.target.closest('dialog')) return;
  const t = taskById(+row.dataset.task);
  if (!t) return;
  if (e.target.closest('.check:not(.ghost)')) toggleDone(t);
  else openSoon(e, () => openTaskView(t), () => openTask(t.id));
});

/* ---------- Aufgaben ziehen (auf Tage im Kalender und im Wochenbrett) ---------- */

let dragTaskId = null;
document.addEventListener('dragstart', e => {
  const row = e.target.closest && e.target.closest('[data-task][draggable="true"]');
  if (!row) return;
  dragTaskId = +row.dataset.task;
  e.dataTransfer.setData('text/plain', 'task:' + dragTaskId);
  e.dataTransfer.effectAllowed = 'move';
  // Erst nach dem Start des Ziehens ändern: Chrome bricht ab, wenn sich das Layout schon währenddessen verschiebt
  setTimeout(() => { if (dragTaskId != null) document.body.classList.add('dragging'); }, 0);
});
document.addEventListener('dragend', () => {
  dragTaskId = null;
  document.body.classList.remove('dragging');
  $$('.drop-over').forEach(x => x.classList.remove('drop-over'));
});
// Ziele: alles mit data-drop (Tag im Kalender, Spalte im Wochenbrett, Tagesblock auf „Heute“).
// Die Funktionen nehmen echte Drag-Ereignisse und die nachgebauten vom Ziehen am Handy ({target, clientX, clientY, preventDefault}).
function dayDragOver(e) {
  if (dragTaskId == null) return;
  const el = e.target && e.target.closest && e.target.closest('[data-drop]');
  $$('.drop-over').forEach(x => { if (x !== el) x.classList.remove('drop-over'); });
  if (!el) return;
  e.preventDefault();
  el.classList.add('drop-over');
}
function dayDrop(e) {
  const el = e.target && e.target.closest && e.target.closest('[data-drop]');
  if (dragTaskId == null || !el) return false;
  e.preventDefault();
  moveTask(dragTaskId, el.dataset.drop === 'none' ? '' : el.dataset.drop);
  return true;
}
document.addEventListener('dragover', dayDragOver);
document.addEventListener('drop', dayDrop);

/* Am Handy: lange drücken (Aufgabe hebt sich an), dann ziehen und loslassen. Kurz tippen öffnet wie bisher, Wischen scrollt. */
(() => {
  let t = null;
  const stopScroll = ev => { if (t && t.armed) ev.preventDefault(); };
  const scroller = (el, axis = 'Y') => {
    for (let x = el; x && x !== document.body; x = x.parentElement) {
      const o = getComputedStyle(x)['overflow' + axis];
      if ((o === 'auto' || o === 'scroll') && (axis === 'Y' ? x.scrollHeight > x.clientHeight : x.scrollWidth > x.clientWidth)) return x;
    }
    return axis === 'Y' ? document.scrollingElement : null;
  };
  const fake = (x, y) => {
    // Meldungen und das angehobene Element selbst zählen nicht als Ziel
    const target = document.elementsFromPoint(x, y).find(el => !el.closest('.toast, .touch-ghost, #toasts')) || document.body;
    return { target, clientX: x, clientY: y, ok: false, preventDefault() { this.ok = true; } };
  };
  const end = drop => {
    if (!t) return;
    clearTimeout(t.timer); cancelAnimationFrame(t.raf);
    document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', cancel);
    if (t.armed) {
      if (drop && t.x != null) {
        const f = fake(t.x, t.y);
        if (typeof listDrop === 'function') listDrop(f);
        if (!f.ok) dayDrop(f);
      }
      t.ghost.remove(); t.row.classList.remove('drag-src');
      document.body.classList.remove('dragging', 'touch-drag');
      $$('.drop-over').forEach(x => x.classList.remove('drop-over'));
      if (typeof clearDropMarks === 'function') clearDropMarks();
      dragTaskId = null;
      // der Klick nach dem Loslassen darf die Aufgabe nicht öffnen
      const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 400);
    }
    t = null;
  };
  const cancel = () => end(false);
  const up = () => end(true);
  const over = () => {
    const f = fake(t.x, t.y);
    dayDragOver(f);
    if (typeof listDragOver === 'function') listDragOver(f);
  };
  const autoScroll = () => {
    if (!t || !t.armed) return;
    const r = t.sc === document.scrollingElement ? { top: 0, bottom: innerHeight } : t.sc.getBoundingClientRect();
    const edge = 70, dy = t.y < r.top + edge ? -(r.top + edge - t.y) / 4 : t.y > r.bottom - edge ? (t.y - (r.bottom - edge)) / 4 : 0;
    if (dy) { t.sc.scrollTop += dy; over(); }
    if (t.hsc) {                                     // seitlich scrollende Bereiche (Wochenbrett am Handy)
      const h = t.hsc.getBoundingClientRect(), ex = 44;
      const dx = t.x < h.left + ex ? -(h.left + ex - t.x) / 3 : t.x > h.right - ex ? (t.x - (h.right - ex)) / 3 : 0;
      if (dx) { t.hsc.scrollLeft += dx; over(); }
    }
    t.raf = requestAnimationFrame(autoScroll);
  };
  const move = ev => {
    if (!t) return;
    if (!t.armed) { if (Math.abs(ev.clientX - t.sx) + Math.abs(ev.clientY - t.sy) > 8) end(false); return; }
    t.x = ev.clientX; t.y = ev.clientY;
    t.ghost.style.transform = `translate(${t.x - t.ox}px, ${t.y - t.oy}px)`;
    over();
  };
  document.addEventListener('pointerdown', ev => {
    if (ev.pointerType !== 'touch' || t) return;
    const row = ev.target.closest && ev.target.closest('[data-task]:not(.virtual)');
    if (!row || ev.target.closest('.check, dialog, button, input, a')) return;
    t = { row, sx: ev.clientX, sy: ev.clientY, armed: false, x: null, y: null };
    t.timer = setTimeout(() => {
      if (!t) return;
      const r = row.getBoundingClientRect();
      t.armed = true; t.x = t.sx; t.y = t.sy; t.ox = t.sx - r.left; t.oy = t.sy - r.top;
      t.ghost = row.cloneNode(true);
      t.ghost.className += ' touch-ghost';
      Object.assign(t.ghost.style, { width: r.width + 'px', left: '0px', top: '0px', transform: `translate(${r.left}px, ${r.top}px)` });
      document.body.append(t.ghost);
      row.classList.add('drag-src');
      dragTaskId = +row.dataset.task;
      document.body.classList.add('dragging', 'touch-drag');
      if (navigator.vibrate) navigator.vibrate(15);
      t.sc = scroller(row); t.hsc = scroller(row, 'X');
      t.raf = requestAnimationFrame(autoScroll);
      over();
    }, 420);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
  });
  document.addEventListener('touchmove', stopScroll, { passive: false });
  // langes Drücken soll kein Kontextmenü/keine Textauswahl öffnen
  document.addEventListener('contextmenu', ev => { if (t || (ev.target.closest && ev.target.closest('[data-task]:not(.virtual)') && matchMedia('(pointer: coarse)').matches)) ev.preventDefault(); });
})();

/* ---------- Seitenleiste und Seitenwechsel ---------- */

function renderSide() {
  const today = todayIso();
  const due = state.tasks.filter(t => !t.done && t.due_date && t.due_date <= today && taskVisible(t)).length;
  $$('button[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === state.page));
  $$('.nav-badge').forEach(b => { b.textContent = due || ''; b.hidden = !due; });
  $('#cal-list').innerHTML = state.cals.map(c =>
    `<label class="cal-item"><input type="checkbox" data-cal="${c.id}"${c.visible ? ' checked' : ''}>` +
    `<span class="dot" style="background:${esc(c.color)}"></span><span class="cal-name">${esc(c.name)}</span></label>`).join('');
}

function showPage(page) {
  if (!PAGES.includes(page)) page = 'today';
  state.page = page;
  store.set('page', page);
  closeDrawer(true);
  document.body.dataset.page = page;
  ({ today: mountToday, calendar: mountCalendar, tasks: mountTasks, notes: mountNotes })[page]();
  render();
}

function render() {
  renderSide();
  ({ today: renderToday, calendar: renderCalendar, tasks: renderTasks, notes: renderNotes })[state.page]();
}
