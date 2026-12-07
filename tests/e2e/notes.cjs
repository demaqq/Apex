const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login'); await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s\u00a0↳]+/, '') === dept) }) }
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  const open = async (name) => {
    await p.goto(base + '/patients'); await p.locator('select:has(option:text-is("General ward"))').first().selectOption({ index: 0 });
    await p.getByText(name).first().click(); await p.waitForTimeout(500);
    await p.getByRole('tab', { name: 'Charts' }).click(); await p.waitForTimeout(200);
    await p.locator('.chart-switch').getByRole('tab', { name: 'Rounds & bedside' }).click(); await p.waitForTimeout(300);
  };
  const fillPlan = async (a, pl) => { await p.locator('label:has-text("Assessment / problems") textarea').fill(a); await p.locator('.round-block label:has-text("Plan") textarea').fill(pl) };
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  await as('Leo Park'); await open('Ethan Brooks');
  assert(await p.getByRole('radio', { name: 'Intern assessment' }).getAttribute('aria-checked') === 'true', 'intern defaults to intern assessment');
  await fillPlan('COPD improving.', 'Plan discharge tomorrow.');
  await p.getByRole('button', { name: 'Save intern assessment' }).click(); await p.waitForTimeout(400);
  assert(await p.locator('.round-list li').first().getByText('Awaiting senior doctor').count() === 1, 'intern note awaits senior doctor');

  await as('Sarah Okafor', 'General Medical Ward'); await open('Ethan Brooks');
  await p.getByRole('radio', { name: 'Intern nurse assessment' }).click();
  await p.locator('.nursing-item', { hasText: 'Mobility' }).getByRole('button', { name: 'Independent' }).click();
  await fillPlan('Comfortable.', 'Encourage mobilising.');
  await p.getByRole('button', { name: 'Save intern nurse assessment' }).click(); await p.waitForTimeout(400);
  assert(await p.locator('.round-list li').first().getByText('Awaiting senior nurse').count() === 1, 'intern nurse note awaits senior nurse');
  assert(await p.locator('.round-list li').first().getByRole('button', { name: /Review as senior nurse/ }).count() === 0, 'author cannot review own note');

  await as('Amir Rahman', 'General Medical Ward'); await open('Ethan Brooks');
  assert(await p.getByRole('radio', { name: 'Consultant review' }).getAttribute('aria-checked') === 'true', 'consultant defaults to consultant review');
  assert(await p.getByText('Notes awaiting your co-signature').count() === 1, 'consultant sees notes to co-sign');
  await fillPlan('Agree, fit for discharge.', 'Discharge with inhalers, COPD clinic 6 weeks.');
  await p.getByRole('button', { name: 'Save consultant review' }).click(); await p.waitForTimeout(500);
  const internCard = p.locator('.round-list li', { hasText: 'Intern assessment' });
  assert(await internCard.getByText('Co-signed').count() === 1, 'intern note co-signed from the consultant review');
  assert(await internCard.locator('.note-reviews').getByText(/Consultant/).count() === 1, 'review recorded on the note');
  await p.locator('.round-list li', { hasText: 'Ward round' }).first().getByRole('button', { name: 'Add consultant review' }).click();
  await p.getByRole('radio', { name: 'Plan amended' }).click();
  await p.getByLabel('Review comment').fill('Stop oxygen today rather than tomorrow.');
  await p.getByRole('button', { name: 'Save review' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('.note-reviews li.amended').count() === 1, 'amended consultant review shown');

  await as('Sarah Okafor', 'General Medical Ward'); await open('Ethan Brooks');
  // Simulate another nurse reviewing: the seed nurse name equals the author, so switch author check by using the review button availability
  const nurseCard = p.locator('.round-list li', { hasText: 'Intern nurse assessment' });
  assert(await nurseCard.getByText('Awaiting senior nurse').count() === 1, 'nurse note still awaits review');
  const junior = p.locator('.round-list li', { hasText: 'Junior nurse assessment' });
  await junior.getByRole('button', { name: 'Review as senior nurse' }).click();
  await p.getByLabel('Review comment').fill('Checked inhaler technique myself — good.');
  await p.getByRole('button', { name: 'Save review' }).click(); await p.waitForTimeout(300);
  assert(await junior.getByText('Reviewed').count() >= 1 && await junior.locator('.note-reviews').getByText(/Senior nurse/).count() === 1, 'senior nurse reviewed the junior nurse note');
  await p.locator('.patient-drawer').screenshot({ path: 'notes.png' });
  console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
