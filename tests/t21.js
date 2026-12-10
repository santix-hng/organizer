const { chromium, devices } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const base = 'http://127.0.0.1:8766';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
const ICS1 = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:einladung-7@firma.de\r\nDTSTART;TZID=Europe/Berlin:20261126T140000\r\nDTEND;TZID=Europe/Berlin:20261126T153000\r\nSUMMARY:Projektbesprechung\r\nLOCATION:Raum 3.14\r\nDESCRIPTION:Agenda folgt\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
const ICS3 = 'BEGIN:VCALENDAR\r\n' + [1, 2, 3].map(i => `BEGIN:VEVENT\r\nUID:kurs-${i}@vhs\r\nDTSTART;VALUE=DATE:2026112${i}\r\nSUMMARY:Kurs ${i}\r\nEND:VEVENT\r\n`).join('') + 'END:VCALENDAR\r\n';
(async () => {
  fs.mkdirSync('shots/ics', { recursive: true });
  fs.writeFileSync('shots/ics/einladung.ics', ICS1); fs.writeFileSync('shots/ics/kurs.ics', ICS3);
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(base + '/login'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]'); await page.waitForSelector('#td-title');
  const api = (m, u, b) => page.evaluate(async ([m, u, b]) => { const r = await fetch('/api/' + u, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: b ? JSON.stringify(b) : undefined }); return r.status === 204 ? null : r.json(); }, [m, u, b]);
  const today = await page.evaluate(() => todayIso());
  const plus = n => page.evaluate(n => iso(addDays(new Date(), n)), n);
  const [d1, d2, d5, dm2] = [await plus(1), await plus(2), await plus(5), await plus(-2)];
  const mine = (await api('GET', 'calendars')).find(c => c.is_default) || (await api('GET', 'calendars')).find(c => c.kind === 'user');
  const T = async (title, due, time = '') => (await api('POST', 'tasks', { title, due_date: due, due_time: time, calendar_id: mine.id })).id;
  const tA = await T('Alt überfällig', dm2), tB = await T('Heute fällig', today, '09:30'), tC = await T('Übermorgen', d2);
  const due = async id => (await api('GET', 'tasks')).find(t => t.id === id);
  const lastToast = () => page.locator('.toast').last().textContent();
  // Ziehen mit der Maus in Schritten: beim Start erscheinen leere Tage, das Ziel wird erst danach gemessen
  const mdrag = async (fromSel, toSel) => {
    const a = await page.locator(fromSel).first().boundingBox();
    await page.mouse.move(a.x + 30, a.y + 10); await page.mouse.down(); await page.mouse.move(a.x + 40, a.y + 30, { steps: 4 }); await page.waitForTimeout(150);
    const z = await page.locator(toSel).first().boundingBox();
    await page.mouse.move(z.x + 20, z.y + 8, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(500);
  };
  await page.reload(); await page.waitForSelector('#td-now .task');

  console.log('Heute: Ziehen am PC');
  ok(!(await page.isVisible(`.td-day[data-drop="${d5}"]`)), 'leerer Tag ist normal ausgeblendet');
  await mdrag(`#td-now .task[data-task="${tA}"]`, '#td-now-sec h2');
  ok((await due(tA)).due_date === today && (await lastToast()).includes('Heute'), 'Überfällig → Heute');
  await mdrag(`#td-now .task[data-task="${tB}"]`, `.td-day[data-drop="${d2}"] .day-h`);
  const b = await due(tB);
  ok(b.due_date === d2 && b.due_time === '09:30', 'Heute → Übermorgen, Uhrzeit bleibt ' + JSON.stringify([b.due_date, b.due_time, d2]));
  // leerer Tag als Ziel: nur beim Ziehen sichtbar
  const src = page.locator(`.task[data-task="${tC}"]`).first();
  const box = await src.boundingBox();
  await page.mouse.move(box.x + 30, box.y + 10); await page.mouse.down(); await page.mouse.move(box.x + 40, box.y + 30, { steps: 4 });
  await page.waitForTimeout(150);
  const vis5 = await page.isVisible(`.td-day[data-drop="${d5}"]`);
  const t5 = await page.locator(`.td-day[data-drop="${d5}"] .td-drop-hint`).boundingBox().catch(() => null);
  if (t5) { await page.mouse.move(t5.x + 20, t5.y + 10, { steps: 6 }); }
  await page.mouse.up(); await page.waitForTimeout(500);
  ok(vis5 && (await due(tC)).due_date === d5, 'leerer Tag erscheint beim Ziehen und nimmt die Aufgabe an');
  await page.locator('.toast').last().locator('button').click(); await page.waitForTimeout(500);
  ok((await due(tC)).due_date === d2, 'Rückgängig');
  await page.screenshot({ path: 'shots/heute-ziehen.png' });

  console.log('.ics öffnen (Kalender-Knopf)');
  await page.evaluate(() => showPage('calendar')); await page.waitForSelector('#cal-ics');
  await page.setInputFiles('#cal-ics-file', 'shots/ics/einladung.ics'); await page.waitForSelector('#ev-dlg[open]');
  ok(await page.inputValue('#ev-title') === 'Projektbesprechung' && await page.inputValue('#ev-date') === '2026-11-26' && await page.inputValue('#ev-time') === '14:00' && await page.inputValue('#ev-end-time') === '15:30' && await page.inputValue('#ev-loc') === 'Raum 3.14', 'ein Termin: Terminfenster ausgefüllt');
  await page.click('#ev-form button[type=submit]'); await page.waitForTimeout(500);
  let pb = (await api('GET', 'events?from=2026-11-01&to=2026-12-31')).filter(e => e.title === 'Projektbesprechung');
  ok(pb.length === 1, 'gespeichert');
  await page.setInputFiles('#cal-ics-file', 'shots/ics/einladung.ics'); await page.waitForTimeout(500);
  ok(!(await page.$('#ev-dlg[open]')) && (await lastToast()).includes('gibt es schon'), 'zweites Mal: „gibt es schon“ (UID gespeichert)');

  console.log('Mehrere Termine, Fenster-Drop');
  await page.evaluate(async text => {
    const dt = new DataTransfer(); dt.items.add(new File([text], 'kurs.ics', { type: 'text/calendar' }));
    const t = document.querySelector('#cal-body');
    t.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    t.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, ICS3);
  await page.waitForSelector('#ics-dlg[open]');
  ok((await page.textContent('#ics-h')).includes('3 Termine') && (await page.$$('#ics-list li')).length === 3, 'Vorschau mit 3 Terminen');
  await page.locator('#ics-dlg').screenshot({ path: 'shots/ics-vorschau.png' });
  await page.click('#ics-ok'); await page.waitForTimeout(600);
  const kurse = async () => (await api('GET', 'events?from=2026-11-01&to=2026-12-31')).filter(e => e.title.startsWith('Kurs '));
  ok((await kurse()).length === 3 && (await lastToast()).includes('3 Termine übernommen'), 'übernommen');
  await page.locator('.toast').last().locator('button').click(); await page.waitForTimeout(600);
  ok((await kurse()).length === 0, 'Rückgängig für alle');
  await page.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'bild.png', { type: 'image/png' })); const t = document.querySelector('#cal-body'); t.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); t.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); });
  await page.waitForTimeout(200); ok((await lastToast()).includes('.ics'), 'andere Datei: Hinweis');

  console.log('Teilen');
  const series = (await api('POST', 'events', { title: 'Lauftreff', calendar_id: mine.id, date: '2026-11-24', end_date: '2026-11-24', time: '18:00', end_time: '19:00', location: 'Park', reminders: [30], repeat: { freq: 'weekly', interval: 1, byweekday: [1] } })).id;
  const raw = await page.evaluate(id => fetch(`/api/events/${id}/ics`).then(r => r.text()), series);
  ok(raw.includes('RRULE:FREQ=WEEKLY') && raw.includes('DTSTART;TZID=Europe/Berlin:20261124T180000') && raw.includes('BEGIN:VTIMEZONE') && !raw.includes('VALARM') && raw.includes('LOCATION:Park'), 'Serie als .ics: Zeitzone, ohne Erinnerung');
  const one = await page.evaluate(id => fetch(`/api/events/${id}/ics?date=2026-12-08`).then(r => r.text()), series);
  ok(one.includes('DTSTART;TZID=Europe/Berlin:20261208T180000') && !one.includes('RRULE:FREQ=WEEKLY') && one.includes('UID:5-20261208@organizer'), 'nur dieser Termin');
  await page.evaluate(() => { window.__shared = null; navigator.canShare = () => true; navigator.share = async d => { window.__shared = { name: d.files[0].name, text: d.text, ics: await d.files[0].text() }; }; });
  await page.evaluate(() => { calSetView('week'); state.cursor = new Date(2026, 11, 8); render(); });
  await page.click('.wk-ev:has-text("Lauftreff")'); await page.waitForSelector('#ev-dlg[open]'); await page.waitForTimeout(400);
  ok(await page.isVisible('#ev-share'), 'Knopf „Teilen“');
  await page.click('#ev-share'); await page.waitForSelector('#pop-menu');
  ok((await page.textContent('#pop-menu')).includes('Nur diesen Termin'), 'Serie: Auswahl');
  await page.click('#pop-menu [data-act=one]'); await page.waitForTimeout(200);
  const sh = await page.evaluate(() => window.__shared);
  ok(sh && sh.name === 'Lauftreff.ics' && sh.ics.includes('20261208T180000') && sh.text === 'Lauftreff · Di, 8.12., 18:00–19:00 · Park', 'Teilen-Menü mit Datei und Text: ' + (sh && sh.text));
  await page.click('#ev-share'); await page.click('#pop-menu [data-act=all]'); await page.waitForTimeout(200);
  ok((await page.evaluate(() => window.__shared.text)).includes('(wiederholt sich)'), 'ganze Serie');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'shots/teilen.png' });

  console.log('Handy: lange drücken und ziehen');
  const ph = await browser.newContext({ ...devices['iPhone 13'] });
  const pg = await ph.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(base + '/login'); await pg.fill('input[name=password]', 'test'); await pg.click('button[type=submit]'); await pg.waitForSelector('#td-title');
  const cdp = await ph.newCDPSession(pg);
  const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const longDrag = async (fromSel, toSel, hold = 600) => {
    await pg.locator(fromSel).first().scrollIntoViewIfNeeded();
    const a = await pg.locator(fromSel).first().boundingBox();
    const ax = a.x + a.width / 2, ay = a.y + a.height / 2;
    await touch('touchStart', ax, ay); await pg.waitForTimeout(hold);
    const armed = await pg.evaluate(() => document.body.classList.contains('touch-drag'));
    const z = await pg.locator(toSel).first().boundingBox();
    if (!armed || !z) console.log('    (Ziehen nicht gestartet:', armed, JSON.stringify(z), ')');
    // Ziel nicht gut sichtbar: an den passenden Rand halten (dort scrollt es mit), bis es gut erreichbar ist
    const good = b => b && b.x > 10 && b.x < 280 && b.y > 90 && b.y < 520;
    let px = ax, py = ay;
    for (let k = 0; k < 60 && !good(await pg.locator(toSel).first().boundingBox()); k++) {
      const b = await pg.locator(toSel).first().boundingBox();
      const ex = b.x < 10 ? 6 : b.x > 280 ? 384 : 195, ey = b.y > 520 ? 650 : b.y < 90 ? 60 : py;
      if (ex !== px || ey !== py) { px = ex; py = ey; await touch('touchMove', px, py); }
      await pg.waitForTimeout(40);
    }
    Object.assign(z, await pg.locator(toSel).first().boundingBox());
    await touch('touchMove', 195, 330); await pg.waitForTimeout(80);               // weg vom Rand: Scrollen stoppt
    Object.assign(z, await pg.locator(toSel).first().boundingBox());
    for (let i = 1; i <= 8; i++) { await touch('touchMove', 195 + (z.x + 20 - 195) * i / 8, 330 + (z.y + 10 - 330) * i / 8); await pg.waitForTimeout(30); }
    await pg.waitForTimeout(100);
    const shot = await pg.screenshot({ path: 'shots/handy-ziehen-' + fromSel.replace(/[^a-z]/gi, '').slice(0, 12) + '.png' });
    console.log('    unter dem Finger:', await pg.evaluate(([x, y]) => document.elementsFromPoint(x, y).slice(0, 4).map(e => e.tagName + '.' + e.className).join(' > '), [z.x + 20, z.y + 10]), 'dragTask', await pg.evaluate(() => dragTaskId));
    console.log('    über:', await pg.evaluate(() => [...document.querySelectorAll('.drop-over, .drop-into')].map(x => x.className + ' ' + (x.dataset.drop || x.dataset.g)).join(' | ')), 'Ziel', JSON.stringify(z));
    await touch('touchEnd'); await pg.waitForTimeout(600);
  };
  ok(!(await pg.getAttribute(`.task[data-task="${tA}"]`, 'draggable')), 'am Touchscreen kein eingebautes Ziehen');
  await longDrag(`#td-now .task[data-task="${tA}"]`, `.td-day[data-drop="${d2}"] .day-h`);
  ok((await due(tA)).due_date === d2, 'Heute: lange drücken + ziehen → Übermorgen');
  ok(!(await pg.$('#task-dlg[open], #ta-dlg[open]')), 'danach öffnet sich nicht die Aufgabe');
  // kurz antippen öffnet weiter
  await pg.tap(`.task[data-task="${tB}"] .task-title`); await pg.waitForTimeout(300);
  ok(!!(await pg.$('#vw-dlg[open]')), 'kurzes Tippen öffnet die Aufgabe (Ansicht)'); await pg.keyboard.press('Escape');
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
  // Wischen ohne Halten scrollt und verschiebt nichts
  const a0 = await pg.locator(`.task[data-task="${tB}"]`).first().boundingBox();
  await touch('touchStart', a0.x + 50, a0.y + 10); for (let i = 1; i <= 5; i++) { await touch('touchMove', a0.x + 50, a0.y + 10 - i * 30); await pg.waitForTimeout(16); } await touch('touchEnd');
  await pg.waitForTimeout(400); ok((await due(tB)).due_date === d2, 'Wischen verschiebt nichts');
  // Aufgaben-Seite, Wochenbrett
  await pg.evaluate(() => { showPage('tasks'); }); await pg.waitForTimeout(300);
  await pg.evaluate(() => { const b = document.querySelector('#tk-view [data-v=board]'); if (b) b.click(); }); await pg.waitForTimeout(300);
  await longDrag(`.bd-col .task[data-task="${tB}"]`, `.bd-col[data-drop="${today}"] .bd-head`);
  ok((await due(tB)).due_date === today, 'Wochenbrett am Handy: auf anderen Tag ' + JSON.stringify(await due(tB)));
  await pg.evaluate(() => document.querySelector('#tk-view [data-v=list]').click()); await pg.waitForTimeout(300);
  await longDrag(`.tgroup .task[data-task="${tB}"]`, '.tgroup[data-g=none]');
  ok((await due(tB)).due_date === '', 'Liste am Handy: nach „Ohne Datum“');
  await ph.close();

  ok(!errs.length, 'keine JS-Fehler ' + errs.join(' | '));
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
