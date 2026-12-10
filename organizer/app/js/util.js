'use strict';
// Kleine Helfer, die alle anderen Dateien benutzen. Die Dateien teilen sich einen globalen Bereich
// und werden in der Reihenfolge aus index.html geladen.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
const todayIso = () => iso(new Date());
const dayDiff = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 864e5);
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WDL = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const wdIdx = d => (d.getDay() + 6) % 7;

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}

// „Heute“, „Morgen“, „Mo, 16.11.“ – mit Jahr, wenn es nicht das laufende ist
function fmtDay(s, rel = true) {
  if (!s) return '';
  const diff = dayDiff(todayIso(), s);
  if (rel && diff === 0) return 'Heute';
  if (rel && diff === 1) return 'Morgen';
  if (rel && diff === -1) return 'Gestern';
  const d = parseIso(s);
  return `${WD[wdIdx(d)]}, ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear()}`;
}

const minutesOf = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hhmm = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

const store = {
  get(k, d) { try { const v = localStorage.getItem('org2.' + k); return v === null ? d : v; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem('org2.' + k, v); } catch (_) { /* privates Fenster */ } },
};

// Alle Anfragen laufen über den Offline-Speicher (js/offline.js): ohne Verbindung kommen die Daten vom Gerät
const api = (path, opts = {}) => OFF.request(path, opts);

function toast(msg, opts = {}) {
  const el = document.createElement('div');
  el.className = 'toast' + (opts.error ? ' error' : '');
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (opts.action) {
    const b = document.createElement('button');
    b.textContent = opts.label || 'Rückgängig';
    b.addEventListener('click', async () => { el.remove(); try { await opts.action(); } catch (e) { toast(e.message, { error: true }); } });
    el.appendChild(b);
  }
  const box = $('#toasts');
  while (box.children.length >= 3) box.firstChild.remove();
  box.appendChild(el);
  setTimeout(() => el.remove(), opts.action ? 7000 : 3200);
}
// „Geht nur mit Verbindung“ ist kein Fehler, sondern ein Hinweis
const fail = e => toast(e.message || String(e), e && e.offlineOnly ? {} : { error: true });

function debounce(fn, ms) {
  let t;
  const f = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  f.flush = (...a) => { clearTimeout(t); fn(...a); };
  return f;
}

// Schnelleingabe: „Müll rausbringen jeden Dienstag 18:00 #haushalt !“ oder „Zahnarzt Freitag 10–11“
// Ergebnis: kind 'task' oder 'event' (ein Zeitraum wie 10–11 oder ein vorangestelltes „Termin“ macht einen Termin daraus)
const WDN = 'montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag';
const NUMWORD = { zwei: 2, zweiten: 2, drei: 3, dritten: 3, vier: 4, vierten: 4, fünf: 5, sechs: 6 };
const wdIndexes = str => (String(str).toLowerCase().match(new RegExp(WDN, 'g')) || []).map(w => WDL.findIndex(x => x.toLowerCase() === w));

