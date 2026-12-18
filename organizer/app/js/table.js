'use strict';
// Tabellen in Notizen: einfügen, in Zellen schreiben, Zeilen und Spalten ändern, aus Excel oder Webseiten einfügen.
// Gespeichert wird weiter als Markdown (Pipe-Tabelle); die erste Zeile ist immer die Kopfzeile.

const TBL_MAX_ROWS = 200, TBL_MAX_COLS = 30;
const cellEl = n => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return e && e.closest ? e.closest('td, th') : null; };
const cellText = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

// rows: Array von Zeilen mit Text je Zelle; die erste Zeile wird zur Kopfzeile
function tableHtml(rows) {
  const cols = Math.min(TBL_MAX_COLS, Math.max(1, ...rows.map(r => r.length)));
  const cell = (tag, t) => `<${tag}>${t ? esc(t) : '<br>'}</${tag}>`;
  const row = (r, tag) => '<tr>' + Array.from({ length: cols }, (_, i) => cell(tag, r[i])).join('') + '</tr>';
  const body = rows.slice(1, TBL_MAX_ROWS);
  return '<table><thead>' + row(rows[0] || [], 'th') + '</thead>' + (body.length ? '<tbody>' + body.map(r => row(r, 'td')).join('') + '</tbody>' : '') + '</table>';
}
const emptyGrid = (cols, rows) => Array.from({ length: rows }, () => Array(cols).fill(''));

function placeCaret(el, atEnd) {
  const r = document.createRange();
  r.selectNodeContents(el);
  if (el.childNodes.length === 1 && el.firstChild.nodeName === 'BR') { r.setStart(el, 0); r.collapse(true); }
  else r.collapse(!atEnd);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
}

// Tabelle an der Schreibmarke einfügen (mit einem Absatz dahinter, damit man darunter weiterschreiben kann)
function insertTable(view, html) {
  const sel = getSelection(), c = cellEl(sel.anchorNode);
  if (c) {                                    // nicht in eine Tabelle hinein: dahinter einfügen
    const t = c.closest('table'), r = document.createRange();
    r.setStartAfter(t); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
  }
  const before = new Set(view.querySelectorAll('table'));
  document.execCommand('insertHTML', false, html + '<p><br></p>');
  const t = [...view.querySelectorAll('table')].find(x => !before.has(x));
  tblFinish(view);
  return t;
}
function tblFinish(view) {
  // jede Tabelle am Ende der Notiz bekommt einen Absatz dahinter
  const last = view.lastElementChild;
  if (last && last.tagName === 'TABLE') view.appendChild(Object.assign(document.createElement('p'), { innerHTML: '<br>' }));
}

function tblPos(view) {
  const c = cellEl(getSelection().anchorNode);
  if (!c || !view.contains(c)) return null;
  const t = c.closest('table'), rows = [...t.rows];
  return { c, t, ri: rows.indexOf(c.parentElement), ci: c.cellIndex, tables: [...view.querySelectorAll('table')] };
}

// Änderung an einer Kopie der Tabelle durchführen und die Tabelle als Ganzes ersetzen (so bleibt Strg+Z nutzbar)
function tableOp(view, n, fn) {
  const p = tblPos(view);
  if (!p) return;
  const idx = p.tables.indexOf(p.t), copy = p.t.cloneNode(true);
  const to = fn(copy, p.ri, p.ci);
  if (to === false) return;
  if (to === 'tabledel') return tableCmd('tabledel', n, view);
  const r = document.createRange(); r.selectNode(p.t);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  document.execCommand('insertHTML', false, copy.outerHTML);
  tblFinish(view);
  const nt = view.querySelectorAll('table')[idx];
  if (to && nt && nt.rows[to[0]] && nt.rows[to[0]].cells[to[1]]) placeCaret(nt.rows[to[0]].cells[to[1]], false);
  syncNote(n, view);
  updateFmtState(view);
}

function mkCell(tag) { const c = document.createElement(tag); c.innerHTML = '<br>'; return c; }
function ensureBody(t) {
  let tb = t.tBodies[0];
  if (!tb) { tb = document.createElement('tbody'); t.appendChild(tb); }
  return tb;
}
function newRow(t) {
  const tr = document.createElement('tr');
  for (let i = 0; i < t.rows[0].cells.length; i++) tr.appendChild(mkCell('td'));
  return tr;
}

const TABLE_OPS = {
  rowdown: (t, ri, ci) => { const tb = ensureBody(t), cur = t.rows[ri], tr = newRow(t); if (ri === 0) tb.insertBefore(tr, tb.firstChild); else cur.after(tr); return [ri + 1, ci]; },
  rowup: (t, ri, ci) => { if (ri === 0) { toast('Über der Kopfzeile geht keine Zeile. Füge sie darunter ein.'); return false; } t.rows[ri].before(newRow(t)); return [ri, ci]; },
  rowdel: (t, ri, ci) => {
    if (t.rows.length === 1) return 'tabledel';
    if (ri === 0) {                            // die nächste Zeile wird Kopfzeile
      const next = t.rows[1], head = t.rows[0];
      [...next.cells].forEach(c => { const th = document.createElement('th'); th.innerHTML = c.innerHTML; c.replaceWith(th); });
      const thead = t.tHead || t.insertBefore(document.createElement('thead'), t.firstChild);
      head.remove();
      thead.appendChild(next);
      return [0, Math.min(ci, next.cells.length - 1)];
    }
    t.rows[ri].remove();
    return [Math.min(ri, t.rows.length - 1), ci];
  },
  colright: (t, ri, ci) => { [...t.rows].forEach(r => r.cells[ci].after(mkCell(r.cells[ci].tagName.toLowerCase()))); return [ri, ci + 1]; },
  colleft: (t, ri, ci) => { [...t.rows].forEach(r => r.cells[ci].before(mkCell(r.cells[ci].tagName.toLowerCase()))); return [ri, ci]; },
  coldel: (t, ri, ci) => {
    if (t.rows[0].cells.length === 1) return 'tabledel';
    [...t.rows].forEach(r => r.cells[ci] && r.cells[ci].remove());
    return [ri, Math.min(ci, t.rows[0].cells.length - 1)];
  },
};

