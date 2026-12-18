'use strict';
// Fenster: Termin bearbeiten, Befehlspalette (Suchen + Anlegen), Einstellungen, Papierkorb

/* ---------- Termin ---------- */

let evCtx = null;      // { ev, orig }; ev ist bei einem neuen Termin null
let evPrevDate = '';   // zuletzt eingestelltes Datum, um Verschiebungen der Wochentage zu erkennen
$('#ev-rep-wrap').innerHTML = repeatHTML('ev');

function openEvent(ev) {
  const isNew = !ev.id;
  evCtx = { ev: isNew ? null : ev };
  $('#ev-h').textContent = isNew ? 'Neuer Termin' : 'Termin';
  $('#ev-h').hidden = isNew; $('#ev-type').hidden = !isNew;
  $('#ev-title').value = ev.title || '';
  calSelect($('#ev-cal'), ev.calendar_id ?? defaultCal() ?? '');
  $('#ev-allday').checked = !ev.time;
  $('#ev-date').value = ev.date; $('#ev-end-date').value = ev.end_date || ev.date;
  $('#ev-time').value = ev.time || ''; $('#ev-end-time').value = ev.end_time || '';
  evPrevDate = ev.date;
  repeatFill('ev', ev.repeat, ev.base_date || ev.date);
  remRender(!ev.time, ev.reminders || []);
  $('#ev-desc').value = ev.description || ''; evDescLinks();
  $('#ev-loc').value = ev.location || ''; syncMapLink();
  $('#ev-del').hidden = isNew; $('#ev-note').hidden = isNew; $('#ev-share').hidden = isNew;
  evCtx.uid = isNew ? (ev.uid || '') : '';
  if (!isNew) prefetchShare(ev);
  syncEvForm();
  $('#ev-dlg').showModal();
  if (isNew) $('#ev-title').focus();
  evCtx.orig = JSON.stringify(evForm());
}

/* Erinnerungen: Minuten vor Beginn; bei Ganztägigem vor 0:00 Uhr (negativ = am Tag selbst um …) */
const REM_TIMED = [[0, 'Zum Beginn'], [5, '5 Minuten vorher'], [10, '10 Minuten vorher'], [15, '15 Minuten vorher'], [30, '30 Minuten vorher'],
  [60, '1 Stunde vorher'], [120, '2 Stunden vorher'], [1440, '1 Tag vorher'], [2880, '2 Tage vorher'], [10080, '1 Woche vorher']];
const REM_ALLDAY = [[-480, 'Am Tag selbst um 8:00'], [-540, 'Am Tag selbst um 9:00'], [360, 'Am Vortag um 18:00'], [240, 'Am Vortag um 20:00'],
  [2340, '2 Tage vorher um 9:00'], [9540, '1 Woche vorher um 9:00']];
const REM_UNITS = [[1, 'Minuten'], [60, 'Stunden'], [1440, 'Tage'], [10080, 'Wochen']];
const REM_MAX_MIN = 5 * 7 * 1440;
let remAllday = false;

function remRow(v) {
  const pre = remAllday ? REM_ALLDAY : REM_TIMED, known = pre.some(p => p[0] === v);
  let custom = '';
  if (remAllday) {
    const days = Math.max(0, Math.ceil(v / 1440)), t = days * 1440 - v;
    custom = `<input type="number" class="rem-n" min="0" max="35" value="${known ? 1 : days}" aria-label="Tage vorher"><span>Tage vorher um</span>` +
      `<input type="time" class="rem-t" value="${known ? '09:00' : hhmm(Math.min(Math.max(t, 0), 1439))}" aria-label="Uhrzeit">`;
  } else {
    const u = [...REM_UNITS].reverse().find(([f]) => v > 0 && v % f === 0) || REM_UNITS[0];
    custom = `<input type="number" class="rem-n" min="1" max="999" value="${known ? 15 : v / u[0]}" aria-label="Anzahl">` +
      `<select class="rem-u" aria-label="Einheit">${REM_UNITS.map(([f, n]) => `<option value="${f}"${f === u[0] && !known ? ' selected' : ''}>${n}</option>`).join('')}</select><span>vorher</span>`;
  }
  return `<div class="rem-row"><select class="rem-sel" aria-label="Erinnerung">${pre.map(([m, t]) => `<option value="${m}"${m === v ? ' selected' : ''}>${t}</option>`).join('')}` +
    `<option value="c"${known ? '' : ' selected'}>Eigene …</option></select><span class="rem-custom"${known ? ' hidden' : ''}>${custom}</span>` +
    `<button type="button" class="rem-del" aria-label="Erinnerung entfernen">✕</button></div>`;
}
function remRender(allday, values) {
  remAllday = allday;
  $('#ev-rems').innerHTML = values.slice(0, 5).map(remRow).join('');
  remSync();
}
function remSync() { $('#ev-rem-add').hidden = $$('#ev-rems .rem-row').length >= 5; }
function remRead() {
  const out = [];
  for (const row of $$('#ev-rems .rem-row')) {
    const s = $('.rem-sel', row).value;
    let v;
    if (s !== 'c') v = +s;
    else if (remAllday) {
      const d = Math.max(0, Math.min(35, parseInt($('.rem-n', row).value, 10) || 0)), t = $('.rem-t', row).value || '09:00';
      v = d * 1440 - minutesOf(t);
    } else v = Math.max(1, parseInt($('.rem-n', row).value, 10) || 1) * +$('.rem-u', row).value;
    if (!Number.isFinite(v) || v > REM_MAX_MIN) { toast('Erinnerungen gehen höchstens 5 Wochen im Voraus.'); return null; }
    if (!out.includes(v)) out.push(v);
  }
  return out.sort((a, b) => b - a);
}
$('#ev-rem-add').addEventListener('click', () => {
  const used = remRead() || [], pre = remAllday ? REM_ALLDAY : REM_TIMED;
  const next = (pre.find(p => !used.includes(p[0])) || pre[0])[0];
  $('#ev-rems').insertAdjacentHTML('beforeend', remRow(next));
  remSync();
  $('#ev-rems .rem-row:last-child .rem-sel').focus();
});
$('#ev-rems').addEventListener('click', e => {
  const del = e.target.closest('.rem-del');
  if (del) { del.closest('.rem-row').remove(); remSync(); }
});
$('#ev-rems').addEventListener('change', e => {
  if (e.target.classList.contains('rem-sel')) $('.rem-custom', e.target.closest('.rem-row')).hidden = e.target.value !== 'c';
});
$('#ev-allday').addEventListener('change', () => {
  const n = $$('#ev-rems .rem-row').length, all = $('#ev-allday').checked;
  if (all !== remAllday) remRender(all, n ? [all ? -480 : 10] : []);
});

// Formularinhalt (für „hat sich etwas geändert?“ und zum Speichern)
function evForm() {
  const all = $('#ev-allday').checked;
  return {
    title: $('#ev-title').value.trim(), calendar_id: +$('#ev-cal').value,
    date: $('#ev-date').value, end_date: $('#ev-end-date').value || $('#ev-date').value,
    time: all ? '' : $('#ev-time').value, end_time: all ? '' : $('#ev-end-time').value,
    reminders: remRead(), description: $('#ev-desc').value, location: $('#ev-loc').value.trim(),
    repeat: repeatRead('ev', $('#ev-date').value),
  };
}

const evDescLinks = bindDescLinks($('#ev-desc'), $('#ev-desc-links'));
function syncMapLink() {
  const v = $('#ev-loc').value.trim();
  $('#ev-map').hidden = !v;
  if (v) $('#ev-map').href = mapUrl(v);
}
$('#ev-loc').addEventListener('input', syncMapLink);

function syncEvForm() {
  const all = $('#ev-allday').checked;
  $('#ev-time').hidden = $('#ev-end-time').hidden = all;
  repeatSync('ev');
}
['#ev-allday', '#ev-rep'].forEach(s => $(s).addEventListener('change', syncEvForm));
$('#ev-date').addEventListener('change', () => {
  const d = $('#ev-date').value;
  if ($('#ev-end-date').value < d) $('#ev-end-date').value = d;
  if (d && evPrevDate) repeatShiftDays('ev', dayDiff(evPrevDate, d));    // gewählte Wochentage wandern mit
  evPrevDate = d;
});
$('#ev-time').addEventListener('change', () => {
  const t = $('#ev-time').value, e = $('#ev-end-time');
  if (t && (!e.value || e.value <= t) && $('#ev-end-date').value === $('#ev-date').value) e.value = hhmm(Math.min(minutesOf(t) + 60, 24 * 60 - 1));
});
const evDirty = () => !!evCtx && $('#ev-dlg').open && JSON.stringify(evForm()) !== evCtx.orig;
guardDialog($('#ev-dlg'), evDirty);
$('#ev-cancel').addEventListener('click', () => { if (confirmDiscard(evDirty)) $('#ev-dlg').close(); });
/* ---------- Termin teilen: .ics-Datei (ohne Erinnerungen und Kalendernamen) + kurzer Text ---------- */

