const { chromium, devices } = require('/opt/npm-tools/node_modules/playwright');
const base = 'http://127.0.0.1:8766';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
const RMV = `My journey with RMVgo on 2026-12-04

09:14 - Walk to Darmstadt Luisenplatz, duration 4 min

Bus H towards Darmstadt-Kranichstein Kesselhutweg
09:18 Darmstadt Luisenplatz
09:29 Darmstadt Hauptbahnhof, Stop 4 Ost

RMVgo trip planner: https://www.rmv.de/shu/abc12

Date: 2026-12-04, Duration: 15 min`;
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(base + '/login'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]'); await page.waitForSelector('#td-title');
  const api = (m, u, b) => page.evaluate(async ([m, u, b]) => { const r = await fetch('/api/' + u, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: b ? JSON.stringify(b) : undefined }); return r.status === 204 ? null : r.json(); }, [m, u, b]);
  const today = await page.evaluate(() => todayIso());
  const cal = (await api('GET', 'calendars')).find(c => c.kind === 'user');
  const ev = await api('POST', 'events', { title: 'Zahnarzt', date: today, time: '23:00', end_time: '23:45', calendar_id: cal.id, location: 'Praxis Müller', description: 'Bitte **Karte** mitbringen\n\nhttps://praxis.example', reminders: [30, 1440] });
  const t = await api('POST', 'tasks', { title: 'Steuer machen', due_date: today, priority: true, tags: ['Büro'], description: 'Belege sammeln', subtasks: [{ t: 'Belege', done: false }, { t: 'Formular', done: false }] });
  await page.reload(); await page.waitForSelector('.ev-line');

  console.log('Termin: erst ansehen');
  await page.click('.ev-line .ev-time'); await page.waitForSelector('#vw-dlg[open]');
  ok(!(await page.$('#ev-dlg[open]')), 'Klick öffnet die Ansicht, nicht das Bearbeiten-Fenster');
  const body = await page.textContent('#vw-body');
  ok(body.includes('Zahnarzt') && /· 23:00–23:45/.test(body) && body.includes('Praxis Müller') && body.includes('30 Min. vorher') && body.includes('1 Tag vorher'), 'Titel, Zeit, Ort, Erinnerungen: ' + body.slice(0, 120));
  ok((await page.textContent('#vw-cal')).includes(cal.name) && !!(await page.$('#vw-cal .cdot')), 'Kalender mit Farbe');
  ok(await page.$eval('#vw-desc strong', b => b.textContent) === 'Karte' && !!(await page.$('#vw-desc a[href="https://praxis.example"][target=_blank]')), 'Beschreibung formatiert, Link klickbar');
  ok(!!(await page.$('#vw-body a.maplink')), 'Ort mit Route');
  ok(!(await page.$('#vw-body input:not([type=checkbox]), #vw-body textarea')), 'keine Eingabefelder');
  await page.screenshot({ path: 'shots/ansicht-termin.png' });
  await page.keyboard.press('e'); await page.waitForSelector('#ev-dlg[open]');
  ok(!(await page.$('#vw-dlg[open]')) && await page.inputValue('#ev-title') === 'Zahnarzt', 'Taste e → Bearbeiten');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.click('.ev-line .ev-time'); await page.waitForSelector('#vw-dlg[open]');
  await page.click('[data-vw=edit]'); await page.waitForSelector('#ev-dlg[open]'); ok(true, 'Knopf „Bearbeiten“');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.dblclick('.ev-line .ev-time'); await page.waitForTimeout(400);
  ok(!!(await page.$('#ev-dlg[open]')) && !(await page.$('#vw-dlg[open]')), 'Doppelklick → direkt Bearbeiten');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.click('.ev-line .ev-time'); await page.waitForSelector('#vw-dlg[open]');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150); ok(!(await page.$('#vw-dlg[open]')), 'Esc schließt');
  await page.click('.ev-line .ev-time'); await page.waitForSelector('#vw-dlg[open]');
  await page.mouse.click(5, 5); await page.waitForTimeout(150); ok(!(await page.$('#vw-dlg[open]')), 'Klick daneben schließt');
  await page.click('.ev-line .ev-time'); await page.waitForSelector('#vw-dlg[open]');
  await page.click('[data-vw=note]'); await page.waitForTimeout(600);
  ok(await page.evaluate(() => state.page) === 'notes' && (await page.inputValue('#ne-title')) === 'Zahnarzt', 'Notiz dazu');
  await page.evaluate(() => showPage('today')); await page.waitForSelector('.ev-line');
  await page.click('.ev-line .ev-time'); await page.waitForSelector('#vw-dlg[open]');
  ok((await page.textContent('#vw-body')).includes('Zahnarzt') && !!(await page.$('#vw-body [data-vw=open-note]')), 'verknüpfte Notiz wird angezeigt');
  await page.click('[data-vw=del]'); await page.waitForTimeout(600);
  ok(!(await api('GET', `events?from=${today}&to=${today}`)).some(x => x.title === 'Zahnarzt'), 'Löschen aus der Ansicht');

  console.log('Aufgabe: erst ansehen');
  await page.click(`.task[data-task="${t.id}"] .task-title`); await page.waitForSelector('#vw-dlg[open]');
  const tb = await page.textContent('#vw-body');
  ok(!(await page.$('#ta-dlg[open]')) && tb.includes('Steuer machen') && tb.includes('Heute') && tb.includes('Büro') && tb.includes('Belege sammeln') && !!(await page.$('#vw-body .star')), 'Ansicht: Titel, Stern, Fälligkeit, Tags, Beschreibung');
  await page.screenshot({ path: 'shots/ansicht-aufgabe.png' });
  await page.click('#vw-body [data-sub="0"]'); await page.waitForTimeout(500);
  ok((await api('GET', 'tasks')).find(x => x.id === t.id).subtasks[0].done === true, 'Unteraufgabe direkt abhaken');
  await page.click('#vw-body .check[data-vw=done]'); await page.waitForTimeout(500);
  ok((await api('GET', 'tasks')).find(x => x.id === t.id).done === true && await page.$eval('#vw-body .vw-title', h => h.classList.contains('done')), 'Aufgabe in der Ansicht abhaken');
  await page.click('[data-vw=edit]'); await page.waitForSelector('#ta-dlg[open]');
  ok(await page.inputValue('#ta-title') === 'Steuer machen', 'Bearbeiten öffnet das Aufgabenfenster');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);

  console.log('Handy: Blatt von unten');
  const ph = await browser.newContext({ ...devices['iPhone 13'] }); const pg = await ph.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await api('POST', 'tasks', { title: 'Handy-Aufgabe', due_date: today });
  await pg.goto(base + '/login'); await pg.fill('input[name=password]', 'test'); await pg.click('button[type=submit]'); await pg.waitForSelector('#td-now .task');
  await pg.tap('#td-now .task:has-text("Handy-Aufgabe") .task-title'); await pg.waitForSelector('#vw-dlg[open]');
  await pg.waitForTimeout(350);
  const r = await pg.$eval('#vw-dlg', d => { const b = d.getBoundingClientRect(); return [b.bottom, innerHeight, b.width, innerWidth]; });
  ok(Math.abs(r[0] - r[1]) < 2 && Math.abs(r[2] - r[3]) < 2, 'am unteren Rand, volle Breite ' + JSON.stringify(r));
  await pg.waitForTimeout(300); await pg.screenshot({ path: 'shots/ansicht-handy.png' });
  await ph.close();

  console.log('RMVgo in der Schnelleingabe');
  await page.evaluate(() => showPage('today')); await page.waitForSelector('#td-quick input');
  await page.evaluate(([sel, text]) => { const inp = document.querySelector(sel); inp.focus(); const dt = new DataTransfer(); dt.setData('text/plain', text); inp.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, ['#td-quick input', RMV]);
  const hint = await page.textContent('#td-quick .quick-hint');
  ok(await page.inputValue('#td-quick input') === '🚌 Darmstadt Luisenplatz → Darmstadt Hauptbahnhof' && hint.includes('🚌 Strecke') && hint.includes('09:14–09:29') && hint.includes('1 Fußweg'), 'Vorschau: ' + hint);
  await page.press('#td-quick input', 'Enter'); await page.waitForTimeout(600);
  const e2 = (await api('GET', 'events?from=2026-12-04&to=2026-12-04')).find(x => x.title.startsWith('🚌'));
  ok(e2 && e2.time === '09:14' && e2.end_time === '09:29' && e2.location === 'Darmstadt Luisenplatz' && e2.description.includes('Steig 4 Ost'), 'angelegt');
  ok((await page.locator('.toast').last().textContent()).includes('Strecke am'), 'Meldung „Strecke …“');

  ok(!errs.length, 'keine JS-Fehler ' + errs.join(' | '));
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
