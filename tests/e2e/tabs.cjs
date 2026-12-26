// Two tabs open on one device: a slow second tab must never undo what was just done in the first.
const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
const KEY = 'northstar-careos-data-v5';
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const errs = []; const watch = (page) => { page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text())) };
  const as = async (page, name) => {
    await page.goto(base + '/login', { waitUntil: 'networkidle' });
    await page.getByRole('radio', { name: new RegExp(name) }).click();
    await page.getByRole('button', { name: /^Sign in as/ }).click(); await page.waitForTimeout(600);
  };
  const one = await ctx.newPage(); watch(one);
  await one.goto(base + '/login', { waitUntil: 'networkidle' }); await one.evaluate(() => { localStorage.clear(); sessionStorage.clear() });
  await as(one, 'Priya Desai');
  // Moves inside the app: a reload would hide the fault, which showed in a tab still on its first, never reloaded, record.
  await one.evaluate(() => { history.pushState({}, '', '/billing'); dispatchEvent(new PopStateEvent('popstate', { state: {} })) });
  await one.getByPlaceholder('Search invoice, patient or insurer…').waitFor();

  // The second tab saves 700 ms late, as on a busy computer, and counts what it saves.
  const two = await ctx.newPage(); watch(two);
  await two.addInitScript((key) => {
    window.__saves = 0; const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) { if (name !== key) return save.call(this, name, value); window.__saves += 1; setTimeout(() => save.call(this, name, value), 700) };
  }, KEY);
  await two.goto(base + '/billing', { waitUntil: 'networkidle' }); await two.waitForTimeout(1500);
  await two.evaluate(() => { window.__saves = 0 });

  const pay = async (page, id) => {
    await page.getByPlaceholder('Search invoice, patient or insurer…').fill(id);
    await page.locator('tr', { hasText: id }).getByRole('button', { name: 'Open' }).click();
    await page.locator('.modal').getByRole('button', { name: 'Record insurer settlement' }).click();
    await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  };
  const settled = async (page, id) => {
    await page.getByPlaceholder('Search invoice, patient or insurer…').fill(id);
    await page.locator('tr', { hasText: id }).getByRole('button', { name: 'Open' }).click();
    const found = await page.locator('.modal .payments-list', { hasText: 'Insurer' }).count() === 1;
    await page.keyboard.press('Escape'); await page.waitForTimeout(150); return found;
  };
  const claims = (await one.locator('tbody tr', { hasText: 'Claim submitted' }).allInnerTexts()).map((text) => text.match(/INV-\d+/)[0]).slice(0, 2);
  assert(claims.length === 2, `two claims to settle (${claims.join(', ')})`);
  const older = await one.evaluate((key) => localStorage.getItem(key), KEY);
  for (const id of claims) await pay(one, id);
  await one.waitForTimeout(2500);
  for (const id of claims) assert(await settled(one, id), `${id} keeps its payment in the first tab`);
  for (const id of claims) assert(await settled(two, id), `${id} shows its payment in the second tab`);
  assert(await two.evaluate(() => window.__saves) === 0, 'a tab does not save again what another tab just saved');

  // Two saves in quick succession (a booking, then its SMS record): the second tab must not save the older one again
  const newest = await two.evaluate(async ([key, before]) => {
    const value = localStorage.getItem(key); window.__saves = 0;
    for (let gap = 0; gap < 60; gap += 1) {
      for (const [copy, wait] of [[before, gap], [value, 100]]) { dispatchEvent(new StorageEvent('storage', { key, newValue: copy })); await new Promise((done) => setTimeout(done, wait)) }
    }
    return { saves: window.__saves, same: localStorage.getItem(key) === value };
  }, [KEY, older]);
  assert(newest.saves === 0 && newest.same, `quick double saves are not written back (${newest.saves} written)`);

  // Work done in the second tab still reaches the first
  await two.getByPlaceholder('Search invoice, patient or insurer…').fill('');
  await two.getByLabel('Patient to invoice').selectOption({ index: 1 });
  const before = await two.locator('tbody tr').count();
  await two.getByRole('button', { name: 'Generate from orders' }).click(); await two.waitForTimeout(1500);
  await one.getByPlaceholder('Search invoice, patient or insurer…').fill('');
  assert(await one.locator('tbody tr').count() === before + 1, 'a change in the second tab reaches the first');
  await one.reload({ waitUntil: 'networkidle' });
  assert(await one.locator('tbody tr').count() === before + 1, 'and is kept after a reload');

  await b.close();
  console.log('errors', errs);
  if (errs.length) process.exit(1);
})().catch((e) => { console.error(e.message); process.exit(1) });
