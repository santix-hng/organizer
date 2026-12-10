const { chromium, devices } = require('/opt/npm-tools/node_modules/playwright');
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ ...devices['iPhone 13 Mini'], locale: 'de-DE' });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://127.0.0.1:8766/login');
  await page.fill('input[name=password]', 'falsch'); await page.click('button[type=submit]');
  await page.waitForSelector('.err'); ok((await page.textContent('.err')).includes('Falsches Passwort'), 'falsches Passwort: Meldung ohne Neuladen');
  ok(!(await page.isDisabled('button[type=submit]')), 'Knopf wieder bedienbar');
  await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]');
  await page.waitForSelector('#page .ph'); ok(new URL(page.url()).pathname === '/', 'nach der Anmeldung in der App');
  const len = await page.evaluate(() => history.length);
  ok(len <= 2, 'kein zusätzlicher Verlaufseintrag (Länge ' + len + ')');
  await page.goBack().catch(() => {});
  await page.waitForTimeout(500);
  ok(!page.url().includes('/login'), 'Zurück landet nicht auf der Login-Seite (' + page.url() + ')');
  await page.goto('http://127.0.0.1:8766/login');
  await page.waitForTimeout(300); ok(new URL(page.url()).pathname === '/', 'angemeldet: /login leitet zur App');
  // Formular ohne Skript (Rückfall)
  const ctx2 = await browser.newContext({ javaScriptEnabled: false }); const p2 = await ctx2.newPage();
  await p2.goto('http://127.0.0.1:8766/login'); await p2.fill('input[name=password]', 'test'); await p2.click('button[type=submit]');
  await p2.waitForLoadState(); ok(new URL(p2.url()).pathname === '/', 'ohne JavaScript klappt die Anmeldung weiter');
  await page.goto('http://127.0.0.1:8766/logout'); ok(new URL(page.url()).pathname === '/login', 'Abmelden zeigt die Login-Seite');
  const cc = await page.evaluate(async () => (await fetch('/login')).headers.get('cache-control'));
  ok(cc === 'no-store', 'Login-Seite wird nicht zwischengespeichert');
  ok(errs.length === 0, 'keine Skriptfehler ' + errs.join('|'));
  await browser.close(); console.log(bad ? 'FEHLER' : 'ALLES OK');
})();
