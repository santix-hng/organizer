'use strict';
// Markdown-Editor: Anzeige, direktes Schreiben mit Kürzeln, Rückwandlung nach Markdown

function renderMd(el, src, live) {
  let html;
  if (window.marked && window.DOMPurify) {
    html = DOMPurify.sanitize(marked.parse(src || '', { gfm: true, breaks: true }));
  } else {
    html = esc(src || '').replace(/\n/g, '<br>');
  }
  el.innerHTML = html.trim() ? html : (live ? '' : '<p class="empty">Leer</p>');
  if (live) {
    el.classList.toggle('is-empty', !html.trim());
    if (el.lastElementChild && el.lastElementChild.tagName === 'TABLE') el.insertAdjacentHTML('beforeend', '<p><br></p>');   // Platz zum Weiterschreiben unter der Tabelle
  }
  tightenLists(el);
  $$('input[type="checkbox"]', el).forEach((cb, i) => { cb.disabled = false; cb.dataset.i = i; });
}

// „Lockere“ Listen (Leerzeilen zwischen den Punkten) wie normale zeigen: der erste Absatz eines Punkts wird aufgelöst,
// damit das Kästchen direkt im Listenpunkt steht – sonst stimmen Darstellung, Enter und Rückumwandlung nicht
function tightenLists(el) {
  $$('li', el).forEach(li => {
    let first = li.firstChild;
    while (first && first.nodeType === 3 && !first.textContent.trim()) first = first.nextSibling;
    if (!first || first.nodeName !== 'P') return;
    while (li.firstChild !== first) li.firstChild.remove();
    first.replaceWith(...first.childNodes);
  });
  // Zeilenumbruch zwischen Kästchen und Text („<input> \nMilch“) → ein Leerzeichen
  $$('li > input[type="checkbox"]', el).forEach(cb => {
    const t = cb.nextSibling;
    if (t && t.nodeType === 3) t.textContent = t.textContent.replace(/^\s+/, ' ');
  });
}

// Schaltet die n-te Checkbox ("- [ ]" / "- [x]") im Markdown-Text um (Code-Blöcke werden übersprungen)
function toggleTask(src, idx) {
  const lines = src.split('\n');
  let n = 0, fence = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = l.match(/^\s*(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
    if (fence) continue;
    const m = l.match(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\](?:\s|$))/);
    if (m) {
      if (n === idx) {
        lines[i] = m[1] + (m[2] === ' ' ? 'x' : ' ') + l.slice(m[1].length + 1);
        return lines.join('\n');
      }
      n++;
    }
  }
  return src;
}


try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (_) { /* ignore */ }

