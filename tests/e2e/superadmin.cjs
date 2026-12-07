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
  const shots = process.argv[2];
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Client admin: switches only, price calculated
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: 'Plan & modules' }).click();
  assert(await p.locator('.module-tile').getByText('/month').count() === 0, 'client sees switches, not prices');
  const before = await p.locator('.bill-total strong').innerText();
  await p.locator('.module-tile', { hasText: 'Theatre lists' }).click(); await p.waitForTimeout(300);
  const after = await p.locator('.bill-total strong').innerText();
  assert(before !== after, `price recalculated automatically (${before} → ${after})`);
  // Network: request a connection
  await p.getByRole('tab', { name: /Network & connections/ }).click();
  assert(await p.locator('article', { hasText: 'Meskel Imaging Centre' }).getByText('Awaiting approval').count() === 1, 'pending request shown');
  await p.locator('article', { hasText: 'Sheger Medical Laboratory' }).getByRole('button', { name: 'Connect' }).click();
  await p.getByRole('button', { name: 'Request connection' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('article', { hasText: 'Sheger Medical Laboratory' }).getByText('Awaiting approval').count() === 1, 'client requests a lab connection');
  if (shots) await p.screenshot({ path: 'network-admin.png' });

  // Super admin
  await as('Northstar Cloud');
  assert(p.url().endsWith('/platform'), 'super admin lands on the console');
  assert(await p.getByText('Monthly revenue').count() === 1, 'overview shows revenue');
  if (shots) await p.screenshot({ path: 'sa-overview.png' });
  await p.getByRole('tab', { name: /Clients/ }).click();
  assert(await p.locator('tbody tr').count() === 6, 'six clients listed');
  // change another client's plan
  const adama = p.locator('tbody tr', { hasText: 'Adama Family Clinic' });
  const adamaBefore = await adama.locator('td.num b').innerText();
  await adama.getByRole('button', { name: 'Manage' }).click();
  await p.getByRole('dialog').locator('.mini-module', { hasText: 'Imaging & radiology' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(300);
  assert(await adama.locator('td.num b').innerText() !== adamaBefore, 'super admin adds a module; bill follows');
  // suspend this facility
  await p.locator('tbody tr', { hasText: 'This demo' }).getByRole('button', { name: 'Manage' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Suspended' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(300);
  if (shots) await p.screenshot({ path: 'sa-clients.png' });
  // approve connections
  await p.getByRole('tab', { name: /Network/ }).click();
  for (const name of ['Meskel Imaging Centre', 'Sheger Medical Laboratory']) await p.locator('tbody tr', { hasText: name }).getByRole('button', { name: 'Approve' }).click();
  await p.waitForTimeout(300);
  assert(await p.locator('tbody tr').getByText('Requested', { exact: true }).count() === 0, 'super admin approves connection requests');

  // Suspended facility blocks staff
  await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session') }); await p.goto(base + '/login', { waitUntil: 'networkidle' });
  await p.getByRole('radio', { name: /Maya Chen/ }).click();
  await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(400);
  assert(await p.getByRole('alert').getByText(/subscription is suspended/).count() === 1, 'suspended subscription blocks sign-in');
  await as('Northstar Cloud');
  await p.getByRole('tab', { name: /Clients/ }).click();
  await p.locator('tbody tr', { hasText: 'This demo' }).getByRole('button', { name: 'Manage' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Active', exact: true }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(300);

  // Electronic order to a connected centre
  await as('Maya Chen');
  await p.goto(base + '/imaging', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Request imaging' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('select').first().selectOption({ index: 1 });
  const study = dlg.locator('label:has-text("Study") select');
  await study.selectOption(await study.locator('option', { hasText: 'PET-CT (FDG) whole body' }).getAttribute('value'));
  const where = dlg.locator('label:has-text("Where it is done") select');
  assert((await where.locator('option').allInnerTexts()).some((t) => /Electronic · Meskel Imaging Centre/.test(t)), 'approved centre offered for electronic requests');
  await where.selectOption({ label: 'Electronic · Meskel Imaging Centre' });
  await dlg.getByRole('button', { name: 'Send electronically' }).click(); await p.waitForTimeout(400);
  assert(await p.getByRole('dialog', { name: 'Printed request' }).count() === 0, 'no printout for an electronic request');
  await p.getByRole('tab', { name: /Sent out/ }).click();
  const row = p.locator('tbody tr', { hasText: 'PET-CT (FDG) whole body' });
  assert(await row.getByText(/Sent electronically · Meskel Imaging Centre/).count() === 1, 'order sent electronically');
  await row.getByRole('button', { name: 'Mark received by partner' }).click(); await p.waitForTimeout(200);
  await row.getByRole('button', { name: 'Record returned result' }).click();
  await p.getByRole('dialog').locator('textarea').fill('No FDG-avid disease. Report returned by Meskel Imaging Centre.');
  await p.getByRole('dialog').getByRole('button', { name: /Verify & release/ }).click(); await p.waitForTimeout(300);

  // Referral to another hospital
  await p.goto(base + '/dashboard', { waitUntil: 'networkidle' });
  await p.locator('.queue-patient').first().click(); await p.waitForTimeout(500);
  await p.getByRole('button', { name: 'Other hospital' }).click();
  const ref = p.getByRole('dialog', { name: 'Refer to another hospital' });
  assert(await ref.locator('select option', { hasText: 'Abay Referral Hospital' }).count() === 1, 'connected hospital offered');
  await ref.locator('textarea').fill('For urgent cardiac catheterisation; NSTEMI not settling.');
  await ref.getByRole('button', { name: 'Send referral' }).click(); await ref.waitFor({ state: 'detached' }); await p.waitForTimeout(500);
  await p.getByRole('tab', { name: /^Referrals/ }).click(); await p.locator('.external-referrals article').first().waitFor({ timeout: 10000 }).catch(() => {});
  const ext = p.locator('.external-referrals article').first();
  assert(await ext.getByText('Abay Referral Hospital').count() === 1, 'referral listed under other hospitals');
  await ext.locator('input').fill('Accepted by Abay cardiology, bed 4B ready.');
  await ext.getByRole('button', { name: 'Mark accepted' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('.external-referrals article').first().getByText('Accepted', { exact: true }).count() === 1, 'reply recorded');
  if (shots) await p.locator('.patient-drawer').screenshot({ path: 'referral-out.png' });
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
