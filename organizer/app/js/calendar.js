'use strict';
// Seite „Kalender“: eine Ansicht zur Zeit – Woche (Zeitraster) oder Monat

const HOUR_H = 46;       // Pixel pro Stunde im Wochenraster

function mountCalendar() {
  $('#page').innerHTML =
    '<header class="ph"><h1 id="cal-title"></h1><div class="spacer"></div>' +
    '<div class="seg" id="cal-view"><button data-v="week">Woche</button><button data-v="month">Monat</button><button data-v="year">Jahr</button></div>' +
    '<div class="nav-btns"><button class="btn" id="cal-prev" aria-label="Zurück">‹</button><button class="btn" id="cal-today">Heute</button><button class="btn" id="cal-next" aria-label="Weiter">›</button></div>' +
    `<button class="btn icon-btn" id="cal-ics" title=".ics-Datei öffnen (Kalendereinladung)" aria-label=".ics-Datei öffnen">${ICON.upload}</button>` +
    '<input type="file" id="cal-ics-file" accept=".ics,.ical,text/calendar" multiple hidden>' +
    '<button class="btn primary" id="cal-new">+ Termin</button></header>' +
    '<div class="pb cal-body" id="cal-body"></div>';
  $('#cal-view').addEventListener('click', e => {
    const b = e.target.closest('[data-v]');
    if (b) calSetView(b.dataset.v);
  });
  $('#cal-ics').addEventListener('click', () => $('#cal-ics-file').click());
  $('#cal-ics-file').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) importIcsFiles(f); });
  $('#cal-prev').addEventListener('click', () => calStep(-1));
  $('#cal-next').addEventListener('click', () => calStep(1));
  $('#cal-today').addEventListener('click', calToday);
  $('#cal-new').addEventListener('click', () => openEvent({ date: iso(state.calView === 'week' && mondayOf(state.cursor) <= new Date() && new Date() <= addDays(mondayOf(state.cursor), 6) ? new Date() : state.cursor) }));
  const body = $('#cal-body');
  body.addEventListener('click', onCalClick);
  body.addEventListener('pointerdown', onEvPointerDown);
  body.addEventListener('pointerdown', onSlotPointerDown);
  body.addEventListener('wheel', onCalWheel, { passive: false });
  calScrolled = false;
}

// Blättern: eine Woche, einen Monat oder ein Jahr weiter (n = 1) oder zurück (n = -1)
function calStep(n) {
  const c = state.cursor;
  state.cursor = state.calView === 'week' ? addDays(c, 7 * n)
    : state.calView === 'year' ? new Date(c.getFullYear() + n, 0, 1)
    : new Date(c.getFullYear(), c.getMonth() + n, 1);
  reload('events');
}
function calToday() { state.cursor = new Date(); calScrolled = false; reload('events'); }
function calSetView(v) {
  if (!['week', 'month', 'year'].includes(v)) return;
  state.calView = v;
  store.set('calView', v);
  calScrolled = false;
  reload('events');
}

// Umschalt + Mausrad blättert; das einfache Mausrad scrollt weiter (z. B. durch die Stunden der Woche)
let wheelAcc = 0, wheelLock = 0;
function onCalWheel(e) {
  if (!e.shiftKey || e.ctrlKey || e.metaKey || mobile()) return;
  const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;    // macOS liefert bei Umschalt deltaX
  if (!d) return;
  e.preventDefault();
  const now = Date.now();
  if (now < wheelLock) return;
  wheelAcc += e.deltaMode === 1 ? d * 30 : d;
  if (Math.abs(wheelAcc) < 40) return;
  calStep(wheelAcc > 0 ? 1 : -1);
  wheelAcc = 0; wheelLock = now + 350;
}

let calScrolled = false;

function renderCalendar() {
  $$('#cal-view button').forEach(b => b.classList.toggle('active', b.dataset.v === state.calView));
  if (state.calView === 'week') renderWeek(); else if (state.calView === 'year') renderYear(); else renderMonth();
}

