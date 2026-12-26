const { launch } = require('./launch.cjs');
const fs = require('fs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept, level) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login');
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s\u00a0↳]+/, '') === dept) }) }
    if (level) await p.getByLabel('Level', { exact: true }).selectOption(level);
    await p.getByRole('button', { name: /^Sign in as/ }).click();
    await p.waitForTimeout(600);
  };
  const lab = async () => { await p.goto(base + '/lab'); await p.locator('tbody tr').first().waitFor() };
  const dlg = p.getByRole('dialog');
  const enter = (label, value) => dlg.locator('.lab-line').filter({ has: p.locator('b', { hasText: new RegExp(`^${label}$`) }) }).locator('input').fill(value);
  const flag = (label) => dlg.locator('.lab-line').filter({ has: p.locator('b', { hasText: new RegExp(`^${label}$`) }) }).locator('.lab-flag').innerText();
  const row = (id) => p.locator('tbody tr', { hasText: id });

  // An intern enters a combined request in one go: no separate steps first
  await as('Priya Nair', null, 'Laboratory intern');
  await lab();
  const profile = p.locator('tbody tr', { hasText: 'Pre-eclampsia profile' });
  assert(await profile.locator('.stepper-row i').count() === 4, 'four steps instead of five');
  await profile.getByRole('button', { name: 'Enter result' }).click();
  assert(JSON.stringify(await dlg.locator('legend').allInnerTexts()) === JSON.stringify(['Full blood count', 'U&E and creatinine', 'Liver function tests', 'Uric acid']), 'form has a section for each test on the request');
  await dlg.getByRole('button', { name: 'Save for verification' }).click();
  assert(await dlg.getByRole('alert').innerText() === 'Enter at least one result, or write the result in the comment.', 'an empty form is refused');
  await enter('Haemoglobin', 'low'); await dlg.getByRole('button', { name: 'Save for verification' }).click();
  assert(/Haemoglobin must be a number/.test(await dlg.getByRole('alert').innerText()), 'words are refused in a number line');
  await enter('Haemoglobin', '10.4'); await enter('Platelets', '88'); await enter('Potassium', '6.8'); await enter('ALT', '22');
  assert(await flag('Haemoglobin') === 'Low' && await flag('Potassium') === 'Critical high' && await flag('ALT') === '', 'values are flagged against the range while typing');
  await dlg.getByLabel('Told to (name and time)').fill('Nurse Okafor 10:15');
  assert(await dlg.getByRole('button', { name: 'Save & verify' }).count() === 0, 'an intern cannot verify');
  await dlg.getByRole('button', { name: 'Save for verification' }).click(); await p.waitForTimeout(400);
  assert(await profile.locator('i.current').innerText() === 'Awaiting verification', 'one save goes straight to awaiting verification');
  assert(await profile.getByRole('button', { name: 'Edit result' }).count() === 1 && await profile.getByRole('button', { name: /verify/i }).count() === 0, 'intern can correct it but not verify it');

  // Provisional report
  await profile.getByRole('button', { name: 'Result', exact: true }).click();
  let html = await dlg.locator('iframe').getAttribute('srcdoc');
  assert(/PROVISIONAL REPORT/.test(html) && /Not yet verified/.test(html), 'unverified report is marked provisional');
  await dlg.getByRole('button', { name: /^Close/ }).first().click();

  // The laboratory head checks and verifies
  await as('Priya Nair'); await lab();
  await p.locator('.table-toolbar select').selectOption('verify');
  await profile.getByRole('button', { name: 'Check & verify' }).click();
  assert(await dlg.locator('.lab-line').filter({ hasText: 'Platelets' }).locator('input').inputValue() === '88', 'the values are there to check');
  await dlg.getByRole('button', { name: 'Save & verify' }).click(); await p.waitForTimeout(400);
  await p.locator('.table-toolbar select').selectOption('completed');
  await profile.getByRole('button', { name: 'Result', exact: true }).click();
  html = await dlg.locator('iframe').getAttribute('srcdoc');
  assert(/LABORATORY REPORT/.test(html) && !/Not yet verified/.test(html) && /Nurse Okafor 10:15/.test(html) && /HH · critical/.test(html) && /SP-\d+/.test(html), 'verified report has flags, sample number and the critical call');
  const [csv] = await Promise.all([p.waitForEvent('download'), dlg.getByRole('button', { name: 'Export CSV' }).click()]);
  const text = fs.readFileSync(await csv.path(), 'utf8');
  assert(/lab-report-.*\.csv/.test(csv.suggestedFilename()) && /"Potassium","6.8","mmol\/L","3.5–5.1","critical high"/.test(text), 'exported to CSV');
  const [page] = await Promise.all([p.waitForEvent('download'), dlg.getByRole('button', { name: 'Download' }).click()]);
  assert(/\.html$/.test(page.suggestedFilename()), 'report downloads');
  await p.evaluate(() => { window.__printed = 0; const add = Node.prototype.appendChild; Node.prototype.appendChild = function (n) { const r = add.call(this, n); if (n.tagName === 'IFRAME' && n.contentWindow) n.contentWindow.print = () => { window.__printed++ }; return r } });
  await dlg.getByRole('button', { name: 'Print', exact: true }).click(); await p.waitForTimeout(800);
  assert(await p.evaluate(() => window.__printed) === 1, 'report goes to the printer');
  if (process.argv[2]) { const r = await ctx.newPage(); await r.setViewportSize({ width: 800, height: 1100 }); await r.setContent(html); await r.screenshot({ path: process.argv[2] + '/report.png', fullPage: true }); await r.close() }
  await dlg.getByRole('button', { name: /^Close/ }).first().click();

  // Whole job in one form for a qualified person
  await p.locator('.table-toolbar select').selectOption('all');
  await row('OR-8110').getByRole('button', { name: 'Enter result' }).click();
  await enter('pH', '7.31'); await enter('pCO₂', '52');
  await dlg.getByRole('button', { name: 'Save & verify' }).click(); await p.waitForTimeout(400);
  assert(await row('OR-8110').locator('i.current').innerText() === 'Verified', 'requested to verified in one save');

  // The ordering doctor reads the table and prints the report, but cannot change it. Checked at phone width.
  await as('Maya Chen', 'Emergency Medicine');
  await p.goto(base + '/patients'); await p.locator('tbody tr', { hasText: 'Daniel Kim' }).getByText('Daniel Kim').first().click();
  const drawer = p.locator('.patient-drawer');
  await drawer.waitFor(); await p.setViewportSize({ width: 390, height: 844 });
  await drawer.getByRole('tab', { name: /orders/i }).first().click();
  const card = drawer.locator('article', { hasText: 'OR-8110' });
  assert(/7\.31[\s\S]*Low/.test(await card.locator('.lab-table').innerText()), 'doctor sees values, flags and ranges in the record');
  assert(await card.getByRole('button', { name: /result|verif/i }).count() === 0, 'doctor cannot change the result');
  if (process.argv[2]) { await card.scrollIntoViewIfNeeded(); await p.screenshot({ path: process.argv[2] + '/drawer.png' }) }
  await card.getByRole('button', { name: 'Report' }).click();
  assert(await dlg.locator('iframe').count() >= 1, 'doctor opens the printable report');

  // Phone: the form fits, and Enter moves down it
  await as('Priya Nair'); await lab();
  await row('OR-8112').getByRole('button', { name: 'Enter result' }).click();
  await enter('Haemoglobin', '13.1'); await p.keyboard.press('Enter'); await p.keyboard.type('4.4');
  assert(await dlg.locator('.lab-line').filter({ hasText: 'Red cells' }).locator('input').inputValue() === '4.4', 'Enter moves to the next line');
  if (process.argv[2]) { await p.screenshot({ path: process.argv[2] + '/form.png' }) }
  assert(await p.evaluate(() => { const m = document.querySelector('.modal-body'); return m.scrollWidth <= m.clientWidth }), 'form fits a phone without sideways scrolling');

  // Inside the hosted demo, printing is blocked: the report is handed to the viewer to save instead
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.addInitScript(() => { window.__saved = []; window.claude = { use: async (name) => name === 'downloads' ? { save: async (file) => { window.__saved.push([file.filename, file.data.length]); return { status: 'saved' } } } : null } });
  await lab(); await p.locator('.table-toolbar select').selectOption('completed');
  await row('OR-8110').getByRole('button', { name: 'Result', exact: true }).click();
  await dlg.getByRole('button', { name: 'Print', exact: true }).click(); await dlg.getByRole('button', { name: 'Export CSV' }).click(); await p.waitForTimeout(300);
  const handed = await p.evaluate(() => window.__saved);
  assert(handed.length === 2 && /\.html$/.test(handed[0][0]) && /\.csv$/.test(handed[1][0]) && handed.every((f) => f[1] > 100), 'hosted demo saves the report and the CSV through the viewer');

  console.log('errors', JSON.stringify(errs));
  assert(errs.length === 0, 'no console errors');
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
