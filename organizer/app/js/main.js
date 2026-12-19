'use strict';
// Start: Seitenleiste verdrahten, Tastenkürzel, Design, Erinnerungen

function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
}
applyTheme(store.get('theme', ''));
$('#btn-theme').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const next = dark ? 'light' : 'dark';
  store.set('theme', next); applyTheme(next);
});

// Kompakte Zeilen: dichtere Listen, wenn viele Aufgaben anstehen
function applyDensity(on) {
  document.body.classList.toggle('compact', on);
  $('#btn-density').setAttribute('aria-pressed', String(on));
}
applyDensity(store.get('compact', '') === '1');
$('#btn-density').addEventListener('click', () => {
  const on = !document.body.classList.contains('compact');
  store.set('compact', on ? '1' : ''); applyDensity(on);
});

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-page]');
  if (b) { document.body.classList.remove('side-open', 'note-open'); showPage(b.dataset.page); }
});
$('#new-btn').addEventListener('click', () => openPalette());
$('#btn-settings').addEventListener('click', () => { document.body.classList.remove('side-open'); openSettings(); });
$('#btn-trash').addEventListener('click', () => { document.body.classList.remove('side-open'); openTrash(); });
$('#tab-more').addEventListener('click', () => document.body.classList.toggle('side-open'));
$('#side-shade').addEventListener('click', () => document.body.classList.remove('side-open'));
$('#cal-list').addEventListener('change', async e => {
  const id = e.target.dataset.cal;
  if (!id) return;
  try { await api(`calendars/${id}`, { method: 'PUT', body: { visible: e.target.checked } }); } catch (err) { fail(err); }
  reload('cals');
});

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if ($('#pal-dlg').open) $('#pal-dlg').close(); else if (!$('dialog[open]')) openPalette();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || $('dialog[open]')) return;
  const el = document.activeElement;
  const typing = el && !el.closest('dialog:not([open])') && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  if (e.key === 'Escape') { if (typing) el.blur(); else closeDrawer(); return; }
  if (typing) return;
  if (e.key === '?') { e.preventDefault(); openKeys(); return; }
  const pg = { 1: 'today', 2: 'calendar', 3: 'tasks', 4: 'notes' }[e.key];
  if (pg) { showPage(pg); return; }
  if (e.key === '/') { e.preventDefault(); openPalette(); return; }
  if (e.shiftKey && e.key.length === 1 && e.key !== e.key.toLowerCase()) return;     // Großbuchstaben nicht belegen
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, page = state.page;
  const act = pageKeys[page] && pageKeys[page][k];
  if (act) { e.preventDefault(); act(); return; }
  if (k === 'n') { e.preventDefault(); const q = $('.quick input'); if (q) q.focus(); else openPalette(); }
  else if (k === 'a') { e.preventDefault(); openTaskDlg(null, { due_date: state.page === 'today' ? todayIso() : '' }); }
});

// Nach dem Schließen eines Fensters den Fokus nicht im unsichtbaren Eingabefeld lassen (sonst greifen keine Kürzel)
document.addEventListener('close', e => {
  if (e.target.tagName === 'DIALOG' && e.target.contains(document.activeElement)) document.activeElement.blur();
}, true);

// Tastenkürzel je Seite (Belegung siehe KEY_HELP)
const pageKeys = {
  calendar: {
    ArrowLeft: () => calStep(-1), ArrowRight: () => calStep(1), h: calToday,
    w: () => calSetView('week'), m: () => calSetView('month'), j: () => calSetView('year'),
    t: () => $('#cal-new').click(),
  },
  tasks: {
    ArrowLeft: () => state.taskView === 'board' && taskStep(-1), ArrowRight: () => state.taskView === 'board' && taskStep(1),
    h: () => state.taskView === 'board' && taskStep(0), l: () => taskSetView('list'), w: () => taskSetView('board'),
  },
  notes: { n: () => $('#nt-new').click() },
};
const KEY_HELP = [
  ['Überall', [['1 – 4', 'Heute, Kalender, Aufgaben, Notizen'], ['n', 'Neu: Eingabezeile der Seite bzw. neue Notiz'], ['/ oder Strg/⌘ + K', 'Suchen und Anlegen'], ['a', 'Neue Aufgabe im Fenster'],
    ['Esc', 'Eingabe verlassen, Fenster schließen'], ['?', 'Diese Übersicht']]],
  ['Termine und Aufgaben', [['Klick', 'Ansicht öffnen'], ['Doppelklick', 'Direkt bearbeiten'], ['e', 'In der Ansicht: bearbeiten']]],
  ['Kalender', [['← / →', 'Zurück / weiter blättern'], ['Umschalt + Mausrad', 'Zurück / weiter blättern'], ['h', 'Heute'], ['w / m / j', 'Woche, Monat, Jahr'], ['t', 'Neuer Termin']]],
  ['Aufgaben', [['l / w', 'Liste, Woche'], ['← / →', 'Woche zurück / weiter (Wochenansicht)'], ['h', 'Aktuelle Woche']]],
  ['In Notizen', [['Strg/⌘ + B, I', 'Fett, kursiv'], ['Strg/⌘ + Klick', 'Link öffnen'], ['Tab / Umschalt + Tab', 'In Listen: einrücken / ausrücken; in Tabellen: nächste / vorige Zelle'], ['Enter', 'In Tabellen: Zelle darunter'], ['„- “, „1. “, „[] “, „# “', 'Liste, Nummerierung, Kästchen, Überschrift']]],
];
function openKeys() {
  $('#keys-body').innerHTML = KEY_HELP.map(([h, rows]) => `<section><h4>${esc(h)}</h4><dl>` +
    rows.map(([k, t]) => `<dt>${k.split(' / ').map(x => `<kbd>${esc(x)}</kbd>`).join(' / ')}</dt><dd>${esc(t)}</dd>`).join('') + '</dl></section>').join('');
  $('#keys-dlg').showModal();
}
$('#keys-close').addEventListener('click', () => $('#keys-dlg').close());
$('#btn-keys').addEventListener('click', () => { document.body.classList.remove('side-open'); openKeys(); });

/* Erinnerungen: einmal pro Minute prüfen, ob ein Termin mit Erinnerung fällig wird */
const reminded = new Set();
function checkReminders() {
  const now = Date.now();
  for (const e of state.events) {
    for (const m of e.reminders || []) {
      const start = new Date(`${e.date}T${e.time || '00:00'}`).getTime(), fire = start - m * 60000, key = `${e.id}|${e.date}|${m}`;
      if (reminded.has(key) || now < fire || now > fire + 2 * 60000) continue;
      reminded.add(key);
      const text = `${e.time ? e.time : fmtDay(e.date) + ', ganztägig'} ${e.title}`;
      toast('Erinnerung: ' + text);
      if (window.Notification && Notification.permission === 'granted') new Notification('Organizer', { body: text, icon: '/icons/icon-192.png' });
    }
  }
}
$('#set-notify').addEventListener('click', async () => {
  if (!window.Notification) return toast('Dieser Browser unterstützt keine Benachrichtigungen.');
  const p = await Notification.requestPermission();
  toast(p === 'granted' ? 'Benachrichtigungen sind an.' : 'Benachrichtigungen wurden nicht erlaubt.');
});

(async () => {
  document.body.dataset.page = state.page;
  await Promise.all([loadCals(), loadEvents(), loadTasks(), loadNotes()].map(p => p.catch(fail)));
  buildDays();
  showPage(state.page);
  setInterval(checkReminders, 60000); checkReminders();
  // Den Tag frisch halten: bei Rückkehr ins Fenster neu laden
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !pendingNote) reload(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