// Die Datei wird schon beim Öffnen geholt: das Teilen-Menü (iPhone) muss direkt im Klick aufgehen
function prefetchShare(ev, ctx = evCtx) {
  ctx.share = {};
  if (ev.id < 0 || OFF.isDown()) return;
  const get = (k, q) => fetch(`/api/events/${ev.id}/ics${q}`, { credentials: 'same-origin' }).then(r => r.ok ? r.text() : null).then(t => { if (t) ctx.share[k] = t; }).catch(() => {});
  get('all', '');
  if (ev.recurring) get('one', `?date=${ev.date}`);
}
function shareText(ev, scope) {
  const d = scope === 'one' || !ev.recurring ? ev.date : ev.base_date || ev.date;
  const e = scope === 'one' || !ev.recurring ? ev.end_date : ev.base_end_date || ev.end_date;
  let when = fmtDay(d, false);
  if (ev.time) when += `, ${ev.time}${ev.end_time ? '–' + (e && e !== d ? fmtDay(e, false) + ', ' : '') + ev.end_time : ''}`;
  else if (e && e !== d) when += ` – ${fmtDay(e, false)}`;
  else when += ' (ganztägig)';
  return [ev.title, when + (scope === 'all' && ev.recurring ? ' (wiederholt sich)' : ''), ev.location].filter(Boolean).join(' · ');
}
function doShare(scope, ctx = evCtx) {
  const ev = ctx && ctx.ev;
  if (!ev) return;
  const ics = ctx.share && ctx.share[scope];
  if (!ics) return toast(OFF.isDown() || ev.id < 0 ? 'Teilen geht nur mit Verbindung zum Server.' : 'Einen Moment, die Datei wird noch vorbereitet …');
  const name = (ev.title.replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'Termin') + '.ics';
  const file = new File([ics], name, { type: 'text/calendar' }), text = shareText(ev, scope);
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: ev.title, text }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
    () => toast('Datei heruntergeladen, Text kopiert – beides kannst du in eine Mail einfügen.'),
    () => toast('Datei heruntergeladen.'));
}
$('#ev-share').addEventListener('click', e => {
  const ev = evCtx && evCtx.ev;
  if (!ev) return;
  if (ev.recurring) openMenu(e.currentTarget, [['one', 'Nur diesen Termin'], ['all', 'Die ganze Serie']], doShare);
  else doShare('all');
});

/* ---------- .ics-Dateien übernehmen (Einladungen aus Mail, Downloads) ---------- */

let icsPending = null;
async function importIcsFiles(files) {
  const ics = files.filter(f => /\.(ics|ical)$/i.test(f.name) || /calendar/i.test(f.type));
  if (!ics.length) return toast('Hier kann ich nur .ics-Dateien (Kalendereinladungen) übernehmen.');
  if (OFF.isDown()) return toast('Das Übernehmen von .ics-Dateien geht nur mit Verbindung zum Server.');
  try {
    const text = (await Promise.all(ics.map(f => f.text()))).join('\r\n');
    const r = await api('ical/parse', { method: 'POST', body: { text } });
    const evs = r.events;
    if (!evs.length) return toast('In der Datei habe ich keinen Termin gefunden.');
    const fresh = evs.filter(x => !x.exists);
    if (!fresh.length) return toast(evs.length === 1 ? `„${evs[0].title}“ gibt es schon im Organizer.` : `Alle ${evs.length} Termine gibt es schon.`);
    if (evs.length === 1) {
      const x = evs[0];
      if (state.page !== 'calendar') showPage('calendar');
      openEvent({ title: x.title, date: x.date, end_date: x.end_date, time: x.time, end_time: x.end_time, repeat: x.repeat,
        description: x.description, location: x.location, reminders: x.reminders, calendar_id: defaultCal(), uid: x.uid });
      if (x.simplified) toast('Die Wiederholung war zu speziell und wurde vereinfacht – bitte prüfen.');
      return;
    }
    icsPending = { text, count: fresh.length };
    $('#ics-h').textContent = `${fresh.length} Termine übernehmen`;
    $('#ics-sum').textContent = evs.length > fresh.length ? `${evs.length - fresh.length} weitere gibt es schon – die werden übersprungen.` : '';
    $('#ics-list').innerHTML = fresh.slice(0, 8).map(x => `<li><b>${esc(x.title)}</b><span>${esc(fmtDay(x.date, false))}${x.time ? ', ' + esc(x.time) : ''}${x.repeat ? ' · 🔁' : ''}</span></li>`).join('') +
      (fresh.length > 8 ? `<li class="muted">… und ${fresh.length - 8} weitere</li>` : '');
    calSelect($('#ics-cal'), defaultCal());
    $('#ics-dlg').showModal();
  } catch (err) { fail(err); }
}
$('#ics-cancel').addEventListener('click', () => { icsPending = null; $('#ics-dlg').close(); });
$('#ics-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!icsPending) return $('#ics-dlg').close();
  const cal = +$('#ics-cal').value;
  try {
    const r = await api('ical/import', { method: 'POST', body: { text: icsPending.text, calendar_id: cal } });
    $('#ics-dlg').close(); icsPending = null;
    await reload('events');
    const ids = r.ids || [];
    toast(`${r.imported} Termin${r.imported === 1 ? '' : 'e'} übernommen` + (r.simplified ? ' (Wiederholungen teils vereinfacht)' : ''), ids.length ? {
      action: async () => { await Promise.all(ids.map(i => api(`events/${i}`, { method: 'DELETE' }))); await reload('events'); },
    } : undefined);
  } catch (err) { fail(err); }
});
// .ics-Datei aufs Fenster ziehen (nicht in eine Notiz – dort wird sie ein Anhang)
const fileDrag = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files') && !(e.target.closest && e.target.closest('#ne-view, #ne-raw, dialog'));
document.addEventListener('dragover', e => { if (fileDrag(e)) { e.preventDefault(); document.body.classList.add('file-over'); } });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('file-over'); });
document.addEventListener('drop', e => {
  document.body.classList.remove('file-over');
  if (!fileDrag(e)) return;
  e.preventDefault();
  importIcsFiles([...e.dataTransfer.files]);
});

// Umschalten auf „Aufgabe“ (nur beim Anlegen): Titel, Datum, Uhrzeit, Kalender, Beschreibung und Wiederholung mitnehmen
$('#ev-type').addEventListener('click', e => {
  if (!e.target.closest('[data-type="task"]')) return;
  const all = $('#ev-allday').checked;
  const pre = { title: $('#ev-title').value.trim(), due_date: $('#ev-date').value, due_time: all ? '' : $('#ev-time').value,
    calendar_id: +$('#ev-cal').value || null, description: $('#ev-desc').value, repeat: repeatRead('ev', $('#ev-date').value) };
  $('#ev-dlg').close();
  openTaskDlg(null, pre);
});

