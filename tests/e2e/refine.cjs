const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = process.env.BASE_URL || 'http://localhost:3000';
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('**/api/health', (route) => route.fulfill({ status: 404, body: 'not found' }));
  const errs = [];
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base + '/login'); await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await p.goto(base + '/care', { waitUntil: 'networkidle' });

  // Sign-in lockout survives a refresh
  for (let i = 0; i < 5; i++) {
    await p.getByLabel('Hospital number').fill('NS-008431');
    await p.getByLabel('Last 4 digits of your phone').fill('0000');
    await p.getByRole('button', { name: 'Sign in' }).click();
  }
  assert(/do not match/.test(await p.getByRole('alert').innerText()), 'wrong digits refused');
  await p.reload({ waitUntil: 'networkidle' });
  await p.getByLabel('Hospital number').fill('NS-008431');
  await p.getByLabel('Last 4 digits of your phone').fill('8431');
  await p.getByRole('button', { name: 'Sign in' }).click();
  assert(/Too many attempts/.test(await p.getByRole('alert').innerText()), 'lockout still active after refresh');
  await p.evaluate(() => sessionStorage.clear()); await p.reload({ waitUntil: 'networkidle' });

  // Correct sign-in clears the counter
  await p.getByLabel('Hospital number').fill('NS-008431');
  await p.getByLabel('Last 4 digits of your phone').fill('8431');
  await p.getByRole('button', { name: 'Sign in' }).click();
  assert(await p.getByText('Zoe Campbell').count() >= 1, 'signed in');

  // Sparse questionnaire answers are refused
  await p.getByRole('tab', { name: 'Book a visit' }).click();
  await p.locator('.portal-specialties button', { hasText: 'Psychiatry and counselling' }).click();
  await p.locator('.portal-doctors button').first().click();
  await p.locator('.portal-slots button').first().click();
  await p.getByLabel('Reason for the visit').fill('Feeling low');
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByLabel('Symptoms').fill('Low mood.');
  for (let q = 1; q <= 9; q++) if (q === 9) await p.getByRole('radiogroup', { name: 'PHQ-9 (mood) question 9' }).getByRole('radio', { name: 'Several days' }).click();
  for (let q = 1; q <= 7; q++) await p.getByRole('radiogroup', { name: `GAD-7 (anxiety) question ${q}` }).getByRole('radio', { name: 'Several days' }).click();
  await p.getByRole('button', { name: 'Continue' }).click();
  assert(/answer every question/.test(await p.locator('.form-error').innerText()), 'only item 9 answered is refused (no sparse-array bypass)');

  // Name never appears in the address bar when entering the video room
  await p.getByRole('tab', { name: 'My visits' }).click();
  await p.getByRole('button', { name: 'Wait in the video room' }).first().click();
  await p.waitForURL(/\/join\//);
  assert(!/name=/.test(p.url()) && !/Zoe|Campbell/.test(decodeURIComponent(p.url())), 'no patient name in the address bar');
  assert(await p.getByLabel('Your name').inputValue() === 'Zoe Campbell', 'join page still pre-fills the name');
  await p.goBack({ waitUntil: 'networkidle' });

  // Queue copy never shows "number 0"
  assert(await p.getByText(/number 0 in the queue/).count() === 0, 'no "number 0" in queue copy');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1); });
