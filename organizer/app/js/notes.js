'use strict';
// Seite „Notizen“: Liste links, die gewählte Notiz rechts zum direkten Schreiben

function notePreview(n) {
  const line = String(n.body || '').split('\n').map(l => l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, '').replace(/[*_`~]|!?\[([^\]]*)\]\([^)]*\)/g, '$1').trim()).find(Boolean);
  return line ? line.slice(0, 120) : 'Leer';
}

function mountNotes() {
  $('#page').innerHTML =
    '<div class="notes"><div class="nl"><header class="ph">' +
    `<button type="button" class="nt-dd" id="nt-dd" aria-haspopup="menu" aria-expanded="false" title="Ordner wählen"><span id="nt-h">Notizen</span>${ICON.chev}</button>` +
    '<div class="spacer"></div><button class="btn primary" id="nt-new">+ Notiz</button></header>' +
    '<div class="nl-tools"><input type="search" id="nt-q" placeholder="Suchen …" aria-label="Notizen durchsuchen"></div>' +
    '<div class="nl-list" id="nt-list"></div></div><div class="ne" id="nt-editor"></div></div>';
  $('#nt-q').value = state.noteQ;
  $('#nt-q').addEventListener('input', e => { state.noteQ = e.target.value; renderNoteList(); });
  $('#nt-new').addEventListener('click', () => newNote());
  $('#nt-list').addEventListener('click', e => {
    const b = e.target.closest('[data-note]');
    if (b) selectNote(+b.dataset.note, true);
  });
  $('#nt-dd').addEventListener('click', e => openFolderDD(e.currentTarget));
  editorFor = null;
}

/* ---------- Ordner (Dropdown über der Notizliste; Unterordner mit „/“) ---------- */

const cleanFolder = v => String(v || '').replace(/\\/g, '/').split('/').map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('/').slice(0, 80).replace(/^[\/\s]+|[\/\s]+$/g, '');
const inFolder = (f, p) => f === p || f.startsWith(p + '/');
const nfClosed = new Set((() => { try { const v = JSON.parse(store.get('nfClosed', '[]')); return Array.isArray(v) ? v : []; } catch (_) { return []; } })());
const saveClosed = () => store.set('nfClosed', JSON.stringify([...nfClosed]));

function folderTree() {
  const nodes = new Map(), roots = [];
  const add = path => {
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join('/');
      if (nodes.has(p)) continue;
      const nd = { path: p, name: parts[i - 1], children: [] };
      nodes.set(p, nd);
      (i === 1 ? roots : nodes.get(parts.slice(0, i - 1).join('/')).children).push(nd);
    }
  };
  state.notes.forEach(n => n.folder && add(n.folder));
  (state.noteFolders || []).forEach(f => { const c = cleanFolder(f); if (c) add(c); });
  const sort = list => { list.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' })); list.forEach(x => sort(x.children)); return list; };
  return { roots: sort(roots), nodes };
}
const hasFolders = () => state.notes.some(n => n.folder) || (state.noteFolders || []).length > 0;
const folderLabel = f => f === '' ? 'Notizen' : f === '-' ? 'Ohne Ordner' : f.split('/').pop();

// Baumzeilen der Ordner; manage = mit „⋯“-Menü (Fenster „Ordner verwalten“)
function folderRows(manage) {
  const { roots } = folderTree();
  const count = p => state.notes.filter(n => p === '' ? true : p === '-' ? !n.folder : inFolder(n.folder || '', p)).length;
  const row = (path, name, depth, kids, special) =>
    `<div class="nf-row${state.noteFolder === path ? ' active' : ''}" data-path="${esc(path)}" style="--d:${depth}"${kids ? ` aria-expanded="${!nfClosed.has(path)}"` : ''}>` +
    (kids ? `<button type="button" class="nf-tw" data-tw aria-label="${nfClosed.has(path) ? 'Aufklappen' : 'Zuklappen'}">${ICON.chev}</button>` : '<span class="nf-tw"></span>') +
    `<button type="button" class="nf-name" data-sel role="menuitem">${special || ICON.folder}<span>${esc(name)}</span></button><span class="nf-n">${count(path)}</span>` +
    (!manage ? '' : path === '' || path === '-' ? '<span class="nf-more-sp"></span>' : `<button type="button" class="nf-more" data-more title="Ordner-Aktionen" aria-label="Aktionen für „${esc(name)}“">${ICON.more}</button>`) + '</div>';
  let html = manage ? '' : row('', 'Alle Notizen', 0, false, ICON.note);
  if (roots.length && !manage) html += row('-', 'Ohne Ordner', 0, false, `<span class="nf-none">${ICON.folder}</span>`);
  const walk = (list, d) => list.forEach(nd => {
    html += row(nd.path, nd.name, d, nd.children.length > 0);
    if (nd.children.length && !nfClosed.has(nd.path)) walk(nd.children, d + 1);
  });
  walk(roots, 0);
  return { html, any: roots.length > 0 };
}

function renderFolders() {
  const { nodes } = folderTree();
  if (state.noteFolder && state.noteFolder !== '-' && !nodes.has(state.noteFolder)) { state.noteFolder = ''; store.set('noteFolder', ''); }
  if (state.noteFolder === '-' && !nodes.size) state.noteFolder = '';
  const h = $('#nt-h'); if (h) h.textContent = folderLabel(state.noteFolder);
  const fl = $('#folder-list'); if (fl) fl.innerHTML = [...nodes.keys()].sort((a, b) => a.localeCompare(b, 'de')).map(f => `<option value="${esc(f)}">`).join('');
  const open = noteById(state.selNote), fi = $('#ne-folder');
  if (open && fi && document.activeElement !== fi) fi.value = open.folder || '';
  if ($('#pop-menu.nf-pop')) fillFolderDD();
  if ($('#nf-dlg[open]')) fillFolderManage();
}

// Dropdown: Ordner wählen, unten „Neuer Ordner …“ und „Ordner verwalten …“
function fillFolderDD() {
  const m = $('#pop-menu.nf-pop');
  if (!m) return;
  m.innerHTML = `<div class="nf-list">${folderRows(false).html}</div><hr>` +
    `<button type="button" role="menuitem" data-act="add">${ICON.plus}<span>Neuer Ordner …</span></button>` +
    `<button type="button" role="menuitem" data-act="manage">${ICON.folder}<span>Ordner verwalten …</span></button>`;
}
function openFolderDD(btn) {
  const had = $('#pop-menu.nf-pop');
  closeMenu();
  if (had) return;
  const m = document.createElement('div');
  m.id = 'pop-menu'; m.className = 'pop-menu nf-pop'; m.setAttribute('role', 'menu');
  document.body.append(m);
  fillFolderDD();
  const r = btn.getBoundingClientRect();
  m.style.top = (r.bottom + 4) + 'px';
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.maxHeight = Math.max(200, innerHeight - r.bottom - 16) + 'px';
  btn.setAttribute('aria-expanded', 'true');
  m.addEventListener('click', e => {
    const tw = e.target.closest('[data-tw]');
    if (tw) { const p = tw.closest('.nf-row').dataset.path; if (nfClosed.has(p)) nfClosed.delete(p); else nfClosed.add(p); saveClosed(); return fillFolderDD(); }
    const sel = e.target.closest('[data-sel]');
    if (sel) { closeMenu(); return selectFolder(sel.closest('.nf-row').dataset.path); }
    const act = e.target.closest('[data-act]');
    if (act) { closeMenu(); return act.dataset.act === 'add' ? folderAction('add', '') : openFolderManage(); }
  });
  document.addEventListener('pointerdown', menuOutside, true);
  document.addEventListener('keydown', menuKey, true);
  const cur = m.querySelector('.nf-row.active [data-sel]') || m.querySelector('button'); if (cur) cur.focus();
}

// Fenster „Ordner verwalten“: umbenennen, verschieben, Unterordner, exportieren, löschen
function fillFolderManage() {
  const d = $('#nf-dlg'); if (!d) return;
  const { html, any } = folderRows(true);
  $('#nf-dlg-list').innerHTML = any ? html : '<p class="nf-hint">Noch keine Ordner. Unterordner entstehen mit „/“, z. B. „Uni/Mathe“.</p>';
}
function openFolderManage() {
  let d = $('#nf-dlg');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'nf-dlg'; d.className = 'nf-dlg'; d.setAttribute('aria-label', 'Ordner verwalten');
    d.innerHTML = '<div class="vw-head"><b>Ordner verwalten</b><span class="spacer"></span>' +
      `<button type="button" class="icon-btn" data-x aria-label="Schließen">${ICON.close || '✕'}</button></div>` +
      '<div class="nf-list" id="nf-dlg-list"></div>' +
      `<div class="nf-dlg-foot"><button type="button" class="btn" data-add>${ICON.plus} Neuer Ordner …</button></div>`;
    document.body.append(d);
    d.addEventListener('click', e => {
      if (e.target === d || e.target.closest('[data-x]')) return d.close();
      if (e.target.closest('[data-add]')) return folderAction('add', '');
      const row = e.target.closest('.nf-row'); if (!row) return;
      const path = row.dataset.path;
      if (e.target.closest('[data-tw]')) { if (nfClosed.has(path)) nfClosed.delete(path); else nfClosed.add(path); saveClosed(); return fillFolderManage(); }
      const more = e.target.closest('[data-more]');
      if (more) return openMenu(more, FOLDER_MENU, act => { if (act === 'new') d.close(); folderAction(act, path); });
      if (e.target.closest('[data-sel]')) { d.close(); selectFolder(path); }
    });
  }
  fillFolderManage();
  d.showModal();
}

// Eine Notiz von woanders (Suche, Heute, Aufgabe) öffnen: der Ordnerfilter darf sie nicht verstecken
function openNoteAnywhere(id) {
  const n = noteById(id);
  if (n && state.noteFolder && !(state.noteFolder === '-' ? !n.folder : inFolder(n.folder || '', state.noteFolder))) { state.noteFolder = ''; store.set('noteFolder', ''); }
  state.selNote = id; store.set('selNote', String(id || ''));
  document.body.classList.add('nl-open', 'note-open');
  showPage('notes');
}

function selectFolder(path) {
  state.noteFolder = path;
  store.set('noteFolder', path);
  document.body.classList.add('nl-open');
  const list = visibleNotes();
  if (!mobile() && !list.some(n => n.id === state.selNote)) { flushNote(); state.selNote = list.length ? list[0].id : null; }
  renderNotes();
}

const FOLDER_MENU = [['new', 'Neue Notiz hier'], ['sub', 'Unterordner anlegen'], ['ren', 'Umbenennen oder verschieben'], ['exp', 'Exportieren (ZIP)'], ['del', 'Ordner löschen', true]];

// Kleines Menü an einem Knopf; schließt bei Klick daneben oder Esc
function closeMenu() { const m = $('#pop-menu'); const dd = $('#nt-dd'); if (dd) dd.setAttribute('aria-expanded', 'false'); if (m) { m.remove(); document.removeEventListener('pointerdown', menuOutside, true); document.removeEventListener('keydown', menuKey, true); } }
const menuOutside = e => { const m = $('#pop-menu'); if (m && !m.contains(e.target) && !e.target.closest('[data-more], #ne-exp, #nt-dd')) closeMenu(); };
const menuKey = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeMenu(); } };
function openMenu(btn, items, pick) {
  const had = $('#pop-menu'), same = had && had.dataset.for === btn.dataset.menuId;
  closeMenu();
  if (same) return;
  btn.dataset.menuId ||= String(Math.random());
  const m = document.createElement('div');
  m.id = 'pop-menu'; m.className = 'pop-menu'; m.setAttribute('role', 'menu'); m.dataset.for = btn.dataset.menuId;
  m.innerHTML = items.map(([k, l, danger]) => `<button type="button" role="menuitem" data-act="${k}"${danger ? ' class="danger"' : ''}>${esc(l)}</button>`).join('');
  (btn.closest('dialog[open]') || document.body).append(m);   // in einem offenen Fenster sonst unsichtbar dahinter
  const r = btn.getBoundingClientRect();
  m.style.top = Math.max(8, Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8)) + 'px';
  m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
  m.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) { closeMenu(); pick(b.dataset.act); } });
  document.addEventListener('pointerdown', menuOutside, true);
  document.addEventListener('keydown', menuKey, true);
  const first = m.querySelector('button'); if (first) first.focus();
}

function downloadUrl(url) {
  if (OFF.isDown() || navigator.onLine === false) return toast('Herunterladen geht nur mit Verbindung zum Server.');
  const a = document.createElement('a');
  a.href = url; a.download = ''; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
}

async function folderAction(act, path) {
  const name = path.split('/').pop();
  try {
    if (act === 'new') { selectFolder(path); await newNote(); return; }
    if (act === 'add' || act === 'sub') {
      const v = prompt(act === 'sub' ? `Neuer Unterordner in „${name}“` : 'Neuer Ordner (Unterordner mit „/“, z. B. „Uni/Mathe“)', '');
      const c = cleanFolder(v);
      if (!c) return;
      const full = act === 'sub' ? cleanFolder(path + '/' + c) : c;
      state.noteFolders = await api('note-folders', { method: 'POST', body: { path: full } });
      store.set('noteFolders', JSON.stringify(state.noteFolders));
      full.split('/').forEach((_, i, a) => nfClosed.delete(a.slice(0, i).join('/')));
      saveClosed();
      selectFolder(full);
      return;
    }
    if (act === 'exp') { flushNote(); downloadUrl('/api/notes/export?folder=' + encodeURIComponent(path)); return; }
    if (act === 'ren') {
      const v = prompt('Neuer Name. Mit „/“ verschiebst du ihn in einen anderen Ordner (z. B. „Uni/Mathe“).', path);
      if (v === null) return;
      const to = cleanFolder(v);
      if (!to || to === path) return;
      if (inFolder(to, path)) return toast('Ein Ordner kann nicht in sich selbst liegen.');
      flushNote();
      const r = await api('note-folders/rename', { method: 'POST', body: { from: path, to } });
      state.noteFolders = r.folders; store.set('noteFolders', JSON.stringify(r.folders));
      if (inFolder(state.noteFolder, path)) { state.noteFolder = to + state.noteFolder.slice(path.length); store.set('noteFolder', state.noteFolder); }
      for (const c of [...nfClosed]) if (inFolder(c, path)) { nfClosed.delete(c); nfClosed.add(to + c.slice(path.length)); }
      saveClosed();
      await reload('notes');
      toast(`Ordner heißt jetzt „${to}“`);
      return;
    }
    if (act === 'del') {
      const n = state.notes.filter(x => inFolder(x.folder || '', path)).length;
      if (!confirm(`Ordner „${path}“ löschen?` + (n ? `\n\n${n === 1 ? 'Die Notiz darin kommt' : `Die ${n} Notizen darin kommen`} nach „Ohne Ordner“. Gelöscht wird keine Notiz.` : ''))) return;
      flushNote();
      const r = await api('note-folders/delete', { method: 'POST', body: { path } });
      state.noteFolders = r.folders; store.set('noteFolders', JSON.stringify(r.folders));
      if (inFolder(state.noteFolder, path)) { state.noteFolder = ''; store.set('noteFolder', ''); }
      await reload('notes');
      toast('Ordner gelöscht');
    }
  } catch (e) { fail(e); }
}

async function newNote(fields) {
  try {
    const n = await api('notes', { method: 'POST', body: { title: '', body: '', tags: [], folder: state.noteFolder && state.noteFolder !== '-' ? state.noteFolder : '', ...(fields && fields.title !== undefined ? fields : {}) } });
    document.body.classList.add('nl-open');
    n.tags = n.tags || [];
    state.notes.unshift(n);
    state.noteQ = '';
    if (state.page !== 'notes') { state.selNote = n.id; showPage('notes'); }
    else { $('#nt-q').value = ''; selectNote(n.id, true); }
    const t = $('#ne-title'); if (t && !n.title) t.focus();
    return n;
  } catch (e) { fail(e); return null; }
}

function visibleNotes() {
  const q = state.noteQ.trim().toLowerCase(), f = state.noteFolder;
  return state.notes.filter(n => (!f || (f === '-' ? !n.folder : inFolder(n.folder || '', f))) &&
    (!q || `${n.title} ${n.body} ${n.folder} ${(n.tags || []).join(' ')}`.toLowerCase().includes(q)))
    .sort((a, b) => (b.pinned - a.pinned) || (b.updated_at || '').localeCompare(a.updated_at || ''));
}

function renderNoteList() {
  renderFolders();
  const list = visibleNotes();
  $('#nt-list').innerHTML = list.length ? list.map(n =>
    `<button class="nl-item${n.id === state.selNote ? ' active' : ''}" data-note="${n.id}"><b>${n.pinned ? '<span class="pin">●</span>' : ''}${esc(n.title || 'Ohne Titel')}</b>` +
    `<span>${esc(notePreview(n))}</span><small>${esc(fmtDay((n.updated_at || '').slice(0, 10)))}${n.folder ? ' · ' + esc(n.folder) : ''}${(n.tags || []).map(t => ' #' + esc(t)).join('')}</small></button>`).join('')
    : `<p class="empty">${!state.notes.length ? 'Noch keine Notizen.' : state.noteQ.trim() ? 'Nichts gefunden.' : 'Dieser Ordner ist leer.'}</p>`;
  return list;
}

let editorFor = null;       // id der Notiz, für die der Editor gerade aufgebaut ist

// Notizliste am PC einklappen (bleibt gespeichert); ohne geöffnete Notiz ist sie immer sichtbar
const notesListHidden = () => store.get('notesListHidden', '0') === '1';
function applyNotesList() {
  const box = $('.notes');
  if (!box) return;
  const hide = notesListHidden() && !!noteById(state.selNote);
  box.classList.toggle('nl-hidden', hide);
  const b = $('#ne-side');
  if (b) { b.setAttribute('aria-pressed', String(hide)); b.title = hide ? 'Notizliste einblenden' : 'Notizliste ausblenden'; }
}

function renderNotes() {
  const list = renderNoteList();
  if (!noteById(state.selNote)) state.selNote = list.length && !mobile() ? list[0].id : null;
  if (editorFor !== state.selNote) buildEditor();
  applyNotesList();
  $$('#nt-list .nl-item').forEach(b => b.classList.toggle('active', +b.dataset.note === state.selNote));
}

function selectNote(id, show) {
  flushNote();
  state.selNote = id;
  store.set('selNote', String(id || ''));
  if (show) document.body.classList.add('note-open');
  renderNotes();
}

const mobile = () => matchMedia('(max-width: 760px)').matches;

const saveNoteNow = async n => {
  try {
    const r = await api(`notes/${n.id}`, { method: 'PUT', body: { title: n.title, body: n.body, tags: n.tags, folder: n.folder } });
    n.updated_at = r.updated_at;
    const st = $('#ne-status'); if (st) st.textContent = 'Gespeichert';
    if (state.page === 'notes') renderNoteList();
  } catch (e) { const st = $('#ne-status'); if (st) st.textContent = 'Nicht gespeichert'; fail(e); }
};
let pendingNote = null;
const saveNoteSoon = debounce(() => { if (pendingNote) { const n = pendingNote; pendingNote = null; saveNoteNow(n); } }, 600);
function touchNote(n) { pendingNote = n; const st = $('#ne-status'); if (st) st.textContent = '…'; saveNoteSoon(); }
function flushNote() { if (pendingNote) saveNoteSoon.flush(); }
window.addEventListener('beforeunload', flushNote);

/* ---------- Formatleiste ---------- */

const FMT = [
  ['h1', '<b>H1</b>', 'Überschrift groß'], ['h2', '<b>H2</b>', 'Überschrift'], ['|'],
  ['bold', '<b>B</b>', 'Fett'], ['italic', '<i>I</i>', 'Kursiv'], ['strike', '<s>S</s>', 'Durchgestrichen'], ['code', ICON.code, 'Als Code markieren'], ['|'],
  ['ul', ICON.ul, 'Aufzählung'], ['ol', ICON.ol, 'Nummerierte Liste'], ['todo', ICON.todo, 'Aufgabenliste mit Kästchen'], ['quote', ICON.quote, 'Zitat'], ['|'],
  ['table', ICON.table, 'Tabelle einfügen'], ['link', ICON.link, 'Link einfügen'], ['attach', ICON.clip, 'Datei oder Bild anhängen'],
];
const TBL_BTNS = [['rowup', 'Zeile oben'], ['rowdown', 'Zeile unten'], ['rowdel', 'Zeile löschen'], ['colleft', 'Spalte links'], ['colright', 'Spalte rechts'], ['coldel', 'Spalte löschen'], ['tabledel', 'Tabelle löschen']];
// Einklappen: am Handy startet die Leiste zu, am PC offen; die Wahl gilt, solange dieselbe Notiz offen ist
let fmtState = { id: null, open: true };
const fmtHTML = open => `<div class="fmt${open ? '' : ' closed'}" id="ne-fmt" role="toolbar" aria-label="Formatierung">` +
  `<button type="button" class="fmt-b fmt-tg" id="ne-fmt-tg" aria-expanded="${open}" title="Formatleiste ${open ? 'einklappen' : 'ausklappen'}" aria-label="Formatleiste ${open ? 'einklappen' : 'ausklappen'}"><span>Aa</span>${ICON.chev}</button>` +
  FMT.map(f => f[0] === '|' ? '<i class="fmt-sep"></i>' : `<button type="button" class="fmt-b" data-cmd="${f[0]}" title="${esc(f[2])}" aria-label="${esc(f[2])}">${f[1]}</button>`).join('') +
  '<div class="fmt-lst" id="ne-lst" hidden><span>Liste:</span>' +
  '<button type="button" class="fmt-t" data-cmd="l:out" title="Ausrücken (Umschalt+Tab)" aria-label="Ausrücken">← Ausrücken</button>' +
  '<button type="button" class="fmt-t" data-cmd="l:in" title="Als Unterpunkt einrücken (Tab)" aria-label="Einrücken">Einrücken →</button></div>' +
  '<div class="fmt-tbl" id="ne-tbl" hidden><span>Tabelle:</span>' + TBL_BTNS.map(b => `<button type="button" class="fmt-t${b[0] === 'tabledel' ? ' danger' : ''}" data-cmd="t:${b[0]}">${b[1]}</button>`).join('') + '</div></div>';

let noteRange = null;       // zuletzt bekannte Auswahl im Editor (bleibt erhalten, wenn ein Fenster oder Dateidialog den Fokus nimmt)
const elOf = n => n && (n.nodeType === 1 ? n : n.parentElement);
function updateFmtState(view) {
  const sel = getSelection();
  if (!sel.rangeCount || !view.contains(sel.anchorNode)) return;
  const el = elOf(sel.anchorNode), up = q => !!el.closest(q), li = el.closest('li');
  const on = {
    h1: up('h1'), h2: up('h2'), quote: up('blockquote'), code: up('code'), link: up('a'),
    bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'), strike: document.queryCommandState('strikeThrough'),
    ul: !!li && li.parentElement.tagName === 'UL' && !li.querySelector(':scope > input[type="checkbox"]'),
    ol: !!li && li.parentElement.tagName === 'OL', todo: !!li && !!li.querySelector(':scope > input[type="checkbox"]'),
  };
  $$('#ne-fmt [data-cmd]').forEach(b => b.classList.toggle('on', !!on[b.dataset.cmd]));
  const tb = $('#ne-tbl'); if (tb) tb.hidden = !el.closest('td, th');
  const lb = $('#ne-lst'); if (lb) lb.hidden = !li || !view.contains(li) || !!el.closest('td, th');
}
function saveRange() {
  const v = $('#ne-view'), sel = getSelection();
  if (v && sel.rangeCount && v.contains(sel.anchorNode)) { noteRange = sel.getRangeAt(0).cloneRange(); updateFmtState(v); }
}
document.addEventListener('selectionchange', saveRange);

// Die Auswahl im Text wieder herstellen (nach Dateidialog, Eingabefeld oder Hineinziehen)
function restoreRange(view) {
  const sel = getSelection();
  if (document.activeElement === view && sel.rangeCount && view.contains(sel.anchorNode)) return;     // Auswahl ist noch aktuell
  view.focus();
  if (sel.rangeCount && view.contains(sel.anchorNode)) return;
  if (noteRange && view.contains(noteRange.startContainer)) { sel.removeAllRanges(); sel.addRange(noteRange); return; }
  const r = document.createRange(); r.selectNodeContents(view); r.collapse(false);
  sel.removeAllRanges(); sel.addRange(r);
}

// Kästchen am Anfang eines Listenpunkts setzen; die Schreibmarke bleibt an derselben Stelle im Text
function addCheckbox(li) {
  const sel = getSelection(), cb = document.createElement('input'), zw = document.createTextNode('\u200B');
  cb.type = 'checkbox';
  let pos = -1;
  if (sel.rangeCount && li.contains(sel.anchorNode)) {
    const r = document.createRange(); r.selectNodeContents(li); r.setEnd(sel.anchorNode, sel.anchorOffset);
    pos = r.toString().length;
  }
  li.prepend(cb, zw);
  if (pos < 0) return;
  const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
  let left = pos, last = zw;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (t === zw) continue;
    last = t;
    if (left <= t.textContent.length) { const r = document.createRange(); r.setStart(t, left); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); return; }
    left -= t.textContent.length;
  }
  const r = document.createRange();
  if (last === zw) r.setStartAfter(zw); else r.setStart(last, last.textContent.length);
  r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
}
// Manche Formatbefehle setzen die Schreibmarke an den Anfang des Absatzes. Darum merken wir uns,
// wie viele Zeichen der Zeile vor ihr stehen, und stellen sie danach wieder dorthin.
const BLOCK_SEL = 'li, p, h1, h2, h3, blockquote';
const BLOCK_TAGS = /^(P|UL|OL|H\d|BLOCKQUOTE|DIV|PRE|HR|TABLE|BR)$/;
function caretLinePos(view) {
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed || !view.contains(sel.anchorNode)) return null;
  const blk = elOf(sel.anchorNode).closest(BLOCK_SEL);
  const r = document.createRange();
  if (blk && view.contains(blk)) { r.selectNodeContents(blk); r.setEnd(sel.anchorNode, sel.anchorOffset); return r.toString().length; }
  let top = sel.anchorNode;
  while (top.parentNode && top.parentNode !== view) top = top.parentNode;
  if (top.parentNode !== view) return null;
  r.selectNodeContents(top); r.setEnd(sel.anchorNode, sel.anchorOffset);
  let pos = r.toString().length;
  for (let q = top.previousSibling; q && !(q.nodeType === 1 && BLOCK_TAGS.test(q.nodeName)); q = q.previousSibling) pos += q.textContent.length;
  return pos;
}
function restoreCaretPos(view, pos) {
  const sel = getSelection();
  if (pos == null || !sel.rangeCount || !view.contains(sel.anchorNode)) return;
  const blk = elOf(sel.anchorNode).closest(BLOCK_SEL);
  if (!blk) return;
  const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
  let left = pos, last = null;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    last = t;
    if (left <= t.textContent.length) { const r = document.createRange(); r.setStart(t, left); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); return; }
    left -= t.textContent.length;
  }
  if (last) { const r = document.createRange(); r.setStart(last, last.textContent.length); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); }
}
/* Backspace am Anfang eines Checklisten-Punkts (direkt hinter dem Kästchen):
   leerer Punkt → ganz weg, Schreibmarke ans Ende des vorigen; Punkt mit Text → Text an den vorigen Punkt anhängen;
   beim ersten Punkt einer Liste wird daraus eine normale Zeile. → true, wenn erledigt */
const INVIS = /[\u200B\s\u00a0]/g;
function placeCaret(node, offset) {
  const r = document.createRange(), sel = getSelection();
  r.setStart(node, offset); r.collapse(true);
  sel.removeAllRanges(); sel.addRange(r);
}
function caretAtEnd(el) {
  // ans Ende des eigenen Textes (vor einer Unterliste und vor einem abschließenden <br>)
  let last = null;
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: t => (t.parentElement.closest('li') === el && t.textContent.replace(INVIS, '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  for (let t = w.nextNode(); t; t = w.nextNode()) last = t;
  if (last) return placeCaret(last, last.textContent.length);
  const sub = el.querySelector(':scope > ul, :scope > ol, :scope > br');
  placeCaret(el, sub ? [...el.childNodes].indexOf(sub) : el.childNodes.length);
}
function checkBackspace(view) {
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const li = elOf(sel.anchorNode) && elOf(sel.anchorNode).closest('li');
  if (!li || !view.contains(li)) return false;
  const cb = li.querySelector(':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]');
  if (!cb) return false;
  const r = document.createRange();
  r.setStartAfter(cb); r.setEnd(sel.anchorNode, sel.anchorOffset);
  if (r.toString().replace(INVIS, '')) return false;                     // Schreibmarke steht mitten im Text
  // eigener Inhalt ohne Kästchen und Unterlisten
  const subs = [...li.querySelectorAll(':scope > ul, :scope > ol')];
  const own = [...li.childNodes].filter(x => x !== cb && !subs.includes(x));
  const text = own.map(x => x.textContent).join('').replace(INVIS, '');
  const prev = li.previousElementSibling && li.previousElementSibling.tagName === 'LI' ? li.previousElementSibling : null;
  const list = li.parentElement;
  // führende unsichtbare Zeichen/Leerzeichen hinter dem Kästchen entfernen
  const trimLead = nodes => {
    while (nodes.length && nodes[0].nodeType === 3 && !nodes[0].textContent.replace(INVIS, '')) { nodes[0].remove(); nodes.shift(); }
    if (nodes.length && nodes[0].nodeType === 3) nodes[0].textContent = nodes[0].textContent.replace(/^[\u200B\s\u00a0]+/, '');
    while (nodes.length && nodes[nodes.length - 1].nodeName === 'BR') { nodes.pop().remove(); }
    return nodes;
  };
  cb.remove();
  if (prev) {
    const moved = text ? trimLead(own) : (own.forEach(x => x.remove()), []);
    caretAtEnd(prev);
    const at = getSelection().getRangeAt(0);
    const prevSub = prev.querySelector(':scope > ul, :scope > ol');
    // Text an der Schreibmarke einfügen, Unterlisten des gelöschten Punkts an den vorigen hängen
    const frag = document.createDocumentFragment();
    moved.forEach(x => frag.append(x));
    const firstMoved = frag.firstChild;
    if (firstMoved) {
      const trailBr = prev.querySelector(':scope > br:last-of-type');
      if (trailBr && !trailBr.nextSibling) trailBr.remove();
      at.insertNode(frag);
    }
    subs.forEach(x => prev.append(x));
    li.remove();
    if (firstMoved && firstMoved.nodeType === 3) placeCaret(firstMoved, 0);
    else if (firstMoved) placeCaret(firstMoved.parentNode, [...firstMoved.parentNode.childNodes].indexOf(firstMoved));
    else caretAtEnd(prev);
    return true;
  }
  // erster Punkt: wird eine normale Zeile vor der Liste
  const p = document.createElement('p');
  const moved = text ? trimLead(own) : (own.forEach(x => x.remove()), []);
  moved.forEach(x => p.append(x));
  if (!p.childNodes.length) p.append(document.createElement('br'));
  list.before(p);
  if (subs.length) li.replaceWith(...subs.flatMap(x => [...x.children]));     // Unterpunkte rücken eine Ebene hoch
  else li.remove();
  if (!list.querySelector('li')) list.remove();
  placeCaret(p.firstChild.nodeType === 3 ? p.firstChild : p, 0);
  return true;
}

function syncNote(n, view) {
  n.body = viewToMd(view);
  view.classList.toggle('is-empty', isViewEmpty(view));
  touchNote(n);
}

// Unterpunkte: Listenpunkt unter den vorigen Punkt hängen bzw. eine Ebene herausholen (alle Listenarten)
function listIndent(view, out) {
  const sel = getSelection();
  if (!sel.rangeCount || !view.contains(sel.anchorNode)) return false;
  const li = elOf(sel.anchorNode).closest('li');
  if (!li || !view.contains(li)) return false;
  // Stelle als Knoten + Abstand merken (eine Range würde beim Verschieben des Punkts mitrutschen)
  const at = [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset], list = li.parentElement;
  if (!out) {
    const prev = li.previousElementSibling;
    if (!prev) return true;                                   // erster Punkt: es gibt nichts, worunter er rutschen könnte
    let sub = prev.lastElementChild;
    if (!sub || sub.tagName !== list.tagName) { sub = document.createElement(list.tagName); prev.appendChild(sub); }
    sub.appendChild(li);
  } else {
    const parentLi = list.parentElement && list.parentElement.closest('li');
    if (!parentLi || !view.contains(parentLi)) return true;   // schon ganz außen
    const rest = [];
    for (let q = li.nextElementSibling; q; q = q.nextElementSibling) rest.push(q);
    if (rest.length) {                                        // folgende Punkte werden Unterpunkte des herausgeholten
      let sub = [...li.children].reverse().find(c => c.tagName === list.tagName);
      if (!sub) { sub = document.createElement(list.tagName); li.appendChild(sub); }
      rest.forEach(q => sub.appendChild(q));
    }
    parentLi.after(li);
    if (!list.children.length) list.remove();
  }
  sel.setBaseAndExtent(at[0], at[1], at[2], at[3]);
  return true;
}

function fmtRun(cmd, n, view) {
  if (cmd.startsWith('t:')) return tableCmd(cmd.slice(2), n, view);
  if (cmd.startsWith('l:')) { restoreRange(view); if (listIndent(view, cmd === 'l:out')) { syncNote(n, view); saveRange(); } return; }
  if (cmd === 'table') { const b = $('#ne-fmt [data-cmd="table"]'); if (document.getElementById('tbl-pick')) closeTablePicker(); else openTablePicker(b, view, n); return; }
  restoreRange(view);
  if (['h1', 'h2', 'quote', 'ul', 'ol', 'todo'].includes(cmd) && cellEl(getSelection().anchorNode)) { toast('Das geht in einer Tabellenzelle nicht.'); return; }
  const sel = getSelection(), ex = (c, v) => document.execCommand(c, false, v);
  const up = q => { const e = elOf(sel.anchorNode); return e && e.closest(q); };
  const pos = caretLinePos(view);
  switch (cmd) {
    case 'h1': case 'h2': ex('formatBlock', up(cmd) ? 'p' : cmd); restoreCaretPos(view, pos); break;
    case 'quote': if (up('blockquote')) ex('outdent'); else ex('formatBlock', 'blockquote'); restoreCaretPos(view, pos); break;
    case 'bold': ex('bold'); break;
    case 'italic': ex('italic'); break;
    case 'strike': ex('strikeThrough'); break;
    case 'ul': ex('insertUnorderedList'); restoreCaretPos(view, pos); break;
    case 'ol': ex('insertOrderedList'); restoreCaretPos(view, pos); break;
    case 'todo': {
      const li = up('li'), cb = li && li.querySelector(':scope > input[type="checkbox"]');
      if (cb) { cb.remove(); ex('insertUnorderedList'); break; }
      if (!li) { ex('insertUnorderedList'); restoreCaretPos(view, pos); }
      const l2 = up('li');
      if (l2) addCheckbox(l2);
      break;
    }
    case 'code': {
      const c = up('code');
      if (c) c.replaceWith(document.createTextNode(c.textContent));
      else if (!sel.isCollapsed) ex('insertHTML', `<code>${esc(sel.toString())}</code>&#8203;`);
      else toast('Markiere zuerst den Text, der als Code erscheinen soll.');
      break;
    }
    case 'link': {
      const saved = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null, cur = up('a');
      let url = prompt('Adresse des Links (leer lassen entfernt den Link)', cur ? cur.getAttribute('href') : 'https://');
      view.focus();
      if (saved) { sel.removeAllRanges(); sel.addRange(saved); }
      if (url === null) return;
      url = url.trim();
      if (!url || url === 'https://') { if (cur) ex('unlink'); break; }
      if (!/^(https?:|mailto:|tel:|\/)/i.test(url)) url = 'https://' + url;
      if (sel.isCollapsed && !cur) ex('insertHTML', `<a href="${esc(url)}">${esc(url)}</a>&#8203;`); else ex('createLink', url);
      break;
    }
    case 'attach': $('#ne-file').click(); return;
  }
  syncNote(n, view);
  updateFmtState(view);
}

