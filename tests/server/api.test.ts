// Server checks for the payment and SMS API (run with: bun test tests/server).
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { handle } from '../../server/router'

const BASE = 'http://localhost:3000'
const call = (path: string, init: RequestInit = {}) => handle(new Request(BASE + path, init))
const body = async (response: Response) => JSON.parse(await response.text())
const saved = { ...process.env }

beforeEach(() => { process.env.PAYMENT_PROVIDER = 'sandbox'; process.env.SMS_PROVIDER = 'log'; delete process.env.TELEHEALTH_PRICES })
afterEach(() => { process.env = { ...saved } })

async function paidCheckout(serviceId = 'SV-02') {
  const checkout = await body(await call('/api/payments/checkout', { method: 'POST', body: JSON.stringify({ serviceId, customer: { name: 'Test Patient' }, returnUrl: `${BASE}/care` }) }))
  await call('/api/payments/sandbox', { method: 'POST', body: new URLSearchParams({ ref: checkout.reference, action: 'pay' }) })
  return checkout.reference as string
}

test('a paid payment covers the listed price', async () => {
  const verified = await body(await call(`/api/payments/verify?ref=${await paidCheckout()}`))
  expect(verified.status).toBe('paid')
  expect(verified.priceOk).toBe(true)
})

test('a paid sandbox payment cannot be turned into a failed one', async () => {
  const reference = await paidCheckout()
  await call('/api/payments/sandbox', { method: 'POST', body: new URLSearchParams({ ref: reference, action: 'cancel' }) })
  expect((await body(await call(`/api/payments/verify?ref=${reference}`))).status).toBe('paid')
})

test('a payment below the current price is flagged', async () => {
  const reference = await paidCheckout()
  process.env.TELEHEALTH_PRICES = JSON.stringify({ 'SV-02': { name: 'Video visit', price: 999 } })
  expect((await body(await call(`/api/payments/verify?ref=${reference}`))).priceOk).toBe(false)
})

test('one phone number shares one SMS limit whatever its format', async () => {
  console.info = () => {}
  const formats = ['0911223399', '+251 911 22 33 99', '911223399', '251911223399', '0911-22-33-99', '0911223399', '0911223399']
  const statuses: number[] = []
  for (const to of formats) statuses.push((await call('/api/sms/send', { method: 'POST', body: JSON.stringify({ to, template: 'test' }) })).status)
  expect(statuses.slice(0, 6).every((status) => status === 200)).toBe(true)
  expect(statuses[6]).toBe(429)
})

test('unknown services and outside return addresses are refused', async () => {
  for (const serviceId of ['nope', '__proto__', 'constructor']) {
    expect((await call('/api/payments/checkout', { method: 'POST', body: JSON.stringify({ serviceId, customer: { name: 'x' }, returnUrl: BASE }) })).status).toBe(400)
  }
  expect((await call('/api/payments/checkout', { method: 'POST', body: JSON.stringify({ serviceId: 'SV-02', customer: { name: 'x' }, returnUrl: 'https://evil.example/' }) })).status).toBe(400)
})
