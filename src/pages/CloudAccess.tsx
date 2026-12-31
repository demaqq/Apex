import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { usePageTitle } from '../lib/hooks'
import { ArrowRight, Eye, EyeOff, LockKeyhole } from 'lucide-react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Brand, Button } from '../components/ui'
import { acceptInvite, CloudError, type InvitePerson } from '../lib/cloud'
import { SIGNOUT_REASON_KEY } from '../lib/security'
import { ROLE_HOME, useHospital } from '../store/HospitalStore'

/** Sign-in pages of the shared system (built with a database; see lib/cloud). */
function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="login-page">
      <section className="login-story-panel">
        <Brand name="Northstar Cloud" tagline="CareOS" />
        <div>
          <h1>One hospital.<br />Every profession.<br /><span>One live record.</span></h1>
          <p>Wards, laboratory, imaging, pharmacy, theatres and administration share a single patient record. Your workspace follows your job.</p>
        </div>
        <small>Each hospital sees only its own records.</small>
      </section>
      <section className="login-access-panel">{children}</section>
    </main>
  )
}

function PasswordField({ label, value, onChange, autoComplete, hint }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string; hint?: string }) {
  const [shown, setShown] = useState(false)
  return (
    <label className="form-field">
      <span>{label}{hint && <small className="muted-text"> · {hint}</small>}</span>
      <div className="key-field">
        <input type={shown ? 'text' : 'password'} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={autoComplete} maxLength={72} required />
        <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Hide password' : 'Show password'}>{shown ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      </div>
    </label>
  )
}

const messageOf = (error: unknown) => error instanceof CloudError ? error.message : 'Something went wrong. Please try again.'

export function CloudLogin() {
  usePageTitle('Sign in')
  const { currentRole, cloudLogin, leaving, syncStatus } = useHospital()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reason, setReason] = useState<string | null>(null)
  useEffect(() => { try { setReason(sessionStorage.getItem(SIGNOUT_REASON_KEY)); sessionStorage.removeItem(SIGNOUT_REASON_KEY) } catch { /* ignore */ } }, [leaving])
  if (currentRole) return <Navigate to={ROLE_HOME[currentRole]} replace />
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || leaving) return
    setBusy(true); setError(''); setReason(null)
    setError(await cloudLogin(email, password, remember) ?? '')
    setBusy(false)
  }
  return (
    <Frame>
      <form className="login-card" onSubmit={submit}>
        <span className="login-kicker"><LockKeyhole size={13} />Secure staff access</span>
        <h2>Sign in</h2>
        <label className="form-field"><span>Email</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required /></label>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
        {leaving && <p className="form-notice" role="status">{syncStatus === 'offline' ? 'No connection. Your last changes are not saved yet: keep this page open.' : 'Saving your last changes…'}</p>}
        {reason && !error && <p className="form-notice" role="status">{reason}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <label className="remember-row"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />Keep me signed in on this device (not on shared computers)</label>
        <Button type="submit" size="lg" className="login-submit" disabled={busy || leaving}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={18} /></Button>
        <p className="login-lede">New here, or forgot your password? Ask your administrator for a sign-in code, then <Link to="/welcome" className="link-button">use it here</Link>.</p>
        <p className="login-lede">Running a clinic or hospital? <Link to="/plans" className="link-button">Build your plan and see the price</Link></p>
      </form>
    </Frame>
  )
}

/** A person turns their one-time code into an account and chooses their own password. */
export function Welcome() {
  usePageTitle('Set up your account')
  const { currentRole, cloudLogin } = useHospital()
  const navigate = useNavigate()
  const given = (useLocation().state as { code?: string } | null)?.code ?? ''
  const [code, setCode] = useState(given)
  const [person, setPerson] = useState<InvitePerson | null>(null)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const look = async (value: string) => {
    setBusy(true); setError('')
    try { setPerson(await acceptInvite(value)) } catch (failure) { setError(messageOf(failure)) }
    setBusy(false)
  }
  useEffect(() => { if (given) void look(given) }, [given])
  if (currentRole) return <Navigate to={ROLE_HOME[currentRole]} replace />
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!person) { await look(code); return }
    if (password.length < 10) { setError('Choose a password of at least 10 characters.'); return }
    if (password !== again) { setError('The two passwords are not the same.'); return }
    setBusy(true); setError('')
    try {
      await acceptInvite(code, password)
      const problem = await cloudLogin(person.email, password, false)
      if (problem) { navigate('/login'); return }
    } catch (failure) { setError(messageOf(failure)) }
    setBusy(false)
  }
  return (
    <Frame>
      <form className="login-card" onSubmit={submit}>
        <span className="login-kicker"><LockKeyhole size={13} />One-time sign-in code</span>
        <h2>{person ? `Welcome, ${person.name}` : 'Use your sign-in code'}</h2>
        {!person
          ? <label className="form-field"><span>Code</span><input className="mono" value={code} onChange={(event) => { setCode(event.target.value); setError('') }} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" required /></label>
          : <>
            <p className="login-lede">{person.facility}. You will sign in with <b>{person.email}</b>. {person.existing ? 'Choose a new password.' : 'Choose your password.'} Nobody else can see it.</p>
            <input type="hidden" name="username" autoComplete="username" value={person.email} readOnly />
            <PasswordField label="New password" value={password} onChange={(value) => { setPassword(value); setError('') }} autoComplete="new-password" hint="at least 10 characters" />
            <PasswordField label="Password again" value={again} onChange={(value) => { setAgain(value); setError('') }} autoComplete="new-password" />
          </>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button type="submit" size="lg" className="login-submit" disabled={busy}>{busy ? 'One moment…' : person ? 'Save and sign in' : 'Continue'}<ArrowRight size={18} /></Button>
        <p className="login-lede"><Link to="/login" className="link-button">Back to sign in</Link></p>
      </form>
    </Frame>
  )
}

/** Patient pages that only work in the demo so far. */
export function NotShared() {
  usePageTitle('Not available here')
  return (
    <Frame>
      <div className="login-card">
        <h2>Not open yet</h2>
        <p className="login-lede">Online patient visits are not available yet. Please call your clinic or hospital.</p>
        <p className="login-lede"><Link to="/login" className="link-button">Staff sign-in</Link></p>
      </div>
    </Frame>
  )
}
