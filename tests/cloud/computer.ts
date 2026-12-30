/** One computer for two-computers.sh: signs in, loads, waits for its turn, makes one change, saves, prints what it ends up with. */
import { existsSync, writeFileSync } from 'node:fs'
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() } }
Object.assign(globalThis, { localStorage: store(), sessionStorage: store() })
const [email, password, scenario, dir, name] = process.argv.slice(2)
const { cloudSignIn } = await import('../../src/lib/cloud')
const { CloudSync, blankState } = await import('../../src/lib/sync')
const me = await cloudSignIn(email, password, false)
let state = blankState(true)
const warns: string[] = []
const sync = new CloudSync(me, { get: () => state, apply: (change: (s: typeof state) => typeof state) => { state = change(state) }, status: () => undefined, warn: (m: string) => warns.push(m), changed: (r: string, m: string) => warns.push(`${r}: ${m}`) })
await sync.start()
writeFileSync(`${dir}/ready-${name}`, '')
while (!existsSync(`${dir}/go-${name}`)) await Bun.sleep(50)
const now = new Date().toISOString()
const [what, value] = scenario.split(':')
if (what === 'pay') state = { ...state, invoices: state.invoices.map((i) => i.id === 'INV-1' ? { ...i, status: 'Paid', paidAt: now, payments: [...(i.payments ?? []), { at: now, by: name, method: 'Cash', amount: 320 }] } : i) }
if (what === 'allergy') state = { ...state, patients: state.patients.map((p) => p.id === 'p1' ? { ...p, allergies: [value] } : p) }
if (what === 'bill') state = { ...state, invoices: [{ id: `INV-${name}`, patientId: 'p1', issuedAt: now, dueAt: now, items: [{ id: `b-${name}`, description: 'Laboratory: CBC', code: 'OR-1', category: 'Laboratory', quantity: 1, unitPrice: 85 }], tax: 0, discount: 0, insuranceCovered: 0, status: 'Pending' }, ...state.invoices] }
if (what === 'bed') state = { ...state, beds: state.beds.map((b) => b.id === 'B-1' ? { ...b, patientId: value } : b) }
await sync.sync()
await Bun.sleep(200); await sync.sync()
const pick = { pay: state.invoices.find((i) => i.id === 'INV-1'), bill: state.invoices.map((i) => i.id), allergy: state.patients.find((p) => p.id === 'p1')?.allergies, bed: state.beds.find((b) => b.id === 'B-1') }[what]
console.log(JSON.stringify({ device: name, scenario, result: pick, warns }))
process.exit(0)