/* ---------- Dateien und Bilder anhängen (Knopf, Einfügen, Hineinziehen) ---------- */

async function uploadFiles(files, n) {
  const got = [];
  const st = $('#ne-status');
  for (const f of files) {
    if (st) st.textContent = 'Lade hoch …';
    const fd = new FormData();
    fd.append('file', f, f.name || 'bild.png');
    fd.append('note_id', String(n.id));
    try { got.push(await api('uploads', { method: 'POST', form: fd })); }
    catch (e) { toast(`${f.name || 'Datei'}: ${e.message}`, { error: true }); }
  }
  if (!got.length) { if (st) st.textContent = ''; return; }
  const view = $('#ne-view');
  if (view && editorFor === n.id && !view.hidden) {
    restoreRange(view);
    const html = got.map(j => `<p>${j.image ? `<img src="${esc(j.url)}" alt="${esc(j.name)}">` : `<a href="${esc(j.url)}">${esc(j.name)}</a>`}</p>`).join('');
    document.execCommand('insertHTML', false, html);
    n.body = viewToMd(view);
    view.classList.toggle('is-empty', isViewEmpty(view));
  } else {
    const md = got.map(j => (j.image ? '!' : '') + `[${String(j.name).replace(/[\[\]]/g, '')}](${j.url})`).join('\n\n');
    n.body = (n.body ? n.body.replace(/\s+$/, '') + '\n\n' : '') + md;
    if (editorFor === n.id) { editorFor = null; renderNotes(); }
  }
  touchNote(n);
}

