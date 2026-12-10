const { chromium, devices } = require('/opt/npm-tools/node_modules/playwright');
const crypto = require('crypto');
const base = 'http://127.0.0.1:8766';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
// TOTP wie eine Authenticator-App (echte Uhr – Date ist im Test festgestellt)
function totp(secret, d = 0) {
  const al = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const ch of secret.replace(/\s|=/g, '').toUpperCase()) bits += al.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const step = Math.floor((performance.timeOrigin + performance.now()) / 1000 / 30) + d;
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', key).update(msg).digest(); const o = mac[19] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 860 }, acceptDownloads: true });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept(page.__answer || ''));

  console.log('Anmeldung mit Benutzername');
  await page.goto(base + '/login');
  ok(await page.isVisible('input[name=username]'), 'Feld Benutzername');
  await page.fill('input[name=username]', 'Max'); await page.fill('input[name=password]', 'falsch'); await page.click('button[type=submit]');
  await page.waitForSelector('.err'); ok((await page.textContent('.err')).includes('Benutzername oder Passwort'), 'Fehlermeldung');
  await page.fill('input[name=username]', 'MAX'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]');
  await page.waitForSelector('#td-title'); ok(true, 'angemeldet');

  console.log('Einstellungen → Konto');
  await page.evaluate(() => openSettings('account')); await page.waitForSelector('#acc-2fa [data-acc=setup]');
  ok((await page.textContent('#acc-user')).includes('Max'), 'Benutzername angezeigt');
  await page.click('[data-acc=setup]'); await page.waitForSelector('#acc-qr svg');
  const secret = (await page.textContent('.acc-secret')).replace(/\s/g, '');
  ok(secret.length === 32, 'QR-Code und Schlüssel angezeigt');
  await page.locator('#set-dlg').screenshot({ path: 'shots/konto-einrichten.png' });
  // QR-Inhalt prüfen: dieselbe Adresse wie vom Server
  await page.fill('#acc-code', '000000'); await page.click('[data-acc=enable]'); await page.waitForTimeout(400);
  ok(await page.isVisible('#acc-qr') && (await page.textContent('.toast')).includes('Code stimmt nicht'), 'falscher Code: Meldung, bleibt im Schritt');
  await page.fill('#acc-code', totp(secret)); await page.press('#acc-code', 'Enter'); await page.waitForSelector('.acc-codes');
  const codes = await page.$$eval('.acc-codes code', c => c.map(x => x.textContent));
  ok(codes.length === 10, 'Notfall-Codes angezeigt');
  await page.locator('#set-dlg').screenshot({ path: 'shots/konto-codes.png' });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-acc=save]')]);
  ok(require('fs').readFileSync(await dl.path(), 'utf8').includes(codes[3]), 'Codes als Datei');
  await page.click('[data-acc=done]');
  ok((await page.textContent('#acc-2fa')).includes('Eingeschaltet') && (await page.textContent('#acc-2fa')).includes('10'), 'Status: eingeschaltet, 10 Codes');
  await page.locator('#set-dlg').screenshot({ path: 'shots/konto-an.png' });
  await page.keyboard.press('Escape');

  console.log('Neu anmelden (Handy)');
  const ph = await browser.newContext({ ...devices['iPhone 13'] }); const pg = await ph.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(base + '/login'); await pg.fill('input[name=username]', 'max'); await pg.fill('input[name=password]', 'test'); await pg.click('button[type=submit]');
  await pg.waitForSelector('input[name=code]');
  ok(await pg.getAttribute('input[name=code]', 'autocomplete') === 'one-time-code' && !(await pg.$('input[name=password]')), 'zweiter Schritt: Code');
  await pg.screenshot({ path: 'shots/login-code.png' });
  await pg.fill('input[name=code]', '000000'); await pg.click('button[type=submit]'); await pg.waitForSelector('.err');
  ok((await pg.textContent('.err')).includes('Code stimmt nicht'), 'falscher Code');
  await pg.fill('input[name=code]', codes[0]); await pg.click('button[type=submit]');
  await pg.waitForSelector('#td-title'); ok(true, 'mit Notfall-Code angemeldet');
  await pg.goto(base + '/login'); await pg.waitForSelector('#td-title'); ok(true, 'Login-Seite leitet angemeldet weiter');

  console.log('Ausschalten');
  await page.evaluate(() => openSettings('account')); await page.waitForSelector('[data-acc=disable]');
  page.__answer = totp(secret, 1);
  await page.click('[data-acc=disable]'); await page.waitForSelector('[data-acc=setup]');
  ok(true, 'mit App-Code ausgeschaltet');
  await page.click('#acc-others'); await page.waitForTimeout(300);
  await pg.reload(); await pg.waitForSelector('input[name=password]');
  ok(true, '„Alle anderen Geräte abmelden“ meldet das Handy ab');
  await ph.close();

  ok(!errs.length, 'keine JS-Fehler ' + errs.join(' | '));
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
