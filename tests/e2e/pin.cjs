const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.clock.install();
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shots = process.argv[2];
  const signIn = async (name) => {
    await p.goto(base + '/login', { waitUntil: 'networkidle' });
    await p.getByRole('radio', { name: new RegExp(name) }).click();
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  const lockNow = async () => { await p.clock.fastForward('30:30'); await p.waitForTimeout(300) };
  const lock = () => p.getByRole('dialog', { name: 'Screen locked' });
  await p.goto(base + '/login'); await p.evaluate(() => { localStorage.clear(); sessionStorage.clear() });

  // Set a PIN from the reminder
  await signIn('Maya Chen');
  assert(await p.locator('.unlock-banner').count() === 1, 'reminder to set quick unlock');
  await p.locator('.unlock-banner').getByRole('button', { name: 'Set up' }).click();
  const setup = p.getByRole('dialog', { name: 'Set up quick unlock' });
  await setup.getByLabel('Quick-unlock secret', { exact: true }).fill('1234');
  await setup.getByLabel('Confirm quick-unlock secret').fill('1234');
  await setup.getByRole('button', { name: 'Save' }).click();
  assert(/sequences like 1234/.test(await setup.innerText()), 'weak PIN refused');
  await setup.getByLabel('Quick-unlock secret', { exact: true }).fill('4826');
  await setup.getByLabel('Confirm quick-unlock secret').fill('4826');
  if (shots) await setup.screenshot({ path: 'pin-setup.png' });
  await setup.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(800);
  assert(await setup.count() === 0 && await p.locator('.unlock-banner').count() === 0, 'PIN saved; reminder gone');
  // Saved data is AES-GCM encrypted (enc:v1:<base64>). Random base64 can contain the digits "4826" by
  // chance, so a plain substring check fails now and then. Without encryption, no saved value may be the PIN.
  const raw = await p.evaluate(() => localStorage.getItem('northstar-careos-data-v5') || '');
  const holdsPin = (value) => typeof value === 'string' ? value.trim() === '4826' : value && typeof value === 'object' ? Object.values(value).some(holdsPin) : false;
  assert(raw.startsWith('enc:v1:') || (raw && !holdsPin(JSON.parse(raw))), 'PIN never stored in readable form');

  // Not before 30 minutes
  await p.clock.fastForward('29:00'); await p.waitForTimeout(300);
  assert(await lock().count() === 0, 'still open after 29 idle minutes');
  await p.mouse.move(400, 400); await p.waitForTimeout(100);
  // Unlock with the PIN
  await lockNow();
  assert(await lock().getByLabel('Unlock secret').count() === 1, 'lock screen asks for the PIN');
  await lock().getByLabel('Unlock secret').fill('1111');
  await lock().getByRole('button', { name: /Unlock/ }).click(); await p.waitForTimeout(800);
  assert(/2 tries left/.test(await lock().innerText()), 'wrong PIN: 2 tries left');
  if (shots) await p.screenshot({ path: 'pin-lock.png' });
  await lock().getByLabel('Unlock secret').fill('4826');
  await lock().getByRole('button', { name: /Unlock/ }).click(); await p.waitForTimeout(800);
  assert(await lock().count() === 0, 'correct PIN unlocks');

  // Three wrong tries sign out
  await lockNow();
  for (let i = 0; i < 3; i++) { await lock().getByLabel('Unlock secret').fill('9999'); await lock().getByRole('button', { name: /Unlock/ }).click(); await p.waitForTimeout(800) }
  assert(p.url().includes('/login'), 'signed out after 3 wrong tries');
  assert(/signed out after 3 wrong unlock attempts/.test(await p.locator('.form-notice').innerText()), 'login explains why');
  await signIn('Maya Chen');
  assert(!p.url().includes('/login') && await p.locator('.unlock-banner').count() === 0, 'signs in again; PIN still set');
  await lockNow();
  await lock().getByLabel('Unlock secret').fill('4826'); await lock().getByRole('button', { name: /Unlock/ }).click(); await p.waitForTimeout(800);
  assert(await lock().count() === 0, 'tries reset after signing in again');

  // Sign-up with a passphrase
  await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); sessionStorage.clear() });
  await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.reload({ waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Request access' }).click();
  const req = p.getByRole('dialog', { name: 'Request access' });
  await req.locator('label:has-text("Full name") input').fill('Rahel Tadesse');
  await req.locator('label:has-text("Work email") input').fill('rahel@example.org');
  await req.getByRole('radio', { name: /Passphrase/ }).click();
  await req.getByLabel('Quick-unlock secret', { exact: true }).fill('blue nile');
  await req.getByLabel('Confirm quick-unlock secret').fill('blue nilee');
  await req.getByRole('button', { name: 'Send request' }).click();
  assert(/do not match/.test(await req.innerText()), 'mismatch caught at sign-up');
  await req.getByLabel('Confirm quick-unlock secret').fill('blue nile');
  if (shots) await req.screenshot({ path: 'pin-signup.png' });
  await req.getByRole('button', { name: 'Send request' }).click(); await p.waitForTimeout(800);
  assert(await req.count() === 0, 'request sent with a passphrase');

  // Administrator
  await signIn('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Users & access/ }).click();
  await p.locator('article', { hasText: 'Rahel Tadesse' }).getByRole('button', { name: 'Approve' }).click(); await p.waitForTimeout(300);
  assert(await p.locator('tr', { hasText: 'Rahel Tadesse' }).getByText('Passphrase').count() === 1, 'admin sees the sign-up passphrase is set');
  const maya = p.locator('tr', { hasText: 'Dr. Maya Chen' });
  assert(await maya.getByText('PIN', { exact: true }).count() === 1, 'admin sees Maya has a PIN');
  await maya.getByRole('button', { name: /Reset quick unlock/ }).click(); await p.waitForTimeout(300);
  assert(await maya.getByText('Not set').count() === 1, 'admin can reset it');
  await p.getByRole('tab', { name: /^Security/ }).click();
  assert(await p.locator('.security-checks li', { hasText: 'Personal quick unlock' }).count() === 1, 'security centre reports quick unlock');
  for (const label of ['Quick-unlock set', 'Signed out: wrong unlock', 'Quick-unlock reset by administrator']) assert(await p.locator('tbody tr', { hasText: label }).count() >= 1, `log: ${label}`);
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
