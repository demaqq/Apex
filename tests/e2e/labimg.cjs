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
  // Old saved data with the sample partners and old catalogue ids
  // Written from an empty page: with the app open in this tab, its own first save could land on top of this data.
  await p.route('**/blank.html', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await p.goto(base + '/blank.html');
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('northstar-careos-data-v5', JSON.stringify({ providers: [{ id: 'arsho', name: 'Arsho Advanced Medical Laboratories', services: ['Laboratory'], notes: '', phone: '', address: '', active: true }, { id: 'mine', name: 'Hayat Diagnostic', services: ['Imaging'], notes: '', phone: '', address: '', active: true }], investigations: [{ id: 'L01', name: 'Full blood count', kind: 'Laboratory', inHouse: true, price: 12, active: true }, { id: 'L-custom', name: 'Ferritin custom', kind: 'Laboratory', inHouse: true, price: 9, active: true }] })) });

  // Sign-in shows separate laboratory and imaging accounts
  await p.goto(base + '/login', { waitUntil: 'networkidle' });
  const tiles = await p.getByRole('radio').allInnerTexts();
  assert(tiles.some((t) => /Priya Nair[\s\S]*Laboratory Head/.test(t)), 'laboratory has its own sign-in');
  assert(tiles.some((t) => /Leah Morgan[\s\S]*Head of Imaging/.test(t)), 'imaging has its own sign-in');

  // Laboratory head
  await as('Priya Nair');
  assert(p.url().endsWith('/lab'), 'laboratory lands on the laboratory page');
  assert(await p.locator('.sidebar a', { hasText: /^Imaging$/ }).count() === 0, 'no imaging page for the laboratory');
  assert(await p.locator('.chip-filter button', { hasText: 'Haematology' }).count() === 1, 'lab sections listed');
  await p.locator('.chip-filter button', { hasText: 'Clinical chemistry' }).click();
  assert(await p.locator('tbody tr', { hasText: 'High-sensitivity troponin' }).count() >= 1, 'section filter shows chemistry tests');
  await p.getByRole('tab', { name: 'Test catalogue' }).click();
  assert(await p.getByText('You can edit').count() === 1, 'laboratory head can edit the catalogue');
  assert(await p.locator('.catalogue-group', { hasText: 'Microbiology' }).count() === 1, 'catalogue grouped by section');
  await p.locator('tbody tr', { hasText: 'Ferritin custom' }).first().waitFor({ timeout: 5000 }).catch(() => {})
  assert(await p.locator('tbody tr', { hasText: 'Ferritin custom' }).count() === 1, 'hospital-added test kept after upgrade');
  assert(await p.locator('tbody tr', { hasText: 'Full blood count' }).count() === 1, 'old seed item replaced, not duplicated');
  await p.getByLabel('Name *').fill('Serum ferritin');
  await p.locator('.catalogue-add select').selectOption('Clinical chemistry');
  await p.getByPlaceholder('e.g. Serum').fill('Serum');
  await p.getByPlaceholder('e.g. 30–400 ng/mL').fill('30–400 ng/mL');
  await p.getByRole('button', { name: 'Add test' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('tbody tr', { hasText: 'Serum ferritin' }).count() === 1, 'laboratory head adds a test');
  if (process.argv[2]) await p.screenshot({ path: 'lab-catalogue.png' });

  // Imaging head
  await as('Leah Morgan');
  assert(p.url().endsWith('/imaging'), 'imaging lands on the imaging page');
  assert(await p.locator('.sidebar a', { hasText: /^Laboratory$/ }).count() === 0, 'no laboratory page for imaging');
  for (const m of ['X-ray', 'Ultrasound', 'CT', 'MRI', 'PET-CT', 'Mammography', 'Fluoroscopy', 'DEXA', 'Nuclear medicine']) assert(await p.locator('.chip-filter button', { hasText: new RegExp(`^${m}`) }).count() >= 1, `modality ${m}`);
  await p.getByRole('tab', { name: 'Study catalogue' }).click();
  assert(await p.getByText('You can edit').count() === 1, 'head of imaging can edit the study catalogue');
  assert(await p.locator('tbody tr', { hasText: 'PET-CT (FDG) whole body' }).count() === 1, 'PET-CT in the catalogue');
  if (process.argv[2]) await p.screenshot({ path: 'img-catalogue.png' });

  // Physician requests a study that is not done here -> printed request
  await as('Maya Chen');
  await p.goto(base + '/imaging', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: 'Study catalogue' }).click();
  assert(await p.getByText('Read only').count() === 1, 'physician sees the catalogue read-only');
  await p.getByRole('tab', { name: /Worklist/ }).click();
  await p.getByRole('button', { name: 'Request imaging' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('select').first().selectOption({ index: 1 });
  const studySel = dlg.locator('label:has-text("Study") select');
  const label = await studySel.locator('option', { hasText: 'PET-CT (FDG) whole body' }).getAttribute('value');
  await studySel.selectOption(label);
  assert(await dlg.getByText(/Not available here/).count() >= 1, 'not-in-house study says it goes out');
  assert(await dlg.getByText(/Preparation: Fast 6 hours/).count() === 1, 'preparation shown');
  await dlg.locator('label:has-text("Where it is done") select').selectOption({ label: 'Outside · printed request the patient takes' });
  await dlg.getByRole('button', { name: 'Place order and print request' }).click(); await p.waitForTimeout(500);
  const form = p.getByRole('dialog', { name: 'Printed request' });
  assert(await form.count() === 1, 'request form opens');
  const html = await form.locator('iframe.request-preview').getAttribute('srcdoc');
  assert(/IMAGING REQUEST/.test(html) && /PET-CT \(FDG\) whole body/.test(html) && /Result \/ report/.test(html), 'form has request, test and result box');
  if (process.argv[2]) await form.screenshot({ path: 'request-form.png' });
  await form.getByRole('button', { name: 'Close', exact: true }).click(); await p.waitForTimeout(300);
  await p.getByRole('tab', { name: /Sent out/ }).click();
  const row = p.locator('tbody tr', { hasText: 'PET-CT (FDG) whole body' });
  assert(await row.count() === 1, 'listed under Sent out');
  assert(await row.getByText(/Printed request/).count() === 1, 'marked as printed request');
  await row.getByRole('button', { name: 'Enter outside result' }).click();
  await p.getByRole('dialog').locator('textarea').fill('FDG-avid left breast mass, no distant disease. Reported at outside centre.');
  await p.getByRole('dialog').getByRole('button', { name: 'Save result' }).click(); await p.waitForTimeout(300);
  await p.getByRole('tab', { name: /Sent out/ }).click();
  await p.locator('.table-toolbar select').selectOption('completed');
  assert(await p.locator('tbody tr', { hasText: 'PET-CT (FDG) whole body' }).getByRole('button', { name: 'Result' }).count() === 1, 'outside result entered');

  // Imaging safety checks
  await p.getByRole('tab', { name: /Worklist/ }).click();
  assert(await p.locator('.dx-checks').count() >= 1, 'safety checks shown on studies');

  // Administrator: partners, no sample centres
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Network & connections/ }).click();
  assert(await p.getByText(/Arsho|Wudassie|ICMC|International Clinical/).count() === 0, 'sample partners removed');
  assert(await p.getByText('Hayat Diagnostic').count() === 1, 'partner the admin added is kept');
  assert(await p.getByText('Care network directory').count() === 1, 'network directory shown');
  await p.getByRole('tab', { name: /Investigations/ }).click();
  assert(await p.getByText('You can edit').count() === 1, 'administrator edits the catalogue');
  await p.getByRole('tab', { name: 'Imaging studies' }).click();
  assert(await p.locator('.catalogue-group', { hasText: 'Nuclear medicine' }).count() === 1, 'admin sees the imaging catalogue');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
