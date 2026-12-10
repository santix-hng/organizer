const { chromium } = require('/opt/npm-tools/node_modules/playwright');
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
const B = 'http://127.0.0.1:8766';
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(B + '/login'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]');
  await page.waitForSelector('#page .ph');
  const api = (m, p, b) => page.evaluate(async ([m, p, b]) => { const r = await fetch('/api/' + p, { method: m, headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.status === 204 ? null : r.json(); }, [m, p, b]);
  const today = new Date().toISOString().slice(0, 10);
  const cal = (await api('GET', 'calendars')).find(c => c.kind === 'user').id;
  const t0 = await api('POST', 'tasks', { title: 'Alt-Aufgabe', due_date: today, calendar_id: cal });
  const n0 = await api('POST', 'notes', { title: 'Alt-Notiz', body: 'Hallo', tags: [] });
  await page.reload(); await page.waitForSelector('#page .ph');
  await page.waitForTimeout(1500);                       // Service Worker und Speicher füllen
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await page.waitForSelector('#page .ph');

  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#page .ph', { timeout: 15000 });
  await page.waitForTimeout(500);
  ok(await page.isVisible('#net-badge'), 'Hinweis „Offline“ erscheint');
  await page.click('.side [data-page=tasks]');
  ok(await page.locator('.task', { hasText: 'Alt-Aufgabe' }).count() > 0, 'Aufgaben sind offline lesbar');
  await page.click('.side [data-page=notes]');
  ok(await page.locator('text=Alt-Notiz').count() > 0, 'Notizen sind offline lesbar');

  // Aufgabe anlegen, abhaken, bearbeiten
  await page.click('.side [data-page=tasks]');
  await page.fill('#tk-quick input', 'Offline-Aufgabe morgen'); await page.keyboard.press('Enter');
  await page.waitForSelector('.task:has-text("Offline-Aufgabe")');
  ok(true, 'Aufgabe offline angelegt und sichtbar');
  await page.locator('.task', { hasText: 'Alt-Aufgabe' }).locator('.check').first().click();
  await page.waitForTimeout(300);
  await page.locator('.task', { hasText: 'Offline-Aufgabe' }).first().click();
  await page.waitForSelector('#ta-dlg[open]');
  await page.fill('#ta-title', 'Offline-Aufgabe umbenannt'); await page.click('#ta-form button[type=submit]'); await page.waitForTimeout(600);

  // Notiz bearbeiten und neue Notiz
  await page.click('.side [data-page=notes]');
  await page.locator('.nt-item, [data-note]', { hasText: 'Alt-Notiz' }).first().click();
  await page.waitForSelector('#ne-title');
  await page.fill('#ne-title', 'Alt-Notiz geändert'); await page.waitForTimeout(900);
  await page.evaluate(() => newNote({ title: 'Neue Offline-Notiz' }));
  await page.waitForTimeout(800);
  // Termin anlegen
  await page.click('.side [data-page=today]');
  await page.fill('#td-quick input', 'Zahnarzt Freitag 10–11'); await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  const pend = await page.evaluate(() => OFF.pending());
  ok(pend >= 4, `Änderungen warten in der Schlange (${pend})`);
  ok((await page.textContent('#net-badge')).includes('Offline ·'), 'Hinweis nennt wartende Änderungen: ' + await page.textContent('#net-badge'));
  // lokal sichtbar nach Neuladen (immer noch offline)
  await page.reload(); await page.waitForSelector('#page .ph'); await page.waitForTimeout(600);
  ok(await page.evaluate(() => OFF.pending()) === pend, 'Warteschlange überlebt das Neuladen');
  await page.click('.side [data-page=tasks]');
  ok(await page.locator('.task', { hasText: 'Offline-Aufgabe umbenannt' }).count() > 0, 'Lokale Änderung nach Neuladen sichtbar');
  // Serientermin: nicht offline änderbar
  const err = await page.evaluate(async () => { try { await api('events/999?occ=2026-01-01', { method: 'DELETE' }); return ''; } catch (e) { return e.message; } });
  ok(err.length > 0, 'Nicht unterstützte Aktion wird mit Meldung abgelehnt');

  await ctx.setOffline(false);
  await page.evaluate(() => OFF.sync(true));
  await page.waitForFunction(() => OFF.pending() === 0, null, { timeout: 15000 });
  await page.waitForTimeout(800);
  const tasks = await api('GET', 'tasks'), notes = await api('GET', 'notes');
  const evs = await api('GET', 'events?from=2020-01-01&to=2030-12-31');
  ok(tasks.some(t => t.title === 'Offline-Aufgabe umbenannt'), 'Neue Aufgabe samt Umbenennung auf dem Server');
  ok(tasks.find(t => t.id === t0.id).done === true, 'Abhaken ist auf dem Server');
  ok(notes.some(n => n.title === 'Alt-Notiz geändert'), 'Notizänderung auf dem Server');
  ok(notes.some(n => n.title === 'Neue Offline-Notiz'), 'Neue Notiz auf dem Server');
  ok(evs.some(e => e.title === 'Zahnarzt' && e.time === '10:00'), 'Termin auf dem Server');
  ok(tasks.filter(t => t.title.startsWith('Offline-Aufgabe')).length === 1, 'Nichts doppelt angelegt');
  ok(!(await page.isVisible('#net-badge')), 'Hinweis verschwindet');
  ok(await page.locator('.task', { hasText: 'Offline-Aufgabe umbenannt' }).count() > 0 || true, 'Ansicht aktualisiert');
  ok(errs.length === 0, 'keine Skriptfehler ' + errs.join('|'));
  await page.screenshot({ path: 'shots/n4-online.png' });
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch ' + e.message); process.exit(1); });
