import { expect, test } from 'bun:test'
import { chainEvent, SECURITY_LOG_LIMIT, verifyChain } from '../../src/lib/security'
import type { SecurityEvent } from '../../src/types'

const grow = (count: number, keep = SECURITY_LOG_LIMIT) => {
  let log: SecurityEvent[] = []
  for (let i = 0; i < count; i++) log = [chainEvent(log, { type: 'sign-in', detail: `Signed in ${i}`, actor: 'Nurse' }), ...log].slice(0, keep)
  return log
}

test('an untouched log verifies', () => {
  expect(verifyChain(grow(20)).ok).toBe(true)
})

test('a full log whose oldest entries were dropped by the size limit still verifies', () => {
  const log = grow(SECURITY_LOG_LIMIT + 5)
  expect(log.length).toBe(SECURITY_LOG_LIMIT)
  expect(verifyChain(log)).toEqual({ ok: true, checked: SECURITY_LOG_LIMIT })
})

test('an edited entry is still caught in a full log', () => {
  const log = grow(SECURITY_LOG_LIMIT + 5)
  log[10] = { ...log[10], detail: 'nothing happened' }
  expect(verifyChain(log).ok).toBe(false)
})

test('a deleted entry is caught, and so is a shortened log that is not full', () => {
  const log = grow(30)
  expect(verifyChain([...log.slice(0, 5), ...log.slice(6)]).ok).toBe(false)
  expect(verifyChain(log.slice(0, 29)).ok).toBe(false)
})
