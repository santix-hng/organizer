'use strict';
// Seite „Heute“: was jetzt ansteht, was die Woche bringt, schnelle Eingabe

function eventLine(e, day) {
  const time = e.holiday ? 'Feiertag' : e.time ? (day && day !== e.date ? 'läuft' : e.time + (e.end_time && e.end_date === e.date ? '–' + e.end_time : '')) : 'ganztägig';
  return `<div class="ev-line${e.holiday ? ' holiday' : ''}"${e.holiday ? '' : ` data-event="${e.id}" data-occ="${e.date}"`} style="--c:${esc(colorOf(e))}">` +
    `<span class="ev-time">${esc(time)}</span><span class="ev-title">${e.recurring ? ICON.repeat : ''}${esc(e.title)}${e.location ? mapLink(e.location, 'ev-loc') : ''}</span></div>`;
}

function quickAddHTML(id, placeholder) {
  return `<form class="quick" id="${id}" autocomplete="off"><button type="button" class="quick-plus" title="Aufgabe mit allen Angaben anlegen" aria-label="Aufgabe im Fenster anlegen">+</button>` +
    `<input name="q" placeholder="${esc(placeholder)}" maxlength="240" aria-label="Neue Aufgabe">` +
    '<span class="quick-hint" data-example="z. B. „Zahnarzt Freitag 10–11“ oder „Müll jeden Dienstag #haushalt“"></span></form>';
}

function bindQuickAdd(form, extra) {
  const hint = $('.quick-hint', form), inp = form.elements.q;
  const showHint = () => {
    const text = inp.value.trim();
    if (inp._trip) {
      const cal = !inp._trip.error && calById(defaultCal());
      hint.innerHTML = (cal ? `<i class="cdot" style="--c:${esc(cal.color)}"></i> ${esc(cal.name)} · ` : '') + esc(tripPreview(inp._trip));
      form.classList.toggle('has-text', true);
      return;
    }
    const p = text ? parseQuick(text) : null, cal = p && p.calendar_id && calById(p.calendar_id);
    hint.innerHTML = p ? (cal ? `<i class="cdot" style="--c:${esc(cal.color)}"></i> ` : '') + esc(quickPreview(p)) : esc(hint.dataset.example);
    form.classList.toggle('has-text', !!text);
  };
  bindTripPaste(inp, showHint);
  inp.addEventListener('input', showHint);
  showHint();
  // „+“: Fenster für eine neue Aufgabe; schon getippter Text wird zu Titel, Datum, Uhrzeit, Wiederholung und Tags
  $('.quick-plus', form).addEventListener('click', () => {
    if (inp._trip && !inp._trip.error) {                       // Bahnreise: Terminfenster mit allen Angaben
      const t = inp._trip; inp._trip = null; inp.value = ''; showHint();
      return openEvent({ ...tripEvent(t), calendar_id: defaultCal() });
    }
    const text = inp.value.trim(), p = text ? parseQuick(text) : {};
    const ex = extra ? extra() : {};
    inp.value = ''; showHint();
    openTaskDlg(null, { title: p.title || '', due_date: p.due_date || '', due_time: p.due_time || '', repeat: p.repeat || null,
      ...(p.location ? { description: 'Ort: ' + p.location } : {}), ...(p.calendar_id ? { calendar_id: p.calendar_id } : {}),
      priority: !!p.priority, ...ex, tags: [...new Set([...(p.tags || []), ...(ex.tags || [])])] });
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (inp._trip) {
      const t = inp._trip;
      if (t.error) return toast(t.error + ' Es wurde nichts angelegt.');
      inp._trip = null; inp.value = ''; showHint();
      if (!(await createTrip(t))) { inp._trip = t; inp.value = t.title; showHint(); }
      return;
    }
    const text = inp.value.trim();
    if (!text) return;
    const f = { ...parseQuick(text), ...(extra ? extra() : {}) };
    if (!f.title) return;
    inp.value = ''; showHint();
    if (!(await quickCreate(f))) { inp.value = text; showHint(); }
  });
}

function mountToday() {
  $('#page').innerHTML =
    '<header class="ph"><div><h1 id="td-title"></h1><p class="sub" id="td-sub"></p></div></header>' +
    '<div class="pb today">' + quickAddHTML('td-quick', 'Aufgabe hinzufügen …') +
    `<div class="today-grid"><section class="td-drop" id="td-now-sec"><h2>Heute</h2><div id="td-now"></div></section>` +
    '<section><h2>Die nächsten 7 Tage</h2><div id="td-week"></div></section></div>' +
    '<section id="td-pins-sec"><h2>Angeheftete Notizen</h2><div class="pins" id="td-pins"></div></section></div>';
  bindQuickAdd($('#td-quick'), () => ({}));
  $('#td-pins').addEventListener('click', e => {
    const b = e.target.closest('[data-note]');
    if (b) openNoteAnywhere(+b.dataset.note);
  });
}