$('#ev-form').addEventListener('submit', async e => {
  e.preventDefault();
  const old = evCtx && evCtx.ev, body = evForm();
  // eigene Prüfung statt der des Browsers (Safari meldet sonst „Invalid Value“)
  if (!body.title) { $('#ev-title').focus(); return; }
  for (const s of ['#ev-date', '#ev-end-date']) if ($(s).validity.badInput) { toast('Datum unvollständig'); $(s).focus(); return; }
  if (!body.date) { toast('Datum fehlt'); $('#ev-date').focus(); return; }
  if (!$('#ev-allday').checked) for (const s of ['#ev-time', '#ev-end-time']) if ($(s).validity.badInput) { toast('Uhrzeit unvollständig – ergänzen, leeren oder „Ganztägig“ wählen'); $(s).focus(); return; }
  if (!body.reminders) return;
  try {
    if (!old) await api('events', { method: 'POST', body: evCtx.uid ? { ...body, uid: evCtx.uid } : body });
    else if (!old.recurring) await api(`events/${old.id}`, { method: 'PUT', body });
    else {
      // Serie: nur fragen, wenn sich etwas geändert hat
      if (JSON.stringify(body) === evCtx.orig) { $('#ev-dlg').close(); return; }
      const ruleChanged = JSON.stringify(body.repeat) !== JSON.stringify(JSON.parse(evCtx.orig).repeat);
      const scope = await askScope(`„${old.title}“ wiederholt sich. Für welche Termine gilt die Änderung?`,
        { title: 'Serientermin ändern', one: !ruleChanged });
      if (!scope) return;
      if (scope === 'one') {
        await api(`events/${old.id}/detach`, { method: 'POST', body: { occ_date: old.date, event: { ...body, repeat: null } } });
      } else if (scope === 'following' && old.date > old.base_date) {
        await api(`events/${old.id}/split`, { method: 'POST', body: { occ_date: old.date, event: body } });
      } else {
        // „ganze Serie“: die Änderung von Datum und Regel auf den Serienbeginn übertragen
        const shift = (base, from, to) => iso(addDays(parseIso(base), dayDiff(from, to)));
        const d = shift(old.base_date, old.date, body.date);
        await api(`events/${old.id}`, { method: 'PUT', body: { ...body, date: d, end_date: shift(old.base_end_date, old.end_date, body.end_date), repeat: repeatRead('ev', d) } });
      }
    }
    $('#ev-dlg').close();
    reload('events');
  } catch (err) { fail(err); }
});

$('#ev-del').addEventListener('click', () => deleteEventFlow(evCtx.ev, () => $('#ev-dlg').close()));
async function deleteEventFlow(ev, done) {
  try {
    const scope = ev.recurring ? await askScope(`„${ev.title}“ wiederholt sich. Welche Termine sollen gelöscht werden?`, { title: 'Serientermin löschen', del: true }) : 'all';
    if (!scope) return;
    if (scope === 'one') {
      await api(`events/${ev.id}?occ=${ev.date}`, { method: 'DELETE' });
      toast('Dieser eine Termin der Serie wurde entfernt');
    } else if (scope === 'following' && ev.date > ev.base_date) {
      await api(`events/${ev.id}?from=${ev.date}`, { method: 'DELETE' });
      toast('Die Serie endet jetzt vor diesem Termin');
    } else {
      await api(`events/${ev.id}`, { method: 'DELETE' });
      toast(`Termin „${ev.title}“ gelöscht`, { action: async () => { await api('trash/restore', { method: 'POST', body: { type: 'event', id: ev.id } }); await reload('events'); } });
    }
    done();
    reload('events');
  } catch (err) { fail(err); }
}

// Notiz zum Termin: vorhandene öffnen oder eine neue anlegen und verknüpfen
$('#ev-note').addEventListener('click', () => { const ev = evCtx.ev; $('#ev-dlg').close(); eventNote(ev); });
async function eventNote(ev) {
  let n = state.notes.find(x => x.event_id === ev.id);
  try {
    if (!n) {
      n = await api('notes', { method: 'POST', body: { title: ev.title, body: '', tags: [] } });
      await api(`notes/${n.id}`, { method: 'PUT', body: { event_id: ev.id } });
      await loadNotes();
    }
    openNoteAnywhere(n.id);
  } catch (err) { fail(err); }
}

// Frage bei Serien: Antwort 'one', 'following', 'all' oder null (abgebrochen)
function askScope(text, opt = {}) {
  return new Promise(resolve => {
    const dlg = $('#scope-dlg');
    $('#scope-h').textContent = opt.title || 'Serientermin ändern';
    $('#scope-p').textContent = text;
    $('[data-scope="one"]', dlg).hidden = opt.one === false;
    $('[data-scope="all"]', dlg).textContent = opt.del ? 'Ganze Serie' : 'Alle Termine der Serie';
    $('[data-scope="all"]', dlg).classList.toggle('danger', !!opt.del);
    let answer = null;
    const onClick = e => { const b = e.target.closest('[data-scope]'); if (b) { answer = b.dataset.scope || null; dlg.close(); } };
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('close', () => { dlg.removeEventListener('click', onClick); resolve(answer); }, { once: true });
    dlg.showModal();
  });
}

/* ---------- Befehlspalette: suchen, springen, anlegen ---------- */

let palItems = [], palIdx = 0, palSeq = 0;

function openPalette(prefill) {
  $('#pal-q').value = prefill || ''; $('#pal-q')._trip = null;
  $('#pal-q').placeholder = mobile() ? 'Suchen oder anlegen …' : 'Suchen – oder tippe, was du anlegen willst …';
  $('#pal-dlg').showModal();
  $('#pal-q').focus();
  palUpdate();
}

async function palUpdate() {
  const q = $('#pal-q').value.trim(), my = ++palSeq;
  const items = [];
  if (!q) {
    items.push(
      { icon: ICON.today, label: 'Heute', run: () => showPage('today') },
      { icon: ICON.calendar, label: 'Kalender', run: () => showPage('calendar') },
      { icon: ICON.check, label: 'Aufgaben', run: () => showPage('tasks') },
      { icon: ICON.note, label: 'Notizen', run: () => showPage('notes') },
      { icon: ICON.plus, label: 'Neuer Termin', run: () => openEvent({ date: todayIso() }) },
      { icon: ICON.plus, label: 'Neue Notiz', run: () => newNote() });
  } else if ($('#pal-q')._trip) {
    const t = $('#pal-q')._trip;
    if (t.error) items.push({ icon: ICON.calendar, label: t.error, hint: 'nichts angelegt', run: () => {} });
    else items.push({ icon: ICON.plus, label: `${tripKind(t)} anlegen: „${t.title.split(' ').slice(1).join(' ')}“`, hint: tripPreview(t).split(' · ').slice(1).join(' · '), run: () => createTrip(t) },
      { icon: ICON.calendar, label: `${tripKind(t)} mit Details anlegen …`, run: () => openEvent({ ...tripEvent(t), calendar_id: defaultCal() }) });
    palShow(items);
    return;
  } else {
    const p = parseQuick(q);
    const hintOf = x => quickPreview(x).replace(/^(Aufgabe|Termin)( · )?/, '');
    const asTask = { run: async () => { if (await quickCreate({ ...p, kind: 'task' })) toast('Aufgabe angelegt'); } };
    const asEvent = { run: () => quickCreate({ ...p, kind: 'event' }) };
    const dialog = { run: () => openEvent({ title: p.title || q, date: p.due_date || todayIso(), time: p.due_time, repeat: p.repeat,
      end_time: p.due_time ? (p.end_time || hhmm(Math.min(minutesOf(p.due_time) + 60, 1439))) : '' }) };
    const pair = p.kind === 'event'
      ? [{ label: `Termin anlegen: „${p.title || q}“`, ...asEvent }, { label: `Als Aufgabe anlegen: „${p.title || q}“`, ...asTask }]
      : [{ label: `Aufgabe anlegen: „${p.title || q}“`, ...asTask }, { label: `Termin anlegen: „${p.title || q}“`, ...asEvent }];
    pair.forEach(x => items.push({ icon: ICON.plus, hint: hintOf({ ...p, kind: x.label.startsWith('Termin') ? 'event' : 'task' }), ...x }));
    items.push({ icon: ICON.plus, label: `Notiz anlegen: „${q}“`, run: () => newNote({ title: q }) });
    items.push({ icon: ICON.calendar, label: 'Termin mit Details anlegen …', run: dialog.run });
    palShow(items);
    let r;
    try { r = await api('search?q=' + encodeURIComponent(q)); } catch (_) { return; }
    if (my !== palSeq) return;
    const found = [];
    for (const t of r.tasks) found.push({ icon: ICON.check, label: t.title, hint: t.due_date ? fmtDay(t.due_date) : 'Aufgabe', run: () => { showPage('tasks'); const x = taskById(t.id); if (x) openTaskView(x); } });
    for (const e of r.events) found.push({ icon: ICON.calendar, label: e.title, hint: fmtDay(e.date) + (e.time ? ' ' + e.time : ''), run: () => { state.cursor = parseIso(e.date); state.calView = 'week'; calScrolled = false; showPage('calendar'); reload('events'); } });
    for (const n of r.notes) found.push({ icon: ICON.note, label: n.title || 'Ohne Titel', hint: n.folder || 'Notiz', run: () => openNoteAnywhere(n.id) });
    items.unshift(...found);
  }
  palShow(items);
}