function chip(e, day) {
  const cont = day !== e.date;
  return `<div class="chip${e.holiday ? ' holiday' : ''}"${e.holiday ? '' : ` data-event="${e.id}" data-occ="${e.date}"`} style="--c:${esc(colorOf(e))}" title="${esc(e.title + (e.location ? ' · ' + e.location : ''))}">` +
    `${e.time && !cont ? `<span class="t">${esc(e.time)}</span>` : ''}${esc(e.title)}</div>`;
}
function taskChip(t) {
  return `<div class="chip task-chip${t.done ? ' done' : ''}${t.virtual ? ' virtual' : ''}" data-task="${t.id}"${t.virtual || !MOUSE_DRAG ? '' : ' draggable="true"'} style="--c:${esc(colorOf(t))}" title="${esc(t.title)}">` +
    `<span class="${t.virtual ? 'check ghost' : 'check'}">${t.virtual ? ICON.repeat : ''}</span>${esc(t.title)}</div>`;
}

function renderMonth() {
  const c = state.cursor, today = todayIso();
  $('#cal-title').textContent = `${MONTHS[c.getMonth()]} ${c.getFullYear()}`;
  const first = new Date(c.getFullYear(), c.getMonth(), 1), start = mondayOf(first);
  const weeks = Math.ceil((wdIdx(first) + new Date(c.getFullYear(), c.getMonth() + 1, 0).getDate()) / 7);
  let h = '<div class="month"><div class="m-head">' + WD.map(w => `<div>${w}</div>`).join('') + '</div><div class="m-grid" style="--rows:' + weeks + '">';
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i), k = iso(d), x = dayOf(k);
    const items = x.events.map(e => chip(e, k)).concat(x.tasks.map(taskChip));
    const max = weeks > 5 ? 3 : 4;
    h += `<div class="m-day${d.getMonth() !== c.getMonth() ? ' out' : ''}${k === today ? ' today' : ''}" data-date="${k}" data-drop="${k}">` +
      `<button class="m-num" data-goto="${k}" title="Woche öffnen">${d.getDate()}</button>` +
      items.slice(0, items.length > max ? max - 1 : max).join('') +
      (items.length > max ? `<button class="more" data-goto="${k}">+${items.length - max + 1} weitere</button>` : '') + '</div>';
  }
  $('#cal-body').innerHTML = h + '</div></div>';
}

// Jahresansicht: zwölf kleine Monate; Tage mit Terminen oder Aufgaben tragen einen Punkt
function renderYear() {
  const y = state.cursor.getFullYear(), today = todayIso();
  $('#cal-title').textContent = String(y);
  let h = '<div class="year">';
  for (let m = 0; m < 12; m++) {
    const first = new Date(y, m, 1), n = new Date(y, m + 1, 0).getDate(), lead = wdIdx(first);
    h += `<section class="ym"><button class="ym-title" data-month="${iso(first)}">${MONTHS[m]}</button><div class="ym-grid">` +
      WD.map(w => `<i class="ym-wd">${w.slice(0, 2)}</i>`).join('') + '<span></span>'.repeat(lead);
    for (let d = 1; d <= n; d++) {
      const k = iso(new Date(y, m, d)), x = dayOf(k);
      const hol = x.events.some(e => e.holiday);
      const cals = yearCals(x.events), names = cals.map(c => c.name).join(', ');
      h += `<button class="ym-day${k === today ? ' today' : ''}${cals.length ? ' busy' : ''}${hol ? ' hol' : ''}" data-goto="${k}" title="${esc(fmtDay(k) + (names ? ' – ' + names : ''))}">` +
        `<span class="ym-n">${d}</span>${yearBars(cals)}</button>`;
    }
    h += '</div></section>';
  }
  $('#cal-body').innerHTML = h + '</div>';
}

// Jahresansicht: Kalender mit Terminen an einem Tag (ohne Feiertage), in der Reihenfolge der Seitenleiste
function yearCals(events) {
  const ids = new Set(events.filter(e => !e.holiday).map(e => e.calendar_id));
  return state.cals.filter(c => ids.has(c.id));
}
// Ein Balken gleicher Länge, geteilt in eine Farbe je Kalender; ab 4 Kalendern zwei Balken (gleichmäßig verteilt)
function yearBars(cals) {
  if (!cals.length) return '';
  const rows = cals.length >= 4 ? [cals.slice(0, Math.ceil(cals.length / 2)), cals.slice(Math.ceil(cals.length / 2))] : [cals];
  return '<span class="ym-bars">' + rows.map(r => '<span class="ym-bar">' + r.map(c => `<i style="--c:${esc(c.color)}"></i>`).join('') + '</span>').join('') + '</span>';
}

