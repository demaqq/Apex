/**
 * Keeps this browser's hospital state and the shared database the same.
 * The screens go on working with one HospitalState; this module cuts it into records, sends the ones that changed,
 * fetches the ones other people changed, and joins the two when both touched the same record.
 */
import { createInitialState, defaultSettings } from '../data'
import type { Department, FacilitySettings, HospitalState, PlatformInvoice, StaffMember, Tenant, TenantUsage } from '../types'
import { CloudError, rpc, type CloudMember } from './cloud'
import { merge3, stable, type Json } from './merge'
import { DEFAULT_PRICES, isClinical } from './modules'

type ListKey = { [K in keyof HospitalState]-?: NonNullable<HospitalState[K]> extends Array<{ id: string }> ? K : never }[keyof HospitalState]
const OWN: ListKey[] = ['patients', 'departments', 'referrals', 'orders', 'activities', 'formulary', 'prescriptions', 'invoices', 'appointments', 'staff', 'codes', 'wards', 'beds', 'handovers', 'pages', 'theatreCases', 'cosignNotes', 'investigations', 'providers', 'stockMovements', 'accessGrants', 'network', 'connections', 'externalReferrals', 'services', 'assessments', 'securityEvents', 'messageThreads', 'smsLog']
const PLATFORM: ListKey[] = ['tenants', 'platformInvoices']
/** Removing one of these on screen really removes it. Everything else is kept (screens shorten long logs, which is no deletion). */
const REMOVABLE = new Set<string>(['departments', 'investigations', 'providers'])
const HIDDEN_SETTINGS = ['offModules', 'subscription', 'applicationNote'] as const

interface Row { scope: 'own' | 'platform'; collection: string; id: string; data: Json; pos: number; rev: number; deleted: boolean }
interface Known { data: Json | null; json: string; pos: number; rev: number | null }
interface Incoming { row: Row; base: Json | undefined }
interface Change { scope: 'own' | 'platform'; collection: string; id: string; data?: Json; rev: number | null; pos?: number; deleted?: true }
interface Reply { status: 'saved' | 'conflict' | 'refused'; reason?: string; data?: Json; rev?: number | null; pos?: number | null; deleted?: boolean }
export type SyncStatus = 'saved' | 'saving' | 'offline'

/** Nothing in it: what the screens show until a person's own hospital has been loaded. */
export function blankState(tenant: boolean): HospitalState {
  const seed = createInitialState()
  const empty = Object.fromEntries([...OWN, ...PLATFORM].map((key) => [key, []])) as unknown as HospitalState
  // Visitors and the super admin keep the standard department list, which the plan builder shows.
  return { ...seed, ...empty, ...(tenant ? {} : { departments: seed.departments.map((item) => ({ ...item, occupied: 0 })) }), pricing: { ...DEFAULT_PRICES, modules: { ...DEFAULT_PRICES.modules } }, settings: { ...defaultSettings(), name: 'Northstar Cloud', type: 'Hospital', tagline: 'Shared hospital record', city: '', subscription: 'Active' } }
}

/** A new client's workspace: its departments, a medicine list without stock, tests, services and empty beds. No patients, no made-up staff. */
export function startingWorkspace(state: HospitalState, tenant: Tenant): HospitalState {
  const seed = createInitialState()
  const chosen = tenant.departments ?? []
  const on = (id: string) => !isClinical(id) || chosen.includes(id)
  const departments: Department[] = seed.departments.map((item) => ({ ...item, active: on(item.id), occupied: 0, averageWait: 0, lead: 'Not set', onCall: 'Not set', phone: '—' }))
  const wards = tenant.usage.beds > 0 ? seed.wards.filter((ward) => on(ward.department)) : []
  // The number of beds the client gave, shared out in the usual proportions.
  const usual = wards.reduce((sum, ward) => sum + ward.beds, 0)
  let left = tenant.usage.beds
  const sized = wards.map((ward, index) => { const beds = index === wards.length - 1 ? left : Math.min(left, Math.round(tenant.usage.beds * ward.beds / usual)); left -= beds; return { ...ward, beds } }).filter((ward) => ward.beds > 0)
  // Spaces: the beds the client really has; a clinic without beds starts with ten places and sets its own under Administration.
  departments.forEach((item) => { item.capacity = sized.filter((ward) => ward.department === item.id).reduce((sum, ward) => sum + ward.beds, 0) || Math.min(item.capacity, 10) })
  return {
    ...state,
    departments, wards: sized,
    beds: sized.flatMap((ward) => Array.from({ length: ward.beds }, (_, index) => ({ id: `${ward.id}-${String(index + 1).padStart(2, '0')}`, wardId: ward.id, number: index + 1, state: 'Available' as const }))),
    formulary: seed.formulary.map(({ batch: _batch, expiry: _expiry, supplier: _supplier, ...item }) => ({ ...item, stock: 0 })),
    investigations: seed.investigations,
    services: seed.services.filter((item) => !item.custom),
    codes: seed.codes.map(({ location: _location, activatedAt: _at, activatedBy: _by, ...code }) => ({ ...code, active: false })),
    settings: { ...defaultSettings(), name: tenant.name, type: tenant.type, city: tenant.city, tagline: '', offModules: tenant.offModules, subscription: tenant.status } as FacilitySettings,
  }
}

