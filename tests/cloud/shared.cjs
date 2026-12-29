/** The whole shared system with several people signed in at the same time, each in their own browser. */
const { execFileSync } = require('node:child_process')
const { launch } = require('../e2e/launch.cjs')
const base = process.env.BASE_URL
const shots = process.env.SHOTS
const OWNER = process.env.OWNER_EMAIL || 'owner@example.com'
const TAG = process.env.TEST_TAG || ''
const mail = (name) => `${name}${TAG}@example.com`
const FACILITY = `Blue Nile Clinic${TAG && ` ${TAG}`}`
const password = 'correct horse battery'

;(async () => {
  const b = await launch()
  const began = Date.now(); const errors = []; const people = {}
  const assert = (ok, what) => { if (!ok) throw new Error('FAIL: ' + what); console.log(`ok - ${what} (${Math.round((Date.now() - began) / 1000)} s)`) }
  const person = async (who) => {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 950 } }); const p = await ctx.newPage(); people[who] = p; p.setDefaultTimeout(12000)
    p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|status of 40[039]/.test(m.text())) errors.push(`${who}: ${m.text().slice(0, 300)}`) })
    p.on('dialog', (d) => d.accept())
    return p
  }
  const shot = async (p, name) => { if (shots) await p.screenshot({ path: `${shots}/${name}.png`, animations: 'disabled' }) }
  const saved = async (p) => { await p.waitForTimeout(100); await p.locator('.sync-saved').waitFor() }
  const join = async (p, code) => {
    await p.goto(base + '/welcome'); await p.getByLabel('Code').fill(code); await p.getByRole('button', { name: 'Continue' }).click()
    await p.getByLabel('New password').fill(password); await p.getByLabel('Password again').fill(password)
    await p.getByRole('button', { name: 'Save and sign in' }).click(); await p.locator('.sidebar').first().waitFor()
  }
  const go = async (p, path) => { await p.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')) }, path) }

  try {
  /* 1 · The super admin starts from a one-time code */
  const [owner, client] = await Promise.all([person('owner'), person('client')])
  const code = process.env.OWNER_CODE || execFileSync('psql', ['-X', '-q', '-t', '-A', '-c', `select private.new_invite(null, null, '${OWNER}', null)`]).toString().trim()
  await owner.goto(base + '/login'); await owner.getByLabel('Email').fill(OWNER); await owner.locator('input[type=password]').fill('wrong password 1'); await owner.getByRole('button', { name: 'Sign in', exact: true }).click()
  await owner.getByText('Wrong email or password').waitFor(); assert(true, 'nobody gets in without an account')
  await join(owner, code)
  assert(owner.url().endsWith('/platform'), 'the super admin sets a password and lands in the console')
  await saved(owner); await shot(owner, 'cloud-owner')

  /* 2 · A clinic applies from its own computer, and pays */
  await client.goto(base + '/plans'); await client.locator('.bill-total').waitFor()
  for (const [label, value] of [['Facility name', FACILITY], ['City', 'Bahir Dar'], ['Your name', 'Sara Alemu'], ['Phone', '+251 911 223 344'], ['Email', mail('sara')]]) await client.getByLabel(label).fill(value)
  await client.getByRole('button', { name: 'Send application' }).click()
  const reference = (await client.locator('.plans-progress b.mono').innerText()).trim()
  assert(/^NC-[A-Z2-9]{10}$/.test(reference), `the application gets a reference (${reference})`)
  await owner.getByRole('tab', { name: /Approvals/ }).click()
  await owner.getByText(FACILITY).first().waitFor(); assert(true, 'it appears on the super admin’s screen without a reload')
  await owner.locator('.application-card', { hasText: FACILITY }).getByRole('button', { name: 'Approve and send invoice' }).click(); await saved(owner)
  await client.getByRole('button', { name: 'Check again' }).click()
  await client.locator('.pay-invoice').waitFor()
  await client.getByLabel(/Transaction reference/).fill('TB12345678'); await client.locator('.pay-form').getByRole('button', { name: /^Pay / }).click()
  await client.getByText(/waiting for Northstar Cloud to confirm/).first().waitFor(); assert(true, 'the clinic receives the invoice and reports its payment')
  await owner.locator('.invoice-card', { hasText: FACILITY }).getByRole('button', { name: 'Confirm payment' }).click(); await saved(owner)
  await client.getByRole('button', { name: 'Check again' }).click()
  await client.getByRole('button', { name: 'Create administrator account' }).click()
  await client.getByLabel('New password').fill(password); await client.getByLabel('Password again').fill(password)
  await client.getByRole('button', { name: 'Save and sign in' }).click(); await client.locator('.sidebar').first().waitFor()
  assert((await client.locator('.sidebar-brand').innerText()).includes(FACILITY), 'after payment it opens its own workspace')
  const admin = client; await saved(admin); await shot(admin, 'cloud-admin')

  /* 3 · The administrator adds staff and gives them codes */
  await go(admin, '/admin'); await admin.getByRole('tab', { name: /Users/ }).click()
  const add = async (name, email, workspace) => {
    await admin.getByRole('button', { name: 'Add user' }).click(); const box = admin.getByRole('dialog')
    await box.getByLabel(/Full name/).fill(name); await box.getByLabel(/^Email/).fill(email); await box.getByLabel('Workspace').selectOption(workspace); await box.getByLabel('Department').selectOption('internal-medicine')
    await box.getByRole('button', { name: /Create|Add/ }).last().click(); await box.waitFor({ state: 'detached' })
    await admin.getByRole('button', { name: `Sign-in code for ${name}` }).click(); await admin.getByRole('button', { name: 'Create code' }).click()
    const value = await admin.getByTestId('signin-code').innerText(); await admin.getByRole('button', { name: 'Done' }).click(); return value
  }
  const codes = [await add('Dr. Hana Tesfaye', mail('hana'), 'physician'), await add('Lily Abebe', mail('lily'), 'receptionist'), await add('Yonas Kebede', mail('yonas'), 'nurse')]
  const [doctor, desk, nurse] = await Promise.all(['doctor', 'reception', 'nurse'].map(person))
  await Promise.all([join(doctor, codes[0]), join(desk, codes[1]), join(nurse, codes[2])])
  assert((await doctor.getByRole('button', { name: 'Account menu' }).innerText()).includes('Hana Tesfaye'), 'each person sees their own name')
  assert(await doctor.locator('.content-area').innerText().then((text) => !/Maya Chen|Evelyn Parker/.test(text)), 'and none of the demo patients')

  /* 4 · Reception checks a patient in; the others see it */
  await go(desk, '/front-desk')
  await desk.getByLabel(/Full name/).fill('Test Patient Almaz'); await desk.getByLabel(/^Age/).fill('41'); await desk.getByLabel(/Reason for visit/).fill('Cough for two weeks')
  await desk.getByRole('button', { name: /and check in|^Check in$/ }).last().click(); await saved(desk)
  await go(nurse, '/opd')
  await nurse.getByText('Test Patient Almaz').first().waitFor(); assert(true, 'the nurse sees the new patient within seconds'); await shot(nurse, 'cloud-nurse')
  await nurse.getByRole('button', { name: 'Triage', exact: true }).click(); const triage = nurse.getByRole('dialog')
  await triage.getByLabel(/^History/).fill('Dry cough for two weeks, no fever'); await triage.getByLabel(/^Urgency/).selectOption('4')
  for (const [label, value] of [['Heart rate', '84'], ['Systolic BP', '122'], ['Diastolic BP', '78'], ['Resp. rate', '16'], ['Temp (°C)', '36.9'], ['SpO₂ (%)', '97']]) await triage.getByLabel(label).fill(value)
  await triage.getByRole('button', { name: 'Complete triage' }).click(); await triage.waitFor({ state: 'detached' }); await saved(nurse)
  await go(doctor, '/opd'); await doctor.locator('tr', { hasText: 'Test Patient Almaz' }).waitFor(); assert(true, 'after triage the doctor has the patient in the clinic queue')
  await admin.waitForTimeout(4500)
  assert(!(await admin.content()).includes('Test Patient Almaz'), 'the administrator does not')

  /* 5 · Two people change the same record at the same moment, one of them without a connection */
  const db = (query) => process.env.OWNER_CODE ? null : execFileSync('psql', ['-X', '-q', '-t', '-A', '-c', query]).toString().trim()
  const open = async (p) => { await go(p, '/patients'); await p.getByText('Test Patient Almaz').first().click(); await p.locator('.patient-drawer, [role=dialog]').first().waitFor() }
  await open(nurse)
  if (process.env.PROBE) { console.log(await nurse.locator('.patient-drawer, [role=dialog]').first().innerText()); await shot(nurse, 'probe') }
  const note = async (p, text) => { const drawer = p.locator('.patient-drawer, [role=dialog]').first(); await drawer.locator('textarea').first().fill(text); await drawer.locator('.chat-send').click() }
  await nurse.context().setOffline(true); await note(nurse, 'Nurse note written offline')
  await nurse.locator('.sync-offline').waitFor(); assert(true, 'without a connection the footer says the change is not saved')
  await go(desk, '/front-desk'); 
  if (db('select 1')) db(`update private.records set data = data || '{"phone":"+251 900 111 222"}', rev = nextval('private.rev_seq') where collection = 'patients' and data ->> 'name' = 'Test Patient Almaz'`)
  await nurse.context().setOffline(false); await saved(nurse)
  if (db('select 1')) {
    const record = db(`select data::text from private.records where collection = 'patients' and data ->> 'name' = 'Test Patient Almaz'`)
    assert(record.includes('Nurse note written offline') && record.includes('900 111 222'), 'back online both changes are kept')
  }

  /* 6 · Reload, sign out, suspension */
  await nurse.reload(); await nurse.locator('.sidebar').first().waitFor(); await go(nurse, '/patients'); await nurse.getByText('Test Patient Almaz').first().waitFor(); assert(true, 'a reload keeps the nurse signed in')
  const left = await nurse.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])); assert(!left.includes('Almaz'), 'no patient data is stored in the browser')
  await open(nurse); await nurse.context().setOffline(true); await note(nurse, 'Last words before going home'); await nurse.keyboard.press('Escape')
  await nurse.getByRole('button', { name: 'Close patient record' }).waitFor({ state: 'detached' })
  await nurse.getByRole('button', { name: 'Account menu' }).click(); await nurse.getByRole('button', { name: 'Sign out' }).click(); await nurse.getByText('Your last changes are not saved yet').waitFor()
  assert(!(await nurse.content()).includes('Almaz') && await nurse.getByRole('button', { name: 'Sign in', exact: true }).isDisabled(), 'signing out offline hides the records at once and waits to save')
  await nurse.context().setOffline(false); await nurse.getByText('Your last changes are not saved yet').waitFor({ state: 'detached' })
  await open(doctor); await doctor.getByText('Last words before going home').first().waitFor(); assert(true, 'the last note reaches the doctor')
  await doctor.getByRole('button', { name: 'Close patient record' }).click()
  await nurse.reload(); await nurse.getByLabel('Email').waitFor(); assert(!(await nurse.content()).includes('Almaz'), 'signing out ends it')
  await go(admin, '/admin'); await admin.getByRole('tab', { name: /Security/ }).click()
  await admin.getByRole('button', { name: 'Export', exact: true }).click(); await admin.getByLabel('Confirm password').fill('not my password'); await admin.getByRole('button', { name: 'Confirm', exact: true }).click()
  await admin.getByText('Wrong password.').waitFor(); await admin.getByLabel('Confirm password').fill(password)
  await Promise.all([admin.waitForEvent('download'), admin.getByRole('button', { name: 'Confirm', exact: true }).click()]); assert(true, 'an export needs the person’s own password')
  await admin.getByRole('tab', { name: /Users/ }).click()
  await admin.getByRole('row', { name: /Hana Tesfaye/ }).getByRole('button', { name: 'Suspend' }).click()
  await doctor.getByText('Your access has ended').waitFor(); assert(true, 'a suspended doctor is signed out within seconds')
  await doctor.getByLabel('Email').fill(mail('hana')); await doctor.locator('input[type=password]').fill(password); await doctor.getByRole('button', { name: 'Sign in', exact: true }).click()
  await doctor.getByText('no access at the moment').waitFor(); assert(true, 'and cannot sign in again')
  await owner.getByRole('tab', { name: /Clients/ }).click(); await owner.reload(); await owner.getByRole('tab', { name: /Clients/ }).click(); await owner.getByRole('row', { name: new RegExp(FACILITY) }).getByText('3 staff').waitFor(); assert(true, 'the super admin sees what the clinic really uses'); await shot(owner, 'cloud-clients')

  } catch (error) { if (shots) for (const who in people) await people[who].screenshot({ path: `${shots}/fail-${who}.png` }).catch(() => {}); throw error }

  if (errors.length) throw new Error('page errors:\n' + errors.join('\n'))
  console.log('shared system: all checks passed')
  await b.close()
})().catch((error) => { console.error(error); process.exit(1) })
