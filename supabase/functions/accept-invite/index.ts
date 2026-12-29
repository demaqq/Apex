// Turns a one-time sign-in code into an account: the person chooses their own password, nobody else ever sees it.
// Needs no email to be sent. Runs with the server key, which Supabase provides; the code itself is the permission.
const URL_ = Deno.env.get('SUPABASE_URL')!
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' } })
const call = (path: string, method: string, body: unknown) => fetch(`${URL_}${path}`, { method, headers: { apikey: KEY, authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST') return reply(405, { error: 'Not allowed' })
  let input: { code?: unknown; password?: unknown }
  try { input = await request.json() } catch { return reply(400, { error: 'Not valid' }) }
  const code = typeof input.code === 'string' ? input.code.slice(0, 60) : ''
  const found = await call('/rest/v1/rpc/invite_check', 'POST', { p_code: code })
  if (!found.ok) { console.error('invite_check', found.status); return reply(500, { error: 'Please try again in a moment.' }) }
  const invite = await found.json() as { email: string; name: string; facility: string; existingUser: string | null; taken: boolean } | null
  if (!invite) return reply(404, { error: 'This code is wrong, already used or out of date. Ask for a new one.' })
  if (invite.taken) return reply(409, { error: 'This email already belongs to another account. Ask your administrator to use a different one.' })
  const person = { name: invite.name, facility: invite.facility, email: invite.email, existing: Boolean(invite.existingUser) }
  if (input.password === undefined) return reply(200, person)

  const password = typeof input.password === 'string' ? input.password : ''
  if (password.length < 10 || password.length > 72) return reply(400, { error: 'Choose a password of 10 to 72 characters.' })
  const saved = invite.existingUser
    ? await call(`/auth/v1/admin/users/${invite.existingUser}`, 'PUT', { password, email_confirm: true })
    : await call('/auth/v1/admin/users', 'POST', { email: invite.email, password, email_confirm: true })
  const user = await saved.json().catch(() => ({})) as { id?: string; msg?: string; message?: string }
  if (!saved.ok || !user.id) { console.error('save user', saved.status); return reply(400, { error: user.msg ?? user.message ?? 'The account could not be created.' }) }
  const used = await call('/rest/v1/rpc/invite_use', 'POST', { p_code: code, p_user: user.id })
  if (!used.ok || !(await used.json())) return reply(409, { error: 'This code was just used. Ask for a new one.' })
  return reply(200, person)
})
