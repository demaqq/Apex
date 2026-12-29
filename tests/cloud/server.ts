/**
 * A small stand-in for Supabase, for testing the shared system without the internet: real PostgreSQL with the real
 * migration, the real accept-invite function, and just enough of the sign-in and database addresses the app calls.
 * Run by run.sh. For tests only: tokens are kept in memory and passwords in plain text.
 */
import { spawn } from 'node:child_process'

const port = Number(process.env.CLOUD_PORT ?? 54399)
const SERVICE = 'test-service-key'
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
const json = (status: number, body: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })

function sql(text: string): Promise<{ out: string; error?: { code: string; message: string } }> {
  return new Promise((resolve) => {
    const child = spawn('psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-f', '-'])
    let out = ''; let err = ''
    child.stdout.on('data', (chunk) => { out += chunk }); child.stderr.on('data', (chunk) => { err += chunk })
    child.on('close', (code) => { const found = /(?:ERROR|FATAL):\s+(\w{5}): (.*)/.exec(err); resolve(code ? { out, error: { code: found?.[1] ?? 'XX000', message: found?.[2] ?? err } } : { out }) })
    child.stdin.end(text)
  })
}
const quote = (value: unknown) => `$q_${'x'}7$${String(value)}$q_${'x'}7$`

const passwords = new Map<string, string>()
const tokens = new Map<string, string>()
const refreshes = new Map<string, string>()
const issue = (user: string) => { const access = crypto.randomUUID(); const refresh = crypto.randomUUID(); tokens.set(access, user); refreshes.set(refresh, user); return { access_token: access, refresh_token: refresh, expires_in: 3600 } }

const VOID = new Set(['refresh_usage', 'pay_as_applicant'])
async function rpc(name: string, args: Record<string, unknown>, role: string, user = ''): Promise<Response> {
  if (!/^[a-z_]+$/.test(name)) return json(404, {})
  const list = Object.entries(args).map(([key, value]) => `${key.replace(/\W/g, '')} => ${value === null ? 'null' : typeof value === 'object' ? `${quote(JSON.stringify(value))}::jsonb` : typeof value === 'number' ? value : quote(value)}`).join(', ')
  const call = `public.${name}(${list})`
  const { out, error } = await sql(`begin; select set_config('request.jwt.claim.sub', '${user}', true) \\g /dev/null\nset local role ${role};\nselect ${VOID.has(name) ? `${call}` : `coalesce(to_json(${call})::text, 'null')`};\ncommit;`)
  if (error) return json(error.code === '42501' ? 403 : 400, error)
  return VOID.has(name) ? json(204, undefined) : new Response(out.trim(), { headers: { ...cors, 'content-type': 'application/json' } })
}

// The real function, given what Supabase gives it.
let acceptInvite: (request: Request) => Promise<Response> = async () => json(500, {})
;(globalThis as unknown as { Deno: unknown }).Deno = { env: { get: (name: string) => ({ SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_ROLE_KEY: SERVICE })[name] }, serve: (handler: typeof acceptInvite) => { acceptInvite = handler } }
await import('../../supabase/functions/accept-invite/index.ts')

Bun.serve({
  port, hostname: '127.0.0.1',
  async fetch(request: Request) {
    const { pathname, searchParams } = new URL(request.url)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (pathname === '/functions/v1/accept-invite') return acceptInvite(request)
    const bearer = (request.headers.get('authorization') ?? '').replace('Bearer ', '')
    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    if (pathname.startsWith('/rest/v1/rpc/')) {
      const name = pathname.slice(13)
      if (bearer === SERVICE) return rpc(name, body, 'service_role')
      if (bearer && !tokens.has(bearer)) return json(401, { message: 'JWT expired' })
      return rpc(name, body, bearer ? 'authenticated' : 'anon', tokens.get(bearer))
    }
    if (pathname === '/auth/v1/token') {
      if (searchParams.get('grant_type') === 'refresh_token') { const user = refreshes.get(String(body.refresh_token)); refreshes.delete(String(body.refresh_token)); return user ? json(200, issue(user)) : json(400, { error_code: 'refresh_token_not_found' }) }
      const { out } = await sql(`select id from auth.users where email = ${quote(body.email)};`)
      const id = out.trim()
      return id && passwords.get(id) === body.password ? json(200, issue(id)) : json(400, { error_code: 'invalid_credentials' })
    }
    if (pathname === '/auth/v1/logout') { tokens.delete(bearer); return json(204, undefined) }
    if (pathname.startsWith('/auth/v1/admin/users') && bearer === SERVICE) {
      const given = pathname.split('/')[5]
      const id = given || (await sql(`insert into auth.users (email) values (${quote(body.email)}) returning id;`)).out.trim()
      passwords.set(id, String(body.password))
      return json(200, { id })
    }
    return json(404, {})
  },
})
console.log(`stand-in for Supabase on ${port}`)
