const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept, grade, year) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); localStorage.removeItem('northstar-careos-grade'); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s ↳]+/, '') === dept) }) }
    if (grade) await p.getByLabel('Grade', { exact: true }).selectOption(grade);
    if (year) await p.getByLabel('Residency year').selectOption(`${year}`);
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(700);
  };
  const open = async (name) => {
    await p.goto(base + '/patients', { waitUntil: 'networkidle' });
    const sel = p.locator('select:has(option:text-is("General ward"))').first(); if (await sel.count()) await sel.selectOption({ index: 0 });
    await p.getByText(name).first().click(); await p.waitForTimeout(500);
    await p.getByRole('tab', { name: 'Charts' }).click(); await p.waitForTimeout(200);
    await p.locator('.chart-switch').getByRole('tab', { name: 'Rounds & bedside' }).click(); await p.waitForTimeout(300);
  };
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Grade picker
  await p.goto(base + '/login', { waitUntil: 'networkidle' });
  await p.getByRole('radio', { name: /Maya Chen/ }).click();
  assert(JSON.stringify(await p.getByLabel('Grade', { exact: true }).locator('option').allInnerTexts()) === JSON.stringify(['GP', 'Resident', 'Chief resident', 'Senior specialist']), 'physician grades: GP, resident, chief resident, specialist');
  await p.getByRole('radio', { name: /Amir Rahman/ }).click();
  assert(JSON.stringify(await p.getByLabel('Grade', { exact: true }).locator('option').allInnerTexts()) === JSON.stringify(['Consultant', 'Subspecialist', 'Super-specialist', 'Professor']), 'consultant grades up to professor');
  await p.getByRole('radio', { name: /Leo Park/ }).click();
  assert(await p.getByLabel('Grade', { exact: true }).count() === 0, 'intern needs no grade choice');

  // Resident writes a round that needs co-signing
  await as('Maya Chen', 'Internal Medicine', 'Resident', 2);
  assert(/R2 Resident/.test(await p.locator('.profile-button').innerText()), 'profile shows the resident year');
  await open('George Mensah');
  assert(await p.getByRole('radio', { name: 'Resident round' }).getAttribute('aria-checked') === 'true', 'resident defaults to a resident round');
  await p.locator('.round-block textarea').first().fill('Feels better, less breathless today.');
  await p.locator('label:has-text("Assessment / problems") textarea').fill('Pneumonia improving.');
  await p.locator('.round-block label:has-text("Plan") textarea').fill('Switch to oral antibiotics tomorrow if afebrile.');
  await p.getByRole('button', { name: /^Save resident round/ }).click(); await p.waitForTimeout(400);
  assert(await p.locator('.round-list li').first().getByText('Awaiting senior doctor').count() === 1, 'resident round awaits co-signature');

  // A GP is not senior enough to co-sign it
  await as('Maya Chen', 'Internal Medicine', 'GP');
  await p.goto(base + '/review', { waitUntil: 'networkidle' });
  const card = p.locator('article', { hasText: 'Resident round' }).first();
  assert(await card.getByText(/Resident \(R2\)/).count() === 1, 'note shows the author’s grade');
  assert(await card.getByRole('button', { name: /Co-sign/ }).count() === 0, 'GP cannot co-sign a resident');
  // Chief resident can
  await as('Maya Chen', 'Internal Medicine', 'Chief resident');
  await p.goto(base + '/review', { waitUntil: 'networkidle' });
  await p.locator('article', { hasText: 'Resident round' }).first().getByRole('button', { name: /Co-sign/ }).click(); await p.waitForTimeout(300);
  await open('George Mensah');
  assert(await p.locator('.round-list li').first().getByText('Co-signed').count() === 1, 'chief resident co-signs');

  // Professor
  await as('Amir Rahman', 'Internal Medicine', 'Professor');
  assert(/Professor/.test(await p.locator('.profile-button').innerText()), 'professor title');
  await open('George Mensah');
  assert(await p.getByRole('radio', { name: 'Professor round' }).getAttribute('aria-checked') === 'true', 'professor round offered');

  // Roster and adding staff
  await p.goto(base + '/staff', { waitUntil: 'networkidle' });
  await p.locator('tr', { hasText: 'Getachew Worku' }).first().waitFor();
  for (const [who, g] of [['Getachew Worku', 'Professor'], ['Henok Girma', 'Chief resident'], ['Bethlehem Kassa', 'Resident (R1)'], ['Lidya Tadesse', 'GP'], ['Martha Bekele', 'Super-specialist']]) assert(await p.locator('tr', { hasText: who }).getByText(new RegExp(g.replace(/[()]/g, '\\$&'))).count() >= 1, `roster shows ${who} as ${g}`);
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Users & access/ }).click();
  await p.getByRole('button', { name: /Add user/ }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('label:has-text("Workspace") select').selectOption('physician');
  assert((await dlg.locator('label:has-text("Grade") select option').allInnerTexts()).includes('Chief resident'), 'admin assigns a grade when adding a doctor');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
