'use strict';
// Seite „Aufgaben“ (Liste oder Wochenbrett) und die Detailspalte rechts

// Wochenbrett blättern (n = 0: zur aktuellen Woche) und Ansicht wechseln
function taskStep(n) { state.cursor = n ? addDays(state.cursor, 7 * n) : new Date(); reload('events'); }
function taskSetView(v) { state.taskView = v; store.set('taskView', v); renderTasks(); }

function mountTasks() {
  $('#page').innerHTML =
    '<header class="ph"><h1>Aufgaben</h1><div class="spacer"></div>' +
    '<select id="tk-sort" aria-label="Sortierung" title="Sortierung der Liste"><option value="auto">Automatisch sortiert</option><option value="manual">Von Hand sortieren</option><option value="alpha">A–Z</option></select>' +
    '<div class="nav-btns" id="tk-nav"><button class="btn" id="tk-prev" aria-label="Vorige Woche">‹</button><button class="btn" id="tk-today">Heute</button><button class="btn" id="tk-next" aria-label="Nächste Woche">›</button></div>' +
    '<div class="seg" id="tk-view"><button data-v="list">Liste</button><button data-v="board">Woche</button></div></header>' +
    '<div class="pb tasks-page">' + quickAddHTML('tk-quick', 'Aufgabe hinzufügen …') +
    '<div class="filters" id="tk-filters"></div><div id="tk-body"></div></div>';
  bindQuickAdd($('#tk-quick'), () => (state.taskTag ? { tags: [state.taskTag] } : {}));
  $('#tk-view').addEventListener('click', e => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    taskSetView(b.dataset.v);
  });
  $('#tk-sort').addEventListener('change', e => { state.taskSort = e.target.value; store.set('taskSort', state.taskSort); renderTasks(); });
  $('#tk-prev').addEventListener('click', () => taskStep(-1));
  $('#tk-next').addEventListener('click', () => taskStep(1));
  $('#tk-today').addEventListener('click', () => taskStep(0));
  $('#tk-filters').addEventListener('click', e => {
    const b = e.target.closest('[data-tag]');
    if (b) { state.taskTag = b.dataset.tag; renderTasks(); }
    if (e.target.closest('#tk-done')) { state.showDone = !state.showDone; renderTasks(); }
  });
  $('#tk-body').addEventListener('click', async e => {
    if (e.target.closest('#tk-clear')) {
      try { await api('tasks', { method: 'DELETE' }); toast('Erledigte Aufgaben liegen im Papierkorb'); reload('tasks'); } catch (err) { fail(err); }
    }
    const add = e.target.closest('[data-add]');
    if (add) openTaskDlg(null, { due_date: add.dataset.add === 'none' ? '' : add.dataset.add, tags: state.taskTag ? [state.taskTag] : [] });
  });
}

// Kleine Eingabezeile direkt in einer Spalte des Wochenbretts (statt eines Dialogfensters)
const tagMatch = t => !state.taskTag || (t.tags || []).some(x => x.toLowerCase() === state.taskTag.toLowerCase());

function renderTasks() {
  $$('#tk-view button').forEach(b => b.classList.toggle('active', b.dataset.v === state.taskView));
  $('#tk-nav').hidden = state.taskView !== 'board';
  $('#tk-sort').hidden = state.taskView !== 'list';
  $('#tk-sort').value = state.taskSort;
  const tags = [...new Set(state.tasks.filter(taskVisible).flatMap(t => t.tags || []))].sort((a, b) => a.localeCompare(b, 'de'));
  if (state.taskTag && !tags.some(x => x.toLowerCase() === state.taskTag.toLowerCase())) state.taskTag = '';
  const doneCount = state.tasks.filter(t => t.done && taskVisible(t)).length;
  $('#tk-filters').innerHTML = (tags.length ? `<button class="pill${state.taskTag ? '' : ' active'}" data-tag="">Alle</button>` +
    tags.map(x => `<button class="pill${state.taskTag.toLowerCase() === x.toLowerCase() ? ' active' : ''}" data-tag="${esc(x)}">#${esc(x)}</button>`).join('') : '') +
    (doneCount && state.taskView === 'list' ? `<div class="spacer"></div><button class="link" id="tk-done">${state.showDone ? 'Erledigte ausblenden' : `Erledigte zeigen (${doneCount})`}</button>` : '');
  if (state.taskView === 'board') renderBoard(); else renderTaskList();
}

