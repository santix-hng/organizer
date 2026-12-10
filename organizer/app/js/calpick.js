'use strict';
// Kalenderauswahl mit Farbpunkt: Das Browser-Menü (select) bleibt unsichtbar als Wertspeicher,
// sichtbar ist ein Knopf mit aufklappender Liste. Bedienbar mit Maus, Finger und Tastatur.

function calSelect(sel, value, cals = userCals()) {
  sel.innerHTML = cals.map(c => `<option value="${c.id}" data-color="${esc(c.color)}">${esc(c.name)}</option>`).join('');
  if (value != null && value !== '') sel.value = String(value);
  enhanceCalSelect(sel);
  sel._cp.update();
}

function enhanceCalSelect(sel) {
  if (sel._cp) return;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'cpick-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-label', sel.getAttribute('aria-label') || 'Kalender');
  sel.hidden = true; sel.tabIndex = -1;
  sel.after(btn);
  let list = null;
  const dot = c => `<i class="cdot" style="--c:${esc(c || '#999')}"></i>`;
  const update = () => {
    const o = sel.selectedOptions[0];
    btn.innerHTML = o ? `${dot(o.dataset.color)}<span>${esc(o.textContent)}</span>` : '<span class="muted">Kein Kalender</span>';
    btn.insertAdjacentHTML('beforeend', '<b class="caret" aria-hidden="true"></b>');
  };
  const close = (focus = true) => {
    if (!list) return;
    list.remove(); list = null;
    btn.setAttribute('aria-expanded', 'false');
    window.removeEventListener('resize', onAway, true);
    document.removeEventListener('scroll', onAway, true);
    document.removeEventListener('pointerdown', onDown, true);
    if (focus) btn.focus();
  };
  const onAway = e => { if (!list || !list.contains(e.target)) close(false); };
  const onDown = e => { if (list && !list.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close(false); };
  const choose = v => {
    const changed = sel.value !== v;
    sel.value = v; update(); close();
    if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const open = () => {
    if (list) return close();
    list = document.createElement('ul');
    list.className = 'cpick-list'; list.setAttribute('role', 'listbox');
    list.innerHTML = [...sel.options].map(o => `<li role="option" tabindex="-1" data-v="${esc(o.value)}" aria-selected="${o.selected}">` +
      `${dot(o.dataset.color)}<span>${esc(o.textContent)}</span></li>`).join('');
    (btn.closest('dialog') || document.body).appendChild(list);
    const r = btn.getBoundingClientRect(), h = Math.min(list.scrollHeight, 280);
    const below = innerHeight - r.bottom > h + 8 || r.top < h + 8;
    Object.assign(list.style, { left: r.left + 'px', minWidth: r.width + 'px', top: (below ? r.bottom + 4 : r.top - h - 4) + 'px', maxHeight: '280px' });
    btn.setAttribute('aria-expanded', 'true');
    (list.querySelector('[aria-selected="true"]') || list.firstElementChild)?.focus();
    list.addEventListener('click', e => { const li = e.target.closest('li'); if (li) choose(li.dataset.v); });
    list.addEventListener('keydown', e => {
      const items = [...list.children], i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (i >= 0) choose(items[i].dataset.v); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') close(false);
    });
    setTimeout(() => {
      window.addEventListener('resize', onAway, true);
      document.addEventListener('scroll', onAway, true);
      document.addEventListener('pointerdown', onDown, true);
    }, 0);
  };
  btn.addEventListener('click', open);
  btn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
  });
  sel.addEventListener('change', update);
  sel._cp = { update, close, btn };
}
