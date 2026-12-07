/** Accessibility: runs axe-core on the patient portal and fails on any serious or critical WCAG 2 A/AA violation. */
const path = require('path')
const { launch } = require('./launch.cjs')
const base = process.env.BASE_URL || 'http://localhost:3000'
const AXE = path.join(__dirname, '../../node_modules/axe-core/axe.min.js')

;(async () => {
  const browser = await launch()
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
  await page.goto(`${base}/login`); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto(`${base}/care`, { waitUntil: 'networkidle' })

  const failures = []
  const check = async (label) => {
    await page.addScriptTag({ path: AXE })
    const result = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] }))
    const serious = result.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical')
    console.log(`${label}: ${serious.length} serious/critical (${result.violations.length} total)`)
    serious.forEach((item) => failures.push(`${label}: ${item.id} (${item.impact}) — ${item.nodes.length} element(s), e.g. ${item.nodes[0].target.join(" ")} ${item.nodes[0].html.slice(0, 160)}`))
  }

  await check('sign-in')
  await page.getByLabel('Hospital number').fill('NS-008431')
  await page.getByLabel('Last 4 digits of your phone').fill('8431')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForTimeout(300)
  await check('home')
  await page.getByRole('tab', { name: 'Book a visit' }).click()
  await check('specialty catalogue')
  await page.getByRole('tab', { name: 'Messages' }).click()
  await check('messages')

  await browser.close()
  if (failures.length) { console.error(failures.join('\n')); process.exit(1) }
  console.log('accessibility checks passed')
})().catch((error) => { console.error(error.message); process.exit(1) })
