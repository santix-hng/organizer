const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const base = 'http://127.0.0.1:8766';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 860 } })).newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(base + '/login'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]'); await page.waitForSelector('#td-title');
  await page.evaluate(() => showPage('notes'));
  const md = () => page.evaluate(() => noteById(state.selNote).body);
  const src = async () => { await page.click('#ne-src'); await page.waitForTimeout(150); };
  const boxes = () => page.$$eval('#ne-view input[type=checkbox]', b => b.map(x => x.checked ? 'x' : ' ').join(''));
  const caretEnd = sel => page.evaluate(sel => { const el = [...document.querySelectorAll(sel)].pop(); const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('#ne-view').focus(); }, sel);
  const fresh = async (title, body) => {
    await page.click('#nt-new'); await page.waitForSelector('#ne-view'); await page.fill('#ne-title', title);
    if (body !== undefined) { await src(); await page.fill('#ne-raw', body); await page.dispatchEvent('#ne-raw', 'input'); await src(); }
  };

  console.log('Im Texteditor getippt');
  await fresh('Einkauf'); await page.click('#ne-view');
  await page.keyboard.type('Einkauf'); await page.keyboard.press('Enter');
  await page.keyboard.type('[ ] Milch'); await page.keyboard.press('Enter');
  await page.keyboard.type('Brot'); await page.keyboard.press('Enter');
  await page.keyboard.type('Käse'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.keyboard.type('Danach Text');
  await page.click('#ne-view input[type=checkbox] >> nth=1'); await page.waitForTimeout(200);
  const want = 'Einkauf\n\n- [ ] Milch\n- [x] Brot\n- [ ] Käse\n\nDanach Text';
  ok(await md() === want, 'Markdown ohne Leerzeilen in der Liste: ' + JSON.stringify(await md()));
  for (let i = 1; i <= 3; i++) {
    await src(); const r = await page.inputValue('#ne-raw'); await src();
    ok(r === want && await boxes() === ' x ', `Wechsel ${i}: Text gleich, Kästchen gleich`);
  }
  ok(await page.$$eval('#ne-view li', l => l.every(x => x.firstElementChild && x.firstElementChild.tagName === 'INPUT')), 'Kästchen stehen direkt im Listenpunkt (keine Absätze)');
  await page.click('#ne-view input[type=checkbox] >> nth=0'); await page.waitForTimeout(200);
  ok(await md() === want.replace('- [ ] Milch', '- [x] Milch'), 'Abhaken nach dem Wechsel: alle Kästchen bleiben');
  await caretEnd('#ne-view li'); await page.keyboard.press('Enter'); await page.keyboard.type('Butter'); await page.waitForTimeout(200);
  ok((await md()).includes('- [ ] Käse\n- [ ] Butter\n\nDanach Text'), 'Enter nach dem Wechsel: neuer Punkt mit Kästchen');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('Ende'); await page.waitForTimeout(200);
  ok(/- \[ \] Butter\n\nEnde/.test(await md()), 'Enter auf leerem Punkt beendet die Liste: ' + JSON.stringify(await md()));
  await page.reload(); await page.waitForSelector('#ne-view');
  ok(await boxes() === 'xx  ' && (await md()).includes('- [x] Milch\n- [x] Brot\n- [ ] Käse\n- [ ] Butter'), 'nach Neuladen alles da');

  console.log('Ältere Notiz mit Leerzeilen (so gespeichert vor dem Update)');
  await fresh('Alt', 'Einkauf\n\n- [ ] Milch\n- [x] Brot\n  \n- [ ] Käse\n  \n\nDanach Text');
  ok(await boxes() === ' x ' && await page.$$eval('#ne-view li > p', p => p.length) === 0, 'wird wie eine normale Liste angezeigt');
  await page.click('#ne-view input[type=checkbox] >> nth=2'); await page.waitForTimeout(200);
  ok(await md() === 'Einkauf\n\n- [ ] Milch\n- [x] Brot\n- [x] Käse\n\nDanach Text', 'beim Abhaken bereinigt, kein Kästchen verloren');

  console.log('Im Markdown-Editor geschrieben');
  const M = 'Liste\n- [ ] eins\n- [x] zwei\n  - [ ] unter\n- [ ] drei\n\nText\n\n- [ ] lose\n\n- [ ] zweite lose\n\n1. erstens\n2. zweitens\n\n- Punkt mit zwei Absätzen\n\n  zweiter Absatz\n- normaler Punkt';
  await fresh('Markdown', M);
  ok(await boxes() === ' x    ', 'alle Kästchen da');
  await page.click('#ne-view input[type=checkbox] >> nth=2'); await page.waitForTimeout(200);
  const m1 = await md();
  ok(m1.includes('- [x] zwei\n  - [x] unter\n- [ ] drei') && m1.includes('- [ ] lose\n- [ ] zweite lose') && m1.includes('1. erstens\n2. zweitens'), 'verschachtelt, lose und nummeriert bleiben erhalten');
  ok(m1.includes('- Punkt mit zwei Absätzen\n\n  zweiter Absatz\n- normaler Punkt'), 'Punkt mit zwei Absätzen bleibt: ' + JSON.stringify(m1.slice(m1.indexOf('- Punkt'))));
  for (let i = 1; i <= 3; i++) {
    await src(); const r = await page.inputValue('#ne-raw'); await src();
    await page.click('#ne-view input[type=checkbox] >> nth=0'); await page.click('#ne-view input[type=checkbox] >> nth=0'); await page.waitForTimeout(150);
    ok(r === m1 && await md() === m1, `Wechsel ${i} + Abhaken hin und zurück: unverändert`);
  }
  await page.screenshot({ path: 'shots/checkliste.png' });

  console.log('Andere Inhalte unverändert');
  const O = '# Überschrift\n\nAbsatz mit **fett** und *kursiv*.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n> Zitat\n\n```\ncode\n```';
  await fresh('Andere', O);
  await page.click('#ne-view h1'); await page.keyboard.press('End'); await page.keyboard.type('!'); await page.waitForTimeout(200);
  ok(await md() === O.replace('Überschrift', 'Überschrift!'), 'Überschrift, Tabelle, Zitat, Code: ' + JSON.stringify(await md()));

  ok(!errs.length, 'keine JS-Fehler ' + errs.join(' | '));
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