// Zeittermine eines Tages nebeneinander anordnen, wenn sie sich überschneiden
function layoutDay(evs) {
  const items = evs.map(e => {
    const s = minutesOf(e.time), en = e.end_time && e.end_time > e.time ? minutesOf(e.end_time) : s + 60;
    return { e, s, en: Math.max(en, s + 20) };
  }).sort((a, b) => a.s - b.s || b.en - a.en);
  let cluster = [], end = -1;
  const flush = () => {
    const cols = [];
    for (const it of cluster) {
      let i = cols.findIndex(x => x <= it.s);
      if (i < 0) { i = cols.length; cols.push(0); }
      cols[i] = it.en; it.col = i;
    }
    cluster.forEach(it => { it.n = cols.length; });
  };
  for (const it of items) {
    if (cluster.length && it.s >= end) { flush(); cluster = []; end = -1; }
    cluster.push(it); end = Math.max(end, it.en);
  }
  if (cluster.length) flush();
  return items;
}

const WK_ALL_MAX = 5;
function renderWeek() {
  const mon = mondayOf(state.cursor), sun = addDays(mon, 6), today = todayIso();
  $('#cal-title').textContent = `KW ${isoWeek(addDays(mon, 3))} · ${mon.getDate()}.${mon.getMonth() + 1}. – ${sun.getDate()}.${sun.getMonth() + 1}.${sun.getFullYear()}`;
  let head = '<div class="wk-corner"></div>', allday = '<div class="wk-corner small">ganztägig</div>', cols = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(mon, i), k = iso(d), x = dayOf(k);
    const timed = x.events.filter(e => e.time && e.date === k && e.end_date === k);
    const rest = x.events.filter(e => !timed.includes(e));
    head += `<div class="wk-head${k === today ? ' today' : ''}"><span>${WD[i]}</span><b>${d.getDate()}</b></div>`;
    // obere Zeile: ganztägige Termine zuerst, dann Aufgaben; höchstens WK_ALL_MAX, außer die Zeile ist aufgeklappt
    const items = [...rest.map(e => chip(e, k)), ...x.tasks.map(taskChip)], over = items.length - WK_ALL_MAX;
    const shown = over > 0 && !state.wkAllOpen ? items.slice(0, WK_ALL_MAX) : items;
    const more = over > 0 ? `<button type="button" class="wk-more">${state.wkAllOpen ? 'Weniger' : `+${over} weitere`}</button>` : '';
    allday += `<div class="wk-all" data-date="${k}" data-drop="${k}">${shown.join('')}${more}</div>`;
    cols += `<div class="wk-col${k === today ? ' today' : ''}" data-date="${k}" data-drop="${k}">` +
      layoutDay(timed).map(({ e, s, en, col, n }) =>
        `<div class="wk-ev" data-event="${e.id}" data-occ="${e.date}" style="--c:${esc(colorOf(e))};top:${s / 60 * HOUR_H}px;height:${Math.max((en - s) / 60 * HOUR_H - 2, 18)}px;left:calc(${col / n * 100}% + 2px);width:calc(${100 / n}% - 4px)">` +
        `<span class="t">${esc(e.time)}${e.end_time ? '–' + esc(e.end_time) : ''}</span>${e.recurring ? ICON.repeat : ''}${esc(e.title)}${e.location ? `<span class="loc">${esc(e.location)}</span>` : ''}<i class="grip"></i></div>`).join('') +
      (k === today ? `<div class="now-line" style="top:${(new Date().getHours() * 60 + new Date().getMinutes()) / 60 * HOUR_H}px"></div>` : '') + '</div>';
  }
  let hours = '';
  for (let hh = 0; hh < 24; hh++) hours += `<div class="wk-hour" style="height:${HOUR_H}px"><span>${hh ? pad(hh) + ':00' : ''}</span></div>`;
  const body = $('#cal-body'), old = $('.wk-scroll', body), keep = old ? old.scrollTop : null;
  body.innerHTML = `<div class="week"><div class="wk-heads"><div class="wk-top">${head}</div><div class="wk-top wk-allrow">${allday}</div></div>` +
    `<div class="wk-scroll"><div class="wk-grid" style="height:${24 * HOUR_H}px"><div class="wk-hours">${hours}</div>${cols}</div></div></div>`;
  const sc = $('.wk-scroll', body), heads = $('.wk-heads', body);
  sc.addEventListener('scroll', () => { heads.scrollLeft = sc.scrollLeft; }, { passive: true });
  if (mobile()) {                                   // am Handy ist die Woche breiter als der Bildschirm: heutigen Tag nach vorn holen
    const idx = dayDiff(iso(mon), today), cw = sc.querySelector('.wk-col').getBoundingClientRect().width;
    sc.scrollLeft = idx >= 0 && idx <= 6 && (!calScrolled || state.calKeepX == null) ? Math.max(0, idx * cw - cw * 0.2) : (state.calKeepX || 0);
    heads.scrollLeft = sc.scrollLeft;
    sc.addEventListener('scroll', debounce(() => { state.calKeepX = sc.scrollLeft; }, 150), { passive: true });
  }
  if (calScrolled && keep != null) sc.scrollTop = keep;
  else { sc.scrollTop = Math.max(0, (Math.min(new Date().getHours(), 9) - 1.5) * HOUR_H) || 7 * HOUR_H; calScrolled = true; }
}

