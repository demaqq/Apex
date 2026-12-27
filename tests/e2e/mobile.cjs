/** Phone layout: no page may scroll sideways on the patient portal at phone width. */
const { launch } = require('./launch.cjs')
const base = process.env.BASE_URL || 'http://localhost:3000'

;(async () => {
  const browser = await launch()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await page.goto(`${base}/login`); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto(`${base}/care`, { waitUntil: 'networkidle' })
  const overflow = async (label) => {
    const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
    console.log(`${label}: content ${scroll}px in ${client}px`)
    if (scroll > client) throw new Error(`${label} scrolls sideways (${scroll}px in ${client}px)`)
  }
  await overflow('sign-in')
  await page.getByLabel('Hospital number').fill('NS-008431')
  await page.getByLabel('Last 4 digits of your phone').fill('8431')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForTimeout(300)
  await overflow('home')
  await page.getByRole('tab', { name: 'Book a visit' }).click()
  await overflow('specialty catalogue')
  await page.locator('.portal-specialties button', { hasText: 'Dermatology' }).click()
  await overflow('booking: doctor choice')
  await browser.close()
  console.log('phone layout checks passed')
})().catch((error) => { console.error(error.message); process.exit(1) })
