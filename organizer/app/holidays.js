/* Gesetzliche Feiertage in Deutschland (bundesweit + je Bundesland), ohne externe Daten berechnet. */
(() => {
  'use strict';

  const STATES = {
    BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg',
    HB: 'Bremen', HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern',
    NI: 'Niedersachsen', NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz',
    SL: 'Saarland', SN: 'Sachsen', ST: 'Sachsen-Anhalt',
    SH: 'Schleswig-Holstein', TH: 'Thüringen',
  };

  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

  // Ostersonntag (Gauß/Meeus-Algorithmus, gregorianisch)
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100;
    const d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
  }

  function forYear(year, region) {
    const R = region || '';
    const inS = list => R !== '' && list.includes(R);
    const e = easter(year);
    const out = [];
    const push = (d, name) => out.push({ date: iso(d), name });

    push(new Date(year, 0, 1), 'Neujahr');
    if (inS(['BW', 'BY', 'ST'])) push(new Date(year, 0, 6), 'Heilige Drei Könige');
    if ((R === 'BE' && year >= 2019) || (R === 'MV' && year >= 2023)) {
      push(new Date(year, 2, 8), 'Internationaler Frauentag');
    }
    push(add(e, -2), 'Karfreitag');
    if (R === 'BB') push(e, 'Ostersonntag');
    push(add(e, 1), 'Ostermontag');
    push(new Date(year, 4, 1), 'Tag der Arbeit');
    push(add(e, 39), 'Christi Himmelfahrt');
    if (R === 'BB') push(add(e, 49), 'Pfingstsonntag');
    push(add(e, 50), 'Pfingstmontag');
    if (inS(['BW', 'BY', 'HE', 'NW', 'RP', 'SL'])) push(add(e, 60), 'Fronleichnam');
    if (R === 'SL') push(new Date(year, 7, 15), 'Mariä Himmelfahrt');
    if (R === 'TH' && year >= 2019) push(new Date(year, 8, 20), 'Weltkindertag');
    push(new Date(year, 9, 3), 'Tag der Deutschen Einheit');
    const reformation = ['BB', 'MV', 'SN', 'ST', 'TH'].concat(year >= 2018 ? ['HB', 'HH', 'NI', 'SH'] : []);
    if (inS(reformation)) push(new Date(year, 9, 31), 'Reformationstag');
    if (inS(['BW', 'BY', 'NW', 'RP', 'SL'])) push(new Date(year, 10, 1), 'Allerheiligen');
    if (R === 'SN') {
      // Buß- und Bettag: Mittwoch vor dem 23. November
      let d = new Date(year, 10, 22);
      while (d.getDay() !== 3) d = add(d, -1);
      push(d, 'Buß- und Bettag');
    }
    push(new Date(year, 11, 25), '1. Weihnachtstag');
    push(new Date(year, 11, 26), '2. Weihnachtstag');
    return out;
  }

  window.Holidays = {
    STATES,
    forYear,
    range(fromYear, toYear, region) {
      const out = [];
      for (let y = fromYear; y <= toYear; y++) out.push(...forYear(y, region));
      return out;
    },
  };
})();
