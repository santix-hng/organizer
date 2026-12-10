const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const shots = process.argv[2] || 'shots';
const base = 'http://127.0.0.1:8766';
const errors = [];
const check = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) errors.push(m); };
const log = m => console.log(m);
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('  SEITENFEHLER: ' + e.message); errors.push('pageerror ' + e.message); });
  page.on('console', m => { if (m.type() === 'error' && !/favicon|401|status of 400/.test(m.text())) { console.log('  KONSOLE: ' + m.text()); errors.push('console ' + m.text()); } });
  let promptAnswer = 'https://example.org';
  page.on('dialog', d => (d.type() === 'prompt' ? d.accept(promptAnswer) : d.accept()));
  await page.goto(base + '/login');
  await page.fill('input[name=password]', 'test');
  await page.click('button[type=submit]');
  await page.waitForSelector('#td-title');
  const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };
  const today = new Date(), t0 = iso(today);
  const call = (method, url, body) => page.evaluate(async b => { const r = await fetch(b.url, { method: b.method, headers: b.H, body: b.body ? JSON.stringify(b.body) : undefined }); return r.status === 204 ? null : r.json(); }, { method, url, body, H });
  const get = url => call('GET', url);
  const post = (url, body) => call('POST', url, body);
  const cal = (await get('/api/calendars')).find(c => c.kind === 'user').id;

  /* ---------- Schnelleingabe: Auswertung des Textes ---------- */
  log('Schnelleingabe (Auswertung)');
  const pq = t => page.evaluate(x => parseQuick(x), t);
  let p = await pq('Müll rausbringen jeden Montag 18:00 #haushalt !');
  check(p.title === 'Müll rausbringen' && p.kind === 'task' && p.repeat && p.repeat.freq === 'weekly' && p.due_time === '18:00' && p.tags[0] === 'haushalt' && p.priority, 'jeden Montag 18:00 #tag !');
  check(p.due_date && new Date(p.due_date + 'T12:00').getDay() === 1, '… erster Termin ist ein Montag');
  p = await pq('Sport montags und mittwochs');
  check(p.repeat && p.repeat.byweekday.join() === '0,2' && p.title === 'Sport', 'montags und mittwochs');
  p = await pq('Putzen alle 2 Wochen');
  check(p.repeat && p.repeat.freq === 'weekly' && p.repeat.interval === 2 && p.title === 'Putzen', 'alle 2 Wochen');
  p = await pq('Treffen jeden zweiten Freitag');
  check(p.repeat && p.repeat.interval === 2 && p.repeat.freq === 'weekly', 'jeden zweiten Freitag');
  p = await pq('Gießen täglich');
  check(p.repeat && p.repeat.freq === 'daily' && p.due_date === t0, 'täglich (ab heute)');
  p = await pq('Werktags Sport');
  check(p.repeat && p.repeat.byweekday.join() === '0,1,2,3,4', 'Werktags');
  p = await pq('Miete jeden Monat');
  check(p.repeat && p.repeat.freq === 'monthly', 'jeden Monat');
  p = await pq('Zahnarzt Freitag 10–11');
  check(p.kind === 'event' && p.due_time === '10:00' && p.end_time === '11:00' && p.title === 'Zahnarzt' && new Date(p.due_date + 'T12:00').getDay() === 5, 'Termin: Zahnarzt Freitag 10–11');
  p = await pq('Teammeeting jeden Dienstag 9:30-10:15 bis 31.12.');
  check(p.kind === 'event' && p.due_time === '09:30' && p.end_time === '10:15' && p.repeat && p.repeat.until && p.repeat.until.endsWith('-12-31'), 'Termin mit Wiederholung und Ende');
  p = await pq('Termin: Kaffee morgen');
  check(p.kind === 'event' && p.title === 'Kaffee' && !p.due_time, 'Vorangestelltes „Termin“ (ganztägig)');
  p = await pq('Bericht bis 15.12.');
  check(p.kind === 'task' && !p.repeat && /-12-15$/.test(p.due_date) && p.title === 'Bericht', '„bis 15.12.“ ist eine Frist');
  p = await pq('Wäsche um 8 Uhr');
  check(p.due_time === '08:00' && p.kind === 'task' && p.title === 'Wäsche', 'um 8 Uhr');
  p = await pq('Seite 12 lesen');
  check(p.kind === 'task' && p.title === 'Seite 12 lesen' && !p.due_date, 'Zahlen im Titel bleiben Titel');
  p = await pq('Paket abholen morgen 17:30 #post !');
  check(p.kind === 'task' && p.due_date === iso(addDays(today, 1)) && p.due_time === '17:30', 'bisherige Eingabe geht weiter');

  /* ---------- Schnelleingabe: Anlegen ---------- */
  log('Schnelleingabe (Anlegen)');
  await page.fill('#td-quick input', 'Zahnarzt Kontrolle morgen 10–11');
  check((await page.locator('#td-quick .quick-hint').innerText()).includes('Termin') && (await page.locator('#td-quick .quick-hint').innerText()).includes('10:00–11:00'), 'Vorschau nennt Termin und Zeitraum');
  await page.press('#td-quick input', 'Enter');
  await page.waitForFunction(() => document.querySelector('#toasts').innerText.includes('Termin „Zahnarzt Kontrolle“'));
  let evs = await get(`/api/events?from=${t0}&to=${iso(addDays(today, 3))}`);
  const kon = evs.find(e => e.title === 'Zahnarzt Kontrolle');
  check(kon && kon.date === iso(addDays(today, 1)) && kon.time === '10:00' && kon.end_time === '11:00', 'Termin wurde angelegt');
  await page.fill('#td-quick input', 'Hanteln jeden Dienstag und Donnerstag 7:00');
  check((await page.locator('#td-quick .quick-hint').innerText()).includes('Di, Do'), 'Vorschau nennt Wochentage');
  await page.press('#td-quick input', 'Enter');
  await page.waitForFunction(async () => (await (await fetch('/api/tasks')).json()).some(t => t.title === 'Hanteln'));
  let tasks = await get('/api/tasks');
  const han = tasks.find(t => t.title === 'Hanteln');
  check(han && han.repeat && han.repeat.byweekday.join() === '1,3' && han.due_time === '07:00', 'Aufgabe mit zwei Wochentagen angelegt');
  const hanDay = new Date(han.due_date + 'T12:00').getDay();
  check(hanDay === 2 || hanDay === 4, '… beginnt an einem der beiden Tage');
  // Palette
  await page.keyboard.press('Control+k');
  await page.fill('#pal-q', 'Arzt Montag 14–15');
  await page.waitForFunction(() => document.querySelector('#pal-list').innerText.includes('Termin anlegen'));
  check((await page.locator('#pal-list .pal-item').first().innerText()).includes('Termin anlegen'), 'Palette: Termin steht vorn');
  await page.keyboard.press('Escape');

  /* ---------- Wiederholungs-Editor: Aufgabe ---------- */
  log('Wiederholungs-Editor (Aufgabe)');
  const tid = (await post('/api/tasks', { title: 'Wiederholungstest', due_date: t0 })).id;
  await page.reload(); await page.waitForSelector('#page .ph');
  await page.click('.side [data-page=tasks]');
  await page.locator('.task', { hasText: 'Wiederholungstest' }).first().click();
  const save = async () => { await page.click('#ta-form button[type=submit]'); await page.waitForTimeout(400); await page.locator('.task', { hasText: 'Wiederholungstest' }).first().click(); await page.waitForSelector('#ta-dlg[open]'); };
  await page.waitForSelector('#ta-dlg #tkr-rep');
  check(await page.locator('#tkr-days').isHidden(), 'Wochentage erst bei „wöchentlich“');
  await page.selectOption('#tkr-rep', 'weekly');
  await page.waitForFunction(() => document.querySelector('#tkr-days') && !document.querySelector('#tkr-days').hidden);
  await page.fill('#tkr-int', '2'); await page.press('#tkr-int', 'Tab');
  await page.waitForTimeout(300);
  const wdNow = (today.getDay() + 6) % 7, other = (wdNow + 2) % 7;
  await page.click(`#tkr-days [data-wd="${other}"]`);
  await save();
  let t = (await get('/api/tasks')).find(x => x.id === tid);
  check(t.repeat && t.repeat.freq === 'weekly' && t.repeat.interval === 2 && t.repeat.byweekday.includes(wdNow) && t.repeat.byweekday.includes(other), 'Intervall und zwei Wochentage gespeichert');
  check((await page.locator('#tkr-unit').innerText()) === 'Wochen', 'Einheit „Wochen“ bei 2');
  await page.fill('#tkr-count', '5'); await page.press('#tkr-count', 'Tab');
  await save();
  t = (await get('/api/tasks')).find(x => x.id === tid);
  check(t.repeat && t.repeat.count === 5, 'Ende nach 5 Mal');
  check(t.occurrences.length === 4, '… vier weitere Termine werden gezeigt (' + t.occurrences.length + ')');
  await page.click(`#tkr-days [data-wd="${other}"]`);
  await save();
  t = (await get('/api/tasks')).find(x => x.id === tid);
  check(!t.repeat.byweekday, 'Nur der Startwochentag bleibt: keine Liste nötig');
  await page.click('#ta-cancel');

  /* ---------- Wiederholungs-Editor: Termin-Fenster ---------- */
  log('Wiederholungs-Editor (Termin)');
  await page.click('.side [data-page=calendar]');
  await page.click('#cal-new');
  await page.fill('#ev-title', 'Yoga');
  await page.selectOption('#ev-rep', 'weekly');
  await page.fill('#ev-int', '2');
  await page.click('#ev-days [data-wd="4"]');
  await page.fill('#ev-count', '6');
  await page.click('#ev-form button[type=submit]');
  await page.waitForTimeout(500);
  evs = await get(`/api/events?from=${t0}&to=${iso(addDays(today, 60))}`);
  const yoga = evs.filter(e => e.title === 'Yoga');
  check(yoga.length >= 1 && yoga[0].repeat.interval === 2 && yoga[0].repeat.byweekday.includes(4) && yoga[0].repeat.count === 6, 'Termin mit Intervall, Wochentagen und Anzahl angelegt');
  const yogaDates = yoga.map(e => e.date);
  check(yoga.length >= 2 && new Set(yogaDates.map(d => new Date(d + 'T12:00').getDay())).has(5), 'Serie enthält Freitage');
  await page.screenshot({ path: shots + '/n2-wiederholen.png' });

  /* ---------- Serie ziehen ---------- */
  log('Serientermine ziehen');
  const mon = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  await post('/api/events', { title: 'Serienprobe', date: iso(mon), end_date: iso(mon), time: '15:00', end_time: '16:00', calendar_id: cal, repeat: { freq: 'weekly', interval: 1 } });
  await page.reload(); await page.waitForSelector('.wk-ev');
  const dragEv = async (title, dy, dx = 0) => {
    const el = page.locator('.wk-ev', { hasText: title }).first();
    const b = await el.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + 10); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx / 2, b.y + 10 + dy / 2, { steps: 4 });
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + 10 + dy, { steps: 4 });
    await page.mouse.up();
  };
  await dragEv('Serienprobe', 46);                        // eine Stunde später
  await page.waitForSelector('#scope-dlg[open]');
  check((await page.locator('#scope-dlg').innerText()).includes('Serienprobe'), 'Rückfrage zur Serie erscheint');
  await page.click('#scope-dlg [data-scope=one]');
  await page.waitForTimeout(500);
  evs = await get(`/api/events?from=${iso(mon)}&to=${iso(addDays(mon, 14))}`);
  const single = evs.filter(e => e.title === 'Serienprobe' && !e.recurring);
  check(single.length === 1 && single[0].time === '16:00', 'Nur dieser Termin: ein Einzeltermin um 16:00');
  check(evs.filter(e => e.title === 'Serienprobe' && e.recurring && e.time === '15:00').length >= 1 && !evs.some(e => e.recurring && e.title === 'Serienprobe' && e.date === iso(mon)), 'Serie behält 15:00, der gezogene Tag ist ausgenommen');
  // jetzt eine ganze Serie einen Tag nach rechts schieben
  await post('/api/events', { title: 'Wochenrunde', date: iso(mon), end_date: iso(mon), time: '09:00', end_time: '10:00', calendar_id: cal, repeat: { freq: 'weekly', interval: 1, byweekday: [0, 2] } });
  await page.reload(); await page.waitForSelector('.wk-ev');
  const colW = (await page.locator('.wk-col').first().boundingBox()).width;
  await dragEv('Wochenrunde', 0, colW);
  await page.waitForSelector('#scope-dlg[open]');
  await page.click('#scope-dlg [data-scope=all]');
  await page.waitForTimeout(500);
  const wr = (await get(`/api/events?from=${iso(mon)}&to=${iso(addDays(mon, 14))}`)).filter(e => e.title === 'Wochenrunde');
  const wrDays = [...new Set(wr.map(e => (new Date(e.date + 'T12:00').getDay() + 6) % 7))].sort().join();
  check(wrDays === '1,3', 'Ganze Serie: Mo/Mi wird zu Di/Do (' + wrDays + ')');
  await dragEv('Wochenrunde', 46);
  await page.waitForSelector('#scope-dlg[open]');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check(!(await page.locator('#scope-dlg').evaluate(d => d.open)) && (await get(`/api/events?from=${iso(mon)}&to=${iso(addDays(mon, 14))}`)).filter(e => e.title === 'Wochenrunde').every(e => e.time === '09:00'), 'Abbrechen ändert nichts');

  /* ---------- Liste: ziehen und sortieren ---------- */
  log('Aufgabenliste ziehen und sortieren');
  const later = iso(addDays(today, 20));
  const L1 = (await post('/api/tasks', { title: 'Später-A', due_date: later })).id;
  const L2 = (await post('/api/tasks', { title: 'Später-B', due_date: later })).id;
  const L3 = (await post('/api/tasks', { title: 'Später-C', due_date: later })).id;
  await page.reload(); await page.waitForSelector('#page .ph');
  await page.click('.side [data-page=tasks]');
  await page.waitForSelector('.tgroup[data-g=later] .task');
  await page.evaluate(() => { state.taskView = 'list'; renderTasks(); });
  await page.locator('.tgroup[data-g=later] .task', { hasText: 'Später-A' }).dragTo(page.locator('.tgroup[data-g=today] .group-h'));
  await page.waitForTimeout(500);
  const a = (await get('/api/tasks')).find(x => x.id === L1);
  check(a.due_date === t0, 'Von „Später“ nach „Heute“ gezogen setzt das Datum');
  check((await page.locator('.tgroup[data-g=today]').innerText()).includes('Später-A'), 'Aufgabe steht jetzt unter „Heute“');
  // in eine leere Gruppe ziehen
  await page.evaluate(async ids => { for (const id of ids) await fetch('/api/tasks/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify({ due_date: '' }) }); }, []);
  // manuell sortieren
  await page.selectOption('#tk-sort', 'manual');
  await page.waitForTimeout(200);
  const order = () => page.evaluate(() => [...document.querySelectorAll('.tgroup[data-g=later] .task .task-title')].map(x => x.textContent.trim()).filter(x => x.startsWith('Später-')));
  check((await order()).join() === 'Später-B,Später-C', 'Manuelle Reihenfolge zu Beginn nach Anlage: ' + (await order()).join());
  {
    // beim Ziehen erscheinen leere Gruppen als Ziel; das Ziel danach neu vermessen
    const sb = await page.locator('.tgroup[data-g=later] .task', { hasText: 'Später-B' }).boundingBox();
    await page.mouse.move(sb.x + 60, sb.y + 10); await page.mouse.down();
    await page.mouse.move(sb.x + 60, sb.y + 25, { steps: 3 });
    await page.waitForTimeout(150);
    const cb = await page.locator('.tgroup[data-g=later] .task', { hasText: 'Später-C' }).boundingBox();
    await page.mouse.move(cb.x + 60, cb.y + cb.height - 6, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(500);
  }
  check((await order()).join() === 'Später-C,Später-B', 'Von Hand umsortiert: ' + (await order()).join());
  await page.reload(); await page.waitForSelector('.tgroup[data-g=later] .task');
  check((await order()).join() === 'Später-C,Später-B', 'Reihenfolge bleibt nach dem Neuladen');
  await page.selectOption('#tk-sort', 'alpha');
  check((await order()).join() === 'Später-B,Später-C', 'A–Z sortiert alphabetisch');
  await page.selectOption('#tk-sort', 'auto');
  // Rückgängig nach Ziehen
  await page.locator('.tgroup[data-g=later] .task', { hasText: 'Später-C' }).dragTo(page.locator('.tgroup[data-g=today] .group-h'));
  await page.waitForSelector('#toasts .toast button');
  await page.click('#toasts .toast button');
  await page.waitForTimeout(500);
  check((await get('/api/tasks')).find(x => x.id === L3).due_date === later, 'Rückgängig stellt das Datum wieder her');
  await page.screenshot({ path: shots + '/n2-liste.png' });

  /* ---------- Notizen: Formatleiste ---------- */
  log('Formatleiste');
  await page.click('.side [data-page=notes]');
  await page.click('#nt-new');
  await page.waitForSelector('#ne-view');
  await page.fill('#ne-title', 'Format-Test');
  await page.click('#ne-view');
  await page.keyboard.type('Titel der Notiz');
  await page.click('#ne-fmt [data-cmd=h2]');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Ein wichtiger Satz');
  await page.keyboard.press('Shift+Home');
  await page.click('#ne-fmt [data-cmd=bold]');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.click('#ne-fmt [data-cmd=todo]');
  await page.keyboard.type('Milch kaufen');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Brot kaufen');
  await page.waitForTimeout(900);
  let nid = (await get('/api/notes')).find(n => n.title === 'Format-Test');
  check(/^## Titel der Notiz/m.test(nid.body), 'Überschrift-Knopf: ## … (' + JSON.stringify(nid.body.slice(0, 40)) + ')');
  check(/\*\*Ein wichtiger Satz\*\*/.test(nid.body), 'Fett-Knopf: **…**');
  check(/- \[ \] Milch kaufen/.test(nid.body), 'Kästchen-Knopf: - [ ]');
  check(await page.locator('#ne-view h2').count() === 1 && await page.locator('#ne-view input[type=checkbox]').count() >= 1, 'Im Editor sichtbar');
  // Liste, Zitat, Link, Code
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.click('#ne-fmt [data-cmd=ul]');
  await page.keyboard.type('Punkt eins');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.click('#ne-fmt [data-cmd=quote]');
  await page.keyboard.type('Zitat');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.keyboard.type('Zum Linkziel');
  await page.keyboard.press('Shift+Home');
  await page.click('#ne-fmt [data-cmd=link]');
  await page.waitForTimeout(900);
  nid = (await get('/api/notes')).find(n => n.title === 'Format-Test');
  check(/^- Punkt eins/m.test(nid.body), 'Listen-Knopf: - …');
  check(/^> Zitat/m.test(nid.body), 'Zitat-Knopf: > …');
  check(/\[Zum Linkziel\]\(https:\/\/example\.org\/?\)/.test(nid.body), 'Link-Knopf: [Text](Adresse)');
  check(await page.locator('#ne-fmt [data-cmd=h2]').isVisible(), 'Leiste bleibt sichtbar');
  await page.click('#ne-src');
  check(await page.locator('#ne-fmt').isHidden(), 'Im Markdown-Modus ist die Leiste aus');
  await page.click('#ne-src');
  await page.screenshot({ path: shots + '/n2-notiz.png' });

  /* ---------- Anhänge ---------- */
  log('Anhänge');
  await page.setInputFiles('#ne-file', { name: 'punkt.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('#ne-view img');
  await page.waitForTimeout(900);
  nid = (await get('/api/notes')).find(n => n.title === 'Format-Test');
  check(/!\[punkt\.png\]\(\/api\/files\/\d+\)/.test(nid.body), 'Bild-Anhang als Markdown gespeichert');
  const imgOk = await page.evaluate(async () => { const i = document.querySelector('#ne-view img'); const r = await fetch(i.src); return r.ok && r.headers.get('content-type').startsWith('image/'); });
  check(imgOk, 'Bild wird ausgeliefert');
  await page.setInputFiles('#ne-file', { name: 'liste.txt', mimeType: 'text/plain', buffer: Buffer.from('Hallo') });
  await page.waitForSelector('#ne-view a[href*="/api/files/"]');
  await page.waitForTimeout(900);
  nid = (await get('/api/notes')).find(n => n.title === 'Format-Test');
  check(/\[liste\.txt\]\(\/api\/files\/\d+\)/.test(nid.body), 'Datei-Anhang als Link gespeichert');
  // Einfügen aus der Zwischenablage (Screenshot)
  await page.evaluate(buf => {
    const bytes = Uint8Array.from(atob(buf), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
    document.querySelector('#ne-view').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PNG.toString('base64'));
  await page.waitForFunction(() => document.querySelectorAll('#ne-view img').length === 2);
  check(true, 'Bild aus der Zwischenablage eingefügt');
  // Nicht erlaubter Typ
  await page.setInputFiles('#ne-file', { name: 'virus.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
  await page.waitForFunction(() => document.querySelector('#toasts').innerText.includes('nicht erlaubt'));
  check(true, 'Falscher Dateityp wird abgelehnt');

  /* ---------- Notiz mit Termin verknüpfen ---------- */
  log('Notiz ↔ Termin');
  await page.click('#ne-evadd');
  await page.waitForSelector('#ne-evq');
  check(await page.locator('#ne-evres button').count() > 0, 'Vorschlagsliste mit kommenden Terminen');
  await page.fill('#ne-evq', 'Zahnarzt Kon');
  await page.waitForFunction(() => { const x = document.querySelector('#ne-evres').innerText; return x.includes('Zahnarzt Kontrolle') && !x.includes('Yoga'); });
  await page.click('#ne-evres [data-ev]');
  await page.waitForSelector('#ne-ev');
  await page.waitForFunction(() => document.querySelector('#ne-evt').textContent.includes('Zahnarzt Kontrolle'), null, { timeout: 8000 }).catch(async () => console.log('  DEBUG ne-link:', await page.evaluate(() => document.querySelector('#ne-link').textContent)));
  nid = (await get('/api/notes')).find(n => n.title === 'Format-Test');
  check(nid.event_id === kon.id, 'Verknüpfung gespeichert');
  await page.click('#ne-ev');
  await page.waitForSelector('#cal-body');
  check(await page.locator('#cal-title').isVisible(), 'Klick springt in den Kalender');
  await page.click('.side [data-page=notes]');
  await page.waitForSelector('#ne-evoff');
  await page.click('#ne-evoff');
  await page.waitForSelector('#ne-evadd');
  check((await get('/api/notes')).find(n => n.title === 'Format-Test').event_id === null, 'Verknüpfung gelöst');

  /* ---------- Symbole und kompakte Zeilen ---------- */
  log('Symbole und kompakte Zeilen');
  check(await page.locator('.side .nav .ni svg').count() === 4 && await page.locator('.tabbar .ni svg').count() === 5, 'Navigation nutzt gezeichnete Symbole');
  const glyphs = await page.evaluate(() => /[☀▦✓✎★↻✕🗑☰]/.test(document.body.innerText));
  check(!glyphs, 'Keine Schriftzeichen-Symbole mehr sichtbar');
  await page.click('.side [data-page=tasks]');
  await page.waitForSelector('.tgroup .task');
  const hNormal = await page.locator('.tgroup .task').first().evaluate(e => e.getBoundingClientRect().height);
  await page.click('#btn-density');
  check(await page.evaluate(() => document.body.classList.contains('compact')), 'Schalter für kompakte Zeilen');
  const hCompact = await page.locator('.tgroup .task').first().evaluate(e => e.getBoundingClientRect().height);
  check(hCompact < hNormal - 6, `Zeilen sind niedriger (${Math.round(hNormal)} → ${Math.round(hCompact)} px)`);
  await page.screenshot({ path: shots + '/n2-kompakt.png' });
  await page.reload(); await page.waitForSelector('#page .ph');
  check(await page.evaluate(() => document.body.classList.contains('compact')), 'Einstellung bleibt nach dem Neuladen');
  await page.click('#btn-density');

  /* ---------- Handy ---------- */
  log('Handy');
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(200);
  for (const pg of ['today', 'tasks', 'notes']) {
    await page.click(`.tabbar [data-page=${pg}]`); await page.waitForTimeout(300);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), pg + ': kein horizontales Scrollen');
  }
  await page.click('.tabbar [data-page=today]');
  await page.fill('#td-quick input', 'Test jeden Montag 9:00');
  check(await page.locator('#td-quick .quick-hint').isVisible(), 'Vorschau auch am Handy sichtbar');
  await page.screenshot({ path: shots + '/n2-handy.png' });
  await page.fill('#td-quick input', '');
  await page.click('.tabbar [data-page=notes]');
  await page.locator('#nt-list .nl-item').first().click();
  await page.waitForSelector('#ne-fmt');
  check(await page.evaluate(() => { const f = document.querySelector('#ne-fmt'); return f.getBoundingClientRect().right <= innerWidth + 1; }), 'Formatleiste passt auf den Bildschirm');
  await page.screenshot({ path: shots + '/n2-handy-notiz.png' });

  await browser.close();
  console.log(errors.length ? 'FEHLER: ' + errors.join('\n') : 'ALLES OK');
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
