const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const base = 'http://127.0.0.1:8766';
let bad = 0; const ok = (c, m) => { console.log((c ? '  ok: ' : '  FEHLER: ') + m); if (!c) bad = 1; };
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 860 } })).newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(base + '/login'); await page.fill('input[name=password]', 'test'); await page.click('button[type=submit]'); await page.waitForSelector('#td-title');
  const api = (m, u, b) => page.evaluate(async ([m, u, b]) => { const r = await fetch('/api/' + u, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: b ? JSON.stringify(b) : undefined }); return r.status === 204 ? null : r.json(); }, [m, u, b]);

  console.log('Backspace in Checklisten');
  await page.evaluate(() => showPage('notes'));
  const md = () => page.evaluate(() => noteById(state.selNote).body);
  const fresh = async t => { await page.click('#nt-new'); await page.waitForSelector('#ne-view'); await page.fill('#ne-title', t); await page.click('#ne-view'); };
  const caret = (n, where) => page.evaluate(([n, where]) => {
    const li = document.querySelectorAll('#ne-view li')[n], cb = li.querySelector('input'); const r = document.createRange();
    if (where === 'start') { r.setStartAfter(cb); } else { r.selectNodeContents(li); r.collapse(false); }
    r.collapse(where === 'start'); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('#ne-view').focus();
  }, [n, where]);
  const bs = async () => { await page.keyboard.press('Backspace'); await page.waitForTimeout(120); };

  await fresh('BS1');
  await page.keyboard.type('[ ] eins'); await page.keyboard.press('Enter'); await page.keyboard.type('zwei'); await page.keyboard.press('Enter');
  await bs();
  ok(await md() === '- [ ] eins\n- [ ] zwei', 'leerer neuer Punkt: ein Backspace entfernt ihn');
  await page.keyboard.type('X'); await page.waitForTimeout(150);
  ok(await md() === '- [ ] eins\n- [ ] zweiX', 'Schreibmarke steht am Ende des vorigen Punkts');
  await page.keyboard.press('Enter'); await page.keyboard.type('drei'); await page.waitForTimeout(100);
  await caret(2, 'start'); await bs();
  ok(await md() === '- [ ] eins\n- [ ] zweiXdrei', 'Punkt mit Text: hängt an den vorigen an');
  await page.keyboard.type('|'); await page.waitForTimeout(150);
  ok(await md() === '- [ ] eins\n- [ ] zweiX|drei', 'Schreibmarke an der Nahtstelle');
  await bs(); ok(await md() === '- [ ] eins\n- [ ] zweiXdrei', 'Backspace im Text löscht normal ein Zeichen');

  // nach Neuladen (gerenderte Liste mit Leerzeichen hinter dem Kästchen)
  await page.reload(); await page.waitForSelector('#ne-view');
  await caret(1, 'start'); await bs();
  ok(await md() === '- [ ] einszweiXdrei', 'gerendert: ein Backspace genügt');
  await page.click('#ne-src'); await page.fill('#ne-raw', 'Vorher\n\n- [x] eins\n- [ ] zwei\n  - [ ] unter\n- [ ] \n\nNachher'); await page.dispatchEvent('#ne-raw', 'input'); await page.click('#ne-src'); await page.waitForTimeout(150);
  await caret(3, 'end'); await bs();
  ok(await md() === 'Vorher\n\n- [x] eins\n- [ ] zwei\n  - [ ] unter\n\nNachher', 'leerer letzter Punkt nach einer Unterliste: weg');
  await caret(1, 'start'); await bs();
  ok(await md() === 'Vorher\n\n- [x] einszwei\n  - [ ] unter\n\nNachher', 'Unterliste wandert mit: ' + JSON.stringify(await md()));
  await caret(0, 'start'); await bs();
  ok(await md() === 'Vorher\n\neinszwei\n\n- [ ] unter\n\nNachher', 'erster Punkt mit Text wird normale Zeile: ' + JSON.stringify(await md()));
  await fresh('BS2');
  await page.keyboard.type('Titelzeile'); await page.keyboard.press('Enter'); await page.keyboard.type('[ ] '); await page.waitForTimeout(100);
  await bs();
  ok(!(await page.$('#ne-view input[type=checkbox]')) && !(await page.$('#ne-view li')), 'einziger leerer Punkt: Liste verschwindet');
  await page.keyboard.type('weiter'); await page.waitForTimeout(150);
  ok(await md() === 'Titelzeile\n\nweiter' || await md() === 'Titelzeile\nweiter', 'normale Zeile: ' + JSON.stringify(await md()));

  console.log('Aufgaben nach Kalendern');
  const cals = await api('GET', 'calendars');
  const mine = cals.find(c => c.is_default) || cals.find(c => c.kind !== 'holidays');
  const uni = await api('POST', 'calendars', { name: 'Uni', color: '#e0a100' });
  const today = await page.evaluate(() => todayIso());
  const mk = (title, cal, due) => api('POST', 'tasks', { title, calendar_id: cal, due_date: due });
  await mk('U1 Skript', uni.id, today); await mk('M1 Einkauf', mine.id, today); await mk('U2 Übung', uni.id, today); await mk('M2 Post', mine.id, today);
  await mk('U3 ohne', uni.id, ''); await mk('M3 ohne', mine.id, '');
  await page.reload(); await page.waitForSelector('#nt-folders', { state: 'attached' });
  await page.evaluate(() => showPage('tasks')); await page.click('#tk-view [data-v=list]'); await page.waitForSelector('.tgroup[data-g=today] .task');
  const order = g => page.$$eval(`.tgroup[data-g=${g}] .task .task-title`, t => t.map(x => x.textContent.slice(0, 2)));
  let o = await order('today');
  ok(JSON.stringify(o.map(x => x[0])) === '["M","M","U","U"]', 'Liste „Heute“: Standardkalender zuerst, Blöcke zusammen ' + o);
  ok(JSON.stringify((await order('none')).map(x => x[0])) === '["M","U"]', '„Ohne Datum“ ebenso');
  ok(await page.$$eval('.tgroup[data-g=today] .task', t => t.map(x => x.classList.contains('cal-gap'))).then(g => JSON.stringify(g) === '[false,false,true,false]'), 'Abstand nur beim Kalenderwechsel');
  const stripe = await page.$eval('.tgroup[data-g=today] .task:last-child', t => getComputedStyle(t, '::before').backgroundColor);
  ok(stripe === 'rgb(224, 161, 0)', 'Farbstreifen in Kalenderfarbe ' + stripe);
  await page.selectOption('#tk-sort', 'alpha');
  o = await order('today'); ok(JSON.stringify(o) === '["M1","M2","U1","U2"]', 'A–Z innerhalb der Blöcke ' + o);
  await page.selectOption('#tk-sort', 'auto');
  await page.screenshot({ path: 'shots/aufgaben-kalender.png' });
  // Uni zum Standard machen → Uni zuerst
  await api('PUT', 'calendars/' + uni.id, { default: true }); await page.evaluate(() => reload('cals', 'tasks')); await page.waitForTimeout(400);
  ok((await order('today'))[0][0] === 'U', 'neuer Standardkalender steht oben');
  await api('PUT', 'calendars/' + mine.id, { default: true }); await page.evaluate(() => reload('cals', 'tasks')); await page.waitForTimeout(400);

  console.log('Wochenbrett und Heute');
  await page.click('#tk-view [data-v=board]'); await page.waitForTimeout(300);
  const bd = await page.$$eval(`.bd-col[data-drop="${today}"] .task .task-title, [data-drop="${today}"] .task .task-title`, t => [...new Set(t.map(x => x.textContent.slice(0, 2)))]);
  ok(JSON.stringify(bd.map(x => x[0])) === '["M","M","U","U"]', 'Wochenbrett: Blöcke je Kalender ' + bd);
  await page.evaluate(() => showPage('today')); await page.waitForTimeout(300);
  const td = await page.$$eval('#td-now .task .task-title', t => t.map(x => x.textContent.slice(0, 2)));
  ok(JSON.stringify(td.map(x => x[0])) === '["M","M","U","U"]', 'Heute: Blöcke je Kalender ' + td);
  const badge0 = await page.textContent('.nav-badge');

  console.log('Ausgeblendeter Kalender');
  await page.click(`#cal-list input[data-cal="${uni.id}"]`); await page.waitForTimeout(400);
  const td2 = await page.$$eval('#td-now .task .task-title', t => t.map(x => x.textContent.slice(0, 2)));
  ok(td2.every(x => x[0] === 'M') && td2.length === 2, 'Heute: Uni-Aufgaben weg');
  ok(+await page.textContent('.nav-badge') === +badge0 - 2, 'Zähler an „Aufgaben“ ohne Uni');
  await page.evaluate(() => showPage('tasks')); await page.waitForTimeout(300);
  ok((await page.$$eval('.task .task-title', t => t.map(x => x.textContent))).every(x => !x.startsWith('U')), 'Wochenbrett inkl. „Ohne Datum“: Uni weg');
  await page.click('#tk-view [data-v=list]'); await page.waitForTimeout(200);
  ok((await page.$$eval('.task .task-title', t => t.map(x => x.textContent))).every(x => !x.startsWith('U')), 'Liste: Uni weg');
  await page.click(`#cal-list input[data-cal="${uni.id}"]`); await page.waitForTimeout(400);
  ok((await order('today')).length === 4, 'wieder eingeblendet: alle da');

  ok(!errs.length, 'keine JS-Fehler ' + errs.join(' | '));
  console.log(bad ? 'FEHLER' : 'ALLES OK');
  await browser.close();
})().catch(e => { console.log('Testabbruch', e); process.exit(1); });
