import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { usePageTitle } from '../lib/hooks'
import { ArrowLeft, Check, Clock3, KeyRound, Pencil, RefreshCcw, Send } from 'lucide-react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { Brand, Button, Chip, Panel } from '../components/ui'
import { BillPanel } from '../components/PlanBill'
import { PayInvoice } from '../components/Onboarding'
import { PlanBuilder } from '../components/PlanBuilder'
import { departmentSeed } from '../data'
import { CLOUD, CloudError, rpc } from '../lib/cloud'
import { billFor, expectedUsage, money, moduleById, MODULES, PACKAGES, planFrom, tenantBill, type Plan } from '../lib/modules'
import { useHospital } from '../store/HospitalStore'
import type { Tenant } from '../types'

const TYPES: Tenant['type'][] = ['Clinic', 'Health centre', 'Hospital', 'Diagnostic centre']
const SIZES: Array<[keyof Plan['size'], string, string]> = [['users', 'Staff who will sign in', 'doctors, nurses, reception…'], ['visits', 'Patient visits per month', 'about how many'], ['beds', 'Beds', 'for inpatient wards']]

/** Public page: a clinic or hospital builds its plan, sees the monthly price and applies. No account needed. */
export default function Plans() {
  usePageTitle('Plans and pricing')
  const { state, currentRole, applyForPlan, loadPlans } = useHospital()
  const [sending, setSending] = useState(false)
  useEffect(() => { if (CLOUD && !currentRole) loadPlans().catch(() => undefined) }, [currentRole, loadPlans])
  const [plan, setPlan] = useState<Plan>(() => planFrom(PACKAGES[0]))
  const [packageId, setPackageId] = useState(PACKAGES[0].id)
  const [form, setForm] = useState({ name: '', type: PACKAGES[0].type as Tenant['type'], city: '', contactName: '', phone: '', email: '', message: '' })
  const [editing, setEditing] = useState<string | undefined>()
  const [reference, setReference] = useState('')
  const [view, setView] = useState<'build' | 'status'>('build')
  const [error, setError] = useState('')
  const [tried, setTried] = useState(false)
  const bill = useMemo(() => billFor(expectedUsage(plan), plan.off, state.pricing, 0, [], true), [plan, state.pricing])
  const problems = {
    name: form.name.trim().length < 3 ? 'Enter the facility’s name' : '',
    contactName: form.contactName.trim().length < 3 ? 'Enter your name' : '',
    phone: form.phone.replace(/\D/g, '').length < 9 ? 'Enter a phone number we can call' : '',
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ? '' : 'Enter a valid email',
    users: plan.size.users < 1 ? 'At least one' : '',
  }
  const wards = !plan.off.includes('wards')
  const field = (key: keyof typeof form, label: string, props: { type?: string; autoComplete?: string; placeholder?: string } = {}) => {
    const problem = tried ? problems[key as keyof typeof problems] : ''
    return <label className="form-field"><span>{label}{key in problems && <b> *</b>}</span><input {...props} value={form[key]} maxLength={120} aria-invalid={Boolean(problem)} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />{problem && <small className="field-error">{problem}</small>}</label>
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (Object.values(problems).some(Boolean)) { setError('Please complete the marked fields.'); return }
    setSending(true)
    let code: string | null = null
    let problem = 'Your application could not be sent. Please try again.'
    try { code = await applyForPlan({ ...form, size: packageId, plan }, editing) } catch (failure) { if (failure instanceof CloudError) problem = failure.message }
    setSending(false)
    if (!code) { setError(problem); return }
    setError(''); setTried(false); setEditing(undefined); setReference(code); setView('status'); window.scrollTo(0, 0)
  }

  /** A returned application is opened again with everything as it was. */
  const change = (tenant: Tenant) => {
    const application = tenant.application!
    setPlan({ off: tenant.offModules, departments: tenant.departments ?? [], size: { users: tenant.usage.users, beds: tenant.usage.beds, visits: tenant.usage.visits } })
    setPackageId(application.size)
    setForm({ name: tenant.name, type: tenant.type, city: tenant.city, contactName: application.contactName, phone: application.phone, email: application.email, message: application.message ?? '' })
    setEditing(application.reference); setView('build'); window.scrollTo(0, 0)
  }

  // The shared system shows one application at a time here; signed-in people have their plan in their workspace.
  if (CLOUD && currentRole) return <Navigate to="/" replace />

  return (
    <main className="plans-page">
      <header className="plans-head">
        <Brand name="Northstar Cloud" tagline="CareOS plans" />
        <nav><Button variant="secondary" size="sm" onClick={() => { setView(view === 'build' ? 'status' : 'build'); setEditing(undefined) }}>{view === 'build' ? 'Follow my application' : 'Build a plan'}</Button><Link to="/login" className="link-button"><ArrowLeft size={14} /> Sign in</Link></nav>
      </header>

      {view === 'status' ? <Status reference={reference} onReference={setReference} onChange={change} /> : <>
        <div className="plans-intro"><h1>Pay only for what your facility uses</h1><p>Choose your size, switch on the departments and services you have, and see your monthly price straight away.</p></div>
        <form className="plan-layout" onSubmit={submit} noValidate>
          <div className="plans-main">
            <Panel title={editing ? `Change application ${editing}` : 'Build your plan'}>
              <div className="panel-pad plan-modules">
                <PlanBuilder plan={plan} onChange={setPlan} packageId={packageId} departments={departmentSeed} onPackage={(id) => { setPackageId(id); setForm({ ...form, type: PACKAGES.find((item) => item.id === id)!.type }) }} />
                <div className="module-group">
                  <span className="detail-heading">4 · Your numbers</span>
                  <div className="form-grid form-grid-3">
                    {SIZES.filter(([key]) => key !== 'beds' || wards).map(([key, label, hint]) => <label key={key} className="form-field"><span>{label} <small className="muted-text">{hint}</small></span><input type="number" inputMode="numeric" min={0} value={plan.size[key] || ''} onChange={(event) => setPlan({ ...plan, size: { ...plan.size, [key]: Math.max(0, Math.round(Number(event.target.value) || 0)) } })} />{key === 'users' && problems.users && <small className="field-error">{problems.users}</small>}</label>)}
                  </div>
                  <p className="record-hint">An estimate is fine: once you are live, you are billed for what you really use.</p>
                </div>
              </div>
            </Panel>
            <Panel title="Apply">
              <div className="panel-pad">
                <div className="form-grid form-grid-2">
                  {field('name', 'Facility name')}
                  <label className="form-field"><span>Type</span><select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as Tenant['type'] })}>{TYPES.map((value) => <option key={value}>{value}</option>)}</select></label>
                  {field('city', 'City')}
                  {field('contactName', 'Your name', { autoComplete: 'name' })}
                  {field('phone', 'Phone', { type: 'tel', autoComplete: 'tel', placeholder: '+251 …' })}
                  {field('email', 'Email', { type: 'email', autoComplete: 'email' })}
                  <label className="form-field span-2"><span>Anything we should know? <small className="muted-text">optional</small></span><textarea rows={3} maxLength={500} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} /></label>
                </div>
                {error && <p className="form-error" role="alert">{error}</p>}
                <div className="panel-actions"><Button type="submit" icon={Send} disabled={sending}>{sending ? 'Sending…' : editing ? 'Send again' : 'Send application'}</Button></div>
                <p className="record-hint">You pay nothing now. Northstar Cloud reviews your plan first, then sends the invoice for the first month.</p>
              </div>
            </Panel>
          </div>
          <div className="plan-bill"><BillPanel bill={bill} currency={state.pricing.currency} title="Your monthly price" collapsed note="Worked out from what you switch on and the numbers you give. It changes as you choose." /></div>
          <div className="plans-total" aria-live="polite"><span>Per month, incl. VAT</span><strong>{money(bill.total, state.pricing.currency)}</strong></div>
        </form>
      </>}
    </main>
  )
}

