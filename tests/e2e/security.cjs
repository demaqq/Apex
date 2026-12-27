const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = process.argv[2] || (process.env.BASE_URL || 'http://localhost:3000');
const hash = base.includes('4173') ? '#' : '';
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await ctx.clock.install();
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const go = async (path) => { await p.goto(`${base}/${hash ? 'index.html#' : ''}${path.replace(/^\//, hash ? '/' : '')}`, { waitUntil: 'networkidle' }); if (hash) await p.reload({ waitUntil: 'networkidle' }) };
  const signIn = async (name, key = 'NORTHSTAR') => {
    await go('/login');
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    await p.locator('.key-field input').fill(key);
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  await go('/login'); await p.evaluate(() => localStorage.clear());

  // Lockout after repeated failures
  for (let i = 1; i <= 4; i++) { await signIn('Maya Chen', 'WRONG'); }
  assert(/1 try left/.test(await p.getByRole('alert').innerText()), 'warns before locking');
  await signIn('Maya Chen', 'WRONG');
  assert(/locked for 1 min/.test(await p.getByRole('alert').innerText()), 'account locks after 5 failures');
  await signIn('Maya Chen');
  assert(/locked/.test(await p.getByRole('alert').innerText()) && p.url().includes('login'), 'even the right key is refused while locked');
  await p.clock.fastForward('01:05');
  await signIn('Maya Chen');
  assert(!p.url().includes('login'), 'signs in once the lock expires');

  // Encryption at rest
  await p.waitForTimeout(600);
  const raw = await p.evaluate(() => localStorage.getItem('northstar-careos-data-v5') || '');
  assert(raw.startsWith('enc:v1:') && !raw.includes('Evelyn Parker') && !raw.includes('NS-008421'), 'saved data is encrypted (no names or MRNs readable)');

  // Step-up before downloading a patient summary
  await go('/patients');
  await p.getByText('Evelyn Parker').first().click(); await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Export episode summary' }).click();
  const confirm = p.getByRole('dialog', { name: 'Confirm it’s you' });
  assert(await confirm.count() === 1, 'download asks for the access key again');
  await confirm.getByLabel('Confirm access key').fill('nope');
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  assert(/Wrong access key/.test(await confirm.innerText()), 'wrong key refused');
  await confirm.getByLabel('Confirm access key').fill('NORTHSTAR');
  const [download] = await Promise.all([p.waitForEvent('download'), confirm.getByRole('button', { name: 'Confirm' }).click()]);
  const text = require('fs').readFileSync(await download.path(), 'utf8');
  assert(/^CONFIDENTIAL — patient information\. Exported by Dr\. Maya Chen/.test(text), 'exported record is watermarked with the user');
  await p.keyboard.press('Escape');

  // Idle lock
  await p.clock.fastForward('30:30');
  await p.waitForTimeout(300);
  const lock = p.getByRole('dialog', { name: 'Screen locked' });
  assert(await lock.count() === 1, 'screen locks after 30 idle minutes');
  await lock.getByLabel('Access key').fill('NORTHSTAR');
  await lock.getByRole('button', { name: 'Unlock' }).click(); await p.waitForTimeout(200);
  assert(await lock.count() === 0, 'unlocks with the access key, without losing the page');

  // Administrator: security centre
  await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); sessionStorage.clear() });
  await signIn('Elena Rossi');
  await go('/admin');
  await p.getByRole('tab', { name: /^Security/ }).click();
  assert(await p.locator('.security-checks li.ok', { hasText: 'Data encrypted on this device' }).count() === 1, 'encryption reported');
  assert(await p.locator('.security-checks li.ok', { hasText: 'Security log intact' }).count() === 1, 'log chain intact');
  for (const label of ['Failed sign-in', 'Account locked', 'Data exported', 'Re-authenticated', 'Screen locked (idle)', 'Failed re-authentication']) assert(await p.locator('tbody tr', { hasText: label }).count() >= 1, `log records: ${label}`);
  await p.getByRole('button', { name: 'Verify integrity' }).click();
  assert(await p.getByText('Log verified').count() === 1, 'integrity verified');
  if (process.argv[3]) await p.screenshot({ path: 'security-center.png', fullPage: true });
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
