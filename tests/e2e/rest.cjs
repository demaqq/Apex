const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login');
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s\u00a0↳]+/, '') === dept) }) }
    await p.getByRole('button', { name: /^Sign in as/ }).click();
    await p.waitForTimeout(600);
  };
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Obstetric physician
  await as('Maya Chen', 'Obstetrics & Gynaecology');
  await p.keyboard.press('y'); await p.waitForTimeout(500);
  assert(p.url().endsWith('/specialty'), 'Y opens the department dashboard');
  await p.locator('tr', { hasText: 'Rhea Kapoor' }).waitFor({ timeout: 10000 }).catch(() => {});
  assert(await p.locator('tr', { hasText: 'Rhea Kapoor' }).getByText(/GA 32w/).count() === 1, 'gestational age calculated from LMP');
  assert(await p.locator('tr', { hasText: 'Rhea Kapoor' }).getByText(/EDD/).count() === 1, 'due date shown');
  await p.locator('tr', { hasText: 'Hannah Osei' }).click(); await p.waitForTimeout(500);
  await p.getByRole('tab', { name: 'Assessment' }).click();
  const lmp = new Date(Date.now() - 39 * 7 * 86400000).toISOString().slice(0, 10);
  await p.locator('label:has-text("Last menstrual period") input').fill(lmp);
  await p.locator('label:has-text("Gravida") input').fill('2');
  await p.locator('label:has-text("Para") input').fill('1');
  await p.locator('label:has-text("Fetal heart rate") input').fill('172');
  await p.getByRole('button', { name: 'Save assessment' }).click(); await p.waitForTimeout(400);
  assert(await p.getByText(/Abnormal fetal heart rate \(172 bpm\)/).count() >= 1, 'obstetric risk alert raised');
  assert(await p.getByText(/Hypertension in pregnancy/).count() >= 1, 'hypertension in pregnancy alert');
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);

  // Cardiology consultant
  await as('Amir Rahman');
  await p.goto(base + '/specialty');
  await p.waitForTimeout(500); console.log(p.url(), (await p.locator('main').innerText()).slice(0,800));
  assert(await p.locator('tr', { hasText: 'Oliver Wright' }).getByText(/Reduced ejection fraction/).count() === 1, 'cardiac EF alert on dashboard');

  // My visits filter
  await p.goto(base + '/telehealth');
  assert(await p.getByRole('button', { name: 'My visits' }).getAttribute('class').then(c => c.includes('on')), 'appointments default to my visits');
  const mine = await p.locator('article.work-card').count();
  await p.getByRole('button', { name: 'All visits' }).click();
  assert(await p.locator('article.work-card').count() >= mine, 'all visits shows at least my visits');

  // Laboratory reject sample
  await as('Priya Nair');
  await p.goto(base + '/lab');
  await p.locator('tr', { hasText: 'High-sensitivity troponin I' }).getByRole('button', { name: 'Reject sample' }).click();
  await p.getByRole('dialog').locator('select').selectOption('Haemolysed');
  await p.getByRole('dialog').getByRole('button', { name: 'Reject sample' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('tr', { hasText: 'High-sensitivity troponin I' }).locator('.stepper-row i.current').innerText() === 'Requested', 'rejected sample returns to Requested');

  // Radiology modality filter + contrast allergy
  await as('Leah Morgan');
  await p.goto(base + '/imaging');
  await p.locator('.chip-filter button', { hasText: /^MRI/ }).click();
  const rows = await p.locator('tbody tr').count();
  assert(rows >= 1 && await p.locator('tbody tr', { hasText: 'X-ray' }).count() === 0, 'MRI filter hides other modalities');
  assert(await p.locator('tr', { hasText: 'MRI brain' }).getByText(/Allergy: Gadolinium/).count() === 1, 'contrast allergy warning on MRI');
  await p.screenshot({ path: 'imaging_filter.png' });
  console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
