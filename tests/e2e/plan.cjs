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
  const total = async () => (await p.locator('.bill-total strong').first().innerText()).trim();
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());

  // Administrator chooses modules
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: 'Plan & modules' }).click();
  const before = await total();
  assert(/\$/.test(before), `bill shown (${before})`);
  assert(await p.locator('.module-tile').count() === 17, '17 modules listed');
  await p.locator('.module-tile', { hasText: 'Specimen worklist' }).click(); await p.waitForTimeout(300);
  const after = await total();
  assert(after !== before, `bill changes when Laboratory is switched off (${before} → ${after})`);
  assert(await p.getByRole('checkbox', { name: /^Reception & cashier on/ }).isDisabled(), 'reception locked while OPD needs it');
  await p.locator('.module-tile', { hasText: 'Theatre lists' }).click(); await p.waitForTimeout(300);
  await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(4500); await p.screenshot({ path: 'plan-admin.png', fullPage: false });

  // Effects: lab page gone, lab sign-in blocked, lab tests go out
  await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session') }); await p.goto(base + '/login', { waitUntil: 'networkidle' });
  assert(await p.getByRole('radio', { name: /Priya Nair/ }).getByText('Not in this facility’s plan').count() === 1, 'lab sign-in marked not in plan');
  await p.getByRole('radio', { name: /Priya Nair/ }).click();
  await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(400);
  assert(await p.getByRole('alert').getByText(/has not switched on Laboratory/).count() === 1, 'lab staff cannot sign in');
  await as('Maya Chen');
  assert(await p.locator('.sidebar a', { hasText: /^Laboratory$/ }).count() === 0, 'Laboratory page hidden');
  assert(await p.locator('.sidebar a', { hasText: /^Operating theatres$/ }).count() === 0, 'Theatres page hidden');
  await p.goto(base + '/lab', { waitUntil: 'networkidle' });
  assert(await p.getByText('This module is switched off').count() === 1, 'direct link explains the module is off');
  await p.goto(base + '/imaging', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Request imaging' }).click();
  await p.keyboard.press('Escape');
  await p.locator('.queue-patient, .sidebar a').first().count();
  await p.goto(base + '/dashboard', { waitUntil: 'networkidle' });
  await p.locator('.queue-patient').first().click(); await p.waitForTimeout(500);
  await p.locator('.chat-modes [role=tab]', { hasText: 'Investigation' }).click();
  await p.locator('.chat-picks .pick.external').first().waitFor({ timeout: 8000 }).catch(() => {});
  console.log(await p.locator('.chat-picks .pick.external').count(), await p.locator('.chat-picks .pick:not(.external):not(.priority)').allInnerTexts());
  assert(await p.locator('.chat-picks .pick.external').count() > 5 && await p.locator('.chat-picks .pick:not(.external):not(.priority)').count() === 0, 'with Laboratory off every test goes outside');
  await p.keyboard.press('Escape');

  // Provider sets prices
  await as('Northstar Cloud');
  assert(p.url().endsWith('/platform'), 'provider lands on the platform console');
  assert(await p.locator('.sidebar-nav a').count() === 1, 'provider sees only the console');
  assert(await p.locator('.pulse-panel').count() === 0 && await p.locator('.code-button').count() === 0, 'no hospital pulse or codes for the provider');
  await p.getByRole('tab', { name: 'Pricing' }).click();
  const t0 = await p.locator('.table-footnote', { hasText: 'Monthly revenue from active clients' }).innerText();
  await p.getByLabel('Imaging & radiology monthly price').fill('200');
  await p.getByRole('button', { name: 'Save price list' }).click(); await p.waitForTimeout(300);
  const t1 = await p.locator('.table-footnote', { hasText: 'Monthly revenue from active clients' }).innerText();
  assert(t0 !== t1, `revenue follows the new price (${t0} → ${t1})`);
  await p.screenshot({ path: 'platform.png' });
  await p.goto(base + '/patients'); await p.waitForTimeout(300);
  assert(await p.locator('tbody tr').count() === 0, 'provider has no patient access');

  // Admin sees the provider's price, cannot edit it
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: 'Plan & modules' }).click();
  await p.locator('.bill-panel .bill-details summary').click();
  assert(await p.locator('.bill-line', { hasText: 'Imaging & radiology' }).getByText('$200').count() === 1, 'client bill uses the new price');
  // Package
  await p.getByRole('button', { name: /^Large hospital/ }).click();
  await p.getByRole('button', { name: 'Use this package' }).click(); await p.waitForTimeout(300);
  assert(await p.getByRole('checkbox', { name: /^Laboratory on/ }).count() === 1, 'package switches everything back on');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
