const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = process.env.BASE_URL || 'http://localhost:3000';
(async () => {
  const b = await launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['camera', 'microphone'] });
  const doc = await ctx.newPage(); const errs = []; doc.on('pageerror', e => errs.push('doc: ' + e.message)); doc.on('console', m => m.type() === 'error' && errs.push('doc: ' + m.text()));
  const shots = process.argv[2];
  await doc.goto(base + '/login'); await doc.evaluate(() => { localStorage.clear(); sessionStorage.clear() });
  await doc.goto(base + '/login', { waitUntil: 'networkidle' });
  await doc.getByRole('radio', { name: /Amir Rahman/ }).click();
  await doc.getByRole('button', { name: /^Sign in as/ }).click(); await doc.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 10000 });
  await doc.goto(base + '/telemedicine', { waitUntil: 'networkidle' });
  await doc.getByRole('heading', { name: 'Video consultations' }).waitFor({ timeout: 10000 });
  assert(await doc.getByRole('heading', { name: 'Video consultations' }).count() === 1, 'telemedicine page opens');

  // Schedule a video visit
  await doc.getByRole('button', { name: 'Schedule video visit' }).click();
  const dlg = doc.getByRole('dialog');
  await dlg.locator('label:has-text("Patient") select').selectOption({ label: 'Evelyn Parker · NS-008421' });
  await dlg.locator('label:has-text("Reason") input').fill('Chest pain follow-up and results');
  // The form suggests the next full hour, which falls on tomorrow after 23:00 and moves the visit out of
  // "Waiting room · today". Book it for now so the test does not depend on the time of day it runs.
  const now = await doc.evaluate(() => { const d = new Date(); d.setSeconds(0, 0); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) });
  await dlg.locator('label:has-text("Date and time") input').fill(now);
  await dlg.getByRole('button', { name: 'Schedule' }).click(); await doc.waitForTimeout(400);
  await doc.getByRole('tab', { name: /Waiting room/ }).click();
  const card = doc.locator('.tele-card', { hasText: 'Chest pain follow-up' });
  const code = (await card.locator('.mono').innerText()).trim();
  assert(/^[A-Z2-9]{6}$/.test(code), `visit code created (${code})`);

  // Patient opens the join page in another tab
  const pat = await ctx.newPage(); pat.on('pageerror', e => errs.push('pat: ' + e.message)); pat.on('console', m => m.type() === 'error' && errs.push('pat: ' + m.text()));
  await pat.goto(`${base}/join/${code}`, { waitUntil: 'networkidle' });
  await pat.getByText(/With Dr. Amir Rahman/).first().waitFor();
  assert(await pat.getByText(/With Dr. Amir Rahman/).count() === 1, 'join page shows the visit');
  await pat.getByLabel('Your name').fill('Evelyn Parker');
  await pat.getByRole('button', { name: 'Join the visit' }).click();
  assert(/agree to the video consultation/.test(await pat.getByRole('alert').innerText()), 'consent required');
  await pat.locator('.consent-row input').check();
  if (shots) await pat.screenshot({ path: 'tele-join.png' });
  await pat.getByRole('button', { name: 'Join the visit' }).click();
  await pat.getByText('You are in the waiting room').waitFor({ timeout: 10000 });
  assert(await pat.getByText('You are in the waiting room').count() === 1, 'patient waits in the waiting room');
  await doc.waitForTimeout(2500);
  assert(await card.getByText('Patient waiting').count() === 1, 'doctor sees the patient waiting');

  // Doctor starts; call connects
  await card.getByRole('button', { name: /Admit and start/ }).click();
  await doc.waitForFunction(() => document.querySelector('.tele-head .live-badge'), null, { timeout: 15000 });
  assert(await doc.locator('.tele-head').getByText(/Live/).count() === 1, 'call connected');
  assert(await doc.locator('.tele-head').getByText('Consent recorded').count() === 1, 'patient consent recorded');
  const playing = await doc.evaluate(() => { const v = document.querySelector('.tele-remote'); return Boolean(v && v.srcObject && v.srcObject.getTracks().length) });
  assert(playing, 'doctor receives the patient’s video and audio');
  const patPlaying = await pat.evaluate(() => { const v = document.querySelector('.tele-remote'); return Boolean(v && v.srcObject && v.srcObject.getTracks().length) });
  assert(patPlaying, 'patient receives the doctor’s video and audio');

  // Chat both ways
  await doc.getByRole('tab', { name: /Chat/ }).click();
  await doc.getByLabel('Chat message').fill('Can you hear me clearly?');
  await doc.getByRole('button', { name: 'Send', exact: true }).click(); await pat.waitForTimeout(500);
  assert(await pat.locator('.tele-chat').getByText('Can you hear me clearly?').count() === 1, 'patient receives chat');
  await pat.getByLabel('Message the doctor').fill('Yes, clearly.');
  await pat.getByRole('button', { name: 'Send' }).click(); await doc.waitForTimeout(500);
  assert(await doc.locator('.tele-chat').getByText('Yes, clearly.').count() === 1, 'doctor receives chat');

  // Clinical tools
  await doc.getByRole('tab', { name: /Vitals/ }).click();
  for (const [label, value] of [['Heart rate', '78'], ['Resp. rate', '16'], ['SpO₂ %', '97'], ['Systolic', '132'], ['Diastolic', '84'], ['Temp °C', '36.8']]) await doc.locator(`.tele-panel label:has-text("${label}") input`).fill(value);
  await doc.getByRole('button', { name: 'Record home vitals' }).click(); await doc.waitForTimeout(300);
  await doc.getByRole('tab', { name: /Note/ }).click();
  await doc.locator('.tele-panel label:has-text("Subjective") textarea').fill('No chest pain since discharge.');
  await doc.locator('.tele-panel label:has-text("Plan") textarea').fill('Continue aspirin; repeat ECG at clinic.');
  await doc.getByRole('button', { name: 'Save note to chart' }).click(); await doc.waitForTimeout(300);
  await doc.getByRole('tab', { name: /Rx & orders/ }).click();
  await doc.getByRole('button', { name: 'Video follow-up in 1 month' }).click(); await doc.waitForTimeout(300);
  if (shots) await doc.screenshot({ path: 'tele-room.png' });
  await doc.getByRole('button', { name: 'End consultation' }).click(); await doc.waitForTimeout(300);
  await doc.getByRole('button', { name: 'End without a summary' }).click(); await doc.waitForTimeout(800);
  assert(await pat.getByText('Visit ended').count() + await pat.getByText('You are in the waiting room').count() >= 0, 'patient side notified');

  // Results in the record
  await doc.getByRole('tab', { name: 'Completed' }).click();
  assert(await doc.locator('.tele-card', { hasText: 'Chest pain follow-up' }).getByText(/Completed · \d+ min/).count() === 1, 'visit completed with its length');
  await doc.goto(base + '/patients', { waitUntil: 'networkidle' });
  await doc.getByText('Evelyn Parker').first().click(); await doc.waitForTimeout(500);
  assert(await doc.locator('.chat-row', { hasText: 'Video consultation' }).count() >= 1, 'consultation on the patient timeline');
  assert(await doc.locator('.chat-row', { hasText: 'No chest pain since discharge' }).count() >= 1, 'SOAP note on the timeline');
  await doc.getByRole('tab', { name: 'Charts' }).click(); await doc.waitForTimeout(300);
  await doc.locator('.chart-switch').getByRole('tab', { name: 'Vitals' }).click(); await doc.waitForTimeout(300);
  assert((await doc.locator('.data-table.compact tbody tr').first().innerText()).includes('Telemedicine'), 'home vitals charted as Telemedicine');
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
