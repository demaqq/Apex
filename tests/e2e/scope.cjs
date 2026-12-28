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
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s\u00a0↳]+/, '') === dept) }) }
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  const names = async () => { await p.goto(base + '/patients?view=all', { waitUntil: 'networkidle' }); await p.waitForTimeout(400); return p.locator('.records-panel tbody tr').allInnerTexts().then((rows) => rows.join('\n')) };
  await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.evaluate(() => localStorage.clear());

  await as('Maya Chen', 'Emergency Medicine');
  let list = await names();
  assert(list.includes('Evelyn Parker') && list.includes('Daniel Kim'), 'ED doctor sees ED patients');
  assert(!list.includes('Ethan Brooks') && !list.includes('Bekele Worku') && !list.includes('Almaz Gebre'), 'ED doctor does not see ward, eye or oncology patients');
  assert(await p.getByText(/Showing patients under Emergency Medicine/).count() === 1, 'scope banner shown');
  // Emergency access
  await p.getByRole('button', { name: 'Emergency access' }).click();
  await p.locator('.modal input').fill('Ethan');
  await p.locator('.modal .checkin-matches button', { hasText: 'Ethan Brooks' }).click();
  await p.locator('.modal textarea').fill('Called to a respiratory arrest on Ward 5S.');
  await p.getByRole('button', { name: 'Open record' }).click();
  const confirm = p.getByRole('dialog', { name: 'Confirm it’s you' });
  assert(await confirm.count() === 1, 'emergency access asks for the access key again');
  await confirm.getByLabel('Confirm access key').fill('NORTHSTAR'); await confirm.getByRole('button', { name: 'Confirm' }).click(); await p.waitForTimeout(500);
  assert(await p.locator('.patient-drawer', { hasText: 'Ethan Brooks' }).count() === 1, 'emergency access opens the record');
  await p.getByRole('tab', { name: 'Timeline' }).click(); await p.waitForTimeout(300);
  assert(await p.getByText('Emergency access to the record').count() >= 1, 'access recorded in the patient timeline');
  await p.keyboard.press('Escape');

  await as('Maya Chen', 'Cardiology');
  list = await names();
  assert(list.includes('Oliver Wright'), 'cardiology sees its CCU patient');
  assert(list.includes('Evelyn Parker'), 'cardiology sees an ED patient referred to it');
  assert(!list.includes('Daniel Kim'), 'cardiology does not see unrelated ED patients');

  // A booked visit connects the department to the patient; a confidential one stays with that department
  await as('Maya Chen', 'Psychiatry & Mental Health');
  list = await names();
  assert(list.includes('Rhea Kapoor'), 'psychiatry sees the patient booked with it');
  assert(!list.includes('Daniel Kim'), 'psychiatry does not see unrelated patients');
  await p.locator('.records-panel tr', { hasText: 'Rhea Kapoor' }).click(); await p.getByRole('tab', { name: 'Overview' }).click();
  await p.locator('.care-team').waitFor();
  assert(await p.locator('.care-team li', { hasText: 'Psychiatry' }).count() === 1, 'psychiatry sees its own booking in the care team');
  await p.goto(base + '/telehealth', { waitUntil: 'networkidle' }); await p.locator('.work-card', { hasText: 'Rhea Kapoor' }).waitFor();
  assert(await p.getByText('Confidential visit').count() === 1 && !(await p.locator('main').innerText()).includes('Low mood'), 'the reason is hidden from colleagues who do not hold the visit');
  await as('Maya Chen', 'Obstetrics & Gynaecology');
  await names(); await p.locator('.records-panel tr', { hasText: 'Rhea Kapoor' }).click(); await p.getByRole('tab', { name: 'Overview' }).click();
  await p.locator('.care-team').waitFor();
  assert(await p.locator('.care-team li', { hasText: 'Psychiatry' }).count() === 0, 'maternity is not told about the confidential booking');
  await p.goto(base + '/telehealth', { waitUntil: 'networkidle' }); await p.waitForTimeout(500);
  assert(!/Low mood|Psychiatry/.test(await p.locator('main').innerText()), 'maternity does not see the confidential visit');

  // Care network map: every department has its own place and can be pressed
  for (const width of [1440, 390]) {
    await p.setViewportSize({ width, height: 900 }); await p.goto(base + '/network', { waitUntil: 'networkidle' });
    const nodes = p.locator('.network-node'); await nodes.first().waitFor(); const n = await nodes.count();
    for (let i = 0; i < n; i++) await nodes.nth(i).click({ timeout: 4000 });
    const overlaps = await nodes.evaluateAll((els) => { const r = els.map((e) => e.getBoundingClientRect()); let c = 0; r.forEach((a, i) => r.forEach((b, j) => { if (j > i && a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2) c++ })); return c });
    assert(n >= 21 && overlaps === 0, `all ${n} departments can be pressed on the network map at ${width}px, none overlapping (${overlaps})`);
  }
  await p.setViewportSize({ width: 1440, height: 900 });

  await as('Maya Chen', 'Internal Medicine');
  list = await names();
  assert(list.includes('George Mensah'), 'medicine sees its ward patient');
  assert(list.includes('Ethan Brooks'), 'medicine sees a ward patient with COPD (comorbidity)');
  assert(list.includes('Hannah Osei'), 'medicine sees a maternity patient referred to it');
  assert(list.includes('Dawit Bekele'), 'medicine sees its OPD patient');
  // Link George to cardiology
  await p.locator('.records-panel tr', { hasText: 'George Mensah' }).click(); await p.waitForTimeout(400);
  await p.getByRole('tab', { name: 'Overview' }).click(); await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Link a department' }).click();
  await p.locator('.review-box select').first().selectOption({ label: 'Cardiology' });
  await p.locator('.review-box input').fill('New atrial fibrillation');
  await p.locator('.review-box').getByRole('button', { name: 'Link' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('.care-team li', { hasText: 'Cardiology' }).count() === 1, 'cardiology added to the care team');
  await p.locator('.patient-drawer').screenshot({ path: require('path').join(require('os').tmpdir(), 'careteam.png') });
  await p.keyboard.press('Escape');

  await as('Maya Chen', 'Cardiology');
  list = await names();
  assert(list.includes('George Mensah'), 'cardiology now sees the linked patient');

  await as('Sarah Okafor', 'Oncology');
  list = await names();
  assert(list.includes('Almaz Gebre') && list.includes('Nadia Hassan'), 'oncology nurse sees own patient and the chemotherapy patient in ICU');
  // Non-scoped roles
  await as('Priya Nair');
  await p.goto(base + '/lab', { waitUntil: 'networkidle' }); await p.locator('tbody tr').first().waitFor();
  assert(await p.locator('tbody tr', { hasText: 'Ethan Brooks' }).count() + await p.locator('tbody tr', { hasText: 'Evelyn Parker' }).count() >= 1, 'laboratory still sees every patient’s tests');
  console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