const td = (() => {
  if (!window.TurndownService) return null;
  const t = new TurndownService({
    headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', strongDelimiter: '**', hr: '---',
  });
  if (window.turndownPluginGfm) t.use(turndownPluginGfm.gfm);
  // marked arbeitet mit breaks:true – ein Zeilenumbruch bleibt ein einfacher Umbruch
  t.addRule('br', { filter: 'br', replacement: () => '\n' });
  // Link, dessen Text die Adresse selbst ist: als bloße Adresse speichern (Markdown verlinkt sie beim Anzeigen wieder)
  t.addRule('autolink', {
    filter: n => n.nodeName === 'A' && /^(https?:\/\/|www\.)\S+$/i.test(n.textContent) &&
      [n.textContent, urlHref(n.textContent), 'http://' + n.textContent].includes(n.getAttribute('href') || ''),
    replacement: c => c,
  });
  // in Tabellenzellen gibt es keine Zeilenumbrüche (das Platzhalter-<br> leerer Zellen fällt weg)
  t.addRule('cellbr', { filter: n => n.nodeName === 'BR' && n.parentNode && /^(TD|TH)$/.test(n.parentNode.nodeName), replacement: (c, n) => (n.nextSibling ? ' ' : '') });
  // Kästchen auch erkennen, wenn es in einem Absatz des Listenpunkts steht (lockere Liste)
  t.addRule('taskbox', {
    filter: n => n.nodeName === 'INPUT' && n.type === 'checkbox' && !!n.closest('li'),
    replacement: (c, n) => (n.checked || n.hasAttribute('checked') ? '[x] ' : '[ ] '),
  });
  // Listenpunkte mit einem Leerzeichen („- Text“) statt der Standard-Einrückung;
  // Umbrüche am Ende (z. B. ein <br> nach dem Text) fallen weg, sonst entstehen Leerzeilen und die Liste wird „locker“
  t.addRule('li1', {
    filter: 'li',
    replacement(content, node, options) {
      content = content.replace(/^\n+/, '').replace(/\s+$/, '').split('\n').map((l, i) => (i && l.trim() ? '  ' + l : l.trimEnd())).join('\n');
      let prefix = options.bulletListMarker + ' ';
      const parent = node.parentNode;
      if (parent.nodeName === 'OL') {
        const start = parent.getAttribute('start');
        const i = Array.prototype.indexOf.call(parent.children, node);
        prefix = (start ? Number(start) + i : i + 1) + '. ';
      }
      return prefix + content + (node.nextElementSibling ? '\n' : '');
    },
  });
  return t;
})();

