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
  await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.evaluate(() => localStorage.clear());
  const RECEPTION = process.argv[2] || 'Grace Mwangi';
  await as(RECEPTION);
  await p.goto(base + '/front-desk'); await p.waitForTimeout(300);
  const panel = p.locator('.checkin');
  // 1. New OPD patient, pays now
  await panel.locator('label:has-text("Full name") input').fill('Abebe Kebede');
  await panel.locator('label:has-text("Age") input').fill('52');
  await panel.locator('label:has-text("Sex") select').selectOption('Male');
  await panel.locator('label:has-text("Clinic (OPD)") select').selectOption({ label: 'Internal Medicine OPD' });
  await panel.locator('label:has-text("Reason for visit") input').fill('Cough and weight loss for a month');
  assert(await p.locator('.bill-box .total').innerText().then((t) => /\d/.test(t)), 'bill calculated');
  await p.getByRole('radio', { name: /Mobile money/ }).click();
  await p.getByRole('button', { name: /^Take .* and check in$/ }).click(); await p.waitForTimeout(400);
  const token = (await p.locator('.token b').innerText()).trim();
  assert(/^INTE-\d\d$/.test(token), `queue number issued (${token})`);
  await p.locator('.modal').screenshot({ path: 'token.png' });
  await p.getByRole('button', { name: 'Next patient' }).click();
  assert(await p.locator('tr', { hasText: 'Abebe Kebede' }).getByText('Paid').count() === 1, 'paid patient sent to triage');
  // 2. Pay later -> cashier
  await panel.locator('label:has-text("Full name") input').fill('Hirut Tesfaye');
  await panel.locator('label:has-text("Age") input').fill('29');
  await panel.locator('label:has-text("Clinic (OPD)") select').selectOption({ label: 'Dermatology OPD' });
  await panel.locator('label:has-text("Reason for visit") input').fill('Itchy rash');
  await p.getByRole('button', { name: 'Pay later at the cashier' }).click(); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Next patient' }).click();
  const cashRow = p.locator('tr', { hasText: 'Hirut Tesfaye' });
  assert(await cashRow.getByRole('button', { name: 'Cash' }).count() === 1, 'unpaid patient waits at the cashier, not triage');
  await cashRow.getByRole('button', { name: 'Card' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('tr', { hasText: 'Hirut Tesfaye' }).getByRole('button', { name: 'Triage' }).count() + await p.locator('tr', { hasText: 'Hirut Tesfaye' }).getByText('Awaiting nurse').count() === 1, 'after paying she moves to triage');
  // 3. Emergency: treat first
  await panel.getByRole('radio', { name: 'Emergency' }).click();
  await panel.locator('label:has-text("Full name") input').fill('Samuel Girma');
  await panel.locator('label:has-text("Age") input').fill('30');
  await panel.locator('label:has-text("Reason for visit") input').fill('Road traffic accident, leg injury');
  await p.getByRole('button', { name: /bill later/ }).click(); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Next patient' }).click();
  assert(await p.locator('tr', { hasText: 'Samuel Girma' }).getByText('Bill later').count() === 1, 'emergency goes to triage before payment');
  // 4. Lab only with CBHI
  await panel.getByRole('radio', { name: /Lab or imaging/ }).click();
  await panel.locator('label:has-text("Full name") input').fill('Meseret Ayele');
  await panel.locator('label:has-text("Age") input').fill('41');
  await panel.getByRole('button', { name: /^Urinalysis/ }).click();
  await panel.locator('label:has-text("Payer") select').selectOption('CBHI');
  await p.getByRole('button', { name: 'Check in' }).click();
  assert(await p.getByText(/Enter the membership number/).count() === 1, 'CBHI needs a membership number');
  await panel.locator('label:has-text("Membership number") input').fill('CBHI-AA-0012345');
  await p.getByRole('button', { name: 'Check in' }).click(); await p.waitForTimeout(300);
  assert(/Covered by CBHI/.test(await p.locator('.token em').innerText()), 'CBHI covers the tests');
  await p.getByRole('button', { name: 'Next patient' }).click();
  // 5. Cashier: Tigist pays, tests released
  await p.locator('tr', { hasText: 'Tigist Alemu' }).getByRole('button', { name: 'Cash' }).click(); await p.waitForTimeout(300);
  await p.screenshot({ path: 'reception.png', fullPage: false });

  // Triage the OPD patient
  await as('Sarah Okafor');
  await p.goto(base + '/triage', { waitUntil: 'networkidle' }); await p.waitForTimeout(300);
  assert(await p.locator('article', { hasText: 'Abebe Kebede' }).getByText(/INTE-\d\d/).count() === 1, 'triage card shows the queue number');
  await p.locator('article', { hasText: 'Abebe Kebede' }).getByRole('button', { name: 'Evaluate' }).click();
  const m = p.locator('.modal');
  await m.locator('label:has-text("History") textarea').fill('One month cough, night sweats.');
  for (const [k, v] of Object.entries({ 'Heart rate': '92', 'Systolic BP': '128', 'Diastolic BP': '80', 'Resp. rate': '20', 'Temp': '37.6', 'SpO₂': '95' })) await m.locator(`.obs-form label:has-text("${k}") input`).fill(v);
  await m.locator('label:has-text("Urgency") select').selectOption('4');
  await m.getByRole('button', { name: 'Complete triage' }).click(); await p.waitForTimeout(300);

  // Doctor runs the OPD
  await as('Maya Chen', 'Internal Medicine');
  await p.goto(base + '/opd'); await p.waitForTimeout(400);
  assert((await p.locator('h1').innerText()).includes('Internal Medicine OPD'), 'opens own department OPD');
  const row = p.locator('tr', { hasText: 'Abebe Kebede' });
  assert(await row.count() === 1, 'triaged patient is in the OPD queue');
  await row.getByRole('button', { name: /Call to Room 1/ }).click(); await p.locator('.patient-drawer').waitFor(); await p.waitForTimeout(300);
  await p.keyboard.press('Escape'); await p.locator('.patient-drawer').waitFor({ state: 'detached' });
  assert(await p.locator('.opd-room.busy', { hasText: 'Abebe Kebede' }).count() === 1, 'room 1 now in use');
  await p.screenshot({ path: 'opd.png' });
  await p.locator('.opd-room.busy').getByRole('button', { name: 'Finish visit' }).click();
  await p.getByRole('radio', { name: 'Admit to ward' }).click();
  await p.locator('.modal textarea').fill('Suspected pulmonary TB, needs sputum and isolation.');
  await p.locator('.modal').getByRole('button', { name: 'Admit' }).click(); await p.waitForTimeout(300);

  assert(await p.locator('.data-table').first().locator('tr', { hasText: 'Abebe Kebede' }).count() === 0 && await p.locator('tr', { hasText: 'Abebe Kebede' }).getByText('Admitted').count() === 1, 'patient leaves the queue and shows as admitted');
  assert(await p.locator('.opd-tabs button', { hasText: 'Eye' }).count() === 0, 'medicine doctor does not see the eye clinic');

  // Deposit at reception, then ward
  await as(RECEPTION);
  await p.goto(base + '/opd', { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
  assert(await p.locator('.opd-tabs button').count() === 13, 'reception sees every clinical department OPD (incl. psychiatry)');
  await p.locator('.opd-tabs button', { hasText: 'Eye' }).click(); await p.waitForTimeout(200);
  assert(await p.locator('tr', { hasText: 'Bekele Worku' }).count() === 1, 'eye OPD queue shows its patient');
  await p.goto(base + '/front-desk', { waitUntil: 'networkidle' }); await p.waitForTimeout(800);
  const dep = p.locator('tr', { hasText: 'Abebe Kebede' }).filter({ has: p.getByRole('button', { name: 'Cash' }) });
  assert(await dep.getByText('Admission deposit').count() === 1, 'admission deposit due at the cashier');
  assert(await p.locator('tr', { hasText: 'Bekele Worku' }).getByText(/Glucose/).count() === 1, 'unpaid clinic test due at the cashier');
  await dep.getByRole('button', { name: 'Cash' }).click(); await p.waitForTimeout(300);

  // Lab can't start an unpaid test
  await as('Priya Nair');
  await p.goto(base + '/lab', { waitUntil: 'networkidle' }); await p.locator('tbody tr').first().waitFor();
  const g = p.locator('tr', { hasText: 'Bekele Worku' }).filter({ hasText: 'Glucose' });
  assert(await g.count() === 1, 'unpaid clinic test listed in the lab');
  assert(await g.getByText('Awaiting payment at reception').count() === 1 && await g.getByRole('button', { name: /Mark|Enter result|Report|Reject/ }).count() === 0, 'unpaid test is blocked in the lab');
  const fbc = p.locator('tr', { hasText: 'Tigist Alemu' }).filter({ hasText: 'Full blood count' })
  assert(await fbc.count() === 1 && await fbc.getByText('Awaiting payment').count() === 0, 'paid walk-in test is released');
  await as('Maya Chen', 'Internal Medicine');
  await p.goto(base + '/patients'); await p.locator('select:has(option:text-is("General ward"))').first().selectOption({ index: 0 });
  assert(await p.locator('tr', { hasText: 'Abebe Kebede' }).getByText('Admitted').count() >= 1, 'deposit paid — patient admitted');
  // Reception is a stand-alone workspace
  for (const [who, dept] of [['Maya Chen', 'Internal Medicine'], ['Sarah Okafor', null], ['Priya Nair', null], ['Leah Morgan', null], ['Nina Wallace', null]]) {
    await as(who, dept);
    assert(await p.locator('.sidebar a', { hasText: 'Reception' }).count() === 0, `${who}: no Reception in the menu`);
    await p.goto(base + '/front-desk', { waitUntil: 'networkidle' }); await p.waitForTimeout(300);
    assert(await p.locator('.checkin').count() === 0, `${who}: cannot open Reception`);
  }
  console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