const rangeAt = (x, y) => {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const p = document.caretPositionFromPoint && document.caretPositionFromPoint(x, y);
  if (!p) return null;
  const r = document.createRange(); r.setStart(p.offsetNode, p.offset); r.collapse(true); return r;
};
const inView = e => e.target.closest && e.target.closest('#ne-view');
document.addEventListener('paste', e => {
  if (!inView(e) || !e.clipboardData || !e.clipboardData.files.length) return;
  e.preventDefault();
  const n = noteById(state.selNote);
  if (n) uploadFiles([...e.clipboardData.files], n);
});
document.addEventListener('dragover', e => {
  if (inView(e) && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); inView(e).classList.add('dropping'); }
});
document.addEventListener('dragleave', e => { const v = inView(e); if (v) v.classList.remove('dropping'); });
document.addEventListener('drop', e => {
  const v = inView(e);
  if (!v || !e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  v.classList.remove('dropping');
  const r = rangeAt(e.clientX, e.clientY);
  if (r) noteRange = r;
  const n = noteById(state.selNote);
  if (n) uploadFiles([...e.dataTransfer.files], n);
});

/* ---------- Verknüpfung mit einem Termin ---------- */

async function renderEvLink(n) {
  const box = $('#ne-link');
  if (!box || editorFor !== n.id) return;
  if (!n.event_id) {
    box.innerHTML = '<button type="button" class="pill" id="ne-evadd">Mit Termin verknüpfen</button>';
    $('#ne-evadd').addEventListener('click', () => openEvPicker(n));
    return;
  }
  box.innerHTML = `<span class="pill linked"><button type="button" id="ne-ev">${ICON.calendar}<span id="ne-evt">Termin</span></button>` +
    `<button type="button" id="ne-evoff" title="Verknüpfung lösen" aria-label="Verknüpfung lösen">${ICON.close}</button></span>`;
  let b = null;
  $('#ne-ev').addEventListener('click', () => {
    if (!b || b.deleted) return toast('Der verknüpfte Termin existiert nicht mehr.');
    state.cursor = parseIso(b.date); state.calView = 'week'; calScrolled = false;
    showPage('calendar'); reload('events');
  });
  $('#ne-evoff').addEventListener('click', () => setNoteEvent(n, null));
  try {
    [b] = await api('events/brief?ids=' + n.event_id);
    if (editorFor !== n.id || !$('#ne-evt')) return;
    $('#ne-evt').textContent = !b || b.deleted ? 'Termin wurde gelöscht' : `${b.title} · ${fmtDay(b.date, false)}${b.time ? ' ' + b.time : ''}`;
  } catch (_) { /* Name bleibt „Termin“ */ }
}

async function setNoteEvent(n, eventId) {
  try {
    const r = await api(`notes/${n.id}`, { method: 'PUT', body: { event_id: eventId } });
    n.event_id = r.event_id;
    renderEvLink(n);
  } catch (e) { fail(e); }
}

function openEvPicker(n) {
  const box = $('#ne-link');
  box.innerHTML = '<div class="evpick"><input id="ne-evq" placeholder="Termin suchen …" aria-label="Termin suchen" autocomplete="off"><div id="ne-evres"></div></div>';
  const today = todayIso();
  const upcoming = () => {
    const seen = new Set();
    return state.events.filter(e => e.date >= today && !seen.has(e.id) && seen.add(e.id)).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''))).slice(0, 12);
  };
  const show = list => {
    $('#ne-evres').innerHTML = list.length ? list.map(e => `<button type="button" data-ev="${e.id}"><b>${esc(e.title)}</b><small>${esc(fmtDay(e.date, false))}${e.time ? ' ' + esc(e.time) : ''}</small></button>`).join('')
      : '<p class="empty">Kein Termin gefunden.</p>';
  };
  show(upcoming());
  const input = $('#ne-evq');
  input.focus();
  input.addEventListener('input', debounce(async () => {
    const q = input.value.trim();
    try { show(q ? await api('events/search?q=' + encodeURIComponent(q)) : upcoming()); } catch (e) { fail(e); }
  }, 200));
  input.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); renderEvLink(n); } });
  $('#ne-evres').addEventListener('click', e => { const b = e.target.closest('[data-ev]'); if (b) setNoteEvent(n, +b.dataset.ev); });
}