function parseQuick(text) {
  const mc = typeof matchCal === 'function' ? matchCal(text) : { id: null, text };
  text = mc.text;
  let t = ' ' + text + ' ', due = '', time = '', end = '', prio = false, repeat = null, event = false;
  const tags = [], now = new Date();
  t = t.replace(/\s#([\wäöüÄÖÜß-]+)/g, (_, x) => { tags.push(x); return ' '; });
  if (/\s!+(?=\s)/.test(t)) { prio = true; t = t.replace(/\s!+(?=\s)/, ' '); }
  t = t.replace(/^\s*termin[:\s]+(?=\S)/i, () => { event = true; return ' '; });

  // Wiederholung
  const WDLIST = `(?:${WDN})(?:\\s*(?:,|und|u\\.)\\s*(?:${WDN}))*`;
  const rule = (freq, extra) => { repeat = { freq, interval: 1, ...extra }; return ' '; };
  const tries = [
    [new RegExp(`\\s(?:an\\s+)?jede[mn]\\s+(${WDLIST})(?=\\s)`, 'i'), (_, w) => rule('weekly', { byweekday: [...new Set(wdIndexes(w))].sort() })],
    [new RegExp(`\\s((?:${WDN})s(?:\\s*(?:,|und)\\s*(?:${WDN})s)*)(?=\\s)`, 'i'), (_, w) => rule('weekly', { byweekday: [...new Set(wdIndexes(w))].sort() })],
    [new RegExp(`\\sjede[nr]?\\s+(zweiten|dritten|vierten)\\s+(${WDN})(?=\\s)`, 'i'), (_, n, w) => rule('weekly', { interval: NUMWORD[n.toLowerCase()], byweekday: wdIndexes(w) })],
    [/\s(?:alle|jede[nrs]?)\s+(\d{1,2}|zwei|drei|vier|fünf|sechs)\.?\s+(tage?n?|wochen?|monate?n?|jahre?n?)(?=\s)/i,
      (_, n, u) => rule({ t: 'daily', w: 'weekly', m: 'monthly', j: 'yearly' }[u[0].toLowerCase()], { interval: +n || NUMWORD[n.toLowerCase()] })],
    [/\s(?:jeden\s+werktag|werktags)(?=\s)/i, () => rule('weekly', { byweekday: [0, 1, 2, 3, 4] })],
    [/\s(?:täglich|jeden\s+tag)(?=\s)/i, () => rule('daily')],
    [/\s(?:wöchentlich|jede\s+woche)(?=\s)/i, () => rule('weekly')],
    [/\s(?:monatlich|jeden\s+monat)(?=\s)/i, () => rule('monthly')],
    [/\s(?:jährlich|jedes\s+jahr)(?=\s)/i, () => rule('yearly')],
  ];
  for (const [re, fn] of tries) { if (re.test(t)) { t = t.replace(re, fn); break; } }
  if (repeat && repeat.interval > 99) repeat = null;
  // „Filter wechseln alle 3 Monate nach Erledigung“ → zählt vom Tag des Abhakens
  if (repeat && /\s(?:nach|ab)\s+(?:der\s+)?erledigung(?=\s)/i.test(t)) {
    t = t.replace(/\s(?:nach|ab)\s+(?:der\s+)?erledigung(?=\s)/i, ' ');
    repeat = { freq: repeat.freq, interval: repeat.interval, from_done: true };
  }
  if (repeat) {
    t = t.replace(/\sbis\s+(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?=\s)/i, (m, d, mo, y) => {
      const year = y ? (y.length === 2 ? 2000 + +y : +y) : now.getFullYear();
      let dt = new Date(year, +mo - 1, +d);
      if (dt.getMonth() !== +mo - 1) return m;
      if (!y && iso(dt) < iso(now)) dt = new Date(year + 1, +mo - 1, +d);
      repeat.until = iso(dt); return ' ';
    });
  } else t = t.replace(/\sbis(?=\s+\d{1,2}\.\d{1,2}\.)/i, ' ');       // „bis 15.12.“ = Frist

  // Datum
  t = t.replace(/\s(heute|morgen|übermorgen)(?=\s)/i, (_, w) => {
    due = iso(addDays(now, { heute: 0, morgen: 1, 'übermorgen': 2 }[w.toLowerCase()])); return ' ';
  });
  if (!due) {
    t = t.replace(new RegExp(`\\s(?:am\\s+)?(${WDN})(?=\\s)`, 'i'), (_, w) => {
      const i = wdIndexes(w)[0];
      due = iso(addDays(now, ((i - wdIdx(now) + 7) % 7) || (repeat ? 0 : 7))); return ' ';
    });
  }
  if (!due) {
    t = t.replace(/\s(?:am\s+)?(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?=\s)/, (m, d, mo, y) => {
      const year = y ? (y.length === 2 ? 2000 + +y : +y) : now.getFullYear();
      let dt = new Date(year, +mo - 1, +d);
      if (dt.getMonth() !== +mo - 1) return m;
      if (!y && iso(dt) < iso(now)) dt = new Date(year + 1, +mo - 1, +d);
      due = iso(dt); return ' ';
    });
  }

  // Uhrzeit oder Zeitraum
  t = t.replace(/\s(?:von\s+|um\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:-|–|—|bis)\s*(\d{1,2})(?::(\d{2}))?(?:\s*uhr)?(?=\s)/i, (m, h1, m1, h2, m2) => {
    const a = +h1 * 60 + +(m1 || 0), b = +h2 * 60 + +(m2 || 0);
    if (+h1 > 23 || +h2 > 24 || +(m1 || 0) > 59 || +(m2 || 0) > 59 || b <= a) return m;
    time = hhmm(a); end = hhmm(Math.min(b, 1439)); event = true; return ' ';
  });
  if (!time) {
    t = t.replace(/\s(?:um\s+)?([01]?\d|2[0-3]):([0-5]\d)(?:\s*uhr)?(?=\s)/i, (_, h, m) => { time = `${pad(+h)}:${m}`; return ' '; });
  }
  if (!time) {
    t = t.replace(/\s(?:um\s+)?([01]?\d|2[0-3])\s*uhr(?=\s)/i, (_, h) => { time = `${pad(+h)}:00`; return ' '; });
  }

  // Ohne Datum: heute – bei Wochentags-Wiederholung der nächste passende Tag
  if (!due && repeat && repeat.byweekday && repeat.byweekday.length) {
    const i = Math.min(...repeat.byweekday.map(d => (d - wdIdx(now) + 7) % 7));
    due = iso(addDays(now, i));
  }
  if (!due && (time || repeat || event)) due = iso(now);
  if (repeat && repeat.byweekday && repeat.byweekday.length === 1 && due && wdIdx(parseIso(due)) === repeat.byweekday[0]) delete repeat.byweekday;
  // Ort: alles nach „ @“ (z. B. „Zahnarzt Freitag 10 Uhr @ Praxis Müller“); mit Uhrzeit wird daraus ein Termin
  let title = t.replace(/\s+/g, ' ').trim(), location = '';
  const at = title.match(/^(.*?)\s@\s*(.*)$/) || (title.startsWith('@') ? [null, '', title.slice(1)] : null);
  if (at) { title = at[1].trim(); location = at[2].trim(); }
  if (location && time) event = true;
  return { title, due_date: due, due_time: time, end_time: end, priority: prio, tags, repeat, location, calendar_id: mc.id, kind: event ? 'event' : 'task' };
}

// Kurze Rückmeldung, wie die Eingabe verstanden wird
function quickPreview(p) {
  if (!p || !p.title) return '';
  const bits = [p.kind === 'event' ? 'Termin' : 'Aufgabe'];
  const cal = p.calendar_id && typeof calById === 'function' && calById(p.calendar_id);
  if (cal) bits.push(cal.name);
  if (p.due_date) bits.push(fmtDay(p.due_date) + (p.due_time ? ' ' + p.due_time + (p.end_time ? '–' + p.end_time : '') : ''));
  if (p.repeat) bits.push('↻ ' + repeatLabel(p.repeat));
  if (p.priority) bits.push('wichtig');
  if (p.tags.length) bits.push(p.tags.map(x => '#' + x).join(' '));
  if (p.location) bits.push('📍 ' + p.location);
  return bits.join(' · ');
}

/* Fenster mit Eingaben: vor dem Verwerfen ungespeicherter Änderungen nachfragen (Esc, Abbrechen, Klick daneben) */
function confirmDiscard(dirty) { return !dirty() || confirm('Änderungen verwerfen?'); }
function guardDialog(dlg, dirty) {
  dlg.addEventListener('cancel', e => { if (!confirmDiscard(dirty)) e.preventDefault(); });
  dlg.addEventListener('click', e => {            // Klick auf den abgedunkelten Rand
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
    if (confirmDiscard(dirty)) dlg.close();
  });
}

/* ---------- Bahnreise aus dem geteilten Text der DB-App (gleiche Regeln wie parse_trip im Server) ---------- */
const TRIP_DEP = /^(?:from|von|ab|dep\.?|departure|abfahrt)\s+(\d{1,2})[:.](\d{2})(?:\s*(?:uhr|h))?\s+(.+)$/i;
const TRIP_ARR = /^(?:to|nach|an|arr\.?|arrival|ankunft)\s+(\d{1,2})[:.](\d{2})(?:\s*(?:uhr|h))?\s+(.+)$/i;
const TRIP_DIR = /^(?:to|nach|richtung|towards|direction)\s+(?!\d{1,2}[:.]\d{2}\b)(.+)$/i;
const TRIP_PLAT = /^(.*?),\s*((?:platform|track|gleis|bus stop|bussteig|steig|stop|haltestelle|pier)\b.*)$/i;
const TRIP_PLAT_DE = [['bus stop', 'Steig'], ['bussteig', 'Steig'], ['platform', 'Gleis'], ['track', 'Gleis'], ['stop', 'Steig'], ['pier', 'Anleger']];
const TRIP_MONTHS = {};
['jan januar january', 'feb februar february', 'mar mär märz march', 'apr april', 'may mai', 'jun juni june', 'jul juli july', 'aug august',
  'sep sept september', 'oct okt oktober october', 'nov november', 'dec dez dezember december'].forEach((ms, i) => ms.split(' ').forEach(m => { TRIP_MONTHS[m] = i + 1; }));
const TRIP_ARROW = /\s(?:→|->|–>|⟶|➔)\s/;

function tripDate(line) {
  let d, mo, y, m;
  if ((m = line.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/))) [d, mo, y] = [+m[1], +m[2], +m[3]];
  else if ((m = line.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = line.match(/\b(\d{1,2})\.?\s+([A-Za-zÄÖÜäöü]{3,})\.?,?\s+(\d{4})\b/)) && TRIP_MONTHS[m[2].toLowerCase()]) [d, mo, y] = [+m[1], TRIP_MONTHS[m[2].toLowerCase()], +m[3]];
  else if ((m = line.match(/\b([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})\b/)) && TRIP_MONTHS[m[1].toLowerCase()]) [d, mo, y] = [+m[2], TRIP_MONTHS[m[1].toLowerCase()], +m[3]];
  else return null;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null;
}
function tripPlace(rest) {
  rest = rest.trim();
  const m = rest.match(TRIP_PLAT);
  if (!m) return [rest, ''];
  let plat = m[2].trim();
  const low = plat.toLowerCase();
  for (const [en, de] of TRIP_PLAT_DE) if (low.startsWith(en)) { plat = de + plat.slice(en.length); break; }
  return [m[1].trim(), plat];
}
/* Strecke aus einer Nahverkehrs-App (RMVgo …): Uhrzeit vor jeder Haltestelle, eigene Zeilen für Fußwege (wie parse_timeline_trip) */
const TL_WALK = /^(\d{1,2})[:.](\d{2})\s*[-–]\s*(?:walk|fu(?:ß|ss)weg|zu fu(?:ß|ss)|gehen)\s+(?:to|zu|nach|bis)\s+(.+?)(?:,\s*(?:duration|dauer):?\s*(\d+)\s*(?:min|minutes|minuten)\.?)?$/i;
const TL_LINE = /^(.{1,40}?)\s+(?:towards|richtung|direction|in richtung)\s+(.+)$/i;
const TL_STOP = /^(\d{1,2})[:.](\d{2})\s+(?![-–])(.+)$/;
const TL_MODES = [[/^(?:bus|nachtbus|ast|ruftaxi|on-demand)\b|^[a-z]?bus\b/, '🚌'], [/^(?:str|tram|stra(?:ß|ss)enbahn)\b/, '🚋'],
  [/^(?:u\s?\d|u-bahn|subway|metro)\b/, '🚇'], [/^(?:f(?:ä|ae)hre|ferry|schiff|boot)\b/, '⛴'], [/^(?:s\s?\d|s-bahn|rb|re|ice|ic|ec|nj|flx|zug|train|regional)/, '🚆']];
