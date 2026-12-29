const { launch } = require('./launch.cjs');
const base = (process.env.BASE_URL || 'http://localhost:3000');
const shots = process.env.SHOTS;
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 950 } }); const p = await ctx.newPage(); p.setDefaultTimeout(10000);
  const errs = []; p.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 200))); p.on('pageerror', (e) => errs.push('PE ' + e.message.slice(0, 200)));
  const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m); };
  const shot = async (name) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png`, fullPage: true, animations: 'disabled' }) };
  const as = async (name) => {
    await p.goto(base + '/login'); await p.evaluate(() => { ['session', 'department', 'grade', 'level'].forEach((k) => localStorage.removeItem('northstar-careos-' + k)); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: new RegExp(name) }).click(); await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.locator('.sidebar').first().waitFor();
  };
  const price = async () => Number((await p.locator('.bill-total strong').innerText()).replace(/[^\d.]/g, ''));
  const flip = (name) => p.getByRole('checkbox', { name, exact: true }).locator('xpath=ancestor::label').click();
  const on = (name) => p.getByRole('checkbox', { name, exact: true }).isChecked();
  const console_ = async (tab) => { await as('Northstar Cloud'); await p.getByRole('tab', { name: tab }).click() };

  await p.goto(base + '/login', { waitUntil: 'networkidle' });
  await p.getByRole('link', { name: 'Build your plan and see the price' }).click(); await p.locator('.bill-total').waitFor();
  assert(p.url().endsWith('/plans'), 'a new client reaches the plans page without signing in');

  // Size → departments and services
  const small = await price();
  await p.locator('.package-card', { hasText: 'Medium clinic' }).click(); const medium = await price();
  await p.locator('.package-card', { hasText: 'Large hospital' }).click(); const large = await price();
  assert(small < medium && medium < large, `price grows with size (${small} < ${medium} < ${large})`);
  await p.locator('.package-card', { hasText: 'Small clinic' }).click();
  assert(await price() === small && await p.locator('.package-card[aria-pressed=true]').count() === 1, 'choosing small again restores its price');
  await shot('plans-small');

  // Departments: three are included, the fourth is charged, and it goes back down
  await flip('Dermatology department');
  assert(await price() === small, 'a third department is included in the price');
  await flip('Ear, Nose & Throat department');
  assert(await price() === small + 15, 'the fourth department adds its price');
  await flip('Ear, Nose & Throat department');
  assert(await price() === small, 'switching it off takes the price off');
  // Departments and services that belong together
  assert(!(await on('Emergency & triage')) && !(await on('Emergency Medicine department')), 'a small clinic has no emergency');
  await flip('Emergency Medicine department');
  assert(await on('Emergency & triage'), 'switching on Emergency switches on triage');
  await flip('Emergency & triage');
  assert(!(await on('Emergency Medicine department')), 'switching off triage switches off Emergency');
  assert(await p.getByLabel(/^Beds/).count() === 0, 'beds are not asked without wards');
  await flip('Intensive Care Unit (ICU) department');
  assert(await on('Inpatient wards') && await p.getByLabel(/^Beds/).count() === 1, 'ICU brings wards, and beds are asked');
  const noBeds = await price(); await p.getByLabel(/^Beds/).fill('10');
  assert(await price() === noBeds + 20, 'beds add to the price');
  await flip('Inpatient wards');
  assert(await price() === small, 'switching wards off removes ICU and beds from the price');

  // Apply
  await p.getByRole('button', { name: 'Send application' }).click();
  assert(await p.locator('.field-error').count() === 4, 'missing details are pointed out');
  await p.getByLabel(/^Facility name/).fill('Blue Nile Family Clinic'); await p.getByLabel('City').fill('Bahir Dar');
  await p.getByLabel(/^Your name/).fill('Sara Alemu'); await p.getByLabel(/^Phone/).fill('+251 911 223 344'); await p.getByLabel(/^Email/).fill('sara@example.com');
  await p.getByRole('button', { name: 'Send application' }).click();
  const reference = await p.locator('.plans-progress .mono').first().innerText();
  assert(/^NC-[A-Z0-9]{8}$/.test(reference), 'the applicant gets a reference');
  assert(!p.url().includes(reference), 'the reference is not put in the address');
  await shot('plans-status');

  // Super admin sends it back, applicant changes it
  await console_(/Approvals/);
  const card = p.locator('.application-card', { hasText: 'Blue Nile Family Clinic' });
  assert(/3 departments/.test(await card.innerText()) && (await card.innerText()).includes('+251 911 223 344'), 'super admin sees departments, services and contact');
  await shot('platform-approvals');
  await card.getByLabel(/^Note to/).fill('Do you also need imaging?'); await card.getByRole('button', { name: 'Return for changes' }).click(); await card.waitFor({ state: 'detached' });
  const follow = async (code) => { await p.goto(base + '/plans', { waitUntil: 'networkidle' }); await p.getByRole('button', { name: 'Follow my application' }).click(); await p.getByLabel('Your reference').fill(code); await p.getByRole('button', { name: 'Show' }).click() };
  await follow('NC-WRONG123');
  assert(await p.getByText('No application with this reference').count() === 1, 'a wrong reference shows nothing');
  await follow(reference.toLowerCase());
  assert(await p.getByText('Do you also need imaging?').count() === 1, 'the applicant reads the note');
  await p.getByRole('button', { name: 'Change my plan' }).click();
  assert(await p.getByLabel(/^Facility name/).inputValue() === 'Blue Nile Family Clinic' && await on('Dermatology department'), 'everything is kept for the change');
  await flip('Imaging & radiology'); const agreed = await price();
  await p.getByRole('button', { name: 'Send again' }).click();
  assert(await p.locator('.plans-progress .mono').first().innerText() === reference, 'the reference stays the same');

  // Approve → invoice for exactly the price shown → pay → live
  await console_(/Approvals/);
  await card.getByRole('button', { name: 'Approve and send invoice' }).click(); await card.waitFor({ state: 'detached' });
  await follow(reference);
  const due = Number((await p.locator('.pay-amount strong').innerText()).replace(/[^\d.]/g, ''));
  assert(due === agreed, `the invoice is the price the client saw (${due})`);
  await p.locator('.bill-details summary').click();
  assert(await p.locator('.bill-line', { hasText: 'Imaging & radiology' }).count() === 1 && await p.locator('.bill-line', { hasText: 'Operating theatres' }).count() === 0, 'the invoice lists only what is switched on');
  await shot('plans-pay');
  await p.getByLabel(/Transaction reference/).fill('TB55512345'); await p.locator('.pay-form').getByRole('button', { name: /^Pay / }).click();
  assert(await p.getByText(/waiting for Northstar Cloud to confirm/).count() === 1, 'payment sent for confirmation');
  await console_(/Approvals/);
  await p.locator('.invoice-card', { hasText: 'Blue Nile Family Clinic' }).getByRole('button', { name: 'Confirm payment' }).click();

  // Monthly billing follows the switches; never twice for a month
  const issue = p.getByRole('button', { name: /^Issue \d+ invoice/ });
  assert(/Issue 4 invoices/.test(await issue.innerText()), 'the four active clients without an invoice are waiting; the new client already paid this month');
  await issue.click(); await p.getByRole('button', { name: 'All invoiced' }).waitFor();
  assert(await p.getByRole('button', { name: 'All invoiced' }).isDisabled(), 'a month cannot be billed twice');
  assert(await p.locator('tr', { hasText: 'Fasil Regional Hospital' }).count() === 0 && await p.locator('tr', { hasText: 'Hawassa Lakeside' }).count() === 0, 'suspended and trial clients are not billed');
  const adama = p.locator('tr', { hasText: 'Adama Family Clinic' }); await adama.getByRole('button', { name: 'Mark as paid' }).click();
  await adama.getByText('Paid', { exact: true }).waitFor(); assert(true, 'a payment can be recorded for a client');
  await p.getByRole('tab', { name: /Clients/ }).click();
  const row = p.locator('tbody tr', { hasText: 'Blue Nile Family Clinic' });
  assert(await row.getByText('Active', { exact: true }).count() === 1, 'the new client is live');
  await row.getByRole('button', { name: 'Manage' }).click();
  const before = await p.locator('.client-bill').innerText(); await flip('Ear, Nose & Throat department');
  assert(await p.locator('.client-bill').innerText() !== before, 'super admin can switch a client’s department; the bill follows');
  await p.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // The facility's own administrator
  await as('Elena Rossi'); await p.goto(base + '/admin', { waitUntil: 'networkidle' }); await p.getByRole('tab', { name: /Plan & modules/ }).click();
  assert(await p.locator('.invoice-card').filter({ hasText: 'Platform subscription' }).count() === 2 && await p.getByText('Blue Nile').count() === 0, 'the administrator sees its own monthly invoice, not other clients’');
  assert(await p.getByRole('checkbox', { name: 'Emergency Medicine department' }).isDisabled(), 'a department with patients cannot be switched off');
  const p0 = await price(); await flip('Psychiatry & Mental Health department'); await p.waitForTimeout(200);
  assert(await price() === p0 - 15, 'switching a department off lowers the monthly price');
  await flip('Psychiatry & Mental Health department'); await p.waitForTimeout(200);
  assert(await price() === p0, 'and on again raises it');
  await shot('admin-plan');

  // Phone
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(base + '/plans', { waitUntil: 'networkidle' });
  assert(await p.locator('.plans-total').isVisible() && !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'on a phone the price stays in view and nothing runs off the side');
  if (shots) await p.screenshot({ path: `${shots}/plans-phone.png`, animations: 'disabled' });
  await b.close(); console.log('errors', errs); if (errs.length) process.exit(1);
})().catch((e) => { console.error(e.message); process.exit(1) });