function palShow(items) {
  palItems = items; palIdx = 0;
  $('#pal-list').innerHTML = items.map((it, i) =>
    `<button class="pal-item${i === 0 ? ' active' : ''}" data-i="${i}"><span class="pal-ic">${it.icon}</span><span class="pal-l">${esc(it.label)}</span><span class="pal-h">${esc(it.hint || '')}</span></button>`).join('');
}
function palRun(i) {
  const it = palItems[i];
  if (!it) return;
  $('#pal-dlg').close();
  it.run();
}
bindTripPaste($('#pal-q'), () => palUpdate());
$('#pal-q').addEventListener('input', debounce(palUpdate, 120));
$('#pal-q').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    palIdx = (palIdx + (e.key === 'ArrowDown' ? 1 : palItems.length - 1)) % (palItems.length || 1);
    $$('#pal-list .pal-item').forEach((b, i) => { b.classList.toggle('active', i === palIdx); if (i === palIdx) b.scrollIntoView({ block: 'nearest' }); });
  } else if (e.key === 'Enter') { e.preventDefault(); palRun(palIdx); }
});
$('#pal-list').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) palRun(+b.dataset.i); });

/* ---------- Einstellungen: Kalender, Abo-Adresse, Import ---------- */

const CAL_COLORS = ['#4f6bed', '#30a46c', '#e5484d', '#f5a524', '#8e4ec6', '#12a594', '#e93d82', '#6f6e77'];

const SET_TITLES = { general: 'Allgemein', cal: 'Kalender', tg: 'Telegram', data: 'Daten', account: 'Konto' };
function setSection(sec, fromNav) {
  if (!SET_TITLES[sec]) sec = 'general';
  $$('#set-dlg section[data-sec]').forEach(s => { s.hidden = s.dataset.sec !== sec; });
  $$('#set-dlg .set-nav [data-sec]').forEach(b => b.classList.toggle('on', b.dataset.sec === sec));
  $('#set-title').textContent = SET_TITLES[sec];
  $('#set-dlg').classList.toggle('show-main', !!fromNav);            // Handy: Inhalt statt Themenliste
  $('.set-body').scrollTop = 0;
  store.set('setSec', sec);
}
$('#set-dlg .set-nav').addEventListener('click', e => { const b = e.target.closest('[data-sec]'); if (b) setSection(b.dataset.sec, true); });
$('#set-back').addEventListener('click', () => $('#set-dlg').classList.remove('show-main'));

function renderGeneralSettings() {
  $('#set-theme').value = store.get('theme', '');
  $('#set-compact').checked = document.body.classList.contains('compact');
  const hol = state.cals.find(c => c.kind === 'holidays');
  $('#set-region').innerHTML = '<option value="">Nur bundesweite</option>' +
    Object.entries(Holidays.STATES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('#set-region').value = hol ? hol.region || '' : '';
  $('#set-region').disabled = !hol;
}
$('#set-theme').addEventListener('change', e => { store.set('theme', e.target.value); applyTheme(e.target.value); });
$('#set-compact').addEventListener('change', e => { store.set('compact', e.target.checked ? '1' : ''); applyDensity(e.target.checked); });
$('#set-region').addEventListener('change', async e => {
  const hol = state.cals.find(c => c.kind === 'holidays');
  if (!hol) return;
  try { await api(`calendars/${hol.id}`, { method: 'PUT', body: { region: e.target.value } }); await reload('cals'); toast('Feiertage aktualisiert'); } catch (err) { fail(err); }
});
$('#set-keys').addEventListener('click', () => { $('#set-dlg').close(); openKeys(); });

async function openSettings(sec) {
  renderCalSettings();
  renderGeneralSettings();
  tgLoad();
  $('#set-ics').value = '…';
  setSection(sec || store.get('setSec', 'general'), false);
  $('#set-dlg').showModal();
  bkLoad(); attLoad(); accLoad(); haLoad();
  try { $('#set-ics').value = location.origin + (await api('ical')).path; } catch (_) { $('#set-ics').value = ''; }
}

function renderCalSettings() {
  $('#set-cals').innerHTML = state.cals.map(c =>
    `<div class="set-cal${c.kind === 'user' ? ' user' : ''}" data-id="${c.id}"><input type="color" class="sc-color" value="${esc(c.color)}" aria-label="Farbe">` +
    `<input class="sc-name" value="${esc(c.name)}" maxlength="60" aria-label="Name">` +
    (c.kind === 'holidays' ? '<span class="sc-note">Bundesland unter „Allgemein“</span>'
      : '<button class="btn danger sc-del">Löschen</button>') +
    (c.kind === 'user' ? `<div class="sc-more"><label class="sc-alias">Kürzel<input class="sc-aliases" value="${esc((c.aliases || []).join(', '))}" maxlength="200" placeholder="z. B. Uni, FH" aria-label="Kürzel für ${esc(c.name)}"></label>` +
      `<label class="check-row"><input type="checkbox" class="sc-keep"${c.keep_alias ? ' checked' : ''}> Kürzel im Titel behalten</label>` +
      `<label class="check-row sc-def-l"><input type="radio" name="sc-default" class="sc-default"${c.is_default ? ' checked' : ''}> Standard</label></div>` : '') +
    '</div>').join('');
  calSelect($('#set-imp-cal'), $('#set-imp-cal').value || defaultCal());
}

$('#set-cals').addEventListener('change', async e => {
  const row = e.target.closest('[data-id]');
  if (!row) return;
  const body = { name: $('.sc-name', row).value, color: $('.sc-color', row).value };
  if ($('.sc-aliases', row)) Object.assign(body, { aliases: $('.sc-aliases', row).value, keep_alias: $('.sc-keep', row).checked });
  if (e.target.classList.contains('sc-default')) body.default = true;
  try {
    await api(`calendars/${row.dataset.id}`, { method: 'PUT', body }); await reload('cals');
    if (body.default) toast(`„${body.name}“ ist jetzt der Standardkalender`);
  } catch (err) { fail(err); renderCalSettings(); }
});
$('#set-cals').addEventListener('click', async e => {
  const row = e.target.closest('[data-id]');
  if (!row || !e.target.closest('.sc-del')) return;
  const c = calById(+row.dataset.id);
  if (!confirm(`Kalender „${c.name}“ mit allen seinen Terminen endgültig löschen?`)) return;
  try { await api(`calendars/${c.id}`, { method: 'DELETE' }); await reload(); renderCalSettings(); } catch (err) { fail(err); }
});
$('#set-cal-add').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#set-cal-name').value.trim();
  if (!name) return;
  try {
    await api('calendars', { method: 'POST', body: { name, color: CAL_COLORS[userCals().length % CAL_COLORS.length] } });
    $('#set-cal-name').value = '';
    await reload('cals'); renderCalSettings();
  } catch (err) { fail(err); }
});
$('#set-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#set-ics').value); toast('Adresse kopiert'); } catch (_) { $('#set-ics').select(); }
});
$('#set-import').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  const form = new FormData();
  form.append('file', f); form.append('calendar_id', $('#set-imp-cal').value);
  try {
    const r = await api('ical/import', { method: 'POST', form });
    toast(`Import fertig${r && r.imported != null ? `: ${r.imported} Termine` : ''}`);
    reload('events');
  } catch (err) { fail(err); }
  e.target.value = '';
});
$('#set-close').addEventListener('click', () => $('#set-dlg').close());
$('#set-ics-new').addEventListener('click', async () => {
  if (!confirm('Neue Abo-Adresse erzeugen? Die alte funktioniert danach nicht mehr, Abos auf Geräten musst du neu einrichten.')) return;
  try { $('#set-ics').value = location.origin + (await api('ical/regenerate', { method: 'POST' })).path; toast('Neue Adresse erzeugt'); } catch (err) { fail(err); }
});

/* ---------- Sicherung ---------- */

// Herunterladen geht nur mit Verbindung: ohne Verbindung freundlich ablehnen statt auf eine Fehlerseite zu springen
document.addEventListener('click', e => {
  const a = e.target.closest('#bk-full, #nt-export, .bk-row a[download]');
  if (a && (OFF.isDown() || navigator.onLine === false)) { e.preventDefault(); toast('Herunterladen geht nur mit Verbindung zum Server.'); }
}, true);

