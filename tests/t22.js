const { chromium, devices } = require('/opt/npm-tools/node_modules/playwright');
const base = 'http://127.0.0.1:8766';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(base + '/login'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]'); await page.waitForSelector('#td-title');
  const api = (m, u, b) => page.evaluate(async ([m, u, b]) => { const r = await fetch('/api/' + u, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: b ? JSON.stringify(b) : undefined }); return r.status === 204 ? null : r.json(); }, [m, u, b]);

  console.log('Wiederholung ab Erledigung');
  await page.evaluate(() => showPage('tasks')); await page.waitForSelector('#tk-quick input');
  await page.fill('#tk-quick input', 'Filter wechseln alle 3 Monate nach Erledigung');
  ok((await page.textContent('#tk-quick .quick-hint')).includes('3 Monate nach Erledigung'), 'Vorschau der Schnelleingabe: ' + await page.textContent('#tk-quick .quick-hint'));
  await page.press('#tk-quick input', 'Enter'); await page.waitForTimeout(500);
  let t = (await api('GET', 'tasks')).find(x => x.title === 'Filter wechseln');
  ok(t && t.repeat && t.repeat.from_done && t.repeat.interval === 3 && t.repeat.freq === 'monthly', 'angelegt mit „ab Erledigung“');
  ok((await page.textContent(`.task[data-task="${t.id}"]`)).includes('3 Monate nach Erledigung'), 'in der Liste sichtbar');
  await page.click(`.task[data-task="${t.id}"] .task-title`); await page.waitForSelector('#ta-dlg[open]'); await page.waitForTimeout(200);
  ok(await page.isChecked('#tkr-after') && await page.isVisible('#tkr-from'), 'Aufgabenfenster: „zählen ab Erledigung“ gewählt');
  await page.screenshot({ path: 'shots/ab-erledigung.png', clip: await page.locator('#ta-dlg').boundingBox() });
  await page.selectOption('#tkr-rep', 'weekly'); await page.waitForTimeout(100);
  ok(!(await page.isVisible('#tkr-days')), 'Wochentage bei „ab Erledigung“ ausgeblendet');
  await page.check('[name="tkr-from"][value="due"]'); await page.waitForTimeout(100);
  ok(await page.isVisible('#tkr-days'), '… und bei „ab Fälligkeit“ wieder da');
  await page.check('#tkr-after'); await page.fill('#tkr-int', '2');
  await page.click('#ta-dlg button[type=submit]'); await page.waitForTimeout(500);
  t = (await api('GET', 'tasks')).find(x => x.id === t.id);
  ok(t.repeat.freq === 'weekly' && t.repeat.interval === 2 && t.repeat.from_done === true && !t.repeat.byweekday, 'gespeichert: alle 2 Wochen ab Erledigung ' + JSON.stringify(t.repeat));
  // Termine haben die Auswahl nicht
  await page.evaluate(() => showPage('calendar')); await page.click('#cal-new'); await page.waitForSelector('#ev-dlg[open]');
  ok(!(await page.$('#ev-after')), 'Terminfenster ohne „ab Erledigung“');
  await page.keyboard.press('Escape');

  console.log('Ort → Karte');
  const cal = (await api('GET', 'calendars')).find(c => c.kind === 'user');
  const today = await page.evaluate(() => todayIso());
  await api('POST', 'events', { title: 'Zahnarzt', date: today, time: '23:00', end_time: '23:30', calendar_id: cal.id, location: 'Praxis Müller, Kassel' });
  await page.evaluate(() => reload('events')); await page.evaluate(() => showPage('today')); await page.waitForSelector('.ev-line a.maplink');
  const href = await page.getAttribute('.ev-line a.maplink', 'href');
  ok(href === 'https://www.google.com/maps/dir/?api=1&destination=Praxis%20M%C3%BCller%2C%20Kassel' && await page.getAttribute('.ev-line a.maplink', 'target') === '_blank', 'Heute: Ort ist ein Link (Route, hier Google Maps)');
  const [pop] = await Promise.all([page.waitForEvent('popup'), page.click('.ev-line a.maplink')]);
  await pop.close(); await page.waitForTimeout(200);
  ok(!(await page.$('#ev-dlg[open]')), 'Klick auf den Ort öffnet nicht den Termin');
  await page.click('.ev-line .ev-time'); await page.waitForSelector('#ev-dlg[open]');
  ok(await page.getAttribute('#ev-map', 'href') === href && (await page.textContent('#ev-map')).includes('Route'), 'Terminfenster: Knopf „Route“');
  await page.keyboard.press('Escape');
  const mac = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const pg = await mac.newPage();
  await pg.goto(base + '/login'); await pg.fill('input[name=password]', 'test'); await pg.click('button[type=submit]'); await pg.waitForSelector('.ev-line a.maplink');
  ok(await pg.getAttribute('.ev-line a.maplink', 'href') === 'https://maps.apple.com/?daddr=Praxis%20M%C3%BCller%2C%20Kassel', 'iPhone: Apple Karten');
  await pg.screenshot({ path: 'shots/ort-link.png' });
  await mac.close();

  console.log('Home Assistant in den Einstellungen');
  await page.evaluate(() => openSettings('general')); await page.waitForTimeout(400);
  ok((await page.textContent('#ha-status')).includes('Nicht verbunden') && (await page.$$('#ha-ents li')).length === 6, 'Status ohne HA: Hinweis und Sensorliste');
  await page.locator('#set-dlg section[data-sec=general]').screenshot({ path: 'shots/ha-status.png' });

  ok(!errs.length, 'keine JS-Fehler ' + errs.join(' | '));
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
