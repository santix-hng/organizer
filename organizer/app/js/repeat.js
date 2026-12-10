'use strict';
// Wiederholungs-Editor: wird im Termin-Fenster („ev“) und in der Aufgabenspalte („dr“) benutzt.
// Regel: { freq, interval, byweekday?: [0=Mo … 6=So], until?, count?, from_done? }
// from_done (nur Aufgaben): das nächste Datum zählt vom Tag des Abhakens, z. B. „3 Monate nach dem letzten Mal“

const REP_UNIT = { daily: ['Tag', 'Tage'], weekly: ['Woche', 'Wochen'], monthly: ['Monat', 'Monate'], yearly: ['Jahr', 'Jahre'] };
const REP_NAME = { daily: 'täglich', weekly: 'wöchentlich', monthly: 'monatlich', yearly: 'jährlich' };

function repeatHTML(p, opts = {}) {
  return `<div class="rep" id="${p}-rep-box"><div class="rep-cap">Wiederholen</div>` +
    `<div class="row rep-main"><select id="${p}-rep" aria-label="Wiederholen"><option value="">Nie</option><option value="daily">Täglich</option>` +
    '<option value="weekly">Wöchentlich</option><option value="monthly">Monatlich</option><option value="yearly">Jährlich</option></select>' +
    `<span class="rep-every" id="${p}-every">alle <input type="number" id="${p}-int" min="1" max="99" value="1" aria-label="Alle wie viele"> <span id="${p}-unit">Wochen</span></span></div>` +
    (opts.after ? `<div class="rep-from" id="${p}-from" role="radiogroup" aria-label="Zählen ab"><span>zählen ab</span>` +
      `<label><input type="radio" name="${p}-from" value="due" checked> Fälligkeit</label>` +
      `<label><input type="radio" name="${p}-from" value="done" id="${p}-after"> Erledigung</label></div>` : '') +
    `<div class="rep-days" id="${p}-days">${WD.map((w, i) => `<button type="button" class="pill" data-wd="${i}" aria-pressed="false" title="${WDL[i]}">${w}</button>`).join('')}</div>` +
    `<div class="rep-end" id="${p}-end"><label>bis<input type="date" id="${p}-until" aria-label="Wiederholen bis"></label>` +
    `<label>oder nach<span class="rep-n"><input type="number" id="${p}-count" min="1" max="999" placeholder="∞" aria-label="Anzahl"> Mal</span></label></div></div>`;
}

function repeatSync(p) {
  const freq = $(`#${p}-rep`).value, n = Math.max(1, +$(`#${p}-int`).value || 1);
  const after = !!($(`#${p}-after`) && $(`#${p}-after`).checked);
  $(`#${p}-every`).hidden = !freq;
  if ($(`#${p}-from`)) $(`#${p}-from`).hidden = !freq;
  $(`#${p}-days`).hidden = freq !== 'weekly' || after;            // „ab Erledigung“: feste Wochentage passen nicht
  $(`#${p}-end`).hidden = !freq;
  if (freq) $(`#${p}-unit`).textContent = REP_UNIT[freq][n === 1 ? 0 : 1];
}

const repDays = p => $$(`#${p}-days [data-wd]`).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => +b.dataset.wd);
function repSetDays(p, days) {
  $$(`#${p}-days [data-wd]`).forEach(b => {
    const on = days.includes(+b.dataset.wd);
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('active', on);
  });
}

// Felder mit einer Regel füllen; ein Feld, in dem gerade getippt wird, bleibt unberührt
function repeatFill(p, rule, baseDate) {
  const set = (id, v) => { const el = $(id); if (el && document.activeElement !== el && el.value !== String(v)) el.value = v; };
  set(`#${p}-rep`, rule ? rule.freq : '');
  set(`#${p}-int`, rule ? rule.interval || 1 : 1);
  set(`#${p}-until`, (rule && rule.until) || '');
  set(`#${p}-count`, (rule && rule.count) || '');
  if ($(`#${p}-after`)) { $(`#${p}-after`).checked = !!(rule && rule.from_done); $(`[name="${p}-from"][value="due"]`).checked = !(rule && rule.from_done); }
  const base = baseDate ? wdIdx(parseIso(baseDate)) : wdIdx(new Date());
  repSetDays(p, rule && rule.byweekday && rule.byweekday.length ? rule.byweekday : [base]);
  repeatSync(p);
}

// Regel aus den Feldern lesen (null = keine Wiederholung). Nur der Wochentag des Starts muss nicht gespeichert werden.
function repeatRead(p, baseDate) {
  const freq = $(`#${p}-rep`).value;
  if (!freq) return null;
  const rule = { freq, interval: Math.max(1, Math.min(99, Math.round(+$(`#${p}-int`).value) || 1)) };
  if ($(`#${p}-after`) && $(`#${p}-after`).checked) rule.from_done = true;
  else if (freq === 'weekly') {
    const days = repDays(p), base = baseDate ? wdIdx(parseIso(baseDate)) : -1;
    if (days.length && !(days.length === 1 && days[0] === base)) rule.byweekday = days;
  }
  const until = $(`#${p}-until`).value, count = Math.round(+$(`#${p}-count`).value);
  if (until) rule.until = until;
  else if (count >= 1) rule.count = Math.min(count, 999);
  return rule;
}

// Wird das Datum verschoben, wandern die gewählten Wochentage mit
function repeatShiftDays(p, delta) {
  if (!delta) return;
  repSetDays(p, repDays(p).map(d => (((d + delta) % 7) + 7) % 7));
}

function repeatDisable(p, off) {
  $$(`#${p}-rep-box select, #${p}-rep-box input, #${p}-rep-box button`).forEach(el => { el.disabled = off; });
}

// Eine Serie um ein paar Tage verschieben: Wochentage der Regel wandern mit
function shiftRule(rule, delta) {
  if (!rule || !rule.byweekday || !rule.byweekday.length || !delta) return rule;
  return { ...rule, byweekday: [...new Set(rule.byweekday.map(d => (((d + delta) % 7) + 7) % 7))].sort((a, b) => a - b) };
}

// Kurztext für Listen: „alle 2 Wochen · Mo, Mi · bis Fr, 18.12.“
function repeatLabel(r) {
  if (!r || !REP_UNIT[r.freq]) return '';
  const n = r.interval || 1;
  let s = r.from_done ? `${n} ${REP_UNIT[r.freq][n === 1 ? 0 : 1]} nach Erledigung` : n === 1 ? REP_NAME[r.freq] : `alle ${n} ${REP_UNIT[r.freq][1]}`;
  if (r.freq === 'weekly' && r.byweekday && r.byweekday.length) s += ' · ' + r.byweekday.map(i => WD[i]).join(', ');
  if (r.until) s += ` · bis ${fmtDay(r.until, false)}`; else if (r.count) s += ` · ${r.count}×`;
  return s;
}

// Die Bedienung gilt für beide Einbauorte: Klick auf einen Wochentag schaltet ihn um
document.addEventListener('click', e => {
  const b = e.target.closest('.rep-days [data-wd]');
  if (!b || b.disabled) return;
  const on = b.getAttribute('aria-pressed') !== 'true';
  const box = b.closest('.rep-days');
  if (!on && $$('[aria-pressed="true"]', box).length <= 1) return;          // mindestens ein Tag bleibt
  b.setAttribute('aria-pressed', String(on));
  b.classList.toggle('active', on);
  b.dispatchEvent(new Event('change', { bubbles: true }));
});
document.addEventListener('change', e => {
  const box = e.target.closest && e.target.closest('.rep');
  if (box) repeatSync(box.id.replace(/-rep-box$/, ''));
});