const fmtSize = b => b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
const BK_KIND = { auto: 'automatisch', manual: 'von Hand', safety: 'vor Wiederherstellung' };
function bkRender(list) {
  $('#bk-list').innerHTML = list.length ? list.map(b =>
    `<div class="bk-row" data-name="${esc(b.name)}"><span>${esc(fmtDay(b.date))}, ${esc(b.time)}</span><span class="muted">${esc(BK_KIND[b.kind] || '')} · ${fmtSize(b.size)}</span>` +
    `<span class="spacer"></span><a class="linkbtn" href="/api/backups/${encodeURIComponent(b.name)}" download>Herunterladen</a><button type="button" class="linkbtn bk-restore">Wiederherstellen</button></div>`).join('')
    : '<p class="muted">Noch keine Sicherung vorhanden.</p>';
}
async function bkLoad() {
  if (OFF.isDown()) { $('#bk-list').innerHTML = '<p class="muted">Sicherungen sind nur mit Verbindung verfügbar.</p>'; return; }
  try { const r = await api('backups'); $('#bk-keep').textContent = r.keep; bkRender(r.backups); } catch (_) { $('#bk-list').innerHTML = ''; }
}
const bkConfirm = what => confirm(`${what} wiederherstellen?\n\nAlle Termine, Aufgaben und Notizen werden auf diesen Stand zurückgesetzt. Der aktuelle Stand wird vorher gesichert.`);
async function bkAfterRestore() {
  try { await OFF.wipe(); } catch (_) { /* egal */ }
  toast('Wiederhergestellt. Die Seite lädt neu …');
  setTimeout(() => location.reload(), 900);
}
$('#bk-now').addEventListener('click', async () => {
  try { const r = await api('backups', { method: 'POST' }); bkRender(r.backups); toast('Sicherung angelegt'); } catch (err) { fail(err); }
});
$('#bk-list').addEventListener('click', async e => {
  const row = e.target.closest('[data-name]');
  if (!row || !e.target.closest('.bk-restore')) return;
  if (!bkConfirm('Die Sicherung vom ' + row.firstChild.textContent)) return;
  try { await api('backups/restore', { method: 'POST', body: { name: row.dataset.name } }); await bkAfterRestore(); } catch (err) { fail(err); }
});
$('#bk-file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !bkConfirm(`„${f.name}“`)) return;
  const form = new FormData(); form.append('file', f);
  try { await api('backups/restore', { method: 'POST', form }); await bkAfterRestore(); } catch (err) { fail(err); }
});
/* ---------- Home Assistant: Status der Sensoren ---------- */

async function haLoad() {
  const el = $('#ha-status');
  if (OFF.isDown()) { el.textContent = 'Nur mit Verbindung verfügbar.'; return; }
  let s;
  try { s = await api('ha/status'); } catch (_) { el.textContent = ''; return; }
  $('#ha-ents').innerHTML = s.entities.map(x => `<li><code>${esc(x)}</code></li>`).join('');
  if (!s.enabled) {
    el.innerHTML = s.addon ? 'Ausgeschaltet (Add-on-Option <code>ha_sensors</code>).'
      : 'Nicht verbunden. Im Home-Assistant-Add-on geht das automatisch; in Docker mit <code>HA_URL</code> und <code>HA_TOKEN</code> in der <code>docker-compose.yml</code>.';
    return;
  }
  const when = s.pushed_at ? new Date(s.pushed_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  el.innerHTML = s.ok === false ? `<span class="acc-warn">Fehler beim Senden: ${esc(s.error)}</span>`
    : s.ok ? `${ICON.check} Verbunden – die Sensoren werden jede Minute und nach jeder Änderung aktualisiert${when ? ` (zuletzt ${esc(when)} Uhr)` : ''}.`
      : 'Verbunden – die erste Übertragung folgt gleich.';
}

/* ---------- Konto: Benutzername, Zwei-Faktor-Anmeldung, Geräte ---------- */

let accState = null, accSetup = null, accCodes = null;
function loadScript(src) {
  return new Promise((ok, bad) => {
    if ([...document.scripts].some(s => s.src.endsWith(src))) return ok();
    const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => bad(new Error('Konnte ' + src + ' nicht laden.'));
    document.head.append(s);
  });
}
async function accLoad() {
  if (OFF.isDown()) { $('#acc-user').textContent = ''; $('#acc-2fa').innerHTML = '<p class="muted">Nur mit Verbindung verfügbar.</p>'; return; }
  try { accState = await api('account'); } catch (_) { return; }
  accSetup = null; accCodes = null;
  accRender();
}
function accRender() {
  const a = accState;
  if (!a) return;
  $('#acc-user').innerHTML = a.username
    ? `Benutzername: <b>${esc(a.username)}</b>. Benutzername und Passwort legst du in Home Assistant in der Konfiguration des Organizer-Add-ons fest.`
    : 'Kein Benutzername eingerichtet – die Anmeldung fragt nur das Passwort ab. Du kannst in Home Assistant in der Konfiguration des Organizer-Add-ons unter <code>username</code> einen festlegen.';
  const box = $('#acc-2fa');
  if (accCodes) {
    box.innerHTML = `<p class="acc-ok">${ICON.check} Gespeichert. Bitte notiere dir jetzt die Notfall-Codes:</p>` +
      `<p class="set-hint">Jeder Code funktioniert genau einmal anstelle des App-Codes – etwa wenn das Handy weg ist. Bewahre sie getrennt vom Handy auf, z. B. ausgedruckt oder im Passwort-Manager. Sie werden nur jetzt angezeigt.</p>` +
      `<ol class="acc-codes">${accCodes.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ol>` +
      `<div class="row-btns"><button type="button" class="btn" data-acc="copy">Kopieren</button><button type="button" class="btn" data-acc="save">Als Datei sichern</button><button type="button" class="btn primary" data-acc="done">Ich habe sie notiert</button></div>`;
    return;
  }
  if (accSetup) {
    box.innerHTML = `<p class="set-hint">1. Scanne den QR-Code mit deiner Authenticator-App (z. B. Passwörter-App auf iPhone/Mac, Google oder Microsoft Authenticator, 1Password).${/iPhone|iPad|Macintosh/.test(navigator.userAgent) ? ' Auf diesem Gerät kannst du auch direkt <a href="' + esc(accSetup.uri) + '">„In der Passwörter-App einrichten“</a> antippen.' : ''}</p>` +
      `<div class="acc-qr" id="acc-qr"></div>` +
      `<p class="set-hint">Kein Scannen möglich? Schlüssel von Hand eingeben: <code class="acc-secret">${esc(accSetup.secret.replace(/(.{4})/g, '$1 ').trim())}</code></p>` +
      `<p class="set-hint">2. Gib den 6-stelligen Code ein, den die App jetzt anzeigt:</p>` +
      `<div class="row-btns"><input type="text" id="acc-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" class="acc-code">` +
      `<button type="button" class="btn primary" data-acc="enable">Einschalten</button><button type="button" class="btn" data-acc="cancel">Abbrechen</button></div>`;
    loadScript('/vendor/qrcode.js').then(() => {
      const qr = qrcode(0, 'M'); qr.addData(accSetup.uri); qr.make();
      const el = $('#acc-qr'); if (el) el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true });
    }).catch(() => { const el = $('#acc-qr'); if (el) el.textContent = 'QR-Code konnte nicht geladen werden – bitte den Schlüssel von Hand eingeben.'; });
    setTimeout(() => { const c = $('#acc-code'); if (c) c.focus(); }, 50);
    return;
  }
  if (a.totp) {
    box.innerHTML = `<p class="acc-ok">${ICON.check} Eingeschaltet. Bei jeder neuen Anmeldung fragt der Organizer zusätzlich nach dem Code aus deiner Authenticator-App.</p>` +
      `<p class="set-hint">Noch <b>${a.recovery_left}</b> von 10 Notfall-Codes übrig.${a.recovery_left <= 3 ? ' Erzeuge am besten neue.' : ''}</p>` +
      `<div class="row-btns"><button type="button" class="btn" data-acc="recovery">Neue Notfall-Codes …</button><button type="button" class="btn danger" data-acc="disable">Ausschalten …</button></div>`;
  } else {
    box.innerHTML = `<p class="set-hint">Schützt den Organizer zusätzlich zum Passwort mit einem Code, den eine Authenticator-App alle 30 Sekunden neu erzeugt. ` +
      `Pro Gerät brauchst du ihn etwa einmal im Monat, wenn die Anmeldung abläuft. Beim Einschalten werden alle anderen Geräte abgemeldet.</p>` +
      (a.reset_active ? '<p class="acc-warn">Die Add-on-Option <code>reset_2fa</code> ist noch eingeschaltet. Schalte sie in Home Assistant aus und starte das Add-on neu, dann kannst du die Zwei-Faktor-Anmeldung einrichten.</p>'
        : `<div class="row-btns"><button type="button" class="btn primary" data-acc="setup">Zwei-Faktor einrichten</button></div>`);
  }
}
$('#acc-2fa').addEventListener('click', async e => {
  const b = e.target.closest('[data-acc]');
  if (!b) return;
  const act = b.dataset.acc;
  try {
    if (act === 'setup') { accSetup = await api('account/totp/setup', { method: 'POST', body: {} }); accRender(); }
    else if (act === 'cancel') { accSetup = null; accRender(); }
    else if (act === 'enable') {
      const code = $('#acc-code').value.replace(/\s/g, '');
      if (!/^\d{6}$/.test(code)) { toast('Bitte den 6-stelligen Code aus der App eingeben.'); $('#acc-code').focus(); return; }
      b.disabled = true;
      try { const r = await api('account/totp/enable', { method: 'POST', body: { code } }); accSetup = null; accCodes = r.codes; accState.totp = true; accState.recovery_left = r.codes.length; accRender(); }
      finally { b.disabled = false; }
    } else if (act === 'copy') { await navigator.clipboard.writeText(accCodes.join('\n')); toast('Notfall-Codes kopiert'); }
    else if (act === 'save') {
      const blob = new Blob([`Organizer – Notfall-Codes (${new Date().toLocaleDateString('de-DE')})\nJeder Code funktioniert genau einmal anstelle des App-Codes.\n\n${accCodes.join('\n')}\n`], { type: 'text/plain' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'organizer-notfall-codes.txt'; document.body.append(a); a.click(); a.remove();
    } else if (act === 'done') { accCodes = null; accRender(); }
    else if (act === 'recovery' || act === 'disable') {
      const code = prompt(act === 'disable' ? 'Zum Ausschalten: aktueller Code aus der Authenticator-App (oder ein Notfall-Code)' : 'Aktueller Code aus der Authenticator-App');
      if (!code) return;
      if (act === 'disable') { await api('account/totp/disable', { method: 'POST', body: { code } }); toast('Zwei-Faktor-Anmeldung ausgeschaltet'); accLoad(); }
      else { const r = await api('account/totp/recovery', { method: 'POST', body: { code } }); accCodes = r.codes; accState.recovery_left = r.codes.length; accRender(); }
    }
  } catch (err) { fail(err); }
});
$('#acc-2fa').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'acc-code') { e.preventDefault(); $('[data-acc="enable"]').click(); } });
$('#acc-others').addEventListener('click', async () => {
  if (!confirm('Alle anderen Geräte abmelden? Dort musst du dich dann neu anmelden.')) return;
  try { await api('account/logout-others', { method: 'POST', body: {} }); toast('Alle anderen Geräte sind abgemeldet'); } catch (err) { fail(err); }
});

