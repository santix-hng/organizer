const { chromium, devices } = require('/opt/npm-tools/node_modules/playwright');
const base = 'http://127.0.0.1:8766';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
const TRIP = `Darmstadt Hbf → Rathaus, Vellmar
11.12.2026

ICE 1670
To Bremen Hbf
From 9:58 Darmstadt Hbf, Platform 5
To 12:27 Kassel-Wilhelmshöhe, Platform 3

STR 1
To Vellmar
From 12:33 Bahnhof Wilhelmshöhe, Kassel, Bus stop E
To 13:07 Rathaus, Vellmar

View journey:
https://int.bahn.de/en/buchung/start?vbid=00000000%2D0000%2D0000%2D0000%2D000000000000`;
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 860 } });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(base + '/login'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]'); await page.waitForSelector('#td-title');
  const trips = () => page.evaluate(async () => (await (await fetch('/api/events?from=2026-12-01&to=2026-12-31')).json()).filter(e => e.title.startsWith('🚆')));
  const paste = (sel, text) => page.evaluate(([sel, text]) => {
    const inp = document.querySelector(sel); inp.focus();
    const dt = new DataTransfer(); dt.setData('text/plain', text);
    inp.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, [sel, text]);

  console.log('Erkennung (gleich wie im Server)');
  const t = await page.evaluate(T => parseTrip(T), TRIP);
  ok(t.title === '🚆 Darmstadt Hbf → Rathaus, Vellmar' && t.date === '2026-12-11' && t.time === '09:58' && t.end_time === '13:07' && t.location === 'Darmstadt Hbf, Gleis 5', 'Titel, Zeit, Ort');
  ok(t.description === 'ICE 1670 Richtung Bremen Hbf\n9:58 Darmstadt Hbf (Gleis 5) → 12:27 Kassel-Wilhelmshöhe (Gleis 3)\n\nSTR 1 Richtung Vellmar\n12:33 Bahnhof Wilhelmshöhe, Kassel (Steig E) → 13:07 Rathaus, Vellmar\n\nBuchung: https://int.bahn.de/en/buchung/start?vbid=00000000%2D0000%2D0000%2D0000%2D000000000000', 'Beschreibung');
  const de = await page.evaluate(() => parseTrip('Berlin Hbf → München Hbf\nFr., 18.12.2026\n\nICE 1009\nRichtung München Hbf\nAb 22:15 Berlin Hbf (tief), Gleis 1\nAn 05:40 München Hbf, Gleis 22\n\nReise ansehen:\nhttps://www.bahn.de/x'));
  ok(de.end_date === '2026-12-19' && de.end_time === '05:40' && de.description.includes('(+1 Tag)'), 'deutsch, über Mitternacht');
  ok(await page.evaluate(() => parseTrip('Zahnarzt morgen 10 Uhr\nmit Max') === null), 'normaler Text ist keine Reise');
  ok((await page.evaluate(T => parseTrip(T), TRIP.replace('11.12.2026', ''))).error.includes('Datum'), 'ohne Datum: Fehler');

  console.log('Schnelleingabe auf „Heute“');
  await paste('#td-quick input', TRIP);
  ok(await page.inputValue('#td-quick input') === '🚆 Darmstadt Hbf → Rathaus, Vellmar', 'Eingabe zeigt die Strecke');
  const hint = await page.textContent('#td-quick .quick-hint');
  ok(hint.includes('Bahnreise') && hint.includes('09:58–13:07') && hint.includes('1 Umstieg') && !!(await page.$('#td-quick .quick-hint .cdot')), 'Vorschau: ' + hint);
  await page.screenshot({ path: 'shots/reise-vorschau.png', clip: { x: 230, y: 0, width: 1070, height: 200 } });
  await page.press('#td-quick input', 'Enter'); await page.waitForTimeout(600);
  let ev = await trips();
  ok(ev.length === 1 && ev[0].time === '09:58' && ev[0].end_time === '13:07' && ev[0].location === 'Darmstadt Hbf, Gleis 5' && ev[0].description.includes('STR 1'), 'Termin angelegt');
  ok((await page.textContent('.toast')).includes('Bahnreise'), 'Meldung mit Rückgängig');
  ok(await page.inputValue('#td-quick input') === '', 'Eingabe geleert');
  // Ändern des Textes verwirft die Reise
  await paste('#td-quick input', TRIP); await page.type('#td-quick input', ' x');
  ok(!(await page.textContent('#td-quick .quick-hint')).includes('Bahnreise'), 'getippt → normale Eingabe');
  await page.fill('#td-quick input', '');
  // + öffnet das Terminfenster
  await paste('#td-quick input', TRIP); await page.click('#td-quick .quick-plus'); await page.waitForSelector('#ev-dlg[open]');
  ok(await page.inputValue('#ev-title') === '🚆 Darmstadt Hbf → Rathaus, Vellmar' && await page.inputValue('#ev-time') === '09:58' && await page.inputValue('#ev-loc') === 'Darmstadt Hbf, Gleis 5' && (await page.inputValue('#ev-desc')).includes('ICE 1670'), '+ öffnet das Terminfenster mit allem');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  if (await page.$('#ev-dlg[open]')) { page.once('dialog', d => d.accept()); await page.keyboard.press('Escape'); }
  // ohne Datum
  await paste('#td-quick input', TRIP.replace('11.12.2026', ''));
  ok((await page.textContent('#td-quick .quick-hint')).includes('fehlt das Datum'), 'ohne Datum: Hinweis');
  await page.press('#td-quick input', 'Enter'); await page.waitForTimeout(300);
  ok((await trips()).length === 1, 'nichts angelegt');
  await page.fill('#td-quick input', '');

  console.log('Befehlspalette');
  await page.keyboard.press('Meta+k').catch(() => {});
  if (!(await page.$('#pal-dlg[open]'))) await page.evaluate(() => openPalette());
  await paste('#pal-q', TRIP); await page.waitForTimeout(200);
  const pal = await page.textContent('#pal-list');
  ok(pal.includes('Bahnreise anlegen') && pal.includes('1 Umstieg'), 'Palette bietet Bahnreise an');
  await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  ok((await trips()).length === 2, 'aus der Palette angelegt');

  console.log('Handy');
  const ph = await browser.newContext({ ...devices['iPhone 13'] });
  const pg = await ph.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(base + '/login'); await pg.fill('input[name=password]', 'test'); await pg.click('button[type=submit]'); await pg.waitForSelector('#td-title');
  await pg.evaluate(([sel, text]) => { const inp = document.querySelector(sel); inp.focus(); const dt = new DataTransfer(); dt.setData('text/plain', text); inp.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, ['#td-quick input', TRIP]);
  await pg.screenshot({ path: 'shots/handy-reise.png' });
  ok((await pg.textContent('#td-quick .quick-hint')).includes('Bahnreise'), 'Vorschau am Handy');
  await ph.close();

  ok(!errs.length, 'keine JS-Fehler ' + errs.join(' | '));
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