function buildEditor() {
  const n = noteById(state.selNote), box = $('#nt-editor');
  editorFor = state.selNote;
  noteRange = null;
  if (!n) {
    document.body.classList.remove('note-open');
    box.innerHTML = '<div class="ne-empty"><p>Wähle links eine Notiz aus oder lege eine neue an.</p></div>';
    return;
  }
  if (fmtState.id !== n.id) fmtState = { id: n.id, open: !mobile() };
  box.innerHTML =
    '<div class="ne-bar"><button class="btn back" id="ne-back">‹ Notizen</button>' +
    `<button class="btn icon-btn" id="ne-side" title="Notizliste aus- oder einblenden" aria-label="Notizliste aus- oder einblenden" aria-pressed="${notesListHidden()}">${ICON.sidebar}</button>` +
    '<span class="status" id="ne-status"></span><div class="spacer"></div>' +
    '<button class="btn" id="ne-pin"></button><button class="btn" id="ne-src" title="Markdown-Quelltext ein/aus">Markdown</button>' +
    `<button class="btn icon-btn" id="ne-exp" title="Exportieren" aria-label="Exportieren">${ICON.download}</button><button class="btn danger" id="ne-del">Löschen</button></div>` +
    '<div class="ne-scroll"><textarea id="ne-title" rows="1" placeholder="Titel" maxlength="200" aria-label="Titel"></textarea>' +
    '<div class="ne-meta"><input id="ne-folder" list="folder-list" placeholder="Ordner" maxlength="80" aria-label="Ordner">' +
    '<input id="ne-tags" placeholder="Tags, mit Komma getrennt" maxlength="200" aria-label="Tags"><span id="ne-link"></span></div>' +
    fmtHTML(fmtState.open) +
    '<div class="md n-view" id="ne-view" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Notiz" spellcheck="false" data-ph="Schreib los … (Markdown-Kürzel wie „# “, „- “, „[ ] “ funktionieren auch)"></div>' +
    '<textarea id="ne-raw" spellcheck="false" hidden aria-label="Markdown-Quelltext"></textarea>' +
    '<input type="file" id="ne-file" multiple hidden></div>';
  $('#ne-title').value = n.title;
  $('#ne-folder').value = n.folder || '';
  $('#ne-tags').value = (n.tags || []).join(', ');
  const view = $('#ne-view'), raw = $('#ne-raw');
  renderMd(view, n.body, true);
  const pinBtn = () => { $('#ne-pin').textContent = n.pinned ? 'Angeheftet' : 'Anheften'; $('#ne-pin').classList.toggle('on', !!n.pinned); };
  pinBtn();
  renderEvLink(n);
  $('#ne-fmt').addEventListener('mousedown', e => e.preventDefault());          // die Auswahl im Text bleibt erhalten
  $('#ne-fmt').addEventListener('click', e => {
    const tg = e.target.closest('#ne-fmt-tg');
    if (tg) {
      fmtState.open = !fmtState.open;
      $('#ne-fmt').classList.toggle('closed', !fmtState.open);
      tg.setAttribute('aria-expanded', String(fmtState.open));
      tg.title = tg.ariaLabel = 'Formatleiste ' + (fmtState.open ? 'einklappen' : 'ausklappen');
      return;
    }
    const b = e.target.closest('[data-cmd]'); if (b) fmtRun(b.dataset.cmd, n, view);
  });
  $('#ne-file').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) uploadFiles(files, n); });
  $('#ne-back').addEventListener('click', () => { flushNote(); document.body.classList.remove('note-open'); document.body.classList.add('nl-open'); });
  $('#ne-side').addEventListener('click', () => {
    store.set('notesListHidden', notesListHidden() ? '0' : '1');
    applyNotesList();
  });
  const fitTitle = () => { const t = $('#ne-title'); if (!t) return; t.style.height = 'auto'; if (t.scrollHeight) t.style.height = t.scrollHeight + 'px'; };
  fitTitle(); requestAnimationFrame(fitTitle); setTimeout(fitTitle, 120);
  window.addEventListener('resize', fitTitle);
  $('#ne-title').addEventListener('input', e => { n.title = e.target.value.replace(/\n/g, ' '); fitTitle(); touchNote(n); });
  $('#ne-title').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); view.focus(); } });
  $('#ne-folder').addEventListener('change', e => { n.folder = cleanFolder(e.target.value); e.target.value = n.folder; touchNote(n); renderFolders(); });
  $('#ne-tags').addEventListener('change', e => { n.tags = e.target.value.split(',').map(x => x.trim().replace(/^#/, '')).filter(Boolean); touchNote(n); });
  ['keyup', 'mouseup', 'blur'].forEach(ev => view.addEventListener(ev, saveRange));
  view.addEventListener('input', e => {
    liveFormat(e);
    saveRange();
    n.body = viewToMd(view);
    view.classList.toggle('is-empty', isViewEmpty(view));
    touchNote(n);
  });
  view.addEventListener('keydown', e => tableKey(e, n, view));
  // Tab / Umschalt+Tab: in Listen ein- und ausrücken; sonst bleibt der Fokus im Text
  view.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (listIndent(view, e.shiftKey)) { syncNote(n, view); saveRange(); }
  });
  // Enter in einer Kästchenliste: der neue Punkt bekommt wieder ein Kästchen, Enter auf einem leeren Punkt beendet die Liste
  view.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const sel = getSelection(), li = sel.rangeCount && elOf(sel.anchorNode) && elOf(sel.anchorNode).closest('li');
    const cb = li && view.contains(li) && li.querySelector(':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]');
    if (!cb) return;
    e.preventDefault();
    if (!li.textContent.replace(/[\u200B\s]/g, '')) { cb.remove(); document.execCommand('insertUnorderedList'); }
    else {
      document.execCommand('insertParagraph');
      const nl = elOf(getSelection().anchorNode).closest('li');
      if (nl && !nl.querySelector(':scope > input[type="checkbox"]')) addCheckbox(nl);
    }
    syncNote(n, view);
  });
  view.addEventListener('keydown', e => { if (e.key === 'Backspace' && !e.isComposing && checkBackspace(view)) { e.preventDefault(); syncNote(n, view); } });
  view.addEventListener('change', e => { if (e.target.matches('input[type="checkbox"]')) { n.body = viewToMd(view); touchNote(n); } });
  // Kästchen antippen hakt nur ab: keine Tastatur am Handy, die Schreibmarke bleibt, wo sie war
  const isBox = t => t && t.matches && t.matches('li input[type="checkbox"]') && view.contains(t);
  view.addEventListener('touchstart', e => {
    if (!isBox(e.target) || e.touches.length > 1) return;
    e.preventDefault();                                       // verhindert Fokus (Tastatur) und den nachfolgenden Klick
    e.target.checked = !e.target.checked;
    e.target.dispatchEvent(new Event('change', { bubbles: true }));
  }, { passive: false });
  view.addEventListener('mousedown', e => { if (isBox(e.target)) e.preventDefault(); });   // Maus: Klick hakt ab, Schreibmarke bleibt
  // Links: ⌘/Strg + Klick öffnet; auf Touch-Geräten ohne Tastatur erscheint beim Tippen „Öffnen“
  let lastPointer = 'mouse';
  view.addEventListener('pointerdown', e => { lastPointer = e.pointerType; });
  view.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) { closeLinkPop(); window.open(a.href, '_blank', 'noopener'); }
    else if (lastPointer === 'touch' || lastPointer === 'pen') showLinkPop(a);
  });
  raw.addEventListener('input', () => { n.body = raw.value; touchNote(n); });
  $('#ne-src').addEventListener('click', () => {
    const on = raw.hidden;
    if (on) raw.value = n.body; else renderMd(view, n.body, true);
    raw.hidden = !on; view.hidden = on; $('#ne-fmt').hidden = on;
    $('#ne-src').classList.toggle('on', on);
  });
  $('#ne-exp').addEventListener('click', e => openMenu(e.currentTarget, [['md', 'Als Markdown herunterladen'], ['pdf', 'Als PDF (Drucken)']], act => exportNote(n, act)));
  $('#ne-pin').addEventListener('click', async () => {
    try { const r = await api(`notes/${n.id}`, { method: 'PUT', body: { pinned: !n.pinned } }); n.pinned = r.pinned; pinBtn(); renderNoteList(); } catch (e) { fail(e); }
  });
  $('#ne-del').addEventListener('click', async () => {
    try {
      pendingNote = null;
      await api(`notes/${n.id}`, { method: 'DELETE' });
      state.notes = state.notes.filter(x => x.id !== n.id);
      state.selNote = null;
      document.body.classList.remove('note-open');
      renderNotes();
      toast(`Notiz${n.title ? ` „${n.title}“` : ''} gelöscht`, { action: async () => { await api('trash/restore', { method: 'POST', body: { type: 'note', id: n.id } }); state.selNote = n.id; await reload('notes'); } });
    } catch (e) { fail(e); }
  });
}