function onCalClick(e) {
  if (e.target.closest('.wk-more')) {               // obere Zeile der Woche auf- oder zuklappen (für alle Tage)
    state.wkAllOpen = !state.wkAllOpen;
    renderCalendar();
    return;
  }
  if (e.target.closest('[data-event], [data-task]')) return;
  const mo = e.target.closest('[data-month]');
  if (mo) {
    state.cursor = parseIso(mo.dataset.month);
    state.calView = 'month'; store.set('calView', 'month'); calScrolled = false;
    reload('events');
    return;
  }
  const go = e.target.closest('[data-goto]');
  if (go) {
    state.cursor = parseIso(go.dataset.goto);
    state.calView = 'week'; store.set('calView', 'week'); calScrolled = false;
    reload('events');
    return;
  }
  if (justDragged) return;
  const col = e.target.closest('.wk-col');
  if (col) {
    const m = Math.floor((e.clientY - col.getBoundingClientRect().top) / HOUR_H * 2) * 30;
    openEvent({ date: col.dataset.date, time: hhmm(Math.max(0, Math.min(m, 23 * 60))), end_time: hhmm(Math.min(m + 60, 24 * 60 - 5)) });
    return;
  }
  const cell = e.target.closest('[data-date]');
  if (cell) openEvent({ date: cell.dataset.date });
}

/* Einzeltermine im Wochenraster ziehen (verschieben) oder am unteren Rand in der Länge ändern */
let justDragged = false;
function onEvPointerDown(e) {
  const el = e.target.closest('.wk-ev');
  if (!el || e.button !== 0) return;
  const ev = state.events.find(x => x.id === +el.dataset.event && x.date === el.dataset.occ);
  if (!ev) return;
  const resize = !!e.target.closest('.grip');
  const cols = $$('.wk-col'), startY = e.clientY, startX = e.clientX;
  const s0 = minutesOf(ev.time), e0 = ev.end_time && ev.end_time > ev.time ? minutesOf(ev.end_time) : s0 + 60;
  let moved = false, s = s0, en = e0, date = ev.date;
  const touch = e.pointerType === 'touch';
  let armed = !touch, timer = null;
  const stopScroll = t => t.preventDefault();
  const cleanup = () => {
    clearTimeout(timer);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onCancel);
    document.removeEventListener('touchmove', stopScroll);
    el.classList.remove('lifted');
  };
  const onCancel = () => cleanup();
  if (touch) {
    timer = setTimeout(() => {
      armed = true; el.classList.add('lifted');
      if (navigator.vibrate) navigator.vibrate(12);
      document.addEventListener('touchmove', stopScroll, { passive: false });
    }, 380);
  }
  const onMove = m => {
    if (!armed) { if (Math.abs(m.clientY - startY) + Math.abs(m.clientX - startX) > 8) cleanup(); return; }
    if (!moved && Math.abs(m.clientY - startY) + Math.abs(m.clientX - startX) < 5) return;
    moved = true;
    el.classList.add('dragging');
    const dm = Math.round((m.clientY - startY) / HOUR_H * 60 / 15) * 15;
    if (resize) en = Math.max(s0 + 15, Math.min(e0 + dm, 24 * 60 - 5));
    else {
      s = Math.max(0, Math.min(s0 + dm, 24 * 60 - (e0 - s0) - 5)); en = s + (e0 - s0);
      const col = cols.find(c => { const r = c.getBoundingClientRect(); return m.clientX >= r.left && m.clientX < r.right; });
      if (col && col !== el.parentElement) { col.appendChild(el); date = col.dataset.date; }
    }
    el.style.top = s / 60 * HOUR_H + 'px';
    el.style.height = Math.max((en - s) / 60 * HOUR_H - 2, 18) + 'px';
    el.style.left = '2px'; el.style.width = 'calc(100% - 4px)';
    $('.t', el).textContent = `${hhmm(s)}–${hhmm(en)}`;
  };
  const onUp = async () => {
    cleanup();
    if (!moved) return;
    justDragged = true; setTimeout(() => { justDragged = false; }, 50);
    const moved2 = { ...eventBody(ev), date, end_date: date, time: hhmm(s), end_time: hhmm(en) };
    try {
      if (!ev.recurring) await api(`events/${ev.id}`, { method: 'PUT', body: moved2 });
      else {
        const scope = await askScope(`„${ev.title}“ wiederholt sich. Welche Termine sollen verschoben werden?`, { title: 'Serientermin verschieben' });
        if (scope === 'one') {
          await api(`events/${ev.id}/detach`, { method: 'POST', body: { occ_date: ev.date, event: { ...moved2, repeat: null } } });
        } else if (scope === 'following') {
          await api(`events/${ev.id}/split`, { method: 'POST', body: { occ_date: ev.date, event: { ...moved2, repeat: shiftRule(ev.repeat, dayDiff(ev.date, date)) } } });
        } else if (scope === 'all') {
          // die Verschiebung auf den Serienbeginn übertragen; gewählte Wochentage wandern mit
          const delta = dayDiff(ev.date, date), shiftIso = d => iso(addDays(parseIso(d), delta));
          await api(`events/${ev.id}`, { method: 'PUT', body: { ...moved2, date: shiftIso(ev.base_date), end_date: shiftIso(ev.base_end_date), repeat: shiftRule(ev.repeat, delta) } });
        }
      }
    } catch (err) { fail(err); }
    reload('events');
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onCancel);
}