// Gruppen der Liste; „target“ ist das Datum, das eine hineingezogene Aufgabe bekommt (null = kein Ziel)
function taskGroups() {
  const today = todayIso(), sun = iso(addDays(mondayOf(new Date()), 6)), tomorrow = iso(addDays(new Date(), 1));
  return {
    today, sun,
    list: [
      { key: 'late', name: 'Überfällig', cls: 'late', target: null, items: [] },
      { key: 'today', name: 'Heute', cls: '', target: today, items: [] },
      { key: 'week', name: 'Diese Woche', cls: '', target: tomorrow <= sun ? tomorrow : null, items: [] },
      { key: 'later', name: 'Später', cls: '', target: iso(addDays(mondayOf(new Date()), 7)), items: [] },
      { key: 'none', name: 'Ohne Datum', cls: '', target: '', items: [] },
    ],
  };
}
function groupKeyOf(t) {
  const { today, sun } = taskGroups();
  return !t.due_date ? 'none' : t.due_date < today ? 'late' : t.due_date === today ? 'today' : t.due_date <= sun ? 'week' : 'later';
}
const effPos = t => (t.position == null ? t.id : t.position);

function renderTaskList() {
  const { list: groups } = taskGroups();
  const byDate = (a, b) => (b.priority - a.priority) || (a.due_date || '9').localeCompare(b.due_date || '9') || (a.due_time || '99').localeCompare(b.due_time || '99');
  const cmp = state.taskSort === 'manual' ? (a, b) => effPos(a) - effPos(b)
    : state.taskSort === 'alpha' ? (a, b) => a.title.localeCompare(b.title, 'de') : byDate;
  const open = state.tasks.filter(t => !t.done && tagMatch(t) && taskVisible(t)).sort((a, b) => byCal(a, b) || cmp(a, b));
  for (const t of open) groups.find(g => g.key === groupKeyOf(t)).items.push(t);
  let h = groups.map(g =>
    `<section class="tgroup${g.items.length ? '' : ' empty-g'}" data-g="${g.key}"${g.target === null ? '' : ` data-gt="${g.target}"`}>` +
    `<div class="group-h ${g.cls}">${g.name}<span>${g.items.length}</span></div>${taskRows(g.items, { date: g.key !== 'today' })}</section>`).join('');
  if (state.showDone) {
    const done = state.tasks.filter(t => t.done && tagMatch(t) && taskVisible(t)).sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''));
    if (done.length) h += `<section class="tgroup" data-g="done"><div class="group-h">Erledigt<span>${done.length}</span><button class="link" id="tk-clear">In den Papierkorb</button></div>${done.map(t => taskRow(t)).join('')}</section>`;
  }
  $('#tk-body').className = 'tlist' + (state.taskSort === 'manual' ? ' manual' : '');
  $('#tk-body').innerHTML = (open.length || state.showDone ? '' : `<p class="empty">${state.taskTag ? `Keine offenen Aufgaben mit #${esc(state.taskTag)}.` : 'Keine offenen Aufgaben. Oben tippst du eine ein.'}</p>`) + h;
}

/* Ziehen in der Liste: in eine andere Gruppe (setzt das Datum) und – bei „Von Hand sortieren“ – an eine andere Stelle */
const clearDropMarks = () => $$('.drop-before, .drop-after, .drop-into').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
function listDropInfo(e) {
  if (dragTaskId == null) return null;
  const g = e.target.closest && e.target.closest('.tgroup[data-g]');
  const t = taskById(dragTaskId);
  if (!g || !t) return null;
  const same = groupKeyOf(t) === g.dataset.g;
  if (g.dataset.g === 'done' || (!same && g.dataset.gt === undefined) || (same && state.taskSort !== 'manual')) return null;
  const row = state.taskSort === 'manual' ? e.target.closest('.task:not(.virtual)') : null;
  let before = null;
  if (row && +row.dataset.task !== dragTaskId) {
    const r = row.getBoundingClientRect();
    before = e.clientY < r.top + r.height / 2;
  } else if (row) return { g, t, same, row: null, before: null, none: true };
  return { g, t, same, row: row && before !== null ? row : null, before };
}
function listDragOver(e) {
  const i = listDropInfo(e);
  if (!i) { if (e.ok === false) clearDropMarks(); return; }
  e.preventDefault();
  clearDropMarks();
  if (i.none) return;
  if (i.row) i.row.classList.add(i.before ? 'drop-before' : 'drop-after'); else i.g.classList.add('drop-into');
}
document.addEventListener('dragover', listDragOver);
document.addEventListener('dragleave', e => { if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest('.tgroup')) clearDropMarks(); });
function listDrop(e) {
  const i = listDropInfo(e);
  if (!i) return;
  e.preventDefault();
  clearDropMarks();
  if (i.none) return;
  const extra = {};
  if (state.taskSort === 'manual') {
    const rows = $$('.task:not(.virtual)', i.g).map(r => taskById(+r.dataset.task)).filter(x => x && x.id !== i.t.id);
    let at = rows.length;
    if (i.row) at = rows.findIndex(x => x.id === +i.row.dataset.task) + (i.before ? 0 : 1);
    const prev = rows[at - 1], next = rows[at];
    extra.position = prev && next ? (effPos(prev) + effPos(next)) / 2 : prev ? effPos(prev) + 1 : next ? effPos(next) - 1 : effPos(i.t);
  }
  moveTask(i.t.id, i.same ? i.t.due_date : i.g.dataset.gt, extra);
}
document.addEventListener('drop', listDrop);