/* ---------- Anhänge ---------- */

let attItems = [];
function attRender(r) {
  attItems = r.items;
  $('#att-total').textContent = r.items.length ? `· ${r.items.length} ${r.items.length === 1 ? 'Datei' : 'Dateien'}, ${fmtSize(r.total)}` : '';
  const left = since => {
    if (!since) return '';
    const d = Math.min(r.keep_days, Math.max(0, Math.ceil(r.keep_days - (Date.now() - new Date(since).getTime()) / 864e5)));
    return d ? ` · wird in ${d} ${d === 1 ? 'Tag' : 'Tagen'} gelöscht` : ' · wird bald gelöscht';
  };
  $('#att-list').innerHTML = r.items.length ? r.items.map(a =>
    `<div class="bk-row att-row${a.used ? '' : ' unused'}" data-id="${a.id}"><a class="att-name" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.name)}</a>` +
    `<span class="muted">${fmtSize(a.size)} · ${a.used ? (a.note_trashed ? 'im Papierkorb: ' : '') + esc(a.note_title) : '<b class="att-unused">nicht mehr verwendet</b>' + left(a.orphan_since)}</span>` +
    `<span class="spacer"></span>${a.used && !a.note_trashed && a.note_id ? `<button type="button" class="linkbtn att-open" data-note="${a.note_id}">Notiz öffnen</button>` : ''}` +
    `<button type="button" class="icon-btn att-del" title="Sofort löschen" aria-label="${esc(a.name)} löschen">${ICON.close}</button></div>`).join('')
    : '<p class="muted">Keine Anhänge vorhanden.</p>';
}
async function attLoad() {
  if (OFF.isDown()) { $('#att-total').textContent = ''; $('#att-list').innerHTML = '<p class="muted">Die Übersicht ist nur mit Verbindung verfügbar.</p>'; return; }
  try { attRender(await api('attachments')); } catch (_) { $('#att-list').innerHTML = ''; }
}
$('#att-list').addEventListener('click', async e => {
  const row = e.target.closest('[data-id]');
  if (!row) return;
  const open = e.target.closest('.att-open');
  if (open) { $('#set-dlg').close(); openNoteAnywhere(+open.dataset.note); return; }
  if (!e.target.closest('.att-del')) return;
  const a = attItems.find(x => x.id === +row.dataset.id);
  if (!a) return;
  if (!confirm(a.used ? `„${a.name}“ endgültig löschen?\n\nDie Datei wird auch aus der Notiz „${a.note_title}“ entfernt.` : `„${a.name}“ endgültig löschen?`)) return;
  try {
    flushNote();
    const r = await api(`attachments/${a.id}`, { method: 'DELETE' });
    toast(`„${a.name}“ gelöscht`);
    if (r && r.notes_changed) { await reload('notes'); if (state.page === 'notes') { editorFor = null; renderNotes(); } }
    attLoad();
  } catch (err) { fail(err); }
});

$('#nt-import').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  const form = new FormData(); files.forEach(f => form.append('file', f, f.name));
  try {
    const r = await api('notes/import', { method: 'POST', form });
    toast(`${r.imported} Notiz${r.imported === 1 ? '' : 'en'} importiert${r.files ? `, ${r.files} Anhänge` : ''}${r.skipped ? ` (${r.skipped} Dateien übersprungen)` : ''}`);
    reload('notes');
  } catch (err) { fail(err); }
});

/* ---------- Papierkorb ---------- */

async function openTrash() {
  $('#trash-dlg').showModal();
  await renderTrash();
}
async function renderTrash() {
  let r;
  try { r = await api('trash'); } catch (e) { return fail(e); }
  const row = (type, x, label, sub) => `<div class="trash-row" data-type="${type}" data-id="${x.id}"><div><b>${esc(label || 'Ohne Titel')}</b><small>${esc(sub)}</small></div>` +
    '<button class="btn tr-restore">Wiederherstellen</button><button class="btn danger tr-del">Endgültig</button></div>';
  const h = r.events.map(x => row('event', x, x.title, 'Termin · ' + fmtDay(x.date, false))).join('') +
    r.tasks.map(x => row('task', x, x.title, 'Aufgabe' + (x.due_date ? ' · ' + fmtDay(x.due_date, false) : ''))).join('') +
    r.notes.map(x => row('note', x, x.title, 'Notiz · ' + (x.snippet || '').slice(0, 60))).join('');
  $('#trash-list').innerHTML = h || '<p class="empty">Der Papierkorb ist leer.</p>';
  $('#trash-info').textContent = `Einträge werden nach ${r.days} Tagen automatisch entfernt.`;
  $('#trash-empty').hidden = !h;
}
$('#trash-list').addEventListener('click', async e => {
  const row = e.target.closest('[data-type]');
  if (!row) return;
  try {
    if (e.target.closest('.tr-restore')) await api('trash/restore', { method: 'POST', body: { type: row.dataset.type, id: +row.dataset.id } });
    else if (e.target.closest('.tr-del')) await api(`trash/${row.dataset.type}/${row.dataset.id}`, { method: 'DELETE' });
    else return;
    await renderTrash();
    reload();
  } catch (err) { fail(err); }
});
$('#trash-empty').addEventListener('click', async () => {
  if (!confirm('Papierkorb wirklich leeren? Das lässt sich nicht rückgängig machen.')) return;
  try { await api('trash', { method: 'DELETE' }); await renderTrash(); } catch (err) { fail(err); }
});
$('#trash-close').addEventListener('click', () => $('#trash-dlg').close());

