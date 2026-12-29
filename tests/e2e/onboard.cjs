const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shots = process.argv[2];
  const as = async (name) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(700);
  };
  const blocked = async (name) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session') }); await p.goto(base + '/login', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(400);
    if (!p.url().includes('/login')) return ''
    return (await p.getByRole('alert').count()) > 0 ? await p.getByRole('alert').first().innerText() : ''
  };
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Super admin puts this facility back to set-up (a new client)
  await as('Northstar Cloud');
  await p.getByRole('tab', { name: /Clients/ }).click();
  await p.locator('tbody tr', { hasText: 'This demo' }).getByRole('button', { name: 'Manage' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Setup', exact: true }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(300);
  assert(/not live yet/.test(await blocked('Maya Chen')), 'staff cannot sign in before the facility is live');

  // First login: administrator chooses services
  await as('Elena Rossi');
  assert(await p.locator('.onboarding-steps li.current', { hasText: 'Choose services' }).count() === 1, 'administrator lands on set-up');
  assert(await p.locator('.sidebar-nav a').count() === 0, 'no other pages during set-up');
  await p.locator('.package-card', { hasText: 'General hospital' }).click();
  assert(/incl\. VAT 15%/.test(await p.locator('.bill-vat').innerText()), 'price shown VAT inclusive');
  if (shots) await p.screenshot({ path: 'onboard-1.png' });
  await p.getByRole('button', { name: 'Submit for approval' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Submit' }).click(); await p.waitForTimeout(400);
  assert(await p.getByText('Waiting for approval').count() === 1, 'application submitted');

  // Super admin approves and invoices
  await as('Northstar Cloud');
  await p.getByRole('tab', { name: /Approvals/ }).click();
  assert(await p.getByText('Pending approval').count() >= 1, 'application listed for approval');
  await p.getByRole('button', { name: 'Approve and send invoice' }).click(); await p.waitForTimeout(300);

  // Administrator pays
  await as('Elena Rossi');
  assert(await p.getByText('Pay to go live').count() === 1, 'administrator asked to pay');
  if (shots) await p.screenshot({ path: 'onboard-pay.png' });
  await p.getByLabel(/Transaction reference/).fill('TB99887766');
  await p.locator('.pay-form').getByRole('button', { name: /^Pay / }).click(); await p.waitForTimeout(300);
  assert(await p.getByText(/waiting for Northstar Cloud to confirm/).count() === 1, 'payment sent for confirmation');
  assert(/not live yet/.test(await blocked('Maya Chen')), 'still not live until payment is confirmed');

  // Super admin confirms payment
  await as('Northstar Cloud');
  await p.getByRole('tab', { name: /Approvals/ }).click();
  await p.getByRole('button', { name: 'Confirm payment' }).click(); await p.waitForTimeout(300);
  assert(await blocked('Maya Chen') === '' , 'staff can sign in once live');

  // Administrator prices services and creates a new one
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Services & prices/ }).click();
  const consult = p.getByLabel('Price of General consultation');
  await consult.fill('25'); await consult.blur(); await p.waitForTimeout(300);
  assert(await p.locator('tr', { hasText: 'General consultation' }).getByText(/VAT \$3\.26/).count() === 1, 'administrator sets a VAT-inclusive price');
  await p.getByLabel('Service name *').fill('Sleep apnoea clinic');
  await p.getByLabel('Price incl. VAT *').fill('45');
  await p.getByRole('button', { name: 'Send for approval' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('.invoice-card', { hasText: 'Sleep apnoea clinic' }).getByText('Waiting for Northstar Cloud').count() === 1, 'new service waits for the super admin');
  if (shots) await p.screenshot({ path: 'services.png', fullPage: true });

  // Super admin approves with a fee
  await as('Northstar Cloud');
  await p.getByRole('tab', { name: /Approvals/ }).click();
  const req = p.locator('.invoice-card', { hasText: 'Sleep apnoea clinic' });
  await req.getByLabel('Set-up fee incl. VAT').fill('80');
  await req.getByLabel('Monthly fee incl. VAT').fill('20');
  await req.getByRole('button', { name: 'Approve and invoice' }).click(); await p.waitForTimeout(300);

  // Administrator pays the service invoice
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Plan & modules/ }).click();
  const inv = p.locator('.invoice-card', { hasText: 'Sleep apnoea clinic' });
  assert(await inv.getByText('$100').count() >= 1, 'service invoice issued (set-up + first month)');
  await inv.getByLabel(/Transaction reference/).fill('CBE-55443322');
  await inv.getByRole('button', { name: /^Pay / }).click(); await p.waitForTimeout(300);
  await as('Northstar Cloud');
  await p.getByRole('tab', { name: /Approvals/ }).click();
  await p.getByRole('button', { name: 'Confirm payment' }).click(); await p.waitForTimeout(300);

  // Launched and featured
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Services & prices/ }).click();
  assert(await p.locator('tr', { hasText: 'Sleep apnoea clinic' }).getByText('Featured').count() === 1, 'new service live and featured');
  await p.getByRole('tab', { name: /Plan & modules/ }).click();
  await p.locator('.bill-panel .bill-details summary').click();
  assert(await p.locator('.bill-line', { hasText: 'Sleep apnoea clinic' }).count() === 1, 'its monthly fee joins the plan');
  await as('Grace Mwangi');
  assert(await p.locator('.featured-strip').getByText(/Sleep apnoea clinic/).count() === 1, 'reception sees the new service featured');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