/* Neuen Termin im leeren Bereich der Woche aufziehen (Maus: ziehen; Finger: lange drücken, dann ziehen) */
function onSlotPointerDown(e) {
  const col = e.target.closest('.wk-col');
  if (!col || e.target.closest('.wk-ev, .now-line') || e.button !== 0) return;
  const top = () => col.getBoundingClientRect().top;
  const at = y => Math.max(0, Math.min(Math.round((y - top()) / HOUR_H * 60 / 15) * 15, 24 * 60 - 5));
  const startY = e.clientY, startX = e.clientX, a = Math.floor((startY - top()) / HOUR_H * 4) * 15;
  const touch = e.pointerType === 'touch';
  let armed = !touch, moved = false, timer = null, ghost = null, s = a, en = a + 15;
  const stopScroll = t => t.preventDefault();
  const draw = () => {
    if (!ghost) { ghost = document.createElement('div'); ghost.className = 'wk-ghost'; col.appendChild(ghost); }
    ghost.style.top = s / 60 * HOUR_H + 'px';
    ghost.style.height = Math.max((en - s) / 60 * HOUR_H - 2, 14) + 'px';
    ghost.textContent = `${hhmm(s)}–${hhmm(en)}`;
  };
  const cleanup = () => {
    clearTimeout(timer);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', cleanup);
    document.removeEventListener('touchmove', stopScroll);
    if (ghost) ghost.remove();
  };
  if (touch) {
    timer = setTimeout(() => {
      armed = true; draw();
      if (navigator.vibrate) navigator.vibrate(12);
      document.addEventListener('touchmove', stopScroll, { passive: false });
    }, 380);
  }
  const onMove = m => {
    if (!armed) { if (Math.abs(m.clientY - startY) + Math.abs(m.clientX - startX) > 8) cleanup(); return; }
    if (!moved && Math.abs(m.clientY - startY) < 6) return;
    moved = true;
    const b = at(m.clientY);
    if (b >= a) { s = a; en = Math.max(b, a + 15); } else { s = b; en = a + 15; }
    draw();
  };
  const onUp = () => {
    cleanup();
    if (!armed || (!moved && !touch)) return;          // einfacher Klick: wie bisher (1 Std. ab der halben Stunde)
    justDragged = true; setTimeout(() => { justDragged = false; }, 50);
    openEvent({ date: col.dataset.date, time: hhmm(s), end_time: hhmm(Math.min(moved ? en : s + 60, 24 * 60 - 5)) });
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', cleanup);
}

const eventBody = ev => ({
  title: ev.title, calendar_id: ev.calendar_id, date: ev.date, end_date: ev.end_date, time: ev.time, end_time: ev.end_time,
  repeat: ev.repeat || null, reminders: ev.reminders || [], description: ev.description, location: ev.location || '',
});