/* ---------- Eine Notiz exportieren: Markdown (mit Anhängen als ZIP) oder PDF über den Druckdialog ---------- */

async function exportNote(n, how) {
  if (pendingNote === n) { pendingNote = null; await saveNoteNow(n); }
  if (how === 'pdf') return printNote(n);
  if (n.id < 0) return toast('Die Notiz ist noch nicht beim Server. Bitte warte, bis die Verbindung wieder da ist.');
  downloadUrl(`/api/notes/${n.id}/export`);
}

async function printNote(n) {
  let box = $('#print-area');
  if (!box) { box = document.createElement('div'); box.id = 'print-area'; document.body.append(box); }
  box.innerHTML = '<article class="print-note"><h1 class="print-title"></h1><div class="md print-body"></div></article>';
  box.querySelector('.print-title').textContent = n.title || 'Ohne Titel';
  renderMd(box.querySelector('.print-body'), n.body || '', false);
  box.querySelectorAll('input[type="checkbox"]').forEach(c => c.setAttribute('disabled', ''));
  // Bilder erst laden lassen, sonst fehlen sie im PDF
  await Promise.race([
    Promise.all([...box.querySelectorAll('img')].map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; }))),
    new Promise(r => setTimeout(r, 4000)),
  ]);
  const title = document.title;
  document.title = n.title || 'Notiz';                 // wird zum Dateinamen des PDFs
  document.body.classList.add('printing');
  // „printing“ wirkt nur beim Drucken; bleibt die Klasse hängen (kein afterprint), stört sie am Bildschirm nicht
  const done = () => { document.body.classList.remove('printing'); document.title = title; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}