export class CloudSync {
  private known = new Map<string, Known>()
  private seen = { own: 0, platform: 0 }
  private texts = new WeakMap<object, { data: Json; json: string }>()
  private loaded = false
  private running: Promise<void> | null = null
  private again = false
  private stopped = false

  constructor(
    readonly me: CloudMember,
    private host: {
      get: () => HospitalState
      /** Must have taken effect when it returns (React's flushSync), or the next comparison would undo it. */
      apply: (change: (state: HospitalState) => HospitalState) => void
      status: (status: SyncStatus) => void
      warn: (message: string) => void
      /** The person's job changed, or access ended. */
      changed: (reason: 'role' | 'denied', message: string) => void
    },
  ) {}

  /* ---------- One record, as the screens see it and as the database keeps it ---------- */

  private toData(collection: string, item: object): { data: Json; json: string } {
    const cached = this.texts.get(item)
    if (cached) return cached
    const copy = { ...item } as Record<string, unknown>
    if (collection === 'settings') HIDDEN_SETTINGS.forEach((key) => delete copy[key])
    if (collection === 'staff') delete copy.unlock // each person's PIN stays on their own device
    if (collection === 'tenants') delete copy.live
    if (collection === 'platformInvoices' && this.me.tenantId) copy.tenantId = this.me.tenantId
    const json = stable(copy)
    const out = { data: JSON.parse(json) as Json, json }
    this.texts.set(item, out)
    return out
  }

  private toItem(collection: string, data: Json, current?: object): object {
    const item = { ...(data as object) } as Record<string, unknown>
    if (collection === 'staff' && (current as StaffMember | undefined)?.unlock) item.unlock = (current as StaffMember).unlock
    if (collection === 'tenants' && item.id === this.me.tenantId) item.live = true
    // On a client's own screens "no tenantId" means "ours".
    if (collection === 'platformInvoices' && this.me.tenantId) delete item.tenantId
    return item
  }

  /* ---------- Sending ---------- */

  private changes(state: HospitalState): Change[] {
    const out: Change[] = []
    const compare = (scope: 'own' | 'platform', collection: string, id: string, item: object, pos: () => number) => {
      const key = `${scope}/${collection}/${id}`
      const { data, json } = this.toData(collection, item)
      const known = this.known.get(key)
      if (known && known.data !== null && known.json === json) return
      out.push({ scope, collection, id, data, rev: known?.rev ?? null, ...(known && known.data !== null ? {} : { pos: pos() }) })
    }
    const list = (scope: 'own' | 'platform', collection: ListKey) => {
      const items = (state[collection] ?? []) as Array<{ id: string }>
      const present = new Set<string>()
      let last: number | undefined
      items.forEach((item, index) => {
        present.add(item.id)
        const known = this.known.get(`${scope}/${collection}/${item.id}`)
        if (known && known.data !== null) last = known.pos
        // New items keep the place the screen gave them: before everything, after everything, or in between.
        compare(scope, collection, item.id, item, () => {
          const next = items.slice(index + 1).map((other) => this.known.get(`${scope}/${collection}/${other.id}`)).find((other) => other && other.data !== null)?.pos
          const now = Date.now() / 1000
          return last = last === undefined ? (next === undefined ? index : -now + index * 1e-4) : next === undefined ? Math.max(last + 1e-3, now) : (last + next) / 2
        })
      })
      if (REMOVABLE.has(collection)) for (const [key, known] of this.known) {
        const [where, kind] = key.split('/', 2)
        if (where !== scope || kind !== collection || known.data === null) continue
        const id = key.slice(where.length + kind.length + 2)
        if (!present.has(id)) out.push({ scope, collection, id, rev: known.rev, deleted: true })
      }
    }
    if (this.me.tenantId) { OWN.forEach((collection) => list('own', collection)); compare('own', 'settings', 'main', state.settings, () => 0) }
    if (this.me.role === 'provider' || this.me.role === 'administrator') PLATFORM.forEach((collection) => list('platform', collection))
    if (this.me.role === 'provider') compare('platform', 'pricing', 'main', state.pricing, () => 0)
    // The administrator sets up and applies; other roles are never the first to write settings.
    return this.me.role === 'administrator' || this.me.role === 'provider' ? out : out.filter((change) => change.collection !== 'settings')
  }

