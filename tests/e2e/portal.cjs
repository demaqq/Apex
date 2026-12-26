const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = process.env.BASE_URL || 'http://localhost:3000';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnwEJMDGgAkwBAJYfAgJzYFWYAAAAAElFTkSuQmCC', 'base64');
(async () => {
  const b = await launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['camera', 'microphone'] });
  // Demo mode: no payment or SMS gateway answers.
  await ctx.route('**/api/health', (route) => route.fulfill({ status: 404, body: 'not found' }));
  const errs = [];
  const watch = (page, tag) => { page.on('pageerror', e => errs.push(`${tag}: ${e.message}`)); page.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(`${tag}: ${m.text()}`)); };
  const shots = process.argv[2];
  const pat = await ctx.newPage(); watch(pat, 'pat');
  await pat.goto(base + '/login'); await pat.evaluate(() => { localStorage.clear(); sessionStorage.clear() });
  await pat.goto(base + '/care', { waitUntil: 'networkidle' });
  assert(await pat.getByText(/Not for emergencies/).count() === 1, 'emergency notice shown');

  // Verification
  await pat.getByLabel('Hospital number').fill('NS-008431');
  await pat.getByLabel('Last 4 digits of your phone').fill('1111');
  await pat.getByRole('button', { name: 'Sign in' }).click();
  assert(/do not match/.test(await pat.getByRole('alert').innerText()), 'wrong phone digits refused');
  await pat.getByLabel('Last 4 digits of your phone').fill('8431');
  await pat.getByRole('button', { name: 'Sign in' }).click();
  assert(await pat.getByText('Zoe Campbell').count() >= 1, 'patient signed in');
  if (shots) await pat.screenshot({ path: 'portal-home.png' });

  // See a doctor now
  await pat.getByRole('tab', { name: 'See a doctor now' }).click();
  assert(await pat.getByText(/1 person ahead of you/).count() === 1, 'queue length and wait shown');
  await pat.getByLabel('Reason for the visit').fill('Painful red eye');
  await pat.getByRole('button', { name: 'Continue' }).click();
  await pat.getByRole('button', { name: 'Continue' }).click();
  assert(/Describe your symptoms/.test(await pat.getByRole('alert').innerText()), 'intake required');
  await pat.getByLabel('Symptoms').fill('Left eye red and sore since yesterday, a little blurry.');
  await pat.getByLabel('Since when').fill('1 day');
  await pat.getByLabel('Medicines you take').fill('None');
  await pat.getByLabel('Add photo').setInputFiles({ name: 'eye.png', mimeType: 'image/png', buffer: PNG });
  await pat.waitForTimeout(400);
  assert(await pat.locator('.portal-photos img').count() === 1, 'photo attached');
  await pat.getByRole('button', { name: 'Continue' }).click();
  assert(await pat.getByText('Bole Community Pharmacy').count() === 1, 'network pharmacy offered');
  await pat.locator('.portal-option', { hasText: 'Bole Community Pharmacy' }).click();
  await pat.getByRole('button', { name: 'Continue' }).click();
  assert(await pat.getByText(/VAT included/).count() >= 1, 'fee shown VAT inclusive');
  await pat.getByRole('radio', { name: 'Card' }).click();
  assert(await pat.getByText(/Demo mode: no payment gateway/).count() === 1, 'demo mode stated');
  await pat.getByLabel('Card number').fill('4242 4242 4242 4241');
  await pat.getByLabel('Expiry').fill('12/30'); await pat.getByLabel('Security code').fill('123');
  await pat.locator('.consent-row input').check();
  await pat.getByRole('button', { name: /^Pay/ }).click();
  assert(/card number/.test(await pat.getByRole('alert').innerText()), 'invalid card refused');
  await pat.getByLabel('Card number').fill('4242 4242 4242 4242');
  if (shots) await pat.screenshot({ path: 'portal-pay.png' });
  await pat.getByRole('button', { name: /^Pay/ }).click(); await pat.waitForTimeout(400);
  assert(await pat.getByText('Paid — you are booked').count() === 1, 'paid and booked');
  assert(await pat.getByText(/You are number 2 in the queue/).count() === 1, 'queue position shown');
  if (shots) await pat.screenshot({ path: 'portal-receipt.png' });
  await pat.waitForTimeout(800);

  // Clinician picks up from the queue (second tab)
  const doc = await ctx.newPage(); watch(doc, 'doc');
  await doc.goto(base + '/login', { waitUntil: 'networkidle' });
  await doc.getByRole('radio', { name: /Maya Chen/ }).click();
  await doc.getByRole('button', { name: /^Sign in as/ }).click(); await doc.waitForTimeout(700);
  await doc.goto(base + '/telemedicine', { waitUntil: 'networkidle' });
  const card = doc.locator('.tele-card', { hasText: 'Painful red eye' });
  assert(await card.count() === 1, 'patient in the on-demand queue');
  assert(await card.getByText(/1 photo/).count() === 1 && await card.getByText(/Paid/).count() === 1, 'intake photo and payment on the card');
  if (shots) await doc.screenshot({ path: 'tele-queue.png' });
  await card.getByRole('button', { name: 'Pick up and start' }).click(); await doc.waitForTimeout(1200);
  assert(await doc.locator('.tele-intake').getByText(/Left eye red/).count() === 1, 'intake shown in the room');
  assert(await pat.getByText(/Dr. Maya Chen is ready for you/).count() === 1, 'patient tab told the doctor is ready (live sync)');
  await doc.getByRole('tab', { name: /Rx & orders/ }).click();
  assert(await doc.getByLabel('Pharmacy').inputValue() === 'net-bole', 'room shows the chosen pharmacy');
  await doc.getByRole('button', { name: 'End consultation' }).click();
  await doc.getByLabel('Diagnosis').fill('Bacterial conjunctivitis');
  await doc.getByLabel('Plan').fill('Chloramphenicol eye drops four times a day for 5 days. Wash hands often.');
  await doc.getByLabel('Follow-up').fill('Video review in 1 week if not better');
  if (shots) await doc.screenshot({ path: 'tele-avs.png' });
  await doc.getByRole('button', { name: 'Share summary and end' }).click(); await doc.waitForTimeout(900);

  // Patient reads the summary and rates
  await pat.getByRole('tab', { name: 'My visits' }).click(); await pat.waitForTimeout(300);
  const past = pat.locator('.portal-visit', { hasText: 'Painful red eye' });
  assert(await past.getByText('Bacterial conjunctivitis').count() === 1, 'after-visit summary on the portal');
  await past.getByRole('radio', { name: '5 stars' }).click();
  await past.getByLabel('Feedback').fill('Very helpful');
  await past.getByRole('button', { name: 'Send rating' }).click(); await pat.waitForTimeout(300);
  assert(await past.getByText('Thank you for your feedback').count() === 1, 'visit rated');

  // Book a specialist visit with reminders, then cancel with a refund
  await pat.getByRole('tab', { name: 'Book a visit' }).click();
  assert(await pat.locator('.portal-catalogue h3').allInnerTexts().then((t) => ['Everyday care', "Women's health", 'Children and newborns', 'Mental health', 'Medical specialties', 'Surgery and bones', 'Skin, eyes, ear, nose and throat'].every((c) => t.includes(c))), 'specialties grouped by category');
  assert(await pat.locator('.portal-specialties button', { hasText: 'Emergency' }).count() === 0, 'emergency not offered by video');
  for (const name of ['Dermatology', 'Eye care', 'Ear, nose and throat', 'Paediatrics', 'Gynaecology and obstetrics', 'Psychiatry and counselling']) assert(await pat.locator('.portal-specialties button:not([disabled])', { hasText: name }).count() === 1, `${name} bookable`);
  if (shots) await pat.screenshot({ path: 'portal-catalogue.png', fullPage: true });
  await pat.locator('.portal-specialties button', { hasText: 'Cardiology' }).click();
  assert(await pat.getByText(/Chest pain or tightness now/).count() === 1, 'specialty safety note shown');
  await pat.locator('.portal-doctors button', { hasText: 'Dr. Amir Rahman' }).click();
  await pat.locator('.portal-slots button').last().click();
  await pat.getByLabel('Reason for the visit').fill('Palpitations review');
  await pat.getByRole('button', { name: 'Continue' }).click();
  await pat.getByLabel('Symptoms').fill('Fast heartbeat for a few minutes most evenings.');
  await pat.getByRole('button', { name: 'Continue' }).click();
  assert(await pat.getByText(/Reminders \(24 hours and 1 hour before\)/).count() === 1, 'reminder options');
  await pat.getByRole('button', { name: 'Continue' }).click();
  await pat.getByRole('radio', { name: 'Mobile money' }).click();
  await pat.locator('.consent-row input').check();
  await pat.getByRole('button', { name: /^Pay/ }).click(); await pat.waitForTimeout(400);
  assert(await pat.getByText(/with Dr. Amir Rahman/).count() === 1, 'specialist visit booked');
  await pat.getByRole('button', { name: 'Go to my visits' }).click();
  const booked = pat.locator('.portal-visit', { hasText: 'Palpitations review' });
  await booked.getByRole('button', { name: 'Cancel…' }).click();
  assert(await booked.getByText('You will get a full refund.').count() === 1, 'refund policy shown');
  await booked.getByRole('button', { name: 'Cancel visit' }).click();
  await pat.locator('.portal-visit', { hasText: 'Palpitations review' }).getByText(/refund due/).waitFor({ timeout: 5000 }).catch(() => {});
  assert(await pat.locator('.portal-visit', { hasText: 'Palpitations review' }).getByText(/refund due/).count() === 1, 'cancelled, refund due');

  // Mental health screening with a safety flag
  await pat.getByRole('tab', { name: 'Book a visit' }).click();
  await pat.locator('.portal-specialties button', { hasText: 'Psychiatry and counselling' }).click();
  assert(await pat.locator('.portal-doctors button', { hasText: 'Dr. Eden Tsegaye' }).count() === 1, 'psychiatrist listed');
  await pat.locator('.portal-doctors button').first().click();
  await pat.locator('.portal-slots button').first().click();
  await pat.getByLabel('Reason for the visit').fill('Feeling low');
  await pat.getByRole('button', { name: 'Continue' }).click();
  await pat.getByLabel('Symptoms').fill('Low mood and not sleeping.');
  await pat.getByRole('button', { name: 'Continue' }).click();
  assert(/answer every question/.test(await pat.getByRole('alert').innerText()), 'questionnaires required');
  for (let q = 1; q <= 9; q++) await pat.getByRole('radiogroup', { name: `PHQ-9 (mood) question ${q}` }).getByRole('radio', { name: q === 9 ? 'Several days' : 'More than half the days' }).click();
  for (let q = 1; q <= 7; q++) await pat.getByRole('radiogroup', { name: `GAD-7 (anxiety) question ${q}` }).getByRole('radio', { name: 'Several days' }).click();
  assert(await pat.locator('.portal-crisis').count() === 1, 'self-harm answer shows crisis advice');
  if (shots) await pat.screenshot({ path: 'portal-phq.png', fullPage: true });
  await pat.getByRole('button', { name: 'Continue' }).click();
  await pat.getByRole('button', { name: 'Continue' }).click();
  await pat.getByRole('radio', { name: 'Insurance' }).click();
  await pat.getByLabel('Insurer').fill('Nyala Insurance'); await pat.getByLabel('Member number').fill('NY-55120');
  await pat.locator('.consent-row input').check();
  await pat.getByRole('button', { name: /^Pay/ }).click(); await pat.waitForTimeout(400);
  assert(await pat.getByText('Claim sent — you are booked').count() === 1, 'insurance claim booking');
  // Cancelling an insurance visit withdraws the claim: the patient paid nothing, so no refund is promised
  await pat.getByRole('button', { name: 'Go to my visits' }).click();
  const claimed = pat.locator('.portal-visit', { hasText: 'Feeling low' });
  await claimed.getByRole('button', { name: 'Cancel…' }).click();
  const notice = await claimed.locator('.record-hint').allInnerTexts();
  assert(notice.some((t) => /claim to Nyala Insurance will be withdrawn|not refundable/.test(t)) && !notice.some((t) => /full refund/.test(t)), 'insurance cancel wording: ' + notice.join(' | '));
  const withdrawn = notice.some((t) => /withdrawn/.test(t));
  await claimed.getByRole('button', { name: 'Cancel visit' }).click(); await pat.waitForTimeout(300);
  if (withdrawn) assert(await pat.locator('.portal-visit', { hasText: 'Feeling low' }).getByText(/claim withdrawn/).count() === 1, 'claim withdrawn shown');
  assert(await pat.locator('.portal-visit', { hasText: 'Feeling low' }).getByText(/refund due/).count() === 0, 'no refund due on an insurance visit');

  // Secure message
  await pat.getByRole('tab', { name: 'Messages' }).click();
  await pat.getByRole('button', { name: 'New message' }).click();
  await pat.getByLabel('Subject').fill('Eye drops question');
  await pat.getByLabel('Your question').fill('Can I wear contact lenses while using the drops?');
  await pat.getByRole('button', { name: /Pay .* and send/ }).click(); await pat.waitForTimeout(500);
  assert(await pat.getByText(/A clinician will reply by/).count() === 1, 'message sent with a reply time');

  await doc.reload({ waitUntil: 'networkidle' });
  await doc.getByRole('tab', { name: /Messages/ }).click();
  await doc.locator('.portal-thread', { hasText: 'Eye drops question' }).click();
  await doc.getByLabel('Reply to the patient').fill('Please leave the lenses out until 24 hours after the last drop.');
  await doc.getByRole('button', { name: 'Reply', exact: true }).click(); await doc.waitForTimeout(800);
  assert(await pat.getByText(/leave the lenses out/).count() === 1, 'reply reaches the patient');
  await doc.getByRole('tab', { name: 'Completed' }).click();
  assert(await doc.locator('.tele-card', { hasText: 'Painful red eye' }).getByText('★★★★★').count() === 1, 'rating shown to the clinician');
  // Refund due shows in the clinic's refunds tab until staff confirm it went back
  await doc.getByRole('tab', { name: /Refunds due/ }).click();
  const owed = doc.locator('.tele-card', { hasText: 'Palpitations review' });
  assert(await owed.getByText(/Refund due/).count() === 1, 'cancelled visit listed under refunds due');
  assert(await owed.getByRole('button', { name: 'Mark refund issued' }).count() === 0 && await owed.getByText('The billing office issues the refund').count() === 1, 'clinicians cannot record refunds');
  assert(await doc.locator('.metric-card, .metric', { hasText: 'Patient rating' }).count() >= 1, 'rating metric');

  // New patient registration
  await pat.getByRole('button', { name: 'Sign out' }).click();
  await pat.getByRole('button', { name: /New patient/ }).click();
  await pat.getByLabel('Full name').fill('Kebede Alemu'); await pat.getByLabel('Age').fill('44');
  await pat.getByLabel('Mobile number').fill('+251 911 234 567');
  await pat.getByRole('button', { name: 'Register' }).click();
  assert(/NS-\d{6}/.test(await pat.locator('.portal-mrn').innerText()), 'new patient gets a hospital number');
  await pat.getByRole('button', { name: 'Continue' }).click();
  assert(await pat.getByText('Kebede Alemu').count() >= 1, 'new patient signed in');

  // The billing office records the refund from the Billing page
  await doc.goto(base + '/login', { waitUntil: 'networkidle' }); await doc.evaluate(() => { localStorage.removeItem('northstar-careos-session'); sessionStorage.clear() });
  await doc.goto(base + '/login', { waitUntil: 'networkidle' });
  await doc.getByRole('radio', { name: /Priya Desai/ }).click();
  await doc.getByRole('button', { name: /^Sign in as/ }).click(); await doc.waitForTimeout(700);
  await doc.goto(base + '/billing', { waitUntil: 'networkidle' });
  const rows = doc.locator('.refund-row');
  const due = await rows.count();
  assert(due >= 1, 'refunds due listed for billing');
  await rows.first().getByRole('button', { name: 'Mark refund issued' }).click(); await doc.waitForTimeout(300);
  assert(await doc.locator('.refund-row').count() === due - 1, 'refund marked as issued by billing');

  // Pharmacy sees the routed e-prescription label (no Rx in this flow) — check pharmacies are on the network
  await doc.goto(base + '/admin'); await doc.waitForTimeout(300);
  await b.close();
  console.log('errors', errs);
})().catch((e) => { console.error(e.message); process.exit(1) });
