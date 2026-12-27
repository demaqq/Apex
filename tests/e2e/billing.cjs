const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const patient = (id, name, extra) => ({ id, mrn: `NS-9${id.slice(1)}`, name, age: 40, sex: 'Female', pronouns: 'she/her', complaint: 'Review', history: 'Review.', allergies: [], arrival: ago(1500), esi: 4, riskFactors: [], resources: 0, vitals: { hr: 80, rr: 16, spo2: 98, bpSys: 120, bpDia: 80, temp: 36.8, gcs: 15, pain: 0 }, department: 'internal-medicine', location: 'Home', status: 'discharged', encounterType: 'outpatient', assignedTo: 'Unassigned', timeline: [], phone: '+251 911 000 001', ...extra });
const bill = (id, patientId, amount, extra) => ({ id, patientId, issuedAt: ago(60), dueAt: ago(60), tax: 0, discount: 0, insuranceCovered: 0, status: 'Paid', paidAt: ago(60), items: [{ id: id + '-1', description: 'Consultation', code: 'REC', category: 'Consultation', quantity: 1, unitPrice: amount }], ...extra });
const visit = (queueNo, minutes, extra) => ({ id: 'V' + queueNo, type: 'OPD', department: 'internal-medicine', queueNo, checkedInAt: ago(minutes), payer: 'Self-pay', billing: 'Paid', ...extra });
/** Records from earlier days, saved the way an older version of the app would have left them. */
const saved = {
  patients: [
    ...[1, 2, 3, 4, 5].map((n) => patient(`p90${n}`, `Yesterday Patient${n}`, { visit: visit(`INTE-0${n}`, 1500, { invoiceId: 'INV-24801' }) })),
    patient('p910', 'Returning Patient', { phone: '+251 922 000 002' }),
    patient('p911', 'Admitted Patient', { status: 'awaiting-payment', visit: visit('INTE-77', 1, { type: 'Admission', billing: 'Unpaid', invoiceId: 'INV-24802', receipt: 'RC-111111' }) }),
  ],
  invoices: [
    bill('INV-24801', 'p901', 15), bill('INV-24802', 'p911', 200, { status: 'Pending', paidAt: undefined }),
    bill('INV-24803', 'p910', 30, { payments: [{ at: ago(60), by: 'Patient portal', method: 'Card', amount: 30 }] }),
  ],
  appointments: [{ id: 'APT-900', patientId: 'p910', clinician: 'Dr. Amir Rahman', department: 'cardiology', startsAt: ago(-600), durationMinutes: 30, mode: 'Video', status: 'Cancelled', cancelledBy: 'Staff', reason: 'Review', service: 'Specialist', payment: { payer: 'Card', amount: 30, at: ago(60), invoiceId: 'INV-24803', reference: 'PAY-ETB01', provider: 'chapa', currency: 'ETB', refundDueAt: ago(10) } }],
};
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name) => {
    await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.getByRole('radio', { name: new RegExp(name) }).click();
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  const metric = (label) => p.locator('.metrics-grid > *', { hasText: label }).innerText();
  const dlg = p.locator('.modal');
  const receiptOf = async (id) => {
    await p.getByPlaceholder('Search invoice, patient or insurer…').fill(id);
    await p.locator('tr', { hasText: id }).getByRole('button', { name: 'Open' }).click();
    await dlg.getByRole('button', { name: /^Send (receipt|invoice)$/ }).click(); await p.waitForTimeout(200);
    const text = await dlg.locator('.receipt-preview').innerText();
    await dlg.getByRole('button', { name: 'Cancel' }).click(); return text;
  };
  await p.goto(base + '/login', { waitUntil: 'networkidle' });
  // Written from an empty page: with the app open in this tab, its own first save could land on top of this data.
  await p.route('**/blank.html', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await p.goto(base + '/blank.html');
  await p.evaluate((data) => { localStorage.clear(); localStorage.setItem('northstar-careos-data-v5', JSON.stringify(data)) }, saved);

  // Refund in the currency the patient paid, and out of the takings once issued
  await as('Priya Desai');
  await p.goto(base + '/billing', { waitUntil: 'networkidle' });
  const refund = p.locator('.refund-row', { hasText: 'Returning Patient' });
  assert(/(ETB|Br)\s*30\.00/.test(await refund.locator('strong').innerText()) && !/\$/.test(await refund.locator('strong').innerText()), 'refund shown in the currency that was paid');
  assert(/(ETB|Br)\s*30\.00/.test(await metric('Collected')), 'other currencies are totalled separately');
  await refund.getByRole('button', { name: 'Mark refund issued' }).click(); await p.waitForTimeout(300);
  assert(!/(ETB|Br)\s*\d/.test(await metric('Collected')), 'refunded money no longer counts as collected');
  assert(/Refunded: (ETB|Br)\s*30\.00/.test(await receiptOf('INV-24803')), 'receipt says the money was refunded');

  // A settled invoice with a discount
  const paid = await receiptOf('INV-24001');
  assert(!/Still to pay/.test(paid) && /Nothing left to pay/.test(paid), 'paid receipt asks for no money');
  assert(paid.indexOf('Subtotal') >= 0 && paid.indexOf('Subtotal') < paid.indexOf('Discount') && paid.indexOf('Discount') < paid.indexOf('\nTotal'), 'discount comes off before the total');

  // Insurer settles, then the clinic cancels: the money is owed back to the insurer
  await p.getByPlaceholder('Search invoice, patient or insurer…').fill('INV-24090');
  await p.locator('tr', { hasText: 'INV-24090' }).getByRole('button', { name: 'Open' }).click();
  await dlg.getByRole('button', { name: 'Record insurer settlement' }).click(); await p.waitForTimeout(300);
  await as('Maya Chen');
  await p.goto(base + '/telemedicine', { waitUntil: 'networkidle' });
  const card = p.locator('.tele-card', { hasText: 'Post-ACS follow-up' });
  await p.getByRole('tab', { name: /Waiting room/ }).click();
  if (!await card.count()) await p.getByRole('tab', { name: /Upcoming/ }).click();
  await card.getByRole('button', { name: 'Cancel & repay insurer' }).click(); await p.waitForTimeout(300);
  await as('Priya Desai');
  await p.goto(base + '/billing', { waitUntil: 'networkidle' });
  const repay = p.locator('.refund-row', { hasText: 'repay' });
  assert(await repay.count() === 1 && /35\.00/.test(await repay.innerText()), 'repayment to the insurer is listed');
  await repay.getByRole('button', { name: 'Mark insurer repaid' }).click(); await p.waitForTimeout(300);
  assert(await repay.count() === 0, 'insurer repayment recorded');

  // Yesterday's queue numbers are used again today: the ticket must open today's patient
  await as('Grace Mwangi');
  await p.goto(base + '/front-desk', { waitUntil: 'networkidle' });
  const deposit = p.locator('.receipt-item', { hasText: 'Admitted Patient' });
  await deposit.getByRole('button').click(); await p.waitForTimeout(200);
  assert(!/RC-/.test(await dlg.locator('.receipt-preview').innerText()), 'unpaid deposit carries no receipt number');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await p.getByLabel('Find an existing record').fill('Returning Patient');
  await p.locator('.checkin-matches button', { hasText: 'Returning Patient' }).click();
  await p.locator('.checkin label:has-text("Clinic (OPD)") select').selectOption({ label: 'Internal Medicine OPD' });
  await p.locator('.checkin label:has-text("Reason for visit") input').fill('Follow-up');
  await p.getByRole('button', { name: /^Take .* and check in$/ }).click(); await p.waitForTimeout(400);
  const token = (await p.locator('.token b').first().innerText()).trim();
  assert(/^INTE-0[1-5]$/.test(token), `queue number repeats one from yesterday (${token})`);
  await dlg.getByRole('button', { name: 'Send receipt' }).click(); await p.waitForTimeout(200);
  assert(/Returning Patient/.test(await dlg.innerText()) && /922 000 002/.test(await dlg.getByLabel('Patient’s WhatsApp number').inputValue()), 'receipt opens for the patient just checked in');

  // On a phone, a refused entry in the record still says why
  await p.setViewportSize({ width: 390, height: 844 });
  await as('Maya Chen');
  await p.goto(base + '/dashboard', { waitUntil: 'networkidle' });
  await p.locator('.queue-patient').first().click(); await p.waitForTimeout(500);
  await p.locator('.chat-modes [role=tab]', { hasText: 'Vitals' }).click();
  await p.locator('.patient-drawer .chat-hint').waitFor({ state: 'hidden' });
  await p.locator('.patient-drawer .chat-send, .patient-drawer button:has-text("Record")').first().click(); await p.waitForTimeout(200);
  assert(await p.locator('.patient-drawer .chat-hint [role=alert]').isVisible(), 'validation message visible on a phone');

  await b.close();
  console.log('errors', errs);
  if (errs.length) process.exit(1);
})().catch((e) => { console.error(e.message); process.exit(1) });