  /** Is there anything on this screen the database does not have yet? */
  get unsaved() { return this.loaded && !this.stopped && this.changes(this.host.get()).length > 0 }

  private async push() {
    const all = this.changes(this.host.get())
    for (let from = 0; from < all.length; from += 400) {
      const part = all.slice(from, from + 400)
      this.host.status('saving')
      const replies = await rpc<Reply[]>('push', { p_changes: part })
      const incoming: Incoming[] = []
      part.forEach((change, index) => {
        const reply = replies[index]
        const key = `${change.scope}/${change.collection}/${change.id}`
        const before = this.known.get(key)
        const row = (data: Json, deleted: boolean): Row => ({ scope: change.scope, collection: change.collection, id: change.id, data, deleted, pos: reply.pos ?? change.pos ?? before?.pos ?? 0, rev: reply.rev ?? before?.rev ?? 0 })
        if (reply.status === 'saved') {
          const data = change.deleted ? null : change.data!
          this.known.set(key, { data, json: data === null ? '' : stable(data), pos: change.pos ?? before?.pos ?? 0, rev: reply.rev ?? null })
          if (reply.data) incoming.push({ row: row(reply.data, false), base: change.data })
        } else if (reply.status === 'conflict') {
          incoming.push({ row: row(reply.data ?? null, Boolean(reply.deleted)), base: before?.data ?? undefined })
        } else {
          console.warn(`Not saved: ${change.collection} (${reply.reason})`)
          if (reply.reason !== 'kept for the record') this.host.warn(reply.reason === 'already there' ? 'This was already done by someone else.' : 'A change was not allowed and has been undone.')
          // Back to what the database has; `base` equal to our copy means "take theirs".
          incoming.push({ row: row(reply.data ?? null, !reply.data), base: change.data })
        }
      })
      this.take(incoming)
    }
  }

  /* ---------- Receiving ---------- */

  private take(incoming: Incoming[]) {
    if (!incoming.length) return
    this.host.apply((state) => {
      const next = { ...state } as HospitalState
      const lists = new Map<ListKey, Map<string, { id: string }>>()
      const order = new Map<string, number>()
      for (const { row, base } of incoming) {
        const mergeInto = (current: object | undefined): Json => {
          const mine = current ? this.toData(row.collection, current) : undefined
          return !mine || (base !== undefined && stable(base) === mine.json) ? row.data : merge3(base, mine.data, row.data) as Json
        }
        if (row.collection === 'settings') {
          const { offModules, subscription, applicationNote } = next.settings
          next.settings = { ...defaultSettings(), ...(mergeInto(this.known.has('own/settings/main') || this.loaded ? next.settings : undefined) as object), offModules, subscription, applicationNote } as FacilitySettings
          continue
        }
        if (row.collection === 'pricing') { const data = mergeInto(this.loaded ? next.pricing : undefined) as unknown as HospitalState['pricing']; next.pricing = { ...DEFAULT_PRICES, ...data, modules: { ...DEFAULT_PRICES.modules, ...data.modules } }; continue }
        const collection = row.collection as ListKey
        if (!lists.has(collection)) lists.set(collection, new Map(((state[collection] ?? []) as Array<{ id: string }>).map((item) => [item.id, item])))
        const list = lists.get(collection)!
        if (row.deleted) { list.delete(row.id); continue }
        const current = list.get(row.id)
        if (!current) order.set(`${collection}/${row.id}`, row.pos)
        list.set(row.id, this.toItem(collection, mergeInto(current), current) as { id: string })
      }
      for (const [collection, list] of lists) {
        let items = [...list.values()]
        if (items.some((item) => order.has(`${collection}/${item.id}`))) {
          const scope = PLATFORM.includes(collection) ? 'platform' : 'own'
          let previous = -Infinity
          // Items not saved yet stay next to their neighbour.
          const placed = items.map((item) => { const pos = order.get(`${collection}/${item.id}`) ?? this.known.get(`${scope}/${collection}/${item.id}`)?.pos ?? previous; if (!order.has(`${collection}/${item.id}`)) previous = pos; return { item, pos } })
          items = placed.sort((a, b) => a.pos - b.pos).map(({ item }) => item)
        }
        (next as unknown as Record<string, unknown>)[collection] = items
      }
      // The plan is kept with the client's subscription; screens read it from the settings.
      const own = this.me.tenantId ? next.tenants.find((item) => item.id === this.me.tenantId) : undefined
      if (own && incoming.some(({ row }) => row.collection === 'tenants')) next.settings = { ...next.settings, offModules: own.offModules, subscription: own.status, applicationNote: own.application?.note }
      return next
    })
    for (const { row } of incoming) this.known.set(`${row.scope}/${row.collection}/${row.id}`, { data: row.deleted ? null : row.data, json: row.deleted ? '' : stable(row.data), pos: row.pos, rev: row.rev })
  }

