const { launch } = require('./launch.cjs');
const routes = ['/','/dashboard','/front-desk','/triage','/patients','/review','/telehealth','/telemedicine', '/care', '/plans','/beds','/handover','/med-round','/lab','/imaging','/lab-imaging','/pharmacy','/theatres','/services','/ops','/flow','/departments','/network','/staff','/billing','/audit','/admin','/nope'];
const roles = ['physician','nurse','consultant','diagnostics','radiographer','laboratory','coordinator','administrator','provider','intern','pharmacist','receptionist','theatre','allied','billing'];
(async () => {
  const b = await launch();
  const waiting = [...roles]; let problems = 0;
  // Three roles at a time, each in its own browser session.
  const worker = async () => { for (let role = waiting.shift(); role; role = waiting.shift()) {
    const ctx = await b.newContext({ viewport: { width: Number(process.env.W || 1440), height: 900 } });
    await ctx.addInitScript(r => { localStorage.setItem('northstar-careos-session', r); localStorage.setItem('northstar-theme', 'dark'); }, role);
    const p = await ctx.newPage();
    for (const r of routes) {
      const errs = [];
      p.removeAllListeners('console'); p.removeAllListeners('pageerror');
      p.on('console', m => m.type() === 'error' && errs.push(m.text().slice(0,200)));
      p.on('pageerror', e => errs.push('PAGEERROR ' + e.message.slice(0,200)));
      await p.goto((process.env.BASE_URL || 'http://localhost:3000') + r, { waitUntil: 'networkidle' });
      await p.waitForTimeout(400);
      const len = (await p.innerText('body')).length;
      const hscroll = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      if (errs.length || len < 150 || hscroll) problems++, console.log(role, r, 'len', len, 'hscroll', hscroll, errs);
    }
    await ctx.close();
  } };
  await Promise.all([worker(), worker(), worker()]);
  console.log('done, problems:', problems);
  await b.close();
  if (problems) process.exit(1);
})().catch((e) => { console.error(e.message); process.exit(1) });
