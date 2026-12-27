const { launch } = require('./launch.cjs');
const path = require('path');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name, dept) => {
    await p.goto(base + '/login'); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); localStorage.removeItem('northstar-careos-department'); sessionStorage.clear() });
    await p.goto(base + '/login');
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    if (dept) await p.locator('.department-picker select').selectOption({ label: dept });
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  await p.goto(base + '/login'); await p.evaluate(() => localStorage.clear());
  await as('Leah Morgan');
  await p.goto(base + '/imaging'); await p.waitForTimeout(400);
  const row = p.locator('tr', { hasText: 'Portable chest X-ray' });
  const os = require('os'), fs = require('fs')
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAA+gAAAACCAYAAADLlPadAAAAKElEQVR4nO3OMQ0AAAgDMITNf3A1ZPD06N/ZpAAAAMCv+Q4AAAAA6QGnbY0wbb5XOwAAAABJRU5ErkJggg=='
  const files = [1, 2].map((n) => { const file = path.join(os.tmpdir(), `test-img-${n}.png`); fs.writeFileSync(file, Buffer.from(PNG, 'base64')); return file })
  await row.locator('input[type=file]').setInputFiles(files);
  await p.waitForTimeout(1200);
  assert(await row.locator('.image-thumb').count() === 2, 'two thumbnails on the worklist');
  await row.locator('.image-thumb').first().click(); await p.waitForTimeout(500);
  const big = await p.locator('.viewer-stage img').evaluate((img) => img.naturalWidth);
  assert(big >= 1000, `viewer loads full-size image from storage (${big}px)`);
  await p.getByRole('button', { name: 'Invert' }).click();
  await p.getByRole('button', { name: 'Zoom in' }).click();
  await p.screenshot({ path: 'viewer2.png' });
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  // Physician sees the images in the record
  await as('Maya Chen');
  await p.goto(base + '/patients'); await p.locator('select:has(option:text-is("General ward"))').first().selectOption({ index: 0 });
  await p.getByText('Evelyn Parker').first().click(); await p.waitForTimeout(500);
  assert(await p.locator('.chat-row .image-thumb').count() >= 1, 'images appear in the conversation thread');
  await p.getByRole('tab', { name: 'Charts' }).click();
  await p.locator('.chart-switch').getByRole('tab', { name: 'Investigations' }).click(); await p.waitForTimeout(200);
  assert(await p.locator('.history-list .image-thumb').count() === 2, 'images in investigation history');
  await p.getByRole('tab', { name: /^Orders/ }).click(); await p.waitForTimeout(700);
  console.log('cards', await p.locator('.clinical-list-card').count(), 'thumbs', await p.locator('.clinical-list-card .image-thumb').count(), await p.locator('[role=tab][aria-selected=true]').allInnerTexts());
  assert(await p.locator('.clinical-list-card .image-thumb').count() === 2, 'images on the order card');
  assert(await p.locator('.clinical-list-card').getByRole('button', { name: 'Attach images' }).count() === 0, 'physician cannot attach to in-house imaging');
  await p.locator('.clinical-list-card .image-thumb').first().click(); await p.waitForTimeout(400);
  assert(await p.locator('.viewer-stage').count() === 1, 'viewer opens from the record');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  assert(await p.locator('.viewer-stage').count() === 0 && await p.locator('.patient-drawer').count() === 1, 'Escape closes only the viewer');
  await p.locator('.patient-drawer').screenshot({ path: 'record-images.png' });
  console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1) });
