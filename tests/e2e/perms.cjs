const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s ↳]+/, '') === dept) }) }
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(700);
  };
  const open = async (name) => {
    await p.goto(base + '/patients', { waitUntil: 'networkidle' });
    const sel = p.locator('select:has(option:text-is("General ward"))').first(); if (await sel.count()) await sel.selectOption({ index: 0 });
    await p.getByText(name).first().click(); await p.waitForTimeout(600);
  };
  const modes = async () => (await p.locator('.chat-modes [role=tab]').allInnerTexts()).map((t) => t.trim());
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  for (const [who, label] of [['Nina Wallace', 'pharmacist'], ['Priya Nair', 'laboratory'], ['Leah Morgan', 'radiologist'], ['Dawit Tesfaye', 'radiographer']]) {
    await as(who);
    assert(await p.locator('.sidebar a', { hasText: /^Patients$/ }).count() === 1, `${label}: can open patient records`);
    await open('George Mensah');
    assert(await p.locator('.chat-row', { hasText: /History|Examination|Ward round|round/i }).count() + await p.locator('.chat-row').count() > 0, `${label}: reads the episode`);
    assert(JSON.stringify(await modes()) === JSON.stringify(['Note']), `${label}: can only write a note (got ${await modes()})`);
    await p.getByRole('tab', { name: 'Charts' }).click(); await p.waitForTimeout(300);
    await p.locator('.chart-switch').getByRole('tab', { name: 'Vitals' }).click(); await p.waitForTimeout(300); if (label === 'pharmacist') await p.locator('.patient-drawer').screenshot({ path: 'pharm-vitals.png' });
    assert(await p.locator('.data-table.compact tbody tr').count() > 0, `${label}: sees the vitals history`);
    assert(await p.getByRole('button', { name: /Record observations|Save observations/ }).count() === 0, `${label}: cannot record vitals`);
    await p.locator('.chart-switch').getByRole('tab', { name: 'Rounds & bedside' }).click(); await p.waitForTimeout(300);
    assert(await p.locator('.round-list li').count() > 0, `${label}: reads round notes`);
    assert(await p.getByRole('button', { name: /^Save .*(round|assessment)/i }).count() === 0, `${label}: cannot write a round or assessment`);
    await p.getByRole('tab', { name: 'Conversation' }).click(); await p.waitForTimeout(200);
    await p.locator('.chat-input textarea').fill(`Note from the ${label}: please confirm allergy status.`);
    await p.locator('.chat-send').click(); await p.waitForTimeout(400);
    assert(await p.locator('.chat-row', { hasText: `Note from the ${label}` }).count() === 1, `${label}: note saved`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  }

  // Radiographer: schedule and acquire, but not report
  await as('Dawit Tesfaye');
  assert(p.url().endsWith('/imaging'), 'radiographer lands on imaging');
  const row = () => p.locator('tbody tr', { hasText: 'Portable chest X-ray' });
  await row().getByRole('button', { name: 'Mark scheduled' }).click(); await p.waitForTimeout(300);
  await row().getByRole('button', { name: 'Mark acquired' }).click(); await p.waitForTimeout(300);
  assert(await row().getByRole('button', { name: /Report/ }).count() === 0, 'radiographer cannot report');
  assert(await row().getByText('Awaiting imaging').count() === 1, 'study waits for the radiologist');
  assert(await row().getByRole('button', { name: 'Images' }).count() === 1, 'radiographer can attach images');
  await p.getByRole('tab', { name: 'Study catalogue' }).click();
  assert(await p.getByText('Read only').count() === 1, 'radiographer sees the catalogue read-only');

  // Radiologist reports it
  await as('Leah Morgan');
  await row().getByRole('button', { name: 'Report' }).click();
  await p.getByRole('dialog').locator('textarea').fill('Right lower zone consolidation. No effusion.');
  await p.getByRole('dialog').getByRole('button', { name: /Verify & release/ }).click(); await p.waitForTimeout(300);
  await p.locator('.table-toolbar select').selectOption('completed');
  assert(await row().getByRole('button', { name: 'Result' }).count() === 1, 'radiologist reports the study');

  // Clinicians still document
  await as('Maya Chen');
  await open('Evelyn Parker');
  const m = await modes();
  assert(['History', 'Examination', 'Plan', 'Vitals', 'Note'].every((x) => m.includes(x)), 'physician writes history, examination, plan and vitals');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