function renderBoard() {
  const mon = mondayOf(state.cursor), today = todayIso();
  const col = (key, title, sub, items, evs) =>
    `<div class="bd-col${key === today ? ' today' : ''}" data-drop="${key}"><div class="bd-head"><b>${title}</b><span>${sub}</span><button class="bd-add" data-add="${key}" title="Aufgabe hinzufügen" aria-label="Aufgabe hinzufügen">${ICON.plus}</button></div>` +
    `<div class="bd-items">${(evs || []).map(e => eventLine(e, key)).join('')}${taskRows(items, { date: false })}</div>` +
    `</div>`;
  const inbox = state.tasks.filter(t => !t.done && !t.due_date && tagMatch(t) && taskVisible(t)).sort((a, b) => byCal(a, b) || b.priority - a.priority);
  let h = col('none', 'Ohne Datum', String(inbox.length || ''), inbox);
  for (let i = 0; i < 7; i++) {
    const d = addDays(mon, i), k = iso(d), x = dayOf(k);
    h += col(k, WD[i], `${d.getDate()}.${d.getMonth() + 1}.`, x.tasks.filter(tagMatch), x.events);
  }
  $('#tk-body').className = 'board';
  $('#tk-body').innerHTML = h;
}

/* ---------- Aufgabe im Fenster: anlegen und bearbeiten; gespeichert wird mit „Speichern“ ---------- */

let tkCtx = null;          // { t: Aufgabe oder null (neu), subs, done, priority }
$('#ta-rep-wrap').innerHTML = repeatHTML('tkr', { after: true });
$('#ta-star').innerHTML = ICON.star;
const tkDescLinks = bindDescLinks($('#ta-desc'), $('#ta-desc-links'));

function openTask(id) { const t = taskById(id); if (t) openTaskDlg(t); }