function tableCmd(cmd, n, view) {
  restoreRange(view);
  const p = tblPos(view);
  if (!p) return;
  if (cmd === 'tabledel') {
    const r = document.createRange(); r.selectNode(p.t);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.execCommand('delete');
    syncNote(n, view);
    updateFmtState(view);
    return;
  }
  if (TABLE_OPS[cmd]) tableOp(view, n, TABLE_OPS[cmd]);
}

// Tab, Umschalt+Tab, Enter und Pfeil in Zellen
function tableKey(e, n, view) {
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  const p = tblPos(view);
  if (!p) return;
  const cells = [...p.t.querySelectorAll('th, td')], i = cells.indexOf(p.c);
  if (e.key === 'Tab') {
    e.preventDefault();
    if (!e.shiftKey && i === cells.length - 1) {                 // letzte Zelle: neue Zeile
      tableOp(view, n, (t, ri) => { ensureBody(t).appendChild(newRow(t)); return [t.rows.length - 1, 0]; });
      return;
    }
    const to = cells[e.shiftKey ? i - 1 : i + 1];
    if (to) placeCaret(to, false);
  } else if (e.key === 'Enter') {
    e.preventDefault();                                          // keine Absätze in Zellen: Enter geht eine Zeile nach unten
    if (e.shiftKey) return;
    const below = p.t.rows[p.ri + 1];
    if (below && below.cells[p.ci]) placeCaret(below.cells[p.ci], false);
    else tableOp(view, n, t => { ensureBody(t).appendChild(newRow(t)); return [t.rows.length - 1, p.ci]; });
  }
}

// Einfügen aus Excel, Numbers, Google Tabellen oder Webseiten
function pastedTable(cd) {
  const html = cd.getData('text/html');
  if (html && /<table/i.test(html) && window.DOMPurify) {
    const doc = new DOMParser().parseFromString(DOMPurify.sanitize(html), 'text/html');
    const tbl = doc.querySelectorAll('table');
    if (tbl.length === 1 && cellText(doc.body.textContent) === cellText(tbl[0].textContent)) {
      const rows = [];
      [...tbl[0].rows].slice(0, TBL_MAX_ROWS).forEach(tr => {
        const r = [];
        [...tr.cells].forEach(c => { r.push(cellText(c.textContent)); for (let k = 1; k < Math.min(c.colSpan || 1, 20); k++) r.push(''); });
        rows.push(r);
      });
      if (rows.length && rows.some(r => r.length > 1) || rows.length > 1) return rows;
    }
  }
  const text = (cd.getData('text/plain') || '').replace(/\r/g, '').replace(/\n+$/, '');
  const lines = text.split('\n');
  if (lines.length >= 2 && lines.every(l => l.includes('\t'))) return lines.slice(0, TBL_MAX_ROWS).map(l => l.split('\t').map(cellText));
  return null;
}

// Tabellen im Text zusammenhalten, wenn Markdown geladen wird
const tblSizeLabel = (c, r) => `${c} × ${r}`;
function openTablePicker(btn, view, n) {
  closeTablePicker();
  const pop = document.createElement('div');
  pop.id = 'tbl-pick'; pop.className = 'tbl-pick';
  const N = 8;
  pop.innerHTML = '<div class="tbl-grid">' + Array.from({ length: N * N }, (_, i) => `<button type="button" class="tbl-c" data-c="${i % N + 1}" data-r="${Math.floor(i / N) + 1}" aria-label="${i % N + 1} Spalten, ${Math.floor(i / N) + 1} Zeilen"></button>`).join('') + '</div><div class="tbl-lbl" id="tbl-lbl">Größe wählen</div>';
  btn.parentElement.appendChild(pop);
  pop.style.left = Math.max(0, Math.min(btn.offsetLeft, btn.parentElement.clientWidth - pop.offsetWidth)) + 'px';
  const mark = (c, r) => { pop.querySelectorAll('.tbl-c').forEach(x => x.classList.toggle('on', +x.dataset.c <= c && +x.dataset.r <= r)); pop.querySelector('#tbl-lbl').textContent = c ? tblSizeLabel(c, r) + ' (Spalten × Zeilen)' : 'Größe wählen'; };
  pop.addEventListener('mouseover', e => { const b = e.target.closest('.tbl-c'); if (b) mark(+b.dataset.c, +b.dataset.r); });
  pop.addEventListener('mousedown', e => e.preventDefault());
  pop.addEventListener('click', e => {
    const b = e.target.closest('.tbl-c');
    if (!b) return;
    const c = +b.dataset.c, r = +b.dataset.r;
    closeTablePicker();
    restoreRange(view);
    const tbl = insertTable(view, tableHtml(emptyGrid(c, r)));
    const target = tbl && tbl.rows[0] && tbl.rows[0].cells[0];
    if (target) placeCaret(target, false);
    syncNote(n, view);
    updateFmtState(view);
  });
  setTimeout(() => document.addEventListener('mousedown', outsideTablePicker, true), 0);
}
function outsideTablePicker(e) { if (!e.target.closest('#tbl-pick') && !e.target.closest('[data-cmd="table"]')) closeTablePicker(); }
function closeTablePicker() {
  const p = document.getElementById('tbl-pick');
  if (p) p.remove();
  document.removeEventListener('mousedown', outsideTablePicker, true);
}
