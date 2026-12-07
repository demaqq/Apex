const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); sessionStorage.clear() });
    await p.goto(base + '/login');
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    await p.getByRole('button', { name: /^Sign in as/ }).click();
    await p.waitForTimeout(600);
  };
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Request access from sign-in
  await p.goto(base + '/login');
  await p.getByRole('button', { name: 'Request access' }).click();
  const d = p.getByRole('dialog');
  await d.locator('label:has-text("Full name") input').fill('Abel Tesfaye');
  await d.locator('label:has-text("Work email") input').fill('abel@example.org');
  await d.getByLabel('Quick-unlock secret', { exact: true }).fill('482913');
  await d.getByLabel('Confirm quick-unlock secret').fill('482913');
  await d.getByRole('button', { name: 'Send request' }).click(); await p.waitForTimeout(800);

  // Administrator
  await as('Elena Rossi');
  const nav = await p.locator('.sidebar-nav').innerText();
  assert(!/Patients|Front desk|Triage|Bed board|Pharmacy/.test(nav), 'admin sidebar has no patient areas');
  await p.goto(base + '/patients'); await p.waitForTimeout(400);
  assert(await p.getByText('Not available in your workspace').count() === 1, 'admin blocked from patient records');
  await p.keyboard.press('/'); await p.keyboard.type('Parker'); await p.waitForTimeout(300);
  assert(await p.locator('.search-hit', { hasText: 'Evelyn Parker' }).count() === 0, 'admin search returns no patients');
  await p.keyboard.press('Escape');
  await p.goto(base + '/audit'); await p.getByRole('tab', { name: 'Audit trail' }).click();
  assert(await p.locator('.data-table').getByText('Evelyn Parker').count() === 0, 'audit trail hides patient names from admin');

  await p.goto(base + '/admin');
  // Facility
  await p.locator('label:has-text("Facility name") input').fill('Selam General Hospital');
  await p.locator('label:has-text("Currency") select').selectOption('ETB');
  await p.getByRole('button', { name: 'Save profile' }).click(); await p.waitForTimeout(300);
  assert((await p.locator('.sidebar-brand').innerText()).includes('Selam General Hospital'), 'facility name shown in sidebar');
  // Users
  await p.getByRole('tab', { name: /Users & access/ }).click();
  assert(await p.locator('article', { hasText: 'Abel Tesfaye' }).count() === 1, 'access request appears for approval');
  await p.locator('article', { hasText: 'Abel Tesfaye' }).getByRole('button', { name: 'Approve' }).click();
  await p.locator('tr', { hasText: 'Sarah Okafor' }).getByRole('button', { name: 'Access' }).click();
  await p.getByRole('dialog').locator('label', { hasText: 'Record observations' }).locator('input').uncheck();
  await p.getByRole('dialog').getByRole('button', { name: 'Save access' }).click();
  assert(await p.locator('tr', { hasText: 'Sarah Okafor' }).getByText(/Custom/).count() === 1, 'custom access saved');
  await p.locator('tr', { hasText: 'Jon Bell' }).getByRole('button', { name: 'Suspend' }).click();
  // Departments
  await p.getByRole('tab', { name: /Departments/ }).click();
  await p.getByRole('button', { name: 'Add department' }).click();
  await p.getByRole('dialog').locator('label:has-text("Name") input').first().fill('Nephrology');
  await p.getByRole('dialog').locator('label:has-text("Units") input').fill('Dialysis unit, Renal clinic');
  await p.getByRole('dialog').getByRole('button', { name: 'Add department' }).click();
  assert(await p.locator('tr', { hasText: 'Nephrology' }).count() === 1, 'department added');
  // Investigations
  await p.getByRole('tab', { name: /Investigations/ }).click();
  await p.locator('.catalogue-add').getByLabel('Name *').fill('Stool microscopy');
  await p.locator('.catalogue-add').getByLabel('Price').fill('150');
  await p.getByRole('button', { name: 'Add test' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('tr', { hasText: 'Stool microscopy' }).count() === 1, 'investigation added');
  // Providers
  await p.getByRole('tab', { name: /Network & connections/ }).click();
  assert(await p.getByText('Care network directory').count() === 1 && await p.getByText(/Arsho|Wudassie/).count() === 0, 'network directory shown; no sample partners');
  // Modules
  await p.getByRole('tab', { name: 'Plan & modules' }).click();
  await p.locator('label.module-tile', { hasText: 'Operating theatres' }).click(); await p.waitForTimeout(300);

  // Suspended account blocked
  await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session') });
  await p.goto(base + '/login');
  await p.getByRole('radio', { name: /Jon Bell/ }).click();
  await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(300);
  assert(await p.getByRole('alert').getByText(/suspended/).count() === 1, 'suspended account cannot sign in');

  // Physician: theatres hidden, new department visible, refer MRI externally, currency ETB
  await as('Maya Chen');
  assert(!(await p.locator('.sidebar-nav').innerText()).includes('Operating theatres'), 'switched-off module hidden');
  await p.locator('.queue-patient').first().click(); await p.waitForTimeout(500);
  await p.getByRole('tab', { name: 'Imaging' }).click();
  await p.getByRole('button', { name: /^MRCP/ }).click();
  await p.locator('.chat-send').click(); await p.waitForTimeout(600);
  assert(await p.getByRole('dialog', { name: 'Printed request' }).count() === 0, 'outside study goes electronically to the connected centre (no printout)');
  assert(await p.locator('.chat-row', { hasText: 'MRCP ordered' }).getByText(/Sent electronically/).count() >= 1, 'MRCP sent electronically');
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.goto(base + '/imaging', { waitUntil: 'networkidle' }); await p.getByRole('tab', { name: /Sent out/ }).click();
  assert(await p.locator('tr', { hasText: 'MRCP' }).getByText(/Sent electronically/).count() >= 1, 'sent-out study listed on the imaging page');
  await p.locator('tr', { hasText: 'MRCP' }).getByRole('button', { name: /Mark received by partner/ }).click();
  await p.locator('tr', { hasText: 'MRCP' }).getByRole('button', { name: /Record returned result/ }).click();
  await p.getByRole('dialog').locator('textarea').fill('No duct dilatation. Report from outside centre.');
  await p.getByRole('dialog').getByRole('button', { name: /Verify & release/ }).click();
  await p.getByLabel('All statuses').selectOption('completed');
  assert(await p.locator('tr', { hasText: 'MRCP' }).getByRole('button', { name: 'Result' }).count() === 1, 'outside result recorded');

  // Nurse: vitals permission removed
  await as('Sarah Okafor');
  await p.goto(base + '/beds');
  await p.getByRole('button', { name: 'Daniel Kim' }).click(); await p.waitForTimeout(500);
  assert(await p.locator('.chat-modes').getByRole('tab', { name: 'Vitals' }).count() === 0, 'custom access removes vitals for nurse');
  await p.keyboard.press('Escape');

  // Pharmacist inventory
  await as('Nina Wallace');
  await p.getByRole('tab', { name: /Inventory/ }).click();
  await p.locator('tr', { hasText: 'Morphine' }).getByRole('button', { name: 'Receive' }).click();
  const r = p.getByRole('dialog');
  await r.locator('label:has-text("Quantity") input').fill('100');
  await r.locator('label:has-text("Batch number") input').fill('MO-3001');
  await r.locator('label:has-text("Expiry date") input').fill('2028-06-30');
  await r.getByRole('button', { name: 'Add to stock' }).click();
  assert(await p.locator('tr', { hasText: 'Morphine' }).getByText('146 ampoule').count() === 1, 'stock received (46 → 146)');
  await p.locator('tr', { hasText: 'Amoxicillin' }).first().getByRole('button', { name: 'Write off' }).click();
  await p.getByRole('dialog').locator('label:has-text("Quantity") input').fill('4');
  await p.getByRole('dialog').getByRole('button', { name: 'Write off' }).click();
  assert(await p.locator('table', { hasText: 'Movement' }).getByText('Written off').count() >= 1, 'write-off logged in movements');
  assert((await p.locator('.metric', { hasText: 'Stock value' }).innerText()).includes('ETB'), 'prices shown in ETB');
  await p.screenshot({ path: 'inventory.png' });

  console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