// t: bestehende Aufgabe, oder null für eine neue (vorbelegt mit `pre`)
function openTaskDlg(t, pre = {}) {
  const isNew = !t, v = t || { title: '', due_date: '', due_time: '', repeat: null, tags: [], note_id: null, subtasks: [], description: '', priority: false, done: false, ...pre };
  tkCtx = { t, subs: (v.subtasks || []).map(x => ({ ...x })), done: !!v.done, priority: !!v.priority };
  state.selTask = t ? t.id : null;
  $('#ta-h').textContent = isNew ? 'Neue Aufgabe' : 'Aufgabe';
  $('#ta-h').hidden = isNew; $('#ta-type').hidden = !isNew;
  $('#ta-done').hidden = isNew; $('#ta-del').hidden = isNew;
  $('#ta-title').value = v.title || '';
  $('#ta-date').value = v.due_date || ''; $('#ta-time').value = v.due_time || ''; syncTimeX();
  repeatFill('tkr', v.repeat, v.due_date || todayIso());
  repeatSync('tkr');
  calSelect($('#ta-cal'), v.calendar_id ?? (isNew ? defaultCal() : '') ?? '');
  $('#ta-tags').value = (v.tags || []).join(', ');
  $('#ta-note').innerHTML = '<option value="">Keine</option>' + [...state.notes].sort((a, b) => (a.title || '').localeCompare(b.title || '', 'de'))
    .map(n => `<option value="${n.id}">${esc((n.title || 'Ohne Titel').slice(0, 50))}</option>`).join('');
  $('#ta-note').value = v.note_id && noteById(v.note_id) ? String(v.note_id) : '';
  $('#ta-open-note').hidden = !(v.note_id && noteById(v.note_id));
  $('#ta-desc').value = v.description || ''; tkDescLinks();
  $('#ta-sub-new').value = '';
  tkPaint();
  tkCtx.orig = JSON.stringify(tkForm());
  $$('.task.sel').forEach(x => x.classList.remove('sel'));
  if (t) $$(`.task[data-task="${t.id}"]:not(.virtual)`).forEach(x => x.classList.add('sel'));
  if (!$('#ta-dlg').open) $('#ta-dlg').showModal();
  if (isNew) {
    const i = $('#ta-title'), put = () => { i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
    put(); setTimeout(put, 30);
  }
}

// Erledigt, Stern und Unteraufgaben aus dem Arbeitsstand zeichnen
function tkPaint() {
  const c = tkCtx;
  $('#ta-done').setAttribute('aria-checked', String(c.done));
  $('#ta-done').style.setProperty('--c', c.t ? colorOf(c.t) : 'var(--accent)');
  $('#ta-star').classList.toggle('on', c.priority); $('#ta-star').setAttribute('aria-pressed', String(c.priority));
  $('#ta-dlg').classList.toggle('is-done', c.done);
  $('#ta-subs').innerHTML = c.subs.map((s, i) =>
    `<div class="sub${s.done ? ' done' : ''}" data-i="${i}"><button type="button" class="check" role="checkbox" aria-checked="${!!s.done}" aria-label="Erledigt"></button>` +
    `<input class="sub-t" value="${esc(s.t)}" maxlength="200" aria-label="Unteraufgabe"><button type="button" class="icon-btn sub-del" aria-label="Entfernen">${ICON.close}</button></div>`).join('');
}

// Inhalt des Fensters als Felder für die API
function tkForm() {
  const date = $('#ta-date').value, time = $('#ta-time').value;
  const subs = tkCtx.subs.map((s, i) => ({ t: (($(`#ta-subs [data-i="${i}"] .sub-t`) || {}).value ?? s.t).trim(), done: !!s.done })).filter(s => s.t);
  const rep = repeatRead('tkr', date || todayIso());
  return {
    title: $('#ta-title').value.trim(), due_date: date || (time || rep ? todayIso() : ''), due_time: time,
    repeat: rep, calendar_id: +$('#ta-cal').value || null,
    tags: $('#ta-tags').value.split(',').map(x => x.trim().replace(/^#/, '')).filter(Boolean),
    note_id: +$('#ta-note').value || null, subtasks: subs, description: $('#ta-desc').value,
    priority: tkCtx.priority, done: tkCtx.done,
  };
}

function closeTaskDlg() {
  if ($('#ta-dlg').open) $('#ta-dlg').close();
}
$('#ta-dlg').addEventListener('close', () => {
  tkCtx = null; state.selTask = null;
  $$('.task.sel').forEach(x => x.classList.remove('sel'));
});
// alte Namen (Seitenwechsel, Löschen) schließen jetzt das Fenster
function closeDrawer() { closeTaskDlg(); }
function syncDrawer() {}

// Ungespeicherte Änderungen? (auch Text in „+ Unteraufgabe“)
const taDirty = () => !!tkCtx && (JSON.stringify(tkForm()) !== tkCtx.orig || !!$('#ta-sub-new').value.trim());
guardDialog($('#ta-dlg'), taDirty);
$('#ta-cancel').addEventListener('click', () => { if (confirmDiscard(taDirty)) closeTaskDlg(); });
$('#ta-done').addEventListener('click', () => { tkCtx.done = !tkCtx.done; tkPaint(); });
$('#ta-star').addEventListener('click', () => { tkCtx.priority = !tkCtx.priority; tkPaint(); });
$('#ta-del').addEventListener('click', async () => { const t = tkCtx.t; closeTaskDlg(); await deleteTask(t); });
$('#ta-open-note').addEventListener('click', () => { const id = +$('#ta-note').value; closeTaskDlg(); openNoteAnywhere(id); });
$('#ta-note').addEventListener('change', e => { $('#ta-open-note').hidden = !(+e.target.value && noteById(+e.target.value)); });
$('#ta-date').addEventListener('change', () => repeatSync('tkr'));
// Uhrzeit: ✕ entfernt sie (Safari am Mac lässt ein Zeitfeld sonst kaum leeren)
function syncTimeX() { const t = $('#ta-time'); $('#ta-time-x').hidden = !(t.value || t.validity.badInput); }
['input', 'change', 'keyup', 'blur'].forEach(ev => $('#ta-time').addEventListener(ev, syncTimeX));
$('#ta-time-x').addEventListener('click', () => { const t = $('#ta-time'); t.value = ''; syncTimeX(); $('#ta-date').focus(); });
$('#tkr-rep-box').addEventListener('change', () => repeatSync('tkr'));
$('#ta-title').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#ta-form').requestSubmit(); } });

// Unteraufgaben: Abhaken speichert sofort (bei bestehenden Aufgaben), alles andere mit „Speichern“
const tkSubsFromInputs = () => { tkCtx.subs.forEach((s, i) => { const el = $(`#ta-subs [data-i="${i}"] .sub-t`); if (el) s.t = el.value; }); };
$('#ta-sub-new').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const v = e.target.value.trim();
  if (!v) return;
  tkSubsFromInputs();
  tkCtx.subs.push({ t: v, done: false });
  e.target.value = '';
  tkPaint();
});
$('#ta-subs').addEventListener('click', async e => {
  const row = e.target.closest('[data-i]');
  if (!row) return;
  tkSubsFromInputs();
  const i = +row.dataset.i;
  if (e.target.closest('.sub-del')) { tkCtx.subs.splice(i, 1); tkPaint(); return; }
  if (!e.target.closest('.check')) return;
  tkCtx.subs[i].done = !tkCtx.subs[i].done;
  tkPaint();
  if (tkCtx.t) {
    const subs = tkCtx.subs.map(s => ({ t: s.t.trim(), done: !!s.done })).filter(s => s.t);
    const orig = JSON.parse(tkCtx.orig); orig.subtasks = subs; tkCtx.orig = JSON.stringify(orig);
    try { await api(`tasks/${tkCtx.t.id}`, { method: 'PUT', body: { subtasks: subs } }); await loadTasks(); buildDays(); render(); } catch (err) { fail(err); }
  }
});
$('#ta-subs').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('sub-t')) { e.preventDefault(); $('#ta-sub-new').focus(); } });