  private async pull() {
    const reply = await rpc<{ own: Row[]; platform: Row[]; facts: { usage: TenantUsage; here: Record<string, number> } | null }>('pull', { p_since: this.seen.own, p_platform: this.seen.platform })
    const rows = [...reply.own, ...reply.platform].filter((row) => row.rev > (this.known.get(`${row.scope}/${row.collection}/${row.id}`)?.rev ?? 0))
    this.take(rows.map((row) => ({ row, base: this.known.get(`${row.scope}/${row.collection}/${row.id}`)?.data ?? undefined })))
    this.seen = { own: Math.max(this.seen.own, ...reply.own.map((row) => row.rev)), platform: Math.max(this.seen.platform, ...reply.platform.map((row) => row.rev)) }
    if (reply.facts && stable(reply.facts) !== stable(this.host.get().serverCounts ?? null)) this.host.apply((state) => ({ ...state, serverCounts: reply.facts! }))
    if (this.me.staffId) {
      const mine = this.host.get().staff.find((item) => item.id === this.me.staffId)
      if (mine && (mine.roleId !== this.me.role || mine.department !== this.me.staff?.department)) { this.stop(); this.host.changed('role', 'Your access was changed by the administrator.') }
    }
  }

  /* ---------- Running ---------- */

  /** First load. A client's very first administrator also gets the starting workspace. */
  async start() {
    if (this.me.role === 'provider') await rpc('refresh_usage').catch(() => undefined)
    await this.pull()
    const state = this.host.get()
    const tenant = state.tenants.find((item) => item.id === this.me.tenantId)
    if (this.me.role === 'administrator' && tenant && !this.known.has('own/settings/main')) this.host.apply((current) => startingWorkspace(current, tenant))
    this.loaded = true
    await this.sync()
  }

  /** Sends and fetches. Calls that arrive meanwhile are answered by one more round. */
  sync(): Promise<void> {
    if (this.stopped || !this.loaded) return Promise.resolve()
    if (this.running) { this.again = true; return this.running }
    this.running = (async () => {
      try {
        // A few rounds at most: whatever is still left goes with the next regular call.
        let rounds = 0
        do { this.again = false; await this.push(); await this.pull() } while ((this.again || this.unsaved) && !this.stopped && ++rounds < 5)
        if (!this.stopped) this.host.status(this.unsaved ? 'saving' : 'saved')
      } catch (error) {
        if (this.stopped) return
        if (error instanceof CloudError && error.kind === 'denied') { this.stop(); this.host.changed('denied', 'Your access has ended. Please sign in again, or ask your administrator.'); return }
        if (!(error instanceof CloudError)) console.error(error)
        this.host.status('offline')
      } finally { this.running = null }
    })()
    return this.running
  }

  /** Sends what is left before signing out. False when it could not be saved. */
  async finish(): Promise<boolean> {
    if (this.running) await this.running
    await this.sync()
    return !this.unsaved
  }

  stop() { this.stopped = true }
}

/** The public plans page follows one application by its reference: it is shown as if it were the only client. */
export interface ApplicationReply { tenant: Tenant; invoices: PlatformInvoice[]; canOpen: boolean }
export const applicationStatus = (reference: string) => rpc<ApplicationReply | null>('application_status', { p_reference: reference }, true)
