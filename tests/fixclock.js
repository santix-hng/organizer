// Feste Testuhr: TEST_NOW (Ortszeit Europe/Berlin, z. B. 2026-11-18T13:07:00+01:00) gilt für Node und für alle Browser-Kontexte.
const T = process.env.TEST_NOW_JS;
if (T) {
  const RealDate = Date, shift = new RealDate(T).getTime() - RealDate.now();
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(RealDate.now() + shift); else super(...a); }
    static now() { return RealDate.now() + shift; }
  }
  global.Date = FakeDate;
  const pw = require('/opt/npm-tools/node_modules/playwright');
  // Playwright rechnet beim Installieren mit Date.now(): dafür kurz die echte Uhr einsetzen
  const wrapCtx = async c => {
    global.Date = RealDate;
    try { await c.clock.install({ time: RealDate.now() + shift }); } finally { global.Date = FakeDate; }
    return c;
  };
  const orig = pw.chromium.launch.bind(pw.chromium);
  pw.chromium.launch = async (...a) => {
    const b = await orig(...a);
    const nc = b.newContext.bind(b), np = b.newPage.bind(b);
    b.newContext = async (o = {}, ...r) => wrapCtx(await nc({ timezoneId: 'Europe/Berlin', ...o }, ...r));
    b.newPage = async (...o) => { const p = await np(...o); await wrapCtx(p.context()); return p; };
    return b;
  };
}

// Seit 13.12 öffnet ein Klick auf Termin/Aufgabe erst die Ansicht. Ältere Tests warten danach direkt
// auf das Bearbeiten-Fenster: dann hier über die Ansicht „Bearbeiten“ drücken (echter Weg der Nutzer).
{
  const pw = require('/opt/npm-tools/node_modules/playwright');
  const EDIT = /^#(ev|ta)-/;
  const patch = p => {
    if (p.__vw) return p; p.__vw = true;
    const wfs = p.waitForSelector.bind(p);
    p.waitForSelector = async (sel, opt) => {
      if (typeof sel === 'string' && EDIT.test(sel) && !(opt && /hidden|detached/.test(opt.state || ''))) {
        const end = Date.now() + 1500;
        while (Date.now() < end) {
          const st = await p.evaluate(s => document.querySelector('#ev-dlg[open], #ta-dlg[open]') ? 'edit' : document.querySelector('#vw-dlg[open]') ? 'view' : '', sel).catch(() => '');
          if (st === 'edit') break;
          if (st === 'view') { await p.click('#vw-dlg [data-vw=edit]'); break; }
          await new Promise(r => setTimeout(r, 50));
        }
      }
      return wfs(sel, opt);
    };
    return p;
  };
  const orig = pw.chromium.launch.bind(pw.chromium);
  pw.chromium.launch = async (...a) => {
    const b = await orig(...a);
    const nc = b.newContext.bind(b), np = b.newPage.bind(b);
    b.newContext = async (...o) => { const c = await nc(...o); c.on('page', patch); const cp = c.newPage.bind(c); c.newPage = async (...x) => patch(await cp(...x)); return c; };
    b.newPage = async (...o) => patch(await np(...o));
    return b;
  };
}