function viewToMd(view) {
  if (!td) return view.innerText;
  const clone = view.cloneNode(true);
  $$('input[type="checkbox"]', clone).forEach((c, i) => {
    const live = $$('input[type="checkbox"]', view)[i];
    if (live && live.checked) c.setAttribute('checked', ''); else c.removeAttribute('checked');
  });
  $$('.empty', clone).forEach(x => x.remove());
  // senkrechte Striche in Tabellenzellen: Platzhalter, damit sie als „\|“ geschrieben werden (Turndown maskiert sonst den Rückstrich doppelt)
  $$('td, th', clone).forEach(c => { const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let x; while ((x = w.nextNode())) x.textContent = x.textContent.replace(/\|/g, '\uE000'); });
  return td.turndown(clone).replace(/\uE000/g, '\\|').replace(/[​﻿]/g, '').replace(/ /g, ' ').replace(/^(\s*(?:[-*+]|\d+\.) \[[ xX]\]) {2,}/gm, '$1 ').replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

const isViewEmpty = v => !v.textContent.replace(/[​ \s]/g, '') && !v.querySelector('img, input, hr, table');


// Markdown-Kürzel beim Tippen: „# “, „- “, „1. “, „> “, „[ ] “ am Zeilenanfang; **fett**, *kursiv*, `code`, ~~durchgestrichen~~
const BLOCK_RULES = [
  [/^(#{1,6}) $/, m => () => document.execCommand('formatBlock', false, 'h' + m[1].length)],
  [/^[-*+] $/, () => () => document.execCommand('insertUnorderedList')],
  [/^1[.)] $/, () => () => document.execCommand('insertOrderedList')],
  [/^> $/, () => () => document.execCommand('formatBlock', false, 'blockquote')],
  [/^(?:[-*+] )?\[( |x|X)?\] $/, m => () => {
    document.execCommand('insertUnorderedList');
    document.execCommand('insertHTML', false, `<input type="checkbox"${/x/i.test(m[1] || '') ? ' checked' : ''}>&#8203;`);
  }],
];
const INLINE_RULES = [
  [/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, 'strong', '**'],
  [/(?:^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'em', '*'],
  [/(?:^|[^_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, 'em', '_'],
  [/`([^`]+)`$/, 'code', '`'],
  [/~~([^~\s](?:[^~]*[^~\s])?)~~$/, 'del', '~~'],
];

// Links erkennen: Adressen mit http(s):// oder www. (Satzzeichen am Ende gehören nicht dazu)
const urlHref = u => /^www\./i.test(u) ? 'https://' + u : u;
const URL_END_RX = /(?:^|[\s(\[„"«])((?:https?:\/\/|www\.)[^\s<>"]*[^\s<>".,;:!?)\]'’»])$/;
// im Text-Knoten `node` die Adresse, die bei `end` endet, zum Link machen
function linkifyAt(node, end) {
  if (!node || node.nodeType !== 3 || node.parentElement.closest('a, pre, code')) return false;
  const text = node.textContent.slice(0, end).replace(/[.,;:!?)\]'’»"]+$/, ''), m = text.match(URL_END_RX);
  if (!m || m[1].length < 8) return false;
  end = text.length;
  const r = document.createRange();
  r.setStart(node, end - m[1].length); r.setEnd(node, end);
  const a = document.createElement('a');
  a.setAttribute('href', urlHref(m[1]));
  r.surroundContents(a);
  a._end = end;
  return a;
}

function liveFormat(e) {
  if (e.inputType === 'insertParagraph') {         // Enter: Adresse am Ende des vorigen Absatzes verlinken
    const sel = getSelection(), cur = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    const blk = cur && cur.closest('p, li, div, h1, h2, h3, blockquote'), prev = blk && blk.previousElementSibling;
    if (prev && prev.closest('.n-view')) {
      const w = document.createTreeWalker(prev, NodeFilter.SHOW_TEXT); let last = null, x;
      while ((x = w.nextNode())) if (x.textContent.trim()) last = x;
      if (last) linkifyAt(last, last.textContent.replace(/\s+$/, '').length);
    }
    return;
  }
  if (e.inputType !== 'insertText' || !e.data) return;
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return;
  const node = sel.anchorNode;
  if (!node || node.nodeType !== 3 || node.parentElement.closest('pre, code')) return;
  const before = node.textContent.slice(0, sel.anchorOffset).replace(/ /g, ' ');
  if ((e.data === ' ' || e.data === ' ') && /(?:https?:\/\/|www\.)\S+\s$/.test(before)) {
    const off = sel.anchorOffset, a = linkifyAt(node, off - 1);
    if (a && a.nextSibling) { const r = document.createRange(); r.setStart(a.nextSibling, Math.min(off - a._end, a.nextSibling.length)); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); return; }
  }
  if (e.data === ' ' || e.data === ' ') {
    // Blockkürzel: nur, wenn der Text der erste im Absatz ist und das Kürzel direkt davor steht
    const view = node.parentElement.closest('.n-view');
    if (!view || node.previousSibling || node.parentElement.closest('td, th')) return;
    for (const [re, make] of BLOCK_RULES) {
      const m = before.match(re);
      if (!m || sel.anchorOffset !== node.textContent.length) continue;
      sel.setBaseAndExtent(node, 0, node, sel.anchorOffset);
      document.execCommand('delete');
      make(m)();
      return;
    }
    return;
  }
  if (!'*_`~'.includes(e.data)) return;
  for (const [re, tag, delim] of INLINE_RULES) {
    const m = before.match(re);
    if (!m) continue;
    const end = sel.anchorOffset;
    const start = end - (delim.length * 2 + m[1].length);
    if (start < 0) continue;
    const el = document.createElement(tag);
    el.textContent = m[1];
    const tail = document.createTextNode('\u200B' + node.textContent.slice(end));
    node.textContent = node.textContent.slice(0, start);
    node.after(el, tail);
    const r = document.createRange();
    r.setStart(tail, 1); r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
    return;
  }
}

// Text einfügen: Markdown wird sofort als formatierter Text eingefügt
document.addEventListener('paste', e => {
  const view = e.target.closest && e.target.closest('.n-view');
  if (!view || !e.clipboardData) return;
  if (e.clipboardData.files.length) return;          // Dateien: eigener Handler weiter unten
  e.preventDefault();
  const inCell = typeof cellEl === 'function' && cellEl(getSelection().anchorNode);
  if (inCell) {                                       // in einer Zelle nur Text, ohne Zeilenumbrüche
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*[\r\n\t]+\s*/g, ' ').trim());
    return;
  }
  const grid = typeof pastedTable === 'function' && pastedTable(e.clipboardData);
  if (grid) {                                         // kopierte Tabelle (Excel, Web, …) wird zur Tabelle
    const t = insertTable(view, tableHtml(grid));
    view.dispatchEvent(new Event('input', { bubbles: true }));
    if (t && t.rows[0]) placeCaret(t.rows[0].cells[0], false);
    return;
  }
  const text = e.clipboardData.getData('text/plain');
  if (!text) return;
  if (/^\s*(?:https?:\/\/|www\.)\S+\s*$/.test(text)) {      // nur eine Adresse: als Link einfügen
    const u = text.trim();
    document.execCommand('insertHTML', false, `<a href="${esc(urlHref(u))}">${esc(u)}</a>\u00a0`);
    return;
  }
  if (window.marked && window.DOMPurify && (/[\n#*_`>\[-]/.test(text) || /https?:\/\/|www\./.test(text))) {
    let html = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: true })).trim();
    const single = html.match(/^<p>([\s\S]*)<\/p>$/);
    if (single && !/<p>/.test(single[1])) html = single[1];
    document.execCommand('insertHTML', false, html);
  } else document.execCommand('insertText', false, text);
});

// Kleine Schaltfläche „Öffnen“ an einem Link (für Touch-Geräte ohne ⌘/Strg)
function showLinkPop(a) {
  closeLinkPop();
  const b = document.createElement('a');
  b.id = 'link-pop'; b.className = 'link-pop'; b.href = a.href; b.target = '_blank'; b.rel = 'noopener';
  b.textContent = 'Öffnen ↗';
  document.body.appendChild(b);
  const r = a.getBoundingClientRect(), w = b.offsetWidth;
  b.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  b.style.top = (r.bottom + 6 + 34 > innerHeight ? r.top - 40 : r.bottom + 6) + 'px';
  b.addEventListener('click', () => setTimeout(closeLinkPop, 0));
  setTimeout(() => {
    document.addEventListener('pointerdown', onLinkPopAway, true);
    document.addEventListener('scroll', closeLinkPop, true);
    document.addEventListener('input', closeLinkPop, true);
  }, 0);
}
function onLinkPopAway(e) { if (e.target.id !== 'link-pop') closeLinkPop(); }
function closeLinkPop() {
  const p = document.getElementById('link-pop');
  if (p) p.remove();
  document.removeEventListener('pointerdown', onLinkPopAway, true);
  document.removeEventListener('scroll', closeLinkPop, true);
  document.removeEventListener('input', closeLinkPop, true);
}

// Links in einfachen Textfeldern (Beschreibung von Terminen und Aufgaben): darunter anklickbar anzeigen
function descLinks(text) {
  const seen = new Set(), out = [];
  for (const m of String(text || '').matchAll(/(?:https?:\/\/|www\.)[^\s<>"]*[^\s<>".,;:!?)\]'’»]/g)) {
    const u = m[0];
    if (u.length < 8 || seen.has(u)) continue;
    seen.add(u);
    const label = u.replace(/^https?:\/\//, '').replace(/^www\./, '');
    out.push(`<a href="${esc(urlHref(u))}" target="_blank" rel="noopener" title="${esc(u)}">${esc(label.length > 48 ? label.slice(0, 46) + '…' : label)}</a>`);
    if (out.length >= 8) break;
  }
  return out.length ? '<span class="dl-ico" aria-hidden="true">🔗</span>' + out.join('') : '';
}
function bindDescLinks(area, box) {
  const upd = () => { const h = descLinks(area.value); box.innerHTML = h; box.hidden = !h; };
  area.addEventListener('input', upd);
  return upd;
}