/* ---------- Telegram ---------- */
let tgTimer = null;
async function tgLoad() {
  clearTimeout(tgTimer);
  const box = $('#set-tg');
  try { tgRender(await api('telegram')); } catch (_) { box.innerHTML = '<p class="tg-hint">Nur mit Verbindung zum Server verfügbar.</p>'; }
}
function tgRender(s) {
  const box = $('#set-tg'), p = s.prefs;
  const err = s.error ? `<p class="tg-hint tg-err">Letzter Fehler: ${esc(s.error)}</p>` : '';
  if (!s.configured) {
    box.innerHTML = '<p class="tg-hint">Erinnerungen aufs Handy und Aufgaben per Chat anlegen. So geht es:<br>1. In Telegram den Bot <b>@BotFather</b> öffnen und <code>/newbot</code> senden.<br>2. Den Token, den er dir gibt, hier einfügen.</p>' +
      '<div class="row"><input id="tg-token" type="password" placeholder="Bot-Token" autocomplete="off" aria-label="Bot-Token"><button type="button" class="btn" id="tg-connect">Verbinden</button></div>' + err;
  } else if (!s.paired) {
    box.innerHTML = `<p class="tg-hint">Bot <b>@${esc(s.bot || '')}</b> ist verbunden. Jetzt noch deinen Chat koppeln.</p>` +
      (s.pair_code
        ? `<p class="tg-hint">Öffne den Bot in Telegram und sende ihm:</p><p class="tg-code">/start ${esc(s.pair_code)}</p>` +
          `<div class="row"><a class="btn" target="_blank" rel="noopener" href="https://t.me/${encodeURIComponent(s.bot || '')}?start=${encodeURIComponent(s.pair_code)}">In Telegram öffnen</a><button type="button" class="btn" id="tg-pair">Neuer Code</button></div><p class="tg-hint">Der Code gilt 10 Minuten. Diese Seite erkennt die Kopplung von selbst.</p>`
        : '<div class="row"><button type="button" class="btn primary" id="tg-pair">Koppeln</button><button type="button" class="btn danger" id="tg-off">Trennen</button></div>') + err;
    if (s.pair_code) tgTimer = setTimeout(tgLoad, 2500);
  } else {
    const chk = (k, t) => `<label class="check-row"><input type="checkbox" data-pref="${k}"${p[k] ? ' checked' : ''}> ${t}</label>`;
    box.innerHTML = `<p class="tg-hint">Verbunden mit <b>@${esc(s.bot || '')}</b>. ✓</p>` +
      chk('events', 'Termine: Erinnerung zur eingestellten Zeit') + chk('tasks', 'Aufgaben mit Uhrzeit: Meldung, wenn sie fällig werden') +
      `<div class="row tg-digest">${chk('digest', 'Tagesübersicht um')}<input type="time" id="tg-time" value="${esc(p.digest_time)}" aria-label="Uhrzeit der Tagesübersicht"></div>` +
      `<div class="row tg-digest">${chk('interim', 'Danach als Zwischenstand wiederholen, alle')}<select id="tg-every" aria-label="Abstand des Zwischenstands">${[1, 2, 3, 4, 6].map(h => `<option value="${h}"${+p.interim_every === h ? ' selected' : ''}>${h} Std.</option>`).join('')}</select></div>` +
      '<p class="tg-hint">Der Zwischenstand zeigt, welche Termine heute noch kommen und welche Aufgaben offen sind. Er läuft bis zur Ruhezeit (ohne Ruhezeit bis 22 Uhr) und entfällt, wenn nichts mehr ansteht.</p>' +
      `<div class="row tg-digest">${chk('evening', 'Abendliche Rückschau um')}<input type="time" id="tg-evening" value="${esc(p.evening_time)}" aria-label="Uhrzeit der Rückschau"></div>` +
      `<div class="row tg-digest">${chk('quiet', 'Ruhezeit von')}<input type="time" id="tg-qfrom" value="${esc(p.quiet_from)}" aria-label="Ruhezeit ab"> bis <input type="time" id="tg-qto" value="${esc(p.quiet_to)}" aria-label="Ruhezeit bis"></div>` +
      '<p class="tg-hint">In der Ruhezeit kommen keine Erinnerungen. Die Tagesübersicht kommt trotzdem.</p>' +
      '<div class="row"><button type="button" class="btn" id="tg-test">Testnachricht senden</button><button type="button" class="btn danger" id="tg-off">Trennen</button></div>' +
      '<p class="tg-hint">Im Chat: <code>Milch kaufen morgen</code>, <code>Zahnarzt Freitag 10–11</code>, /heute (/today, /h), /woche, /aufgaben, /erledigt, /verschiebe, /loesche, /notiz, /einkauf, /ergaenze – auch englisch und kurz, siehe /help</p>' + err;
  }
}
$('#set-tg').addEventListener('click', async e => {
  const id = (e.target.closest('button') || {}).id;
  try {
    if (id === 'tg-connect') {
      const token = $('#tg-token').value.trim();
      if (!token) return;
      tgRender(await api('telegram', { method: 'PUT', body: { token } }));
    } else if (id === 'tg-pair') tgRender(await api('telegram/pair', { method: 'POST' }));
    else if (id === 'tg-test') { await api('telegram/test', { method: 'POST' }); toast('Testnachricht gesendet.'); }
    else if (id === 'tg-off') { if (confirm('Telegram trennen? Es kommen dann keine Nachrichten mehr.')) tgRender(await api('telegram', { method: 'DELETE' })); }
  } catch (err) { fail(err); }
});
$('#set-tg').addEventListener('change', async e => {
  const k = e.target.dataset && e.target.dataset.pref, body = {};
  const tm = { 'tg-time': 'digest_time', 'tg-evening': 'evening_time', 'tg-qfrom': 'quiet_from', 'tg-qto': 'quiet_to' }[e.target.id];
  if (k) body[k] = e.target.checked; else if (tm) { if (!e.target.value) return; body[tm] = e.target.value; }
  else if (e.target.id === 'tg-every') body.interim_every = +e.target.value; else return;
  try { await api('telegram', { method: 'PUT', body: { prefs: body } }); } catch (err) { fail(err); }
});

/* ---------- Ansicht vor dem Bearbeiten (Termine und Aufgaben) ----------
   Antippen zeigt alles, ohne dass sich etwas versehentlich ändert; „Bearbeiten“ (oder e, am PC Doppelklick) öffnet das Fenster. */

