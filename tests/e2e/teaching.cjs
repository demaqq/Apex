const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shots = process.argv[2];
  const as = async (name, dept, grade, year) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); localStorage.removeItem('northstar-careos-grade'); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s ↳]+/, '') === dept) }) }
    if (grade) await p.getByLabel('Grade', { exact: true }).selectOption(grade);
    if (year) await p.getByLabel('Residency year').selectOption(`${year}`);
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(700);
  };
  const trainees = async () => { await p.goto(base + '/teaching', { waitUntil: 'networkidle' }); await p.locator('.trainee-card').first().waitFor().catch(() => {}); return (await p.locator('.trainee-card header b').allInnerTexts()) };
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Chief resident assesses interns and residents R1–R5
  await as('Maya Chen', 'Internal Medicine', 'Chief resident');
  let list = await trainees();
  for (const who of ['Dr. Leo Park', 'Dr. Bethlehem Kassa', 'Dr. Tsion Alemayehu', 'Dr. Hannah Reid', 'Dr. Feven Girma', 'Dr. Daniel Abebe']) assert(list.includes(who), `chief resident assesses ${who}`);
  assert(!list.includes('Dr. Henok Girma') && !list.includes('Meron Assefa'), 'not other chief residents or other professions');
  if (shots) await p.screenshot({ path: 'teach-trainees.png' });
  await p.locator('.trainee-card', { hasText: 'Dr. Daniel Abebe' }).getByRole('button', { name: 'Assess' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('.tool-grid button', { hasText: 'DOPS' }).click();
  for (const c of ['History & examination', 'Clinical reasoning', 'Management plan', 'Procedures']) await dlg.getByRole('radiogroup', { name: c }).getByRole('radio', { name: '4' }).click();
  await dlg.locator('label:has-text("Entrustment") select').selectOption('4');
  await dlg.locator('label:has-text("What went well") textarea').fill('Safe laparoscopic port placement and clear theatre communication.');
  await dlg.locator('label:has-text("To develop next") textarea').fill('Closure technique under time pressure.');
  if (shots) await dlg.screenshot({ path: 'teach-assess.png' });
  await dlg.getByRole('button', { name: 'Save assessment' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('.trainee-card', { hasText: 'Dr. Daniel Abebe' }).getByText('Up to date').count() === 1, 'assessment saved; trainee up to date');

  // A resident R2 assesses only those below
  await as('Maya Chen', 'Internal Medicine', 'Resident', 2);
  list = await trainees();
  assert(list.includes('Dr. Leo Park') && list.includes('Dr. Bethlehem Kassa'), 'R2 assesses the intern and R1');
  assert(!list.includes('Dr. Hannah Reid') && !list.includes('Dr. Daniel Abebe'), 'R2 cannot assess R3 or R5');

  // Intern: portfolio only
  await as('Leo Park');
  await p.goto(base + '/teaching', { waitUntil: 'networkidle' });
  assert(await p.getByRole('tab', { name: /My trainees/ }).count() === 0, 'intern assesses no one');
  await p.getByRole('tab', { name: /My portfolio/ }).click();
  assert(await p.getByText(/Mini-CEX · Dr. Henok Girma \(Chief resident\)/).count() === 1, 'intern sees assessments received');
  assert(await p.locator('.evidence-row').count() >= 1, 'evidence from the records shown');
  if (shots) await p.screenshot({ path: 'teach-portfolio.png', fullPage: true });

  // Other professions
  for (const [who, expect, notExpect] of [['Sarah Okafor', ['Meron Assefa', 'Kidus Mekonnen', 'Hiwot Lemma'], 'Dr. Leo Park'], ['Nina Wallace', ['Nahom Bekele'], 'Meron Assefa'], ['Priya Nair', ['Saba Tesfaye'], 'Nahom Bekele'], ['Leah Morgan', ['Ermias Haile', 'Dr. Yared Alemu'], 'Saba Tesfaye'], ['Dawit Tesfaye', ['Ermias Haile'], 'Dr. Yared Alemu']]) {
    await as(who); list = await trainees();
    assert(expect.every((name) => list.includes(name)) && !list.includes(notExpect), `${who} assesses ${expect.join(', ')}`);
  }
  // New assessment acknowledged by a nurse trainee is not possible from here; check programme
  await p.getByRole('tab', { name: 'Programme' }).click();
  assert(await p.locator('.ladder').count() === 5, 'ladders for five professions');
  if (shots) await p.screenshot({ path: 'teach-programme.png', fullPage: true });

  // Administrator: switch and billing
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  assert(await p.getByRole('checkbox', { name: 'Teaching institution on' }).count() === 1, 'teaching switch on the facility tab');
  await p.getByRole('tab', { name: /Plan & modules/ }).click();
  await p.locator('.bill-details summary').first().click();
  assert(await p.locator('.bill-line', { hasText: 'Trainees assessed' }).count() === 1 && await p.locator('.bill-line', { hasText: 'Teaching & assessment' }).count() === 1, 'teaching billed: module + trainees assessed');
  await p.getByRole('tab', { name: 'Facility' }).click();
  await p.locator('.teaching-switch .big-switch').click(); await p.waitForTimeout(300);
  await as('Maya Chen', 'Internal Medicine', 'Chief resident');
  assert(await p.locator('.sidebar a', { hasText: 'Teaching & assessment' }).count() === 0, 'switched off: teaching disappears');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