function renderToday() {
  const now = new Date(), today = iso(now), d = dayOf(today);
  $('#td-title').textContent = `${WDL[wdIdx(now)]}, ${now.getDate()}. ${MONTHS[now.getMonth()]}`;
  const late = state.tasks.filter(t => !t.done && t.due_date && t.due_date < today && taskVisible(t)).sort((a, b) => byCal(a, b) || a.due_date.localeCompare(b.due_date));
  const dueToday = d.tasks.filter(t => !t.virtual);
  const open = dueToday.filter(t => !t.done);
  const evs = d.events;
  const bits = [];
  const real = evs.filter(e => !e.holiday).length;
  if (real) bits.push(`${real} Termin${real > 1 ? 'e' : ''}`);
  if (open.length) bits.push(`${open.length} Aufgabe${open.length > 1 ? 'n' : ''}`);
  if (late.length) bits.push(`${late.length} überfällig`);
  $('#td-sub').textContent = bits.length ? bits.join(' · ') : 'Nichts geplant – der Tag gehört dir.';

  $('#td-now-sec').dataset.drop = today;              // Aufgaben hierher ziehen = auf heute legen
  let h = evs.map(e => eventLine(e, today)).join('');
  if (late.length) {
    h += `<div class="group-h late">Überfällig <button class="link" id="td-late">Alle auf heute</button></div>` + taskRows(late);
  }
  if (dueToday.length) h += (evs.length || late.length ? '<div class="group-h">Aufgaben</div>' : '') + taskRows(dueToday, { date: false });
  $('#td-now').innerHTML = h || '<p class="empty">Keine Termine und keine fälligen Aufgaben.</p>';
  const lb = $('#td-late');
  if (lb) lb.addEventListener('click', async () => {
    const prev = late.map(t => ({ id: t.id, due_date: t.due_date }));
    try {
      await Promise.all(late.map(t => api(`tasks/${t.id}`, { method: 'PUT', body: { due_date: today } })));
      toast(`${late.length} Aufgabe${late.length > 1 ? 'n' : ''} auf heute gelegt`, {
        action: async () => { await Promise.all(prev.map(p => api(`tasks/${p.id}`, { method: 'PUT', body: { due_date: p.due_date } }))); await reload('tasks'); },
      });
    } catch (e) { fail(e); }
    reload('tasks');
  });

  let w = '';
  for (let i = 1; i <= 7; i++) {
    const day = addDays(now, i), k = iso(day), x = dayOf(k);
    const tasks = x.tasks.filter(t => !t.done);
    const empty = !x.events.length && !tasks.length;
    // leere Tage sind nur beim Ziehen sichtbar (als Ziel)
    w += `<div class="td-day${empty ? ' td-empty' : ''}" data-drop="${k}"><div class="day-h">${i === 1 ? 'Morgen' : WDL[wdIdx(day)]} <span>${day.getDate()}.${day.getMonth() + 1}.</span></div>` +
      (empty ? '<p class="td-drop-hint">Hierher ziehen</p>' : x.events.map(e => eventLine(e, k)).join('') + taskRows(tasks, { date: false })) + '</div>';
  }
  const none = !w.includes('class="td-day"');
  $('#td-week').innerHTML = w + (none ? '<p class="empty td-none">In den nächsten sieben Tagen steht nichts an.</p>' : '');

  const pins = state.notes.filter(n => n.pinned);
  $('#td-pins-sec').hidden = !pins.length;
  $('#td-pins').innerHTML = pins.map(n =>
    `<button class="pin-card" data-note="${n.id}"><b>${esc(n.title || 'Ohne Titel')}</b><span>${esc(notePreview(n))}</span></button>`).join('');
}

// Klick auf einen Termin (überall): bearbeiten
document.addEventListener('click', e => {
  const el = e.target.closest('[data-event]');
  if (!el || justDragged) return;
  const ev = state.events.find(x => x.id === +el.dataset.event && x.date === el.dataset.occ);
  if (ev) openSoon(e, () => openEventView(ev), () => openEvent(ev));
});
