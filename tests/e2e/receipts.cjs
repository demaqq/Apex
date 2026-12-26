const { launch } = require('./launch.cjs');
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok -', m) };
const base = (process.env.BASE_URL || 'http://localhost:3000');
(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
  // Record the links reception opens instead of leaving the app.
  await ctx.addInitScript(() => { window.__opened = []; window.open = (url) => { if (window.__block) return null; window.__opened.push(String(url)); return { opener: window } } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const as = async (name) => {
    await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.evaluate(() => { localStorage.removeItem('northstar-careos-session'); sessionStorage.clear() });
    await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.getByRole('radio', { name: new RegExp(name) }).click();
    await p.getByRole('button', { name: /^Sign in as/ }).click(); await p.waitForTimeout(500);
  };
  const opened = () => p.evaluate(() => window.__opened.slice());
  await p.goto(base + '/login', { waitUntil: 'networkidle' }); await p.evaluate(() => localStorage.clear());

  // 1. The administrator sets the hospital's channels
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  const social = p.locator('.panel', { hasText: 'Social channels on receipts' });
  await social.getByLabel('Telegram channel').fill('@northstarhealth');
  await social.getByLabel('Telegram bot').fill('t.me/NorthstarCareBot');
  await social.getByLabel('WhatsApp channel').fill('https://whatsapp.com/channel/0029VaNorthstar');
  await social.getByLabel('Facebook page').fill('evil.example/northstar');
  assert(/Not a valid link.*Facebook page/.test(await social.getByRole('alert').innerText()), 'a link on another site is refused');
  await social.getByLabel('Facebook page').fill('facebook.com/northstarhealth');
  await social.getByText('Print a scan-to-follow code on the queue ticket').click();
  const preview = await social.locator('.social-preview').innerText();
  assert(preview.includes('https://t.me/northstarhealth') && preview.includes('https://t.me/NorthstarCareBot?start=receipt_whatsapp') && preview.includes('https://facebook.com/northstarhealth'), 'preview shows the follow links with a source code on the bot');
  await social.getByRole('button', { name: 'Save channels' }).click(); await p.waitForTimeout(300);
  // Saving the profile form, opened before the channels were saved, must leave them alone
  const facility = p.locator('.panel', { hasText: 'Facility profile' });
  assert(await facility.getByRole('button', { name: 'Save profile' }).isDisabled(), 'saving channels does not mark the profile as changed');
  await facility.getByLabel('Phone').fill('+251 11 555 0100');
  await facility.getByRole('button', { name: 'Save profile' }).click(); await p.waitForTimeout(300);
  await p.reload({ waitUntil: 'networkidle' });
  assert(await social.getByLabel('Telegram channel').inputValue() === '@northstarhealth', 'saving the profile keeps the channels');

  // 2. Reception checks a patient in and sends the receipt by WhatsApp
  await as('Grace Mwangi');
  await p.goto(base + '/front-desk', { waitUntil: 'networkidle' });
  const panel = p.locator('.checkin');
  await panel.locator('label:has-text("Full name") input').fill('Selamawit Hailu');
  await panel.locator('label:has-text("Age") input').fill('31');
  await panel.locator('label:has-text("Phone") input').fill('0911 234 567');
  await panel.locator('label:has-text("Clinic (OPD)") select').selectOption({ label: 'Internal Medicine OPD' });
  await panel.locator('label:has-text("Reason for visit") input').fill('Burning when passing urine');
  await p.getByRole('button', { name: /^Take .* and check in$/ }).click(); await p.waitForTimeout(500);
  assert(await p.locator('.token .follow-qr img').count() === 1, 'queue ticket carries a scan-to-follow code');
  await p.locator('.modal').getByRole('button', { name: 'Send receipt' }).click(); await p.waitForTimeout(200);
  const dlg = p.locator('.modal', { hasText: 'Send receipt' });
  assert(await dlg.getByLabel('Patient’s WhatsApp number').inputValue() === '0911 234 567', 'number taken from the record');
  const text = await dlg.locator('.receipt-preview').innerText();
  assert(/Receipt/.test(text) && /INV-\d+/.test(text) && text.includes('For Selamawit'), 'receipt header with invoice number');
  assert(!/Burning/.test(text) && !/consultation/i.test(text), 'no reason for visit or services unless asked');
  assert(text.includes('Telegram channel: https://t.me/northstarhealth') && text.includes('start=receipt_whatsapp'), 'follow links added');
  await dlg.getByRole('button', { name: 'Open WhatsApp' }).click();
  assert(/asked to get it on WhatsApp/.test(await dlg.getByRole('alert').innerText()), 'patient consent required');
  await dlg.getByText(/The patient asked to get it on WhatsApp/).click();
  await dlg.getByRole('radio', { name: 'Telegram' }).click();
  assert(!(await dlg.locator('.consent-row input').isChecked()), 'consent for WhatsApp is not reused for Telegram');
  await dlg.getByRole('radio', { name: 'WhatsApp' }).click();
  await dlg.getByText(/The patient asked to get it on WhatsApp/).click();
  await p.evaluate(() => { window.__block = true });
  await dlg.getByRole('button', { name: 'Open WhatsApp' }).click(); await p.waitForTimeout(200);
  assert(/blocked the new window/.test(await dlg.getByRole('alert').innerText()) && (await dlg.getByRole('link', { name: 'Open WhatsApp here' }).getAttribute('href')).startsWith('https://wa.me/251911234567'), 'a blocked window is reported, with a link instead');
  assert(await p.locator('.receipt-item', { hasText: 'Selamawit Hailu' }).getByText('WhatsApp').count() === 0, 'nothing logged as sent while blocked');
  await p.evaluate(() => { window.__block = false });
  await dlg.getByRole('button', { name: 'Open WhatsApp' }).click(); await p.waitForTimeout(300);
  let urls = await opened();
  assert(urls.length === 1 && urls[0].startsWith('https://wa.me/251911234567?text='), 'WhatsApp opens the patient’s chat with the message');
  assert(decodeURIComponent(urls[0].split('?text=')[1]).includes('Stay in touch'), 'message carries the follow invitation');
  const item = p.locator('.receipt-item', { hasText: 'Selamawit Hailu' });
  assert(await item.getByText('WhatsApp').count() === 1, 'sent by WhatsApp shown at the desk');

  // 3. Send again by Telegram to a username, with services listed on request
  await item.getByRole('button', { name: /Send receipt/ }).click(); await p.waitForTimeout(200);
  await dlg.getByRole('radio', { name: 'Telegram' }).click();
  await dlg.getByLabel(/Telegram username/).fill('abebe k');
  await dlg.getByText(/The patient asked to get it on Telegram/).click();
  await dlg.getByRole('button', { name: 'Open Telegram' }).click();
  assert(/not a Telegram username/.test(await dlg.getByRole('alert').innerText()), 'bad username refused');
  await dlg.getByLabel(/Telegram username/).fill('@selam_h');
  await dlg.getByText('List the services').click();
  assert(/consultation/i.test(await dlg.locator('.receipt-preview').innerText()), 'services listed when the patient asks');
  await dlg.getByRole('button', { name: 'Open Telegram' }).click(); await p.waitForTimeout(300);
  urls = await opened();
  assert(urls[1] === 'https://t.me/selam_h', 'Telegram opens the patient’s chat');
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  assert(clip.includes('start=receipt_telegram') && /consultation/i.test(clip), 'message copied for pasting, bot link tagged by channel');
  assert(await item.getByText('Telegram').count() === 1, 'sent by Telegram shown at the desk');

  // 4. Without a username, Telegram's share sheet opens with the message and the channel link
  await item.getByRole('button', { name: /Send receipt/ }).click(); await p.waitForTimeout(200);
  await dlg.getByRole('radio', { name: 'Telegram' }).click();
  await dlg.getByLabel(/Telegram username/).fill('');
  await dlg.getByText(/The patient asked to get it on Telegram/).click();
  await dlg.getByRole('button', { name: 'Open Telegram' }).click(); await p.waitForTimeout(300);
  urls = await opened();
  assert(urls[2].startsWith('https://t.me/share/url?url=' + encodeURIComponent('https://t.me/northstarhealth')), 'share sheet carries the channel link');

  // 5. The administrator sees how many receipts went out
  await as('Elena Rossi');
  await p.goto(base + '/admin', { waitUntil: 'networkidle' });
  assert(/1 by WhatsApp, 2 by Telegram/.test(await p.locator('.panel', { hasText: 'Social channels on receipts' }).innerText()), 'monthly count by channel');

  await b.close();
  console.log('errors', errs);
  if (errs.length) process.exit(1);
})().catch((e) => { console.error(e.message); process.exit(1) });
