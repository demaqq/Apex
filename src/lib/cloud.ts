/**
 * Connection to the shared database (Supabase). Only used when the app is built with VITE_SUPABASE_URL and
 * VITE_SUPABASE_KEY; without them the app is the demo and keeps everything on this device.
 * The key is the publishable one: it identifies the project and gives no access by itself. What a person may
 * see and change is decided in the database (supabase/migrations).
 */
import type { RoleId, StaffMember, SubscriptionStatus } from '../types'

const URL_ = String(import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')
const KEY = String(import.meta.env.VITE_SUPABASE_KEY ?? '')
export const CLOUD = Boolean(URL_ && KEY)

const SESSION = 'northstar-cloud-session'
interface Session { access: string; refresh: string; expiresAt: number }
/** The signed-in person, as the database knows them. A super admin has no tenant, staff record or status. */
export interface CloudMember { userId: string; tenantId: string | null; staffId: string | null; role: RoleId; status: SubscriptionStatus | null; staff: StaffMember | null; email: string }

/** `denied` = the person has no access (any more); `offline` = the server could not be reached. */
export class CloudError extends Error {
  constructor(message: string, readonly kind: 'denied' | 'offline' | 'refused') { super(message) }
}

/** After signing out, a session that is only still needed to save the last changes lives here, not in storage. */
let held: Session | null = null
const read = (): Session | null => { if (held) return held; try { return JSON.parse(sessionStorage.getItem(SESSION) ?? localStorage.getItem(SESSION) ?? 'null') as Session | null } catch { return null } }
function write(session: Session | null, remember = false) {
  if (held && session) { held = session; return }
  held = null
  try {
    sessionStorage.removeItem(SESSION); localStorage.removeItem(SESSION)
    if (session) (remember ? localStorage : sessionStorage).setItem(SESSION, JSON.stringify(session))
  } catch { /* storage unavailable: the session cannot be kept */ }
}
const remembered = () => { try { return localStorage.getItem(SESSION) !== null } catch { return false } }
export const hasCloudSession = () => CLOUD && read() !== null
/** A reload from now on finds nobody signed in. */
export function holdSession() { const session = read(); write(null); held = session }

async function send(path: string, body: unknown, token?: string): Promise<Response> {
  try {
    return await fetch(`${URL_}${path}`, { method: 'POST', headers: { apikey: KEY, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
  } catch { throw new CloudError('No connection to the server. Check the internet and try again.', 'offline') }
}

type TokenReply = { access_token?: string; refresh_token?: string; expires_in?: number; error_code?: string; msg?: string }
const sessionFrom = (reply: TokenReply): Session => ({ access: reply.access_token!, refresh: reply.refresh_token!, expiresAt: Date.now() + (reply.expires_in ?? 3600) * 1000 })

async function passwordGrant(email: string, password: string): Promise<Session> {
  const response = await send('/auth/v1/token?grant_type=password', { email: email.trim().toLowerCase(), password })
  const reply = await response.json().catch(() => ({})) as TokenReply
  if (response.ok && reply.access_token) return sessionFrom(reply)
  if (response.status === 429) throw new CloudError('Too many tries. Please wait a few minutes.', 'refused')
  if (response.status >= 500) throw new CloudError('The server is not answering. Please try again in a moment.', 'offline')
  throw new CloudError('Wrong email or password.', 'refused')
}

let refreshing: Promise<string> | undefined
/** A valid access token, renewed shortly before it runs out. Open tabs share a session, so only one of them renews it. */
function token(): Promise<string> {
  const session = read()
  if (!session) return Promise.reject(new CloudError('Please sign in again.', 'denied'))
  if (session.expiresAt - Date.now() > 60_000) return Promise.resolve(session.access)
  const renew = async () => {
    const latest = read()
    if (!latest) throw new CloudError('Please sign in again.', 'denied')
    if (latest.expiresAt - Date.now() > 60_000) return latest.access
    const response = await send('/auth/v1/token?grant_type=refresh_token', { refresh_token: latest.refresh })
    const reply = await response.json().catch(() => ({})) as TokenReply
    if (!response.ok || !reply.access_token) {
      if (response.status >= 500 || response.status === 429) throw new CloudError('The server is not answering.', 'offline')
      throw new CloudError('Your session has ended. Please sign in again.', 'denied')
    }
    const next = sessionFrom(reply)
    write(next, remembered())
    return next.access
  }
  if (refreshing) return refreshing
  const renewed: Promise<string> = (async () => navigator.locks ? await navigator.locks.request('northstar-cloud-refresh', renew) : await renew())()
  refreshing = renewed
  void renewed.catch(() => undefined).finally(() => { refreshing = undefined })
  return renewed
}

/** Calls a database function. Visitors without an account can call only the few made for the plans page. */
export async function rpc<T>(name: string, args: Record<string, unknown> = {}, anonymous = false): Promise<T> {
  const response = await send(`/rest/v1/rpc/${name}`, args, anonymous ? undefined : await token())
  if (response.ok) { const text = await response.text(); return (text ? JSON.parse(text) : null) as T }
  const problem = await response.json().catch(() => ({})) as { message?: string; code?: string }
  if (response.status === 401 || problem.code === '42501') throw new CloudError(problem.message ?? 'You no longer have access', 'denied')
  if (response.status >= 500 || response.status === 429) throw new CloudError('The server is not answering. Please try again in a moment.', 'offline')
  throw new CloudError(problem.message ?? 'The server refused this.', 'refused')
}

export async function cloudSignIn(email: string, password: string, remember: boolean): Promise<CloudMember> {
  write(await passwordGrant(email, password), remember)
  const me = await rpc<CloudMember | null>('whoami')
  if (!me) { await cloudSignOut(); throw new CloudError('This account has no access at the moment. Ask your administrator.', 'denied') }
  return me
}
export const cloudMe = () => rpc<CloudMember | null>('whoami')

export async function cloudSignOut() {
  const session = read()
  write(null)
  if (session) await send('/auth/v1/logout?scope=local', {}, session.access).catch(() => undefined)
}

/** Checks the password again (lock screen, sensitive actions) without touching the current session. */
export async function checkPassword(email: string, password: string): Promise<boolean> {
  try {
    const extra = await passwordGrant(email, password)
    void send('/auth/v1/logout?scope=local', {}, extra.access).catch(() => undefined)
    return true
  } catch (error) {
    if (error instanceof CloudError && error.message.startsWith('Wrong')) return false
    throw error
  }
}

export interface InvitePerson { name: string; facility: string; email: string; existing: boolean }
/** Looks up a sign-in code; with a password, creates the account (or sets the new password). */
export async function acceptInvite(code: string, password?: string): Promise<InvitePerson> {
  const response = await send('/functions/v1/accept-invite', { code: code.trim(), ...(password === undefined ? {} : { password }) })
  const reply = await response.json().catch(() => ({})) as InvitePerson & { error?: string }
  if (!response.ok) throw new CloudError(reply.error ?? 'Please try again in a moment.', 'refused')
  return reply
}