const tlMode = n => (TL_MODES.find(([rx]) => rx.test(n.trim().toLowerCase())) || [0, '🚆'])[1];
function parseTimelineTrip(lines) {
  let day = null, link = '', cur = null;
  const segs = [];
  for (const l of lines) {
    const w = l.match(TL_WALK);
    if (w) { cur = null; segs.push({ kind: 'walk', time: `${+w[1]}:${w[2]}`, to: w[3].trim(), min: w[4] ? +w[4] : null }); continue; }
    const url = l.match(/https?:\/\/\S+/);
    if (url) { link = link || url[0]; continue; }
    const st = l.match(TL_STOP);
    if (st && cur) { const [name, pl] = tripPlace(st[3]); cur.stops.push({ time: `${+st[1]}:${st[2]}`, name, pl }); continue; }
    const ln = l.match(TL_LINE);
    if (ln && !st) { cur = { kind: 'ride', name: ln[1].trim(), direction: ln[2].trim(), stops: [] }; segs.push(cur); continue; }
    if (!day && tripDate(l)) day = tripDate(l);
  }
  const rides = segs.filter(x => x.kind === 'ride' && x.stops.length >= 2);
  if (!rides.length || !(link || day || segs.some(x => x.kind === 'walk'))) return null;
  if (!day) return { error: 'In der Strecke fehlt das Datum.' };
  const all = segs.filter(x => x.kind === 'walk' || rides.includes(x));
  const mins = hm => +hm.split(':')[0] * 60 + +hm.split(':')[1], pad5 = hm => hm.padStart(5, '0');
  let curDay = new Date(day), last = null;
  const stamp = hm => { const t = mins(hm); if (last !== null && t < last) curDay = addDays(curDay, 1); last = t; return new Date(curDay); };
  for (const x of all) { if (x.kind === 'walk') x.date = stamp(x.time); else x.stops.forEach(sp => { sp.date = stamp(sp.time); }); }
  const first = rides[0], fin = rides[rides.length - 1], start = all[0], tail = all[all.length - 1];
  let [sTime, sDate] = start.kind === 'walk' ? [start.time, start.date] : [first.stops[0].time, first.stops[0].date];
  let eTime = fin.stops[fin.stops.length - 1].time, eDate = fin.stops[fin.stops.length - 1].date;
  if (tail.kind === 'walk' && tail.min && tail !== start) {
    const d = new Date(tail.date); d.setHours(+tail.time.split(':')[0], +tail.time.split(':')[1] + tail.min);
    eTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; eDate = d;
  }
  const fmt = (s, p) => s + (p ? ` (${p})` : '');
  const desc = all.map(x => {
    if (x.kind === 'walk') return `${x.time} Fußweg${x.min ? ` (${x.min} Min.)` : ''} zu ${x.to}`;
    const a = x.stops[0], b = x.stops[x.stops.length - 1], plus = Math.round((b.date - day) / 864e5);
    return `${x.name} Richtung ${x.direction}\n${a.time} ${fmt(a.name, a.pl)} → ${b.time} ${fmt(b.name, b.pl)}` + (plus ? ` (+${plus} Tag)` : '');
  });
  const o0 = first.stops[0];
  return { title: `${tlMode(first.name)} ${o0.name} → ${fin.stops[fin.stops.length - 1].name}`, date: iso(sDate), time: pad5(sTime), end_date: iso(eDate), end_time: pad5(eTime),
    location: o0.name + (o0.pl ? ', ' + o0.pl : ''), description: desc.join('\n\n') + (link ? `\n\nFahrplanauskunft: ${link}` : ''),
    changes: rides.length - 1, walks: all.filter(x => x.kind === 'walk').length, link };
}

