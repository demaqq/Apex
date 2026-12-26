const { launch } = require('./launch.cjs');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(10000);
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shot = async (name) => { if (process.argv[2]) await p.screenshot({ path: `${process.argv[2]}/${name}.png` }) };
  const as = async (name, dept, level) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login');
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) { const o = await p.locator('.department-picker select option').allInnerTexts(); await p.locator('.department-picker select').selectOption({ index: o.findIndex((t) => t.replace(/^[\s\u00a0↳]+/, '') === dept) }) }
    if (level) await p.getByLabel('Level', { exact: true }).selectOption(level);
    await p.getByRole('button', { name: /^Sign in as/ }).click();
    await p.waitForTimeout(600);
  };
  const open = async () => { await p.goto(base + '/imaging'); await p.locator('tbody tr').first().waitFor() };
  const dlg = p.getByRole('dialog');
  const row = (id) => p.locator('tbody tr', { hasText: id });
  const current = (id) => row(id).locator('i.current').innerText();
  const close = () => dlg.getByRole('button', { name: /^Close/ }).first().click();

  // Radiographer: attaching the images is the whole step
  await as('Dawit Tesfaye'); await open();
  assert(await row('OR-8106').locator('.stepper-row i').count() === 4 && await row('OR-8106').getByRole('button', { name: 'Mark images taken' }).count() === 1, 'one step for the radiographer');
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAA+gAAAACCAYAAADLlPadAAAAKElEQVR4nO3OMQ0AAAgDMITNf3A1ZPD06N/ZpAAAAMCv+Q4AAAAA6QGnbY0wbb5XOwAAAABJRU5ErkJggg==';
  const file = path.join(os.tmpdir(), 'imgform.png'); fs.writeFileSync(file, Buffer.from(PNG, 'base64'));
  await row('OR-8102').locator('input[type=file]').setInputFiles([file]); await p.waitForTimeout(1200);
  assert(await current('OR-8102') === 'Images taken', 'attaching images marks them as taken');
  assert(await row('OR-8102').getByRole('button', { name: /report|verify/i }).count() === 0, 'radiographer cannot report');

  // A resident writes the report on the form for this study
  await as('Leah Morgan', null, 'Radiology resident'); await open();
  await row('OR-8102').getByRole('button', { name: 'Report' }).click();
  assert(JSON.stringify(await dlg.locator('legend').allInnerTexts()) === JSON.stringify(['Examination', 'Chest X-ray']), 'form is made for the study');
  await dlg.getByLabel('Lungs', { exact: true }).fill('Patchy opacity in the right lower zone.');
  await dlg.getByRole('button', { name: 'Pleura: normal' }).click();
  assert(await dlg.getByLabel('Pleura', { exact: true }).inputValue() === 'No pleural effusion or pneumothorax.', 'one structure set to normal');
  await dlg.getByRole('button', { name: 'The rest is normal' }).click();
  assert(/right lower zone/.test(await dlg.getByLabel('Lungs', { exact: true }).inputValue()) && /Heart size/.test(await dlg.getByLabel('Heart and mediastinum').inputValue()), 'the rest is filled without touching what was written');
  await dlg.getByRole('button', { name: 'Save for verification' }).click();
  assert(await dlg.getByRole('alert').innerText() === 'Write the impression before saving.', 'an impression is required');
  await dlg.getByLabel(/^Impression/).fill('Right lower lobe pneumonia.');
  await dlg.getByLabel(/^Urgent finding/).check();
  await dlg.getByRole('button', { name: 'Save for verification' }).click();
  assert(/who was told/.test(await dlg.getByRole('alert').innerText()), 'an urgent finding needs a name');
  await dlg.getByLabel('Told to (name and time)').fill('Dr. Chen 14:20');
  assert(await dlg.getByRole('button', { name: 'Save & verify' }).count() === 0, 'a resident cannot verify');
  await dlg.getByRole('button', { name: 'Save for verification' }).click(); await p.waitForTimeout(400);
  assert(await current('OR-8102') === 'Awaiting verification', 'waits for the radiologist');
  await row('OR-8102').getByRole('button', { name: 'Result', exact: true }).click();
  assert(/PROVISIONAL REPORT/.test(await dlg.locator('iframe').getAttribute('srcdoc')), 'printed as provisional until verified');
  await close();

  // The radiologist verifies; print, download, export
  await as('Leah Morgan'); await open();
  await p.locator('.table-toolbar select').selectOption('verify');
  await row('OR-8102').getByRole('button', { name: 'Check & verify' }).click();
  await dlg.getByRole('button', { name: 'Save & verify' }).click(); await p.waitForTimeout(400);
  await p.locator('.table-toolbar select').selectOption('all');
  assert(await current('OR-8102') === 'Reported', 'radiologist verifies');
  await row('OR-8102').getByRole('button', { name: 'Result', exact: true }).click(); await p.waitForTimeout(500);
  const html = await dlg.locator('iframe').getAttribute('srcdoc');
  assert(/IMAGING REPORT/.test(html) && !/Not yet verified/.test(html) && /Dr\. Chen 14:20/.test(html) && /Right lower lobe pneumonia/.test(html) && /Dawit Tesfaye/.test(html), 'final report has impression, urgent call and who took the images');
  assert(/<img src="data:image/.test(html), 'report includes the images');
  if (process.argv[2]) { const r = await ctx.newPage(); await r.setViewportSize({ width: 800, height: 1000 }); await r.setContent(html); await r.screenshot({ path: process.argv[2] + '/img-report.png', fullPage: true }); await r.close() }
  await dlg.getByLabel(/^Print images/).uncheck();
  assert(!/<img /.test(await dlg.locator('iframe').getAttribute('srcdoc')), 'images can be left out');
  const [csv] = await Promise.all([p.waitForEvent('download'), dlg.getByRole('button', { name: 'Export CSV' }).click()]);
  assert(/right lower zone/.test(fs.readFileSync(await csv.path(), 'utf8')), 'exported to CSV');
  await Promise.all([p.waitForEvent('download'), dlg.getByRole('button', { name: 'Download' }).click()]);
  await p.evaluate(() => { window.__printed = 0; const add = Node.prototype.appendChild; Node.prototype.appendChild = function (n) { const r = add.call(this, n); if (n.tagName === 'IFRAME' && n.contentWindow) n.contentWindow.print = () => { window.__printed++ }; return r } });
  await dlg.getByRole('button', { name: 'Print', exact: true }).click(); await p.waitForTimeout(800);
  assert(await p.evaluate(() => window.__printed) === 1, 'report goes to the printer');
  await close();

  // Whole job in one save, with a measurement flagged; checked at phone width
  await p.setViewportSize({ width: 390, height: 844 });
  await row('OR-8107').getByRole('button', { name: 'Report' }).click();
  await dlg.getByLabel(/^Ejection fraction/).fill('38'); await dlg.getByLabel(/^TAPSE/).fill('19');
  assert(await dlg.locator('.lab-line', { hasText: 'Ejection fraction' }).locator('.lab-flag').innerText() === 'Low' && await dlg.locator('.lab-line', { hasText: 'TAPSE' }).locator('.lab-flag').innerText() === '', 'measurements are flagged');
  assert(await p.evaluate(() => { const m = document.querySelector('.modal-body'); return m.scrollWidth <= m.clientWidth }), 'form fits a phone without sideways scrolling');
  await shot('echo');
  await dlg.getByLabel(/^Impression/).fill('Moderately reduced left ventricular function.');
  await dlg.getByRole('button', { name: 'Save & verify' }).click(); await p.waitForTimeout(400);
  assert(await current('OR-8107') === 'Reported', 'requested to reported in one save');

  // Ordering doctor
  await p.setViewportSize({ width: 1440, height: 900 });
  const patient = (await row('OR-8102').locator('td').nth(1).innerText()).split('\n').find((t) => /^[A-Z][a-z]+ /.test(t)).trim();
  await as('Maya Chen', 'Emergency Medicine');
  await p.goto(base + '/patients'); await p.locator('select:has(option:text-is("General ward"))').first().selectOption({ index: 0 });
  await p.locator('tbody tr', { hasText: patient }).getByText(patient).first().click();
  const drawer = p.locator('.patient-drawer'); await drawer.waitFor();
  await drawer.getByRole('tab', { name: /^Orders/ }).click();
  const card = drawer.locator('article', { hasText: 'OR-8102' });
  await card.locator('summary').click();
  assert(/Right lower lobe pneumonia/.test(await card.innerText()) && /right lower zone/.test(await card.innerText()), 'doctor reads impression and findings');
  assert(await card.getByRole('button', { name: /write|verif|mark/i }).count() === 0, 'doctor cannot change the report');
  await card.scrollIntoViewIfNeeded(); await shot('img-drawer');
  await card.getByRole('button', { name: 'Report' }).click();
  assert(await dlg.locator('iframe').count() >= 1, 'doctor opens the printable report');

  console.log('errors', JSON.stringify(errs));
  assert(errs.length === 0, 'no console errors');
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