let vwCtx = null;
const dLong = s => { const d = parseIso(s); return `${d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '')}, ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`; };
function remText(m, allday) {
  const hit = (allday ? REM_ALLDAY : REM_TIMED).find(([v]) => v === m);
  if (hit) return hit[1].replace(' Minuten', ' Min.').replace('Zum Beginn', 'zum Beginn');
  if (allday && m < 0) { const t = -m; return `am Tag selbst um ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }
  const one = { 1: 'Minute', 60: 'Stunde', 1440: 'Tag', 10080: 'Woche' };
  const [u, name] = [...REM_UNITS].reverse().find(([f]) => m % f === 0 && m >= f) || [1, 'Minuten'];
  return `${m / u} ${m / u === 1 ? one[u] : name} vorher`;
}
function whenText(ev) {
  const multi = ev.end_date && ev.end_date !== ev.date;
  if (!ev.time) return multi ? `${dLong(ev.date)} – ${dLong(ev.end_date)} · ganztägig` : `${dLong(ev.date)} · ganztägig`;
  if (multi) return `${dLong(ev.date)}, ${ev.time} – ${dLong(ev.end_date)}${ev.end_time ? ', ' + ev.end_time : ''}`;
  return `${dLong(ev.date)} · ${ev.time}${ev.end_time ? '–' + ev.end_time : ''}`;
}
const vwRow = (icon, html, cls = '') => `<div class="vw-row ${cls}"><span class="vw-ic">${icon}</span><div>${html}</div></div>`;
function vwShow(kind, obj, cal, body, foot) {
  vwCtx = { kind, ev: kind === 'event' ? obj : null, t: kind === 'task' ? obj : null };
  $('#vw-cal').innerHTML = cal ? `<i class="cdot" style="--c:${esc(cal.color)}"></i>${esc(cal.name)}` : '';
  $('#vw-body').innerHTML = body;
  $('#vw-foot').innerHTML = foot;
  const desc = $('#vw-desc');
  if (desc) { renderMd(desc, desc.dataset.md, false); $$('input[type=checkbox]', desc).forEach(c => { c.disabled = true; }); $$('a[href^="http"]', desc).forEach(a => { a.target = '_blank'; a.rel = 'noopener'; }); }
  const dlg = $('#vw-dlg');
  if (!dlg.open) dlg.showModal();
  dlg.classList.toggle('vw-task', kind === 'task');
  $('#vw-foot .primary').focus({ focusVisible: false });
}

function openEventView(ev) {
  const cal = calById(ev.calendar_id);
  const rems = (ev.reminders && ev.reminders.length ? ev.reminders : ev.reminder >= 0 ? [ev.reminder] : []).slice().sort((a, b) => a - b);
  const note = state.notes.find(n => n.event_id === ev.id && !n.deleted_at);
  const rep = ev.repeat ? repeatLabel(ev.repeat) : ev.recurring ? 'wiederholt sich' : '';
  let b = `<h2 class="vw-title">${esc(ev.title)}</h2><div class="vw-rows">` + vwRow(ICON.clock, esc(whenText(ev)));
  if (rep) b += vwRow(ICON.repeat, esc(rep));
  if (ev.location) b += vwRow('📍', mapLink(ev.location, 'vw-map').replace('📍 ', ''));
  if (rems.length) b += vwRow(ICON.bell, esc(rems.map(m => remText(m, !ev.time)).join(', ')));
  if (note) b += vwRow(ICON.note, `<button type="button" class="linkbtn" data-vw="open-note" data-id="${note.id}">${esc(note.title || 'Notiz')}</button>`);
  b += '</div>' + (ev.description ? `<div class="vw-desc md" id="vw-desc" data-md="${esc(ev.description)}"></div>` : '');
  const f = '<button type="button" class="btn danger" data-vw="del">Löschen</button><span class="spacer"></span>' +
    (note ? '' : '<button type="button" class="btn" data-vw="note">Notiz dazu</button>') +
    `<button type="button" class="btn icon-btn" data-vw="share" title="Teilen" aria-label="Teilen">${ICON.share}</button>` +
    '<button type="button" class="btn primary" data-vw="edit">Bearbeiten</button>';
  vwShow('event', ev, cal, b, f);
  prefetchShare(ev, vwCtx);
}

function openTaskView(t) {
  const cal = calById(t.calendar_id);
  const note = t.note_id ? noteById(t.note_id) : null;
  const today = todayIso(), late = !t.done && t.due_date && t.due_date < today;
  const due = t.due_date ? (fmtDay(t.due_date) === dayLabel(t.due_date) ? dLong(t.due_date) : `${fmtDay(t.due_date)} (${dLong(t.due_date)})`) + (t.due_time ? `, ${t.due_time}` : '') : 'ohne Datum';
  let b = `<div class="vw-ttl"><button class="check${t.done ? ' on' : ''}" role="checkbox" aria-checked="${!!t.done}" aria-label="Erledigt" data-vw="done" style="--c:${esc(colorOf(t))}"></button>` +
    `<h2 class="vw-title${t.done ? ' done' : ''}">${t.priority ? `<span class="star">${ICON.star}</span>` : ''}${esc(t.title)}</h2></div><div class="vw-rows">` +
    vwRow(ICON.clock, (late ? '<b class="vw-late">überfällig · </b>' : '') + esc(due));
  if (t.repeat) b += vwRow(ICON.repeat, esc(repeatLabel(t.repeat)));
  if ((t.tags || []).length) b += vwRow(ICON.tag, t.tags.map(x => `<span class="tag">${esc(x)}</span>`).join(' '));
  if (note) b += vwRow(ICON.note, `<button type="button" class="linkbtn" data-vw="open-note" data-id="${note.id}">${esc(note.title || 'Notiz')}</button>`);
  b += '</div>';
  if ((t.subtasks || []).length) b += '<ul class="vw-subs">' + t.subtasks.map((s, i) => `<li><label><input type="checkbox" data-sub="${i}"${s.done ? ' checked' : ''}> <span>${esc(s.t)}</span></label></li>`).join('') + '</ul>';
  if (t.description) b += `<div class="vw-desc md" id="vw-desc" data-md="${esc(t.description)}"></div>`;
  const f = '<button type="button" class="btn danger" data-vw="del">Löschen</button><span class="spacer"></span>' +
    `<button type="button" class="btn" data-vw="note">${note ? 'Notiz öffnen' : 'Notiz dazu'}</button>` +
    '<button type="button" class="btn primary" data-vw="edit">Bearbeiten</button>';
  vwShow('task', t, cal, b, f);
}
const dayLabel = s => fmtDay(s, false);

function closeView() { const d = $('#vw-dlg'); if (d.open) d.close(); }
function vwEdit() {
  const c = vwCtx;
  if (!c) return;
  closeView();
  if (c.kind === 'event') openEvent(c.ev); else openTaskDlg(c.t);
}
$('#vw-dlg').addEventListener('click', async e => {
  if (e.target === e.currentTarget) return closeView();          // Tippen daneben (Hintergrund)
  const b = e.target.closest('[data-vw]');
  const sub = e.target.closest('[data-sub]');
  const c = vwCtx;
  if (sub && c && c.t) {
    const subs = c.t.subtasks.map((s, i) => (i === +sub.dataset.sub ? { ...s, done: sub.checked } : s));
    try { await api(`tasks/${c.t.id}`, { method: 'PUT', body: { subtasks: subs } }); await loadTasks(); buildDays(); render(); const nt = taskById(c.t.id); if (nt) vwCtx.t = nt; } catch (err) { fail(err); sub.checked = !sub.checked; }
    return;
  }
  if (!b || !c) return;
  const act = b.dataset.vw;
  if (act === 'edit') vwEdit();
  else if (act === 'open-note') { closeView(); openNoteAnywhere(+b.dataset.id); }
  else if (act === 'share') { if (c.ev.recurring) openMenu(b, [['one', 'Nur diesen Termin'], ['all', 'Die ganze Serie']], k => doShare(k, c)); else doShare('all', c); }
  else if (act === 'del') {
    if (c.kind === 'event') { if (c.ev.recurring || confirm(`Termin „${c.ev.title}“ löschen?`)) deleteEventFlow(c.ev, closeView); }
    else if (confirm(`Aufgabe „${c.t.title}“ löschen?`)) { closeView(); deleteTask(c.t); }
  } else if (act === 'note') {
    closeView();
    if (c.kind === 'event') eventNote(c.ev);
    else if (c.t.note_id && noteById(c.t.note_id)) openNoteAnywhere(c.t.note_id);
    else {
      try {
        const n = await api('notes', { method: 'POST', body: { title: c.t.title, body: '', tags: [] } });
        await api(`tasks/${c.t.id}`, { method: 'PUT', body: { note_id: n.id } });
        await Promise.all([loadNotes(), loadTasks()]);
        openNoteAnywhere(n.id);
      } catch (err) { fail(err); }
    }
  } else if (act === 'done') {
    await toggleDone(c.t);
    const nt = taskById(c.t.id);
    if (nt && !nt.done && nt.due_date !== c.t.due_date) { closeView(); return; }   // Wiederholung: nächste Fälligkeit, Ansicht schließen
    if (nt) openTaskView(nt); else closeView();
  }
});
$('#vw-x').addEventListener('click', closeView);
$('#vw-dlg').addEventListener('keydown', e => {
  if (e.key === 'e' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('input, textarea')) { e.preventDefault(); vwEdit(); }
});

// Klick: am PC kurz warten, ob ein Doppelklick folgt (der öffnet direkt das Bearbeiten-Fenster)
let vwClickTimer = null;
function openSoon(e, view, editFn) {
  if (e.pointerType !== 'mouse') return view();
  clearTimeout(vwClickTimer);
  if (e.detail >= 2) { vwClickTimer = null; closeView(); return editFn(); }
  vwClickTimer = setTimeout(() => { vwClickTimer = null; view(); }, 230);
}