function parseTrip(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.some(l => TL_WALK.test(l)) || (lines.some(l => TL_LINE.test(l)) && lines.filter(l => TL_STOP.test(l)).length >= 2 && !lines.some(l => TRIP_DEP.test(l))))
    return parseTimelineTrip(lines);
  let route = null, day = null, link = '', name = '', direction = '', leg = null;
  const legs = [];
  for (const l of lines) {
    const dm = l.match(TRIP_DEP), am = l.match(TRIP_ARR);
    if (dm && !(leg && !leg.arr)) {
      const [fs, fp] = tripPlace(dm[3]);
      leg = { name, direction, dep: `${+dm[1]}:${dm[2]}`, from: fs, from_pl: fp };
      name = ''; direction = '';
      continue;
    }
    if (am && leg && !leg.arr) {
      const [ts, tp] = tripPlace(am[3]);
      Object.assign(leg, { arr: `${+am[1]}:${am[2]}`, to: ts, to_pl: tp });
      legs.push(leg);
      continue;
    }
    const url = l.match(/https?:\/\/\S+/);
    if (url) { link = link || url[0]; continue; }
    if (!route && TRIP_ARROW.test(l)) { const i = l.search(TRIP_ARROW), m = l.slice(i).match(TRIP_ARROW)[0]; route = [l.slice(0, i).trim(), l.slice(i + m.length).trim()]; continue; }
    if (!day && tripDate(l)) { day = tripDate(l); continue; }
    const dr = l.match(TRIP_DIR);
    if (dr && name && !direction) { direction = dr[1].trim(); continue; }
    name = l; direction = '';
  }
  if (!legs.length || !(route || link || legs.length > 1 || day)) return null;
  if (!day) return { error: 'In der Reise fehlt das Datum.' };
  const mins = hm => +hm.split(':')[0] * 60 + +hm.split(':')[1];
  let cur = new Date(day), last = null;
  for (const lg of legs) for (const k of ['dep', 'arr']) {
    const t = mins(lg[k]);
    if (last !== null && t < last) cur = addDays(cur, 1);
    last = t;
    lg[k + '_date'] = new Date(cur);
  }
  const first = legs[0], fin = legs[legs.length - 1];
  const [origin, dest] = route || [first.from, fin.to];
  const fmt = (s, p) => s + (p ? ` (${p})` : '');
  const desc = legs.map(lg => {
    const head = lg.name + (lg.direction ? ` Richtung ${lg.direction}` : '');
    const plus = Math.round((lg.arr_date - day) / 864e5);
    return (head ? head + '\n' : '') + `${lg.dep} ${fmt(lg.from, lg.from_pl)} → ${lg.arr} ${fmt(lg.to, lg.to_pl)}` + (plus ? ` (+${plus} Tag)` : '');
  });
  const pad5 = hm => hm.padStart(5, '0');
  return { title: `🚆 ${origin} → ${dest}`, date: iso(first.dep_date), time: pad5(first.dep), end_date: iso(fin.arr_date), end_time: pad5(fin.arr),
    location: first.from + (first.from_pl ? ', ' + first.from_pl : ''), description: desc.join('\n\n') + (link ? `\n\nBuchung: ${link}` : ''),
    changes: legs.length - 1, link };
}
const tripKind = t => (t.walks === undefined ? 'Bahnreise' : 'Strecke');
const tripSym = t => (t.title || '🚆').split(' ')[0];
function tripPreview(t) {
  if (t.error) return '🚆 ' + t.error;
  return `${tripSym(t)} ${tripKind(t)} · ${fmtDay(t.date)} ${t.time}–${t.end_date !== t.date ? fmtDay(t.end_date) + ' ' : ''}${t.end_time} · ${t.changes ? t.changes + (t.changes > 1 ? ' Umstiege' : ' Umstieg') : 'direkt'}` +
    (t.walks ? ` · ${t.walks} Fußweg${t.walks > 1 ? 'e' : ''}` : '');
}

