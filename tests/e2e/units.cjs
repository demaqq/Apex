const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept) => {
    await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const opts = await p.locator('.department-picker select option').allInnerTexts(); const i = opts.findIndex((o) => o.includes(dept)); await p.locator('.department-picker select').selectOption({ index: i }) }
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  const names = async () => { await p.goto(base + '/patients?view=all', { waitUntil: 'networkidle' }); await p.locator('.records-panel').waitFor(); await p.waitForTimeout(400); return (await p.locator('.records-panel tbody tr').allInnerTexts()).join('\n') };
  await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.evaluate(() => localStorage.clear());
  await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.getByRole('radio', { name: /Maya Chen/ }).click();
  const opts = await p.locator('.department-picker select option').allInnerTexts();
  const ped = opts.findIndex((o) => o === 'Paediatrics'); const im = opts.findIndex((o) => o === 'Internal Medicine');
  assert(opts[ped + 1].includes('↳') && opts[ped + 1].includes('NICU'), 'sign-in lists NICU under Paediatrics');
  assert(opts[im + 1].includes('↳') && opts[im + 1].includes('ICU'), 'sign-in lists ICU under Internal Medicine');

  await as('Maya Chen', 'Internal Medicine');
  let list = await names();
  assert(list.includes('Nadia Hassan'), 'medicine sees ICU patients');
  await as('Maya Chen', 'Unit (ICU)');
  list = await names();
  assert(list.includes('Nadia Hassan') && !list.includes('George Mensah'), 'ICU sees its own patients, not the medicine ward');
  await as('Maya Chen', 'Paediatrics');
  list = await names();
  assert(list.includes('Baby girl of Selam Tesfaye') && list.includes('Lucas Meyer'), 'paediatrics sees NICU and its own patients');
  await as('Maya Chen', 'Neonatal Intensive');
  list = await names();
  assert(list.includes('Baby girl of Selam Tesfaye') && !list.includes('Lucas Meyer'), 'NICU sees its babies, not the paediatric OPD');
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' }); await p.getByRole('tab', { name: /Departments/ }).click(); await p.waitForTimeout(300);
  const rows = await p.locator('tbody tr').allInnerTexts();
  const pi = rows.findIndex((r) => r.startsWith('Paediatrics') || r.includes('\nPaediatrics') || /^\S*Paediatrics/.test(r));
  assert(rows.some((r) => r.includes('unit of Paediatrics')) && rows.some((r) => r.includes('unit of Internal Medicine')), 'admin shows units under their departments');
  await p.screenshot({ path: 'units-admin.png' });
  console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