const STEPS: Array<[string, Tenant['status'][]]> = [['Sent', []], ['Approval', ['Pending approval', 'Setup']], ['Payment', ['Awaiting payment', 'Payment review']], ['Live', ['Active', 'Trial']]]

function Status({ reference, onReference, onChange }: { reference: string; onReference: (value: string) => void; onChange: (tenant: Tenant) => void }) {
  const { state, payAsApplicant, loadPlans } = useHospital()
  const navigate = useNavigate()
  const [typed, setTyped] = useState(reference)
  const [canOpen, setCanOpen] = useState(false)
  const [busy, setBusy] = useState(CLOUD && Boolean(reference))
  const [problem, setProblem] = useState('')
  /** Shared system: runs a request and shows what went wrong, if anything. */
  const attempt = useCallback(async (work: () => Promise<unknown>) => {
    setBusy(true); setProblem('')
    try { await work() } catch (failure) { setProblem(failure instanceof CloudError ? failure.message : 'Please try again in a moment.') } finally { setBusy(false) }
  }, [])
  const refresh = useCallback(() => attempt(async () => setCanOpen((await loadPlans(reference)).canOpen)), [attempt, loadPlans, reference])
  useEffect(() => { if (CLOUD && reference) void refresh() }, [reference, refresh])
  const openWorkspace = () => attempt(async () => { const code = await rpc<string>('open_workspace', { p_reference: reference }, true); navigate('/welcome', { state: { code } }) })
  const tenant = state.tenants.find((item) => item.application && item.application.reference === reference)
  const invoices = tenant ? state.platformInvoices.filter((item) => item.tenantId === tenant.id) : []
  const step = tenant ? STEPS.findIndex(([, states]) => states.includes(tenant.status)) : -1
  const off = tenant?.offModules ?? []
  return (
    <div className="plans-status">
      <Panel title="Follow your application">
        <form className="panel-pad plans-lookup" onSubmit={(event) => { event.preventDefault(); onReference(typed.trim().toUpperCase()) }}>
          <label className="form-field"><span>Your reference</span><input className="mono" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="NC-XXXXXXXX" autoComplete="off" /></label>
          <Button type="submit" variant="secondary">Show</Button>
        </form>
        {busy && <p className="record-hint plans-notfound" role="status">Checking…</p>}
        {problem && <p className="form-error plans-notfound" role="alert">{problem}</p>}
        {reference && !tenant && !busy && !problem && <p className="form-error plans-notfound" role="alert">No application with this reference.</p>}
      </Panel>
      {tenant && <>
        <Panel title={tenant.name} action={<Chip tone={tenant.status === 'Active' ? 'success' : tenant.status === 'Suspended' ? 'danger' : 'warning'}>{tenant.status === 'Setup' ? 'Changes needed' : tenant.status}</Chip>}>
          <div className="panel-pad plans-progress">
            <p>Reference <b className="mono">{tenant.application!.reference}</b>. Keep it: you need it to follow your application and to pay.</p>
            {step >= 0 && <ol className="onboarding-steps">{STEPS.map(([label], index) => <li key={label} className={index < step || tenant.status === 'Active' ? 'done' : index === step ? 'current' : ''}><span>{index < step || tenant.status === 'Active' ? <Check size={14} /> : index + 1}</span>{label}</li>)}</ol>}
            {tenant.status === 'Pending approval' && <p><Clock3 size={15} /> Northstar Cloud is reviewing your plan. The invoice for the first month appears here once it is approved.</p>}
            {tenant.status === 'Setup' && <><p><b>Northstar Cloud asks for a change:</b> {tenant.application!.note}</p><div><Button icon={Pencil} onClick={() => onChange(tenant)}>Change my plan</Button></div></>}
            {CLOUD && !['Active', 'Trial'].includes(tenant.status) && <div><Button size="sm" variant="secondary" icon={RefreshCcw} disabled={busy} onClick={() => void refresh()}>Check again</Button></div>}
            {canOpen && <><p><b>Your workspace is ready.</b> Create the administrator account for {tenant.application!.email}. You then add your staff and give each a sign-in code.</p><div><Button icon={KeyRound} disabled={busy} onClick={() => void openWorkspace()}>Create administrator account</Button></div></>}
            {CLOUD && !busy && !canOpen && ['Active', 'Trial'].includes(tenant.status) && <p><b>Your workspace is open.</b> <Link to="/login" className="link-button">Sign in</Link></p>}
            {!CLOUD && tenant.status === 'Active' && <p><b>Payment confirmed.</b> Northstar Cloud will contact {tenant.application!.contactName} with your sign-in details.</p>}
            <p className="record-hint">{tenant.departments?.map((id) => departmentSeed.find((item) => item.id === id)?.name).filter(Boolean).join(' · ') || 'No clinical departments'}</p>
            <p className="record-hint">{MODULES.filter((item) => !off.includes(item.id)).map((item) => moduleById(item.id).name).join(' · ')}</p>
          </div>
        </Panel>
        {invoices.map((invoice) => <Panel key={invoice.id} title={invoice.description}><div className="panel-pad"><PayInvoice invoice={invoice} onPay={(method, payment) => void attempt(() => payAsApplicant(reference, invoice.id, method, payment))} /></div></Panel>)}
        {!invoices.length && <BillPanel bill={tenantBill(tenant, state, state.pricing)} currency={state.pricing.currency} title="Your monthly price" collapsed note="Worked out from what you switched on and the numbers you gave." />}
      </>}
    </div>
  )
}