// Mehrzeiliges Einfügen in eine einzeilige Eingabe abfangen: eine DB-Reise wird erkannt und als Ganzes gemerkt
function bindTripPaste(inp, changed) {
  inp.addEventListener('paste', e => {
    const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (!/\n/.test(t)) return;
    const trip = parseTrip(t);
    if (!trip) return;
    e.preventDefault();
    inp._trip = trip;
    inp.value = trip.error ? '' : trip.title;
    changed();
  });
  inp.addEventListener('input', () => { if (inp._trip && inp.value !== (inp._trip.title || '')) inp._trip = null; });
}
const tripEvent = t => ({ title: t.title, date: t.date, end_date: t.end_date, time: t.time, end_time: t.end_time, location: t.location, description: t.description });

/* ---------- Ort → Karte mit Route vom aktuellen Standort ---------- */
// Apple-Geräte: Apple Karten; sonst Google Maps (öffnet die App, falls installiert)
const IS_APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
const mapUrl = loc => IS_APPLE
  ? 'https://maps.apple.com/?daddr=' + encodeURIComponent(loc)
  : 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(loc);
const mapLink = (loc, cls = '') => `<a class="maplink ${cls}" href="${esc(mapUrl(loc))}" target="_blank" rel="noopener" title="Route in ${IS_APPLE ? 'Apple Karten' : 'Google Maps'}">📍 ${esc(loc)}</a>`;
// Ein Klick auf den Ort öffnet nur die Karte, nicht zusätzlich den Termin
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('a.maplink')) e.stopPropagation(); }, true);