$('#ta-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = tkForm(), t = tkCtx.t;
  if (!f.title) { $('#ta-title').focus(); return; }
  // halb eingetipptes Datum nicht stillschweigend verwerfen; eine halbe Uhrzeit gilt als „ohne Uhrzeit“
  if ($('#ta-date').validity.badInput) { toast('Datum unvollständig'); $('#ta-date').focus(); return; }
  const pending = $('#ta-sub-new').value.trim();
  if (pending) f.subtasks.push({ t: pending, done: false });
  try {
    if (!t) {
      const r = await api('tasks', { method: 'POST', body: f });
      closeTaskDlg();
      await reload('tasks');
      toast(`Aufgabe „${f.title}“ angelegt`, { action: async () => { await api(`tasks/${r.id}`, { method: 'DELETE' }); await reload('tasks'); } });
      return;
    }
    // nur Geändertes schicken (ein geänderter Erledigt-Haken bei Wiederholungen rückt zum nächsten Termin)
    const orig = JSON.parse(tkCtx.orig), changed = {};
    for (const k of Object.keys(f)) if (JSON.stringify(f[k]) !== JSON.stringify(orig[k])) changed[k] = f[k];
    closeTaskDlg();
    if (Object.keys(changed).length) await patchTask(t.id, changed);
  } catch (err) { fail(err); }
});

// Umschalten auf „Termin“ (nur beim Anlegen): Eingaben mitnehmen
$('#ta-type').addEventListener('click', e => {
  const b = e.target.closest('[data-type="event"]');
  if (!b) return;
  const f = tkForm(), date = $('#ta-date').value || todayIso(), time = $('#ta-time').value;
  closeTaskDlg();
  openEvent({ title: f.title, date, end_date: date, time, end_time: time ? hhmm(Math.min(minutesOf(time) + 60, 1439)) : '', calendar_id: f.calendar_id, description: f.description, repeat: f.repeat });
});
