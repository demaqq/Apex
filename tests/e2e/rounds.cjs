const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  for (const [w, h, theme] of [[1440, 1000, 'dark'], [390, 844, 'light']]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login');
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s\u00a0↳]+/, '') === dept) }) }
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  const open = async (name) => {
    await p.goto(base + '/patients'); await p.locator('select:has(option:text-is("General ward"))').first().selectOption({ index: 0 });
    await p.getByText(name).first().click(); await p.waitForTimeout(500);
    await p.getByRole('tab', { name: 'Charts' }).click(); await p.waitForTimeout(200);
    await p.locator('.chart-switch').getByRole('tab', { name: 'Rounds & bedside' }).click(); await p.waitForTimeout(300);
  };
  await p.goto(base + '/login'); await p.evaluate((t) => { localStorage.clear(); localStorage.setItem('northstar-theme', t) }, theme);

  // Resident round by the intern
  await as('Leo Park');
  await open('George Mensah');
  assert(await p.getByRole('radio', { name: 'Intern assessment' }).getAttribute('aria-checked') === 'true', 'intern defaults to intern assessment');
  await p.getByRole('radio', { name: 'Resident round' }).click();
  await p.locator('.round-block textarea').first().fill('Rigors overnight, feels more breathless.');
  await p.locator('.pick-chip', { hasText: 'Breathless' }).click();
  await p.locator('.pick-chip', { hasText: /^Cough$/ }).click();
  await p.getByRole('button', { name: 'Copy as a starting point' }).click();
  await p.locator('.round-block label:has-text("Heart rate") input').fill('112');
  await p.getByRole('radiogroup', { name: 'Respiratory' }).getByRole('radio', { name: 'Abnormal' }).click();
  await p.getByLabel('Respiratory findings').fill('Bronchial breathing right base');
  await p.getByRole('button', { name: 'Mark the rest normal' }).click();
  await p.locator('.result-check').first().locator('input:not([disabled])').check().catch(() => {});
  await p.locator('label:has-text("Assessment / problems") textarea').fill('Right lower lobe pneumonia, not settling.');
  await p.locator('.round-block label:has-text("Plan") textarea').fill('Escalate antibiotics, repeat CXR, senior review.');
  await p.getByRole('button', { name: 'Deteriorating' }).click();
  if (w > 700) await p.locator('.patient-drawer').screenshot({ path: `round-form-${theme}.png`, fullPage: false });
  await p.getByRole('button', { name: 'Save resident round' }).click(); await p.waitForTimeout(400);
  const first = p.locator('.round-list li').first();
  assert(await first.getByText('Awaiting senior doctor').count() === 1, 'resident round awaits co-signature');
  assert(await first.getByText(/Bronchial breathing right base/).count() === 1, 'abnormal exam finding shown');
  assert(await first.getByText(/HR 112/).count() === 1, 'round vitals shown');
  await p.locator('.chart-switch').getByRole('tab', { name: 'Vitals' }).click(); await p.waitForTimeout(300);
  assert((await p.locator('.data-table.compact tbody tr').first().innerText()).includes('Ward round'), 'round vitals added to the vitals chart');
  if (w > 700) { await p.locator('.chart-switch').getByRole('tab', { name: 'Rounds & bedside' }).click(); await p.waitForTimeout(300); await p.locator('.patient-drawer').screenshot({ path: `round-saved-${theme}.png` }); }

  // Consultant co-signs
  await as('Amir Rahman', 'Internal Medicine');
  await p.goto(base + '/review'); await p.waitForTimeout(400);
  await p.locator('article, tr', { hasText: 'Resident round' }).getByRole('button', { name: /Co-sign/ }).first().click(); await p.waitForTimeout(300);
  await open('George Mensah');
  assert(await p.locator('.round-list li').first().getByText('Co-signed').count() === 1, 'round marked co-signed');

  // Nurse bedside assessment
  await as('Sarah Okafor', 'Internal Medicine');
  await open('George Mensah');
  assert(await p.getByRole('radio', { name: 'Bedside assessment' }).getAttribute('aria-checked') === 'true', 'nurse defaults to bedside assessment');
  for (const [k, v] of Object.entries({ 'Heart rate': '104', 'Resp. rate': '22', 'SpO₂': '93', 'Systolic BP': '118', 'Diastolic BP': '70', 'Temp': '38.1' })) await p.locator(`.round-block .obs-form label:has-text("${k}") input`).fill(v);
  await p.locator('.nursing-item', { hasText: 'Pressure areas' }).getByRole('button', { name: 'Red, blanching' }).click();
  await p.locator('.nursing-item', { hasText: 'IV cannula' }).getByRole('button', { name: 'Healthy' }).click();
  await p.locator('.nursing-item', { hasText: 'Mobility' }).getByRole('button', { name: 'Needs help' }).click();
  await p.locator('label:has-text("Assessment / problems") textarea').fill('Febrile, more tachypnoeic.');
  await p.locator('.round-block label:has-text("Plan") textarea').fill('Two-hourly turns, inform doctor, repeat obs in 1 h.');
  await p.getByRole('button', { name: 'Save bedside assessment' }).click(); await p.waitForTimeout(400);
  assert(await p.locator('.round-list li').first().getByText(/Pressure areas: Red, blanching/).count() === 1, 'bedside nursing checks saved');
  assert(await p.getByText('Bedside assessment done today').count() === 1, 'bedside status updated');
  assert(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `no horizontal scroll at ${w}`);
  console.log('errors', JSON.stringify(errs));
  await ctx.close();
  }
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
