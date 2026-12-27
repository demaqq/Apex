const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const fresh = async () => { await p.goto(base + '/login'); await p.evaluate(() => { ['northstar-careos-session', 'northstar-careos-department', 'northstar-careos-grade', 'northstar-careos-level'].forEach((k) => localStorage.removeItem(k)); sessionStorage.clear() }); await p.goto(base + '/login', { waitUntil: 'networkidle' }) };
  const options = async (label) => p.getByLabel(label, { exact: true }).locator('option').allInnerTexts();
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Levels at sign-in
  await fresh();
  await p.getByRole('radio', { name: /Sarah Okafor/ }).click();
  assert(JSON.stringify(await options('Level')) === JSON.stringify(['Student nurse', 'Intern nurse', 'Junior nurse', 'Staff nurse', 'Senior nurse', 'Nurse educator']), 'nurse levels listed');
  assert(await p.getByLabel('Level', { exact: true }).inputValue() === 'Senior nurse', 'defaults to her own level');
  await p.getByRole('radio', { name: /Nina Wallace/ }).click();
  assert((await options('Level')).includes('Pharmacy intern'), 'pharmacy levels listed');
  await p.getByRole('radio', { name: /Leah Morgan/ }).click();
  assert(JSON.stringify(await options('Level')) === JSON.stringify(['Radiology resident', 'Radiologist']), 'radiology levels listed');
  await p.getByRole('radio', { name: /Dawit Tesfaye/ }).click();
  assert(JSON.stringify(await options('Level')) === JSON.stringify(['Radiography student', 'Radiography intern', 'Radiographer', 'Senior radiographer']), 'radiographer levels listed');
  await p.getByRole('radio', { name: /Priya Nair/ }).click();
  assert((await options('Level')).includes('Laboratory intern'), 'laboratory levels listed');
  await p.getByRole('radio', { name: /Grace Mwangi/ }).click();
  assert(await p.getByLabel('Level', { exact: true }).count() === 0 && await p.getByLabel('Grade', { exact: true }).count() === 0, 'reception has no level');

  // Junior nurse signs in
  await p.getByRole('radio', { name: /Sarah Okafor/ }).click();
  await p.getByLabel('Level', { exact: true }).selectOption('Junior nurse');
  await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(700);
  assert(/Junior nurse/.test(await p.locator('.profile-button').innerText()), 'title shows the level');
  await p.goto(base + '/patients', { waitUntil: 'networkidle' });
  await p.getByText('Evelyn Parker').first().click(); await p.waitForTimeout(500);
  await p.getByRole('tab', { name: 'Charts' }).click(); await p.waitForTimeout(200);
  await p.locator('.chart-switch').getByRole('tab', { name: 'Rounds & bedside' }).click(); await p.waitForTimeout(300);
  assert(await p.getByRole('radio', { name: 'Junior nurse assessment' }).getAttribute('aria-checked') === 'true', 'junior nurse defaults to a junior nurse assessment');

  // Pharmacy intern is a trainee in teaching
  await fresh();
  await p.getByRole('radio', { name: /Nina Wallace/ }).click();
  await p.getByLabel('Level', { exact: true }).selectOption('Pharmacy intern');
  await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(700);
  await p.goto(base + '/teaching', { waitUntil: 'networkidle' });
  assert(await p.getByRole('tab', { name: /My portfolio/ }).count() === 1 && await p.getByRole('tab', { name: /My trainees/ }).count() === 0, 'pharmacy intern has a portfolio, no trainees');

  // Request access lists professions and grades
  await fresh();
  await p.getByRole('button', { name: 'Request access' }).click();
  const dlg = p.getByRole('dialog', { name: 'Request access' });
  const prof = await dlg.locator('label:has-text("Profession") select option').allInnerTexts();
  assert(prof.includes('Doctor (medical)') && prof.includes('Nurse or midwife') && !prof.some((t) => /Head of Imaging|Laboratory Head|Specialist/.test(t)), 'professions, not job titles');
  assert((await dlg.locator('label:has-text("Grade") select option').allInnerTexts()).join(',') === 'Intern,GP,Resident,Chief resident,Senior specialist,Consultant,Subspecialist,Super-specialist,Professor', 'all doctor grades offered');
  await dlg.locator('label:has-text("Full name") input').fill('Dr. Abel Worku');
  await dlg.locator('label:has-text("Work email") input').fill('abel.worku@example.com');
  await dlg.locator('label:has-text("Grade") select').selectOption('Resident');
  await dlg.locator('label:has-text("Residency year") select').selectOption('3');
  await dlg.getByLabel('Quick-unlock secret', { exact: true }).fill('482913'); await dlg.getByLabel('Confirm quick-unlock secret').fill('482913');
  await dlg.getByRole('button', { name: 'Send request' }).click(); await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'Request access' }).click();
  await dlg.locator('label:has-text("Profession") select').selectOption('nurse');
  assert((await dlg.locator('label:has-text("Level") select option').allInnerTexts()).includes('Intern nurse'), 'nurse levels when requesting access');
  await dlg.locator('label:has-text("Full name") input').fill('Mahlet Desta');
  await dlg.locator('label:has-text("Work email") input').fill('mahlet.desta@example.com');
  await dlg.locator('label:has-text("Level") select').selectOption('Intern nurse');
  await dlg.getByLabel('Quick-unlock secret', { exact: true }).fill('482913'); await dlg.getByLabel('Confirm quick-unlock secret').fill('482913');
  await dlg.getByRole('button', { name: 'Send request' }).click(); await p.waitForTimeout(800);
  // Administrator sees the grade and level
  await p.getByRole('radio', { name: /Elena Rossi/ }).click();
  await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(700);
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Users & access/ }).click();
  assert(await p.getByText('Resident (R3)').count() >= 1 && await p.getByText('Intern nurse').count() >= 1, 'requests show grade and level');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
