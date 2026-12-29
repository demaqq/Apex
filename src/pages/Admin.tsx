import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { AlertTriangle, Check, Hospital, KeyRound, LayoutGrid, Plus, Printer, RotateCcw, Save, Send, ShieldAlert, ShieldCheck, Trash2, UserCheck, UserPlus, X } from 'lucide-react'
import { formatDateTime } from '../lib/format'
import { CLOUD } from '../lib/cloud'
import { SignInCodeModal } from '../components/SignInCode'
import { Button, Chip, DepartmentIcon, Modal, PageHeader, Panel, PersonCell, Tabs } from '../components/ui'
import { departmentById, roleProfiles } from '../data'
import { ROLE_PERMISSIONS, useHospital } from '../store/HospitalStore'
import { DEFAULT_FEES, opdDepartments } from '../lib/reception'
import { nested } from '../lib/access'
import { CatalogueEditor } from '../components/CatalogueEditor'
import { BillSummary } from '../components/PlanBill'
import { DEFAULT_GRADE, gradeLabel, gradesFor, RESIDENT_YEARS } from '../lib/grades'
import { NetworkPanel } from '../components/NetworkPanel'
import { ServicesEditor } from '../components/ServicesEditor'
import { SecurityCenter } from '../components/SecurityCenter'
import { PlatformInvoices } from '../components/Onboarding'
import { PROFESSIONS } from '../lib/teaching'
import { followLinks } from '../lib/receiptShare'
import { isOn, lockedOn, MODULE_GROUPS, moduleById, isClinical, moduleForRole, MODULES, money, PACKAGES, withRequirements } from '../lib/modules'
import { DepartmentSwitches } from '../components/PlanBuilder'
import { activePositions, dutyWarnings, POSITIONS, positionById, positionPrivileges, SENSITIVE } from '../lib/positions'
import type { Grade, ModuleId, Profession, TeachingSettings, Department, DepartmentId, ExternalProvider, FacilitySettings, ReceptionFees, SocialChannels, InvestigationItem, Permission, PositionId, RoleId, StaffMember } from '../types'
import { NOT_BY_VIDEO, offersVideo, specialtyOf, TELE_CATEGORIES } from '../lib/telehealth'
import { loadIntegrations, PROVIDER_NAME, type Integrations } from '../lib/integrations'
import { TELE_PRICES } from '../lib/telePrices'

type View = 'facility' | 'users' | 'departments' | 'services' | 'investigations' | 'providers' | 'modules' | 'security' | 'integrations'

const PERMISSION_LABELS: Record<Permission, string> = {
  pricing: 'Set platform prices (provider only)', 'clinical-notes': 'Write history, examination, plans and assessments', triage: 'Triage patients', register: 'Register patients', vitals: 'Record observations', notes: 'Write clinical notes', prescribe: 'Prescribe and order',
  refer: 'Refer to specialists', transfer: 'Transfer and admit', discharge: 'Discharge patients', cosign: 'Co-sign trainee notes', results: 'Report lab and imaging results',
  administer: 'Give medicines', dispense: 'Verify and dispense medicines', beds: 'Manage beds', theatre: 'Run theatre lists', anaesthesia: 'Anaesthesia records',
  services: 'Physio, nutrition and blood bank', billing: 'Billing and payments', manage: 'Facility administration',
  'stock-receive': 'Receive stock deliveries', 'stock-adjust': 'Write off and adjust stock', 'formulary-edit': 'Edit medicines and prices', 'controlled-drugs': 'Release controlled medicines', 'records-export': 'Export patient lists', 'lab-catalogue': 'Edit the laboratory test catalogue', 'imaging-catalogue': 'Edit the imaging study catalogue',
}
const PERMISSION_GROUPS: Array<[string, Permission[]]> = [
  ['Clinical', ['triage', 'register', 'vitals', 'notes', 'clinical-notes', 'prescribe', 'refer', 'transfer', 'discharge', 'cosign']],
  ['Services', ['results', 'administer', 'dispense', 'beds', 'theatre', 'anaesthesia', 'services']],
  ['Office', ['billing', 'manage']],
  ['Sensitive — grant with care', SENSITIVE],
]
const CURRENCIES: FacilitySettings['currency'][] = ['ETB', 'USD', 'EUR', 'GBP', 'KES']
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export default function Admin() {
  const { state, can } = useHospital()
  const [view, setView] = useState<View>('facility')
  if (!can('manage')) return <Panel><p className="table-footnote">Only administrators can change facility settings.</p></Panel>
  const pending = state.staff.filter((member) => member.status === 'Pending approval').length

  return (
    <motion.div className="ops-page" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <PageHeader eyebrow="Administration" title={`Set up ${state.settings.name}`} description="Customise the system for your hospital or clinic: profile, people and access, departments, laboratory and imaging catalogues, partner facilities and modules. Every change is recorded in the audit log." />
      <Tabs<View> label="Administration" value={view} onChange={setView} options={[
        { value: 'facility', label: 'Facility' },
        { value: 'users', label: 'Users & access', count: pending || undefined },
        { value: 'departments', label: 'Departments', count: state.departments.filter((item) => item.active !== false).length },
        { value: 'services', label: 'Services & prices', count: state.services.filter((item) => item.status !== 'Live' && item.status !== 'Declined').length || undefined },
        { value: 'investigations', label: 'Investigations', count: state.investigations.length },
        { value: 'providers', label: 'Network & connections', count: state.providers.filter((item) => item.active).length || undefined },
        { value: 'security', label: 'Security', count: state.securityEvents.filter((event) => ['sign-in-failed', 'locked-out', 'unlock-failed', 'step-up-failed'].includes(event.type) && Date.now() - new Date(event.at).getTime() < 86_400_000).length || undefined },
        { value: 'integrations', label: 'Payments & SMS', count: (state.smsLog ?? []).filter((item) => item.status === 'Failed' && Date.now() - Date.parse(item.at) < 86_400_000).length || undefined },
        { value: 'modules', label: 'Plan & modules', count: state.platformInvoices.filter((item) => !item.tenantId && item.status === 'Issued').length || undefined },
      ]} />
      {view === 'facility' && <><TeachingSetting /><FacilityTab /><SocialChannelsPanel /></>}
      {view === 'users' && <UsersTab />}
      {view === 'departments' && <DepartmentsTab />}
      {view === 'services' && <ServicesEditor />}
      {view === 'security' && <SecurityCenter />}
      {view === 'investigations' && <InvestigationsTab />}
      {view === 'providers' && <ProvidersTab />}
      {view === 'integrations' && <IntegrationsTab />}
      {view === 'modules' && <ModulesTab />}
    </motion.div>
  )
}

/* ---------------- Payments & SMS ---------------- */

const ENV_PAYMENTS = `# Chapa (Ethiopia: telebirr, CBE Birr, M-Pesa, cards)
CHAPA_SECRET_KEY=CHASECK-…        # CHASECK_TEST-… for test mode
PAYMENT_CURRENCY=ETB
# or Stripe (international cards)
# STRIPE_SECRET_KEY=sk_live_…
# Prices the server charges (VAT inclusive), by service:
# TELEHEALTH_PRICES={"SV-15":{"name":"On-demand video visit","price":30}}`

const ENV_SMS = `# AfroMessage (Ethiopia)
AFROMESSAGE_TOKEN=…
AFROMESSAGE_IDENTIFIER_ID=…
AFROMESSAGE_SENDER=Northstar
# or Africa's Talking: AFRICASTALKING_USERNAME / AFRICASTALKING_API_KEY / AFRICASTALKING_SENDER_ID
# or Twilio: TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM
SMS_ALLOWED_PREFIXES=+251
ALLOWED_ORIGINS=https://care.your-hospital.et`

/** Live status of the hospital's payment gateway and SMS gateway, a test SMS, price checks and the SMS log. */
function IntegrationsTab() {
  const { state, sendTestSms } = useHospital()
  const [live, setLive] = useState<Integrations | null | undefined>(undefined)
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void loadIntegrations(true).then(setLive) }, [])
  const local = (id: string) => state.services.find((item) => item.id === id && item.active)?.price ?? TELE_PRICES[id]?.price
  const mismatches = live ? Object.entries(live.prices).filter(([id, price]) => local(id) !== undefined && Math.abs((local(id) ?? 0) - price) > 0.005) : []
  const log = state.smsLog ?? []
  return <>
    <div className="integration-grid">
      <Panel title="Online payments" action={live === undefined ? <Chip tone="neutral">Checking…</Chip> : live?.payments ? <Chip tone={live.payments.mode === 'live' ? 'success' : 'warning'}>{PROVIDER_NAME[live.payments.provider]} · {live.payments.mode === 'live' ? 'Live' : 'Test mode'}</Chip> : <Chip tone="neutral">Not connected</Chip>}>
        <div className="integration-body"><p className="record-hint">{live?.payments ? `Patients pay card and mobile-money fees on ${PROVIDER_NAME[live.payments.provider]}'s secure page in ${live.payments.currency}. A visit is booked only after the server verifies the payment with the provider.` : 'No gateway answers yet, so the patient portal runs in demo mode and charges nothing. Add the keys below to the server (never to the app) and redeploy.'}</p>
        {mismatches.length > 0 && <div className="inline-error" role="alert"><AlertTriangle size={16} />The server charges different prices from this price list: {mismatches.map(([id, price]) => `${id} ${price} (list ${local(id)})`).join(', ')}. Update TELEHEALTH_PRICES on the server.</div>}
        <pre className="integration-env">{ENV_PAYMENTS}</pre></div>
      </Panel>
      <Panel title="SMS" action={live === undefined ? <Chip tone="neutral">Checking…</Chip> : live?.sms ? <Chip tone="success">{PROVIDER_NAME[live.sms.provider]}</Chip> : <Chip tone="neutral">Not connected</Chip>}>
        <div className="integration-body"><p className="record-hint">Booking confirmations, queue and “doctor is ready” texts, reminders 24 hours and 1 hour before, replies to messages, cancellations and visit summaries. Only fixed message templates can be sent, to allowed country codes, with rate limits.</p>
        <div className="referral-reply"><input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+251 9…" aria-label="Test phone number" /><Button size="sm" icon={Send} disabled={!live?.sms || phone.replace(/\D/g, '').length < 9 || busy} onClick={async () => { setBusy(true); await sendTestSms(phone); setBusy(false) }}>Send test SMS</Button></div>
        <pre className="integration-env">{ENV_SMS}</pre></div>
      </Panel>
    </div>
    <Panel title="SMS log" action={<Chip tone="neutral">{log.length} messages</Chip>}>
      {log.length === 0 ? <p className="table-footnote admin-note">No SMS yet.</p> : <div className="table-wrap"><table className="data-table compact">
        <thead><tr><th>When</th><th>To</th><th>Message</th><th>Gateway</th><th>Status</th></tr></thead>
        <tbody>{log.slice(0, 50).map((item) => <tr key={item.id}><td>{formatDateTime(item.at)}</td><td className="mono">{item.to}</td><td>{item.template}{item.ref ? <small> · {item.ref}</small> : null}</td><td>{PROVIDER_NAME[item.provider] ?? item.provider}</td><td>{item.status === 'Sent' ? <Chip tone="success">Sent</Chip> : item.status === 'Failed' ? <Chip tone="danger">Failed</Chip> : <Chip tone="neutral">Demo — not sent</Chip>}{item.error ? <small> {item.error}</small> : null}</td></tr>)}</tbody>
      </table></div>}
    </Panel>
  </>
}

/* ---------------- Facility ---------------- */

const TEACHING_KINDS: TeachingSettings['kind'][] = ['Teaching hospital', 'University hospital', 'Teaching diagnostic centre', 'Teaching clinic']

/** The main switch: is this a teaching institution? Turning it on adds trainee ladders and assessments (billed per trainee). */
function TeachingSetting() {
  const { state, updateSettings, setModules } = useHospital()
  const on = isOn(state.settings, 'teaching')
  const off = state.settings.offModules ?? []
  const [form, setForm] = useState<TeachingSettings>(state.settings.teaching ?? { kind: state.settings.type === 'Hospital' ? 'Teaching hospital' : 'Teaching clinic', affiliation: '', professions: ['Medicine', 'Nursing'] })
  const dirty = JSON.stringify(form) !== JSON.stringify(state.settings.teaching)
  const toggleProfession = (profession: Profession) => setForm({ ...form, professions: form.professions.includes(profession) ? form.professions.filter((item) => item !== profession) : [...form.professions, profession] })
  return (
    <Panel className={`teaching-switch ${on ? 'on' : ''}`} title="Teaching institution" action={<label className="switch big-switch"><input type="checkbox" checked={on} onChange={() => { if (!on && !state.settings.teaching) updateSettings({ teaching: form }); setModules(on ? [...off, 'teaching'] : off.filter((id) => id !== 'teaching'), on ? 'switched off teaching' : 'switched on teaching') }} aria-label={`Teaching institution ${on ? 'on' : 'off'}`} /><span />{on ? 'On' : 'Off'}</label>}>
      <div className="panel-pad">
        <p className="table-footnote admin-note">For teaching hospitals, university hospitals and teaching diagnostic centres. Seniors assess the trainees below them in their own profession — residents assess interns, chief residents assess residents R1–R5, senior nurses assess junior and student nurses, and so on — with evidence taken from each trainee’s work in the records. Billed as the Teaching module plus {money(state.pricing.perTrainee ?? 0, state.pricing.currency)} per trainee assessed each month (incl. VAT).</p>
        {on && <>
          <div className="form-grid form-grid-3">
            <label className="form-field"><span>Type</span><select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as TeachingSettings['kind'] })}>{TEACHING_KINDS.map((value) => <option key={value}>{value}</option>)}</select></label>
            <label className="form-field span-2"><span>Affiliated university or college</span><input value={form.affiliation} onChange={(event) => setForm({ ...form, affiliation: event.target.value })} placeholder="e.g. College of Health Sciences" /></label>
          </div>
          <div className="form-field"><span>Professions trained here</span><div className="segmented wrap-segmented">{PROFESSIONS.map((profession) => <button key={profession} type="button" className={form.professions.includes(profession) ? 'on' : ''} onClick={() => toggleProfession(profession)}>{profession}</button>)}</div></div>
          <div className="panel-actions"><Button icon={Save} disabled={!dirty || !form.professions.length} onClick={() => updateSettings({ teaching: form })}>Save teaching set-up</Button></div>
        </>}
      </div>
    </Panel>
  )
}

/** Only the fields this form edits: other panels on the page save their own settings and must not be undone from here. */
const PROFILE_FIELDS = ['name', 'type', 'currency', 'city', 'country', 'tagline', 'phone', 'email', 'fees', 'opdRooms'] as const satisfies ReadonlyArray<keyof FacilitySettings>

function FacilityTab() {
  const { state, updateSettings } = useHospital()
  const [form, setForm] = useState(state.settings)
  const set = <K extends keyof FacilitySettings>(key: K, value: FacilitySettings[K]) => setForm({ ...form, [key]: value })
  const changed = PROFILE_FIELDS.filter((key) => JSON.stringify(form[key]) !== JSON.stringify(state.settings[key]))
  const dirty = changed.length > 0
  return (
    <Panel title="Facility profile" action={<Hospital size={17} className="muted-icon" />}>
      <div className="form-grid form-grid-3 admin-form">
        <label className="form-field"><span>Facility name <b>*</b></span><input value={form.name} onChange={(event) => set('name', event.target.value)} /></label>
        <label className="form-field"><span>Type</span><select value={form.type} onChange={(event) => set('type', event.target.value as FacilitySettings['type'])}>{['Hospital', 'Clinic', 'Health centre'].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="form-field"><span>Currency</span><select value={form.currency} onChange={(event) => set('currency', event.target.value as FacilitySettings['currency'])}>{CURRENCIES.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="form-field"><span>City</span><input value={form.city} onChange={(event) => set('city', event.target.value)} /></label>
        <label className="form-field"><span>Country</span><input value={form.country} onChange={(event) => set('country', event.target.value)} /></label>
        <label className="form-field"><span>Tagline</span><input value={form.tagline} onChange={(event) => set('tagline', event.target.value)} /></label>
        <label className="form-field"><span>Phone</span><input value={form.phone} onChange={(event) => set('phone', event.target.value)} placeholder="+251 …" /></label>
        <label className="form-field"><span>Email</span><input type="email" value={form.email} onChange={(event) => set('email', event.target.value)} /></label>
      </div>
      <p className="table-footnote admin-note">The name appears in the sidebar, page titles and printed summaries. Prices across billing and pharmacy are shown in the chosen currency.</p>
      <span className="detail-heading admin-sub">Reception fees</span>
      <div className="form-grid form-grid-3 admin-form">
        {([['cardNew', 'New patient card'], ['cardReturn', 'Returning patient card'], ['opd', 'OPD consultation'], ['specialistOpd', 'Specialist OPD consultation'], ['emergency', 'Emergency assessment'], ['admissionDeposit', 'Admission deposit']] as Array<[keyof ReceptionFees, string]>).map(([key, label]) => (
          <label key={key} className="form-field"><span>{label} <small className="muted-text">{form.currency}</small></span><input type="number" min={0} step="0.5" value={(form.fees ?? DEFAULT_FEES)[key]} onChange={(event) => set('fees', { ...(form.fees ?? DEFAULT_FEES), [key]: Math.max(0, Number(event.target.value)) })} /></label>
        ))}
      </div>
      <span className="detail-heading admin-sub">OPD consultation rooms</span>
      <div className="form-grid form-grid-4 admin-form">
        {opdDepartments(state.departments).map((dept) => (
          <label key={dept.id} className="form-field"><span>{dept.name}</span><input type="number" min={1} max={20} value={form.opdRooms?.[dept.id] ?? 3} onChange={(event) => set('opdRooms', { ...(form.opdRooms ?? {}), [dept.id]: Math.min(20, Math.max(1, Math.floor(Number(event.target.value) || 1))) })} /></label>
        ))}
      </div>
      <div className="panel-actions admin-actions"><Button variant="ghost" icon={RotateCcw} disabled={!dirty} onClick={() => setForm(state.settings)}>Undo changes</Button><Button icon={Save} disabled={!dirty || !form.name.trim()} onClick={() => updateSettings(Object.fromEntries(changed.map((key) => [key, key === 'name' ? form.name.trim() : form[key]])))}>Save profile</Button></div>
    </Panel>
  )
}

/* ---------------- Social channels ---------------- */

const SOCIAL_FIELDS: Array<[keyof SocialChannels, string, string]> = [
  ['telegramChannel', 'Telegram channel', '@yourhospital or t.me/yourhospital'],
  ['telegramBot', 'Telegram bot', '@YourHospitalBot'],
  ['telegramGroup', 'Telegram group', 't.me/+invite or @group'],
  ['whatsappChannel', 'WhatsApp channel', 'https://whatsapp.com/channel/…'],
  ['whatsappNumber', 'WhatsApp business number', '+251 9…'],
  ['facebook', 'Facebook page', 'facebook.com/yourhospital'],
  ['instagram', 'Instagram', 'instagram.com/yourhospital'],
  ['tiktok', 'TikTok', 'tiktok.com/@yourhospital'],
]

function SocialChannelsPanel() {
  const { state, updateSettings } = useHospital()
  const saved = state.settings.social ?? {}
  const [form, setForm] = useState<SocialChannels>(saved)
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)
  const links = followLinks(form, 'receipt_whatsapp')
  const bad = SOCIAL_FIELDS.filter(([key]) => form[key] && typeof form[key] === 'string' && (form[key] as string).trim() && !links.some((link) => link.id === key))
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0)
  const sent = state.invoices.flatMap((inv) => inv.sent ?? []).filter((item) => new Date(item.at) >= monthStart)
  return (
    <Panel title="Social channels on receipts" action={<Send size={17} className="muted-icon" />}>
      <p className="table-footnote admin-note">Reception and billing can send receipts to the patient’s own WhatsApp or Telegram. Each message ends with the channels below, so every receipt invites the patient to follow you. Bot links carry a start code (receipt_whatsapp, receipt_telegram, queue_ticket) so your bot can count subscribers by source; they never identify the patient.</p>
      <div className="form-grid form-grid-3 admin-form">
        {SOCIAL_FIELDS.map(([key, label, placeholder]) => <label key={key} className="form-field"><span>{label}</span><input value={(form[key] as string | undefined) ?? ''} onChange={(event) => setForm({ ...form, [key]: event.target.value })} placeholder={placeholder} aria-invalid={bad.some(([k]) => k === key) || undefined} /></label>)}
      </div>
      {bad.length > 0 && <div className="inline-error" role="alert"><AlertTriangle size={16} />Not a valid link, so left out: {bad.map(([, label]) => label).join(', ')}.</div>}
      <div className="form-grid form-grid-2 admin-form">
        <label className="check-row"><input type="checkbox" checked={form.inReceipts !== false} onChange={(event) => setForm({ ...form, inReceipts: event.target.checked })} /><span>Add the links to receipts</span></label>
        <label className="check-row"><input type="checkbox" checked={Boolean(form.onTicket)} onChange={(event) => setForm({ ...form, onTicket: event.target.checked })} /><span>Print a scan-to-follow code on the queue ticket</span></label>
      </div>
      {links.length > 0 && <div className="social-preview"><b>Patients will see</b><span>Stay in touch for health tips, results and news:</span>{links.map((link) => <span key={link.id}>{link.label}: <a href={link.url} target="_blank" rel="noreferrer">{link.url}</a></span>)}</div>}
      <p className="table-footnote admin-note">Receipts sent this month: <b>{sent.filter((item) => item.channel === 'WhatsApp').length}</b> by WhatsApp, <b>{sent.filter((item) => item.channel === 'Telegram').length}</b> by Telegram.</p>
      <div className="panel-actions admin-actions"><Button variant="ghost" icon={RotateCcw} disabled={!dirty} onClick={() => setForm(saved)}>Undo changes</Button><Button icon={Save} disabled={!dirty} onClick={() => updateSettings({ social: Object.fromEntries(Object.entries(form).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]).filter(([, value]) => value !== '')) as SocialChannels })}>Save channels</Button></div>
    </Panel>
  )
}

/* ---------------- Users & access ---------------- */

function UsersTab() {
  const [codeFor, setCodeFor] = useState<StaffMember | null>(null)
  const { state, approveStaff, setStaffSuspended, setStaffPermissions, createStaff , setUnlock } = useHospital()
  const [editing, setEditing] = useState<StaffMember | null>(null)
  const [adding, setAdding] = useState(false)
  const pending = state.staff.filter((member) => member.status === 'Pending approval')
  const accounts = state.staff.filter((member) => member.status !== 'Pending approval')
  const accessLabel = (member: StaffMember) => {
    if (member.suspended) return <Chip tone="danger">Suspended</Chip>
    if (!member.roleId) return <Chip tone="neutral">Directory only</Chip>
    return <>
      {member.permissions ? <Chip tone="warning">Custom · {member.permissions.length} permissions</Chip> : <Chip tone="success">Standard {roleProfiles[member.roleId].shortTitle.toLowerCase()}</Chip>}
      {activePositions(member).map((p) => <Chip key={p.id} tone="accent">{positionById(p.id)?.title}{p.until ? ` · until ${p.until}` : ''}</Chip>)}
    </>
  }

  return <>
    <Panel title="Access requests" action={<Chip tone={pending.length ? 'warning' : 'neutral'}>{pending.length} waiting</Chip>}>
      {pending.length === 0 && <p className="table-footnote admin-note">No one is waiting. {CLOUD ? 'Add new staff below, then give each a sign-in code.' : 'New staff request access from the sign-in screen, or you can add them below.'}</p>}
      <div className="card-grid admin-cards">
        {pending.map((member) => (
          <article key={member.id} className="work-card priority-urgent">
            <header><PersonCell name={member.name} detail={member.email} /></header>
            <p className="work-card-reason">Requests <b>{member.role}</b>{member.roleId ? ` (${roleProfiles[member.roleId].shortTitle} workspace)` : ''} in {departmentById(state.departments, member.department).name}.{member.specialty && member.specialty !== member.role ? ` ${member.specialty}.` : ''}</p>
            <footer><small>Licence: {member.license}</small><div><Button size="sm" variant="ghost" icon={X} onClick={() => setStaffSuspended(member.id, true)}>Decline</Button><Button size="sm" variant="secondary" icon={KeyRound} onClick={() => setEditing(member)}>Set access</Button><Button size="sm" icon={UserCheck} onClick={() => approveStaff(member.id)}>Approve</Button></div></footer>
          </article>
        ))}
      </div>
    </Panel>

    <PositionsPanel />

    <Panel title="Accounts and access levels" action={<Button size="sm" icon={UserPlus} onClick={() => setAdding(true)}>Add user</Button>}>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Name</th><th>Workspace</th><th>Department</th><th>Access</th>{!CLOUD && <th>Quick unlock</th>}<th aria-label="Actions" /></tr></thead>
          <tbody>
            {accounts.map((member) => (
              <tr key={member.id}>
                <td><PersonCell name={member.name} detail={member.email} /></td>
                <td>{member.role}{member.roleId && <small>{roleProfiles[member.roleId].shortTitle} workspace</small>}</td>
                <td><span className="inline-icon"><DepartmentIcon id={member.department} size={14} />{departmentById(state.departments, member.department).shortName}</span></td>
                <td>{accessLabel(member)}</td>
                {!CLOUD && <td>{member.unlock ? <><Chip tone="success">{member.unlock.method === 'Phone digits' ? 'Phone digits' : member.unlock.method}</Chip><button type="button" className="link-button" onClick={() => setUnlock(member.id, null)} aria-label={`Reset quick unlock for ${member.name}`}>Reset</button></> : <Chip tone="neutral">Not set</Chip>}</td>}
                <td className="row-actions">
                  {CLOUD && member.roleId && !member.suspended && <Button size="sm" variant="secondary" icon={KeyRound} onClick={() => setCodeFor(member)} aria-label={`Sign-in code for ${member.name}`}>Sign-in code</Button>}
                  {member.roleId && member.roleId !== 'administrator' && <Button size="sm" variant="secondary" icon={KeyRound} onClick={() => setEditing(member)}>Access</Button>}
                  {member.roleId !== 'administrator' && <Button size="sm" variant={member.suspended ? 'primary' : 'ghost'} onClick={() => setStaffSuspended(member.id, !member.suspended)}>{member.suspended ? 'Reactivate' : 'Suspend'}</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="table-footnote">Suspended and unapproved accounts cannot sign in. Administrators never have access to patient records.</p>
    </Panel>

    {editing && <AccessModal member={editing} onClose={() => setEditing(null)} onSave={(list) => { setStaffPermissions(editing.id, list); setEditing(null) }} />}
    {codeFor && <SignInCodeModal name={codeFor.name} email={codeFor.email} staffId={codeFor.id} onClose={() => setCodeFor(null)} />}
    {adding && <AddUserModal onClose={() => setAdding(false)} onSave={(input) => { createStaff(input); setAdding(false) }} />}
  </>
}

/* ---------------- Sensitive positions ---------------- */

function PositionsPanel() {
  const { state, removePosition } = useHospital()
  const [assigning, setAssigning] = useState<PositionId | null>(null)
  const eligible = state.staff.filter((member) => member.roleId && member.roleId !== 'administrator' && member.status !== 'Pending approval' && !member.suspended)
  return (
    <Panel title="Sensitive roles and privileges" action={<ShieldAlert size={17} className="muted-icon" />}>
      <p className="table-footnote admin-note">These posts carry privileges that move stock, release controlled medicines or export patient data. Only the administrator can give or take them, every change goes into the audit log, and acting cover can end on a set date.</p>
      <div className="position-grid">
        {POSITIONS.map((position) => {
          const holders = state.staff.filter((member) => activePositions(member).some((p) => p.id === position.id))
          return (
            <article key={position.id} className="position-card">
              <header><b>{position.title}</b><Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setAssigning(position.id)}>Assign</Button></header>
              <p>{position.description}</p>
              <div className="position-privs">{position.privileges.map((perm) => <span key={perm} className={SENSITIVE.includes(perm) ? 'sensitive' : ''}>{PERMISSION_LABELS[perm]}</span>)}</div>
              <ul className="position-holders">
                {holders.length === 0 && <li className="muted-text">No one assigned</li>}
                {holders.map((member) => {
                  const assignment = activePositions(member).find((p) => p.id === position.id)!
                  return <li key={member.id}><PersonCell name={member.name} detail={`${member.role}${assignment.until ? ` · acting until ${assignment.until}` : ''}`} /><Button size="sm" variant="ghost" icon={X} aria-label={`Remove ${member.name} from ${position.title}`} onClick={() => removePosition(member.id, position.id)}>Remove</Button></li>
                })}
              </ul>
            </article>
          )
        })}
      </div>
      {assigning && <AssignPositionModal position={assigning} people={eligible} onClose={() => setAssigning(null)} />}
    </Panel>
  )
}

function AssignPositionModal({ position, people, onClose }: { position: PositionId; people: StaffMember[]; onClose: () => void }) {
  const { assignPosition } = useHospital()
  const def = positionById(position)!
  const [staffId, setStaffId] = useState('')
  const [temporary, setTemporary] = useState(false)
  const [until, setUntil] = useState('')
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState(false)
  const member = people.find((item) => item.id === staffId)
  const resulting = member ? [...new Set([...(member.permissions ?? (member.roleId ? ROLE_PERMISSIONS[member.roleId] : [])), ...positionPrivileges(member), ...def.privileges])] : []
  const warnings = dutyWarnings(resulting)
  const valid = member && confirm && (!temporary || (until && new Date(until).getTime() > Date.now()))
  return (
    <Modal open onClose={onClose} title={`Assign ${def.title}`} subtitle={def.description} size="md">
      <div className="position-privs">{def.privileges.map((perm) => <span key={perm} className={SENSITIVE.includes(perm) ? 'sensitive' : ''}>{PERMISSION_LABELS[perm]}</span>)}</div>
      <div className="form-grid form-grid-2">
        <label className="form-field span-2"><span>Person <b>*</b></span><select value={staffId} onChange={(event) => setStaffId(event.target.value)}><option value="">Choose a staff member…</option>{people.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.role}</option>)}</select></label>
        <label className="remember-row span-2"><input type="checkbox" checked={temporary} onChange={(event) => setTemporary(event.target.checked)} />Acting cover — ends automatically</label>
        {temporary && <label className="form-field"><span>Ends on <b>*</b></span><input type="date" value={until} onChange={(event) => setUntil(event.target.value)} /></label>}
        <label className="form-field span-2"><span>Reason or reference</span><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Appointment letter HR-2026-114, annual leave cover" /></label>
      </div>
      {member && member.roleId === 'nurse' && def.privileges.includes('controlled-drugs') && <div className="inline-error"><AlertTriangle size={16} />Nurses usually give controlled medicines on the ward; releasing them from the pharmacy is normally a pharmacist’s duty.</div>}
      {warnings.map((warning) => <p key={warning} className="record-alerts"><span className="warning"><AlertTriangle size={14} />{warning}</span></p>)}
      <label className="remember-row confirm-row"><input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />I confirm {member ? member.name : 'this person'} is authorised for these privileges.</label>
      <div className="modal-footer"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button icon={ShieldCheck} disabled={!valid} onClick={() => { assignPosition(staffId, position, temporary ? until : undefined, note.trim() || undefined); onClose() }}>Assign</Button></div>
    </Modal>
  )
}

function AccessModal({ member, onClose, onSave }: { member: StaffMember; onClose: () => void; onSave: (permissions: Permission[]) => void }) {
  const defaults = member.roleId ? ROLE_PERMISSIONS[member.roleId] : []
  const [list, setList] = useState<Permission[]>(member.permissions ?? defaults)
  const toggle = (permission: Permission) => setList((current) => current.includes(permission) ? current.filter((item) => item !== permission) : [...current, permission])
  return (
    <Modal open onClose={onClose} title={`Access for ${member.name}`} subtitle={`${member.role}${member.roleId ? ` (${roleProfiles[member.roleId].shortTitle} workspace)` : ''} · start from the role’s standard access, then adjust`} size="md">
      {PERMISSION_GROUPS.map(([group, permissions]) => (
        <div key={group} className={`perm-group ${group.startsWith('Sensitive') ? 'sensitive' : ''}`}>
          <span className="detail-heading">{group}</span>
          <div className="perm-grid">{permissions.filter((permission) => permission !== 'manage').map((permission) => (
            <label key={permission} className={`perm ${list.includes(permission) ? 'on' : ''}`}><input type="checkbox" checked={list.includes(permission)} onChange={() => toggle(permission)} />{PERMISSION_LABELS[permission]}{defaults.includes(permission) && <small>standard</small>}</label>
          ))}</div>
        </div>
      ))}
      {activePositions(member).length > 0 && <p className="table-footnote">Also holds: {activePositions(member).map((p) => positionById(p.id)?.title).join(', ')} — those privileges are added on top.</p>}
      {dutyWarnings([...list, ...positionPrivileges(member)]).map((warning) => <p key={warning} className="record-alerts"><span className="warning"><AlertTriangle size={14} />{warning}</span></p>)}
      <div className="modal-footer"><Button variant="ghost" icon={RotateCcw} onClick={() => setList(defaults)}>Reset to standard</Button><div className="footer-actions"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button icon={Check} onClick={() => onSave(list)}>Save access</Button></div></div>
    </Modal>
  )
}

function AddUserModal({ onClose, onSave }: { onClose: () => void; onSave: (input: Omit<StaffMember, 'id' | 'onDuty' | 'pager' | 'email' | 'phone' | 'license'> & { email?: string; phone?: string }) => void }) {
  const { state } = useHospital()
  const [name, setName] = useState('')
  const [roleId, setRoleId] = useState<RoleId>('nurse')
  const [department, setDepartment] = useState<DepartmentId>(state.departments[0]?.id ?? 'emergency')
  const [specialty, setSpecialty] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [grade, setGrade] = useState<Grade | ''>('')
  const [year, setYear] = useState(1)
  const grades = gradesFor(roleId)
  const chosen = grades.find((item) => item.id === grade)?.id ?? DEFAULT_GRADE[roleId]
  const emailTaken = CLOUD && state.staff.some((member) => member.email.toLowerCase() === email.trim().toLowerCase())
  const valid = name.trim().split(/\s+/).length >= 2 && (!CLOUD || (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) && !emailTaken))
  return (
    <Modal open onClose={onClose} title="Add a user" subtitle="Accounts you add are approved straight away" size="md">
      <div className="form-grid form-grid-2">
        <label className="form-field"><span>Full name <b>*</b></span><input value={name} onChange={(event) => setName(event.target.value)} /></label>
        {CLOUD && <label className="form-field"><span>Email <b>*</b> <small className="muted-text">they sign in with it</small></span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />{emailTaken && <small className="field-error">Someone here already uses this email</small>}</label>}
        {CLOUD && <label className="form-field"><span>Phone</span><input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>}
        <label className="form-field"><span>Workspace</span><select value={roleId} onChange={(event) => setRoleId(event.target.value as RoleId)}>{(Object.keys(roleProfiles) as RoleId[]).filter((id) => id !== 'administrator' && id !== 'provider' && (!moduleForRole(id) || isOn(state.settings, moduleForRole(id)!.id))).map((id) => <option key={id} value={id}>{roleProfiles[id].title}</option>)}</select></label>
        <label className="form-field"><span>Department</span><select value={department} onChange={(event) => setDepartment(event.target.value)}>{state.departments.filter((item) => item.active !== false).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="form-field"><span>Specialty or unit</span><input value={specialty} onChange={(event) => setSpecialty(event.target.value)} /></label>
        {grades.length > 0 && <label className="form-field"><span>Grade</span><select value={chosen} onChange={(event) => setGrade(event.target.value as Grade)}>{grades.map((item) => <option key={item.id}>{item.id}</option>)}</select></label>}
        {chosen === 'Resident' && <label className="form-field"><span>Residency year</span><select value={year} onChange={(event) => setYear(Number(event.target.value))}>{RESIDENT_YEARS.map((value) => <option key={value} value={value}>R{value}</option>)}</select></label>}
      </div>
      <div className="modal-footer"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button icon={UserPlus} disabled={!valid} onClick={() => onSave({ ...(CLOUD ? { email: email.trim().toLowerCase(), phone: phone.trim() } : {}), name: name.trim(), roleId, role: chosen ? gradeLabel(chosen, chosen === 'Resident' ? year : undefined) : roleProfiles[roleId].title, ...(chosen ? { grade: chosen, ...(chosen === 'Resident' ? { residentYear: year } : {}) } : {}), department, specialty: specialty.trim() || roleProfiles[roleId].title, shift: 'Day · 07:00–15:00', status: 'Active' })}>Add user</Button></div>
    </Modal>
  )
}

/* ---------------- Departments ---------------- */

const blankDepartment = (): Department => ({ id: '', name: '', shortName: '', lead: '', onCall: '', phone: '', capacity: 10, occupied: 0, targetWait: 30, averageWait: 0, color: '#2dd4bf', description: '', services: [], zone: '', active: true })

function DepartmentsTab() {
  const { state, saveDepartment, removeDepartment } = useHospital()
  const [editing, setEditing] = useState<Department | null>(null)
  const [confirm, setConfirm] = useState<Department | null>(null)
  const patientsIn = (id: string) => state.serverCounts ? state.serverCounts.here[id] ?? 0 : state.patients.filter((patient) => patient.department === id && patient.status !== 'discharged').length
  return <>
    <Panel title="Departments and units" action={<Button size="sm" icon={Plus} onClick={() => setEditing(blankDepartment())}>Add department</Button>}>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Department</th><th>Units</th><th className="num">Beds</th><th className="num">Active patients</th><th>Status</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {nested(state.departments).map((item) => (
              <tr key={item.id} className={item.active === false ? 'muted-row' : ''}>
                <td className={item.parent ? 'unit-row' : ''}><span className="inline-icon">{item.parent && <span className="unit-branch">↳</span>}<DepartmentIcon id={item.id} size={15} /><b>{item.name}</b></span><small>{[item.parent && `unit of ${state.departments.find((d) => d.id === item.parent)?.name}`, item.zone, item.lead && `lead ${item.lead}`].filter(Boolean).join(' · ')}</small></td>
                <td className="wrap">{item.services.map((service) => <Chip key={service} tone="neutral">{service}</Chip>)}</td>
                <td className="num">{item.capacity}</td>
                <td className="num">{patientsIn(item.id)}</td>
                <td>{item.active === false ? <Chip tone="neutral">Inactive</Chip> : <Chip tone="success">Active</Chip>} {offersVideo(item) && <Chip tone="accent">Video visits</Chip>}</td>
                <td className="row-actions">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(item)}>Edit</Button>
                  {item.active === false ? <Button size="sm" onClick={() => saveDepartment({ ...item, active: true })}>Reactivate</Button> : <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirm(item)}>Remove</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="table-footnote">A department with patients, staff or wards is deactivated rather than deleted, so records stay intact.</p>
    </Panel>
    {editing && <DepartmentModal department={editing} onClose={() => setEditing(null)} onSave={(department) => { saveDepartment(department); setEditing(null) }} />}
    {confirm && (
      <Modal open onClose={() => setConfirm(null)} title={`Remove ${confirm.name}?`} subtitle="It disappears from menus, orders and sign-in choices" size="sm">
        <div className="confirm-copy warning"><span><AlertTriangle size={22} /></span><p>{patientsIn(confirm.id) ? `${patientsIn(confirm.id)} patients are still active here, so it will be deactivated instead.` : 'If staff or wards still belong to it, it will be deactivated instead of deleted.'}</p></div>
        <div className="modal-footer"><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" icon={Trash2} onClick={() => { removeDepartment(confirm.id); setConfirm(null) }}>Remove</Button></div>
      </Modal>
    )}
  </>
}

function DepartmentModal({ department, onClose, onSave }: { department: Department; onClose: () => void; onSave: (department: Department) => void }) {
  const { state } = useHospital()
  const isNew = !department.id
  const [form, setForm] = useState(department)
  const [units, setUnits] = useState(department.services.join(', '))
  const set = <K extends keyof Department>(key: K, value: Department[K]) => setForm({ ...form, [key]: value })
  const id = isNew ? slug(form.name) : form.id
  const clash = isNew && state.departments.some((item) => item.id === id)
  const valid = form.name.trim().length > 2 && !clash && form.capacity > 0
  return (
    <Modal open onClose={onClose} title={isNew ? 'Add a department' : `Edit ${department.name}`} subtitle="Departments organise staff, beds, referrals and orders" size="md">
      <div className="form-grid form-grid-2">
        <label className="form-field"><span>Name <b>*</b></span><input value={form.name} onChange={(event) => set('name', event.target.value)} placeholder="e.g. Ophthalmology" /></label>
        <label className="form-field"><span>Short name</span><input value={form.shortName} onChange={(event) => set('shortName', event.target.value)} placeholder="e.g. Eye" /></label>
        <label className="form-field"><span>Clinical lead</span><input value={form.lead} onChange={(event) => set('lead', event.target.value)} /></label>
        <label className="form-field"><span>Location</span><input value={form.zone} onChange={(event) => set('zone', event.target.value)} placeholder="e.g. Level 2 · East" /></label>
        <label className="form-field"><span>Beds or spaces</span><input type="number" min={1} value={form.capacity} onChange={(event) => set('capacity', Number(event.target.value))} /></label>
        <label className="form-field"><span>Extension</span><input value={form.phone} onChange={(event) => set('phone', event.target.value)} /></label>
        <label className="form-field span-2"><span>Units <small className="muted-text">comma separated</small></span><input value={units} onChange={(event) => setUnits(event.target.value)} placeholder="Outpatient clinic, Procedure room" /></label>
        <label className="form-field"><span>Colour</span><input type="color" value={form.color} onChange={(event) => set('color', event.target.value)} /></label>
        <label className="form-field"><span>Part of <small className="muted-text">for a unit inside a department</small></span><select value={form.parent ?? ''} onChange={(event) => set('parent', (event.target.value || undefined) as DepartmentId | undefined)}><option value="">— A department on its own —</option>{state.departments.filter((item) => item.id !== form.id && !item.parent && item.active !== false && !['laboratory', 'radiology', 'pharmacy'].includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      {!NOT_BY_VIDEO.includes(id) && <label className="remember-row"><input type="checkbox" checked={offersVideo({ ...form, id, active: true })} onChange={(event) => set('telemedicine', event.target.checked)} />Offer video visits on the patient portal <small className="muted-text">({specialtyOf({ ...form, id }).category === 'other' ? 'listed under Other clinics' : `listed under ${TELE_CATEGORIES.find((item) => item.id === specialtyOf({ ...form, id }).category)?.label}`})</small></label>}
      {form.parent && <p className="table-footnote">Staff signed in to {state.departments.find((item) => item.id === form.parent)?.name} will also see this unit’s patients.</p>}
      {clash && <div className="inline-error" role="alert"><AlertTriangle size={16} />A department with this name already exists.</div>}
      <div className="modal-footer"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button icon={Save} disabled={!valid} onClick={() => onSave({ ...form, id, name: form.name.trim(), shortName: form.shortName.trim() || form.name.trim(), description: form.description || form.name.trim(), services: units.split(',').map((unit) => unit.trim()).filter(Boolean) })}>{isNew ? 'Add department' : 'Save'}</Button></div>
    </Modal>
  )
}

/* ---------------- Investigations ---------------- */

function InvestigationsTab() {
  const [kind, setKind] = useState<InvestigationItem['kind']>('Laboratory')
  return <>
    <Tabs<InvestigationItem['kind']> label="Catalogue" value={kind} onChange={setKind} options={[{ value: 'Laboratory', label: 'Laboratory tests' }, { value: 'Imaging', label: 'Imaging studies' }]} />
    <CatalogueEditor key={kind} kind={kind} />
    <p className="table-footnote">The laboratory head and the head of imaging can also edit their own catalogue. Assign those posts under Users &amp; access.</p>
  </>
}

/* ---------------- Referral partners ---------------- */

function ProvidersTab() {
  const { state, saveProvider, removeProvider } = useHospital()
  const [editing, setEditing] = useState<ExternalProvider | null>(null)
  return <>
    <NetworkPanel />
    <Panel title="Offline partners (printed requests)" action={<Button size="sm" icon={Plus} onClick={() => setEditing({ id: '', name: '', type: 'Diagnostic centre', connection: 'printout', services: ['Laboratory'], notes: '', phone: '', address: '', active: true })}>Add partner</Button>}>
      <div className="integration-note"><Printer size={18} /><div><b>Printed requests</b><span>For facilities not on the network: the request is printed and the patient takes it; the result is typed in when it comes back.</span></div><Chip tone="success">Active</Chip></div>
      {state.providers.length === 0
        ? <p className="table-footnote admin-note">No partners added yet.</p>
        : <div className="card-grid admin-cards">
          {state.providers.map((provider) => (
            <article key={provider.id} className={`work-card ${provider.active ? '' : 'muted-row'}`}>
              <header><b>{provider.name}</b>{provider.active ? <Chip tone="success">Active</Chip> : <Chip tone="neutral">Inactive</Chip>}</header>
              <p className="work-card-reason">{provider.type && <Chip tone="neutral">{provider.type}</Chip>}{provider.services.map((service) => <Chip key={service} tone={service === 'Imaging' ? 'warning' : 'accent'}>{service}</Chip>)} {provider.notes}</p>
              <p className="record-hint">{provider.address || 'Address not set'} · {provider.phone || 'Phone not set'} · {provider.connection === 'electronic' ? 'Electronic exchange (pending)' : 'Printed requests'}</p>
              <footer><small>{state.orders.filter((order) => order.externalProviderId === provider.id).length} requests sent</small><div><Button size="sm" variant="secondary" onClick={() => setEditing(provider)}>Edit</Button>{provider.active ? <Button size="sm" variant="ghost" icon={Trash2} onClick={() => removeProvider(provider.id)}>Remove</Button> : <Button size="sm" onClick={() => saveProvider({ ...provider, active: true })}>Reactivate</Button>}</div></footer>
            </article>
          ))}
        </div>}
    </Panel>
    {editing && <ProviderModal provider={editing} onClose={() => setEditing(null)} onSave={(provider) => { saveProvider(provider); setEditing(null) }} />}
  </>
}

const PROVIDER_TYPES: NonNullable<ExternalProvider['type']>[] = ['Hospital', 'Diagnostic centre', 'Laboratory', 'Imaging centre']

function ProviderModal({ provider, onClose, onSave }: { provider: ExternalProvider; onClose: () => void; onSave: (provider: ExternalProvider) => void }) {
  const [form, setForm] = useState<ExternalProvider>({ type: 'Diagnostic centre', connection: 'printout', ...provider })
  const toggle = (service: 'Laboratory' | 'Imaging') => setForm({ ...form, services: form.services.includes(service) ? form.services.filter((item) => item !== service) : [...form.services, service] })
  const valid = form.name.trim().length > 2 && form.services.length > 0
  return (
    <Modal open onClose={onClose} title={provider.id ? `Edit ${provider.name}` : 'Add a partner'} subtitle="Hospital or diagnostic centre that performs tests not available here" size="md">
      <div className="form-grid form-grid-2">
        <label className="form-field span-2"><span>Name <b>*</b></span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="form-field"><span>Type</span><select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as ExternalProvider['type'] })}>{PROVIDER_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
        <div className="form-field"><span>Services</span><div className="segmented">{(['Laboratory', 'Imaging'] as const).map((service) => <button key={service} type="button" className={form.services.includes(service) ? 'on' : ''} onClick={() => toggle(service)}>{service}</button>)}</div></div>
        <label className="form-field"><span>Phone</span><input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="+251 …" /></label>
        <label className="form-field"><span>Address</span><input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} placeholder="Sub-city, street" /></label>
        <div className="form-field span-2"><span>How requests reach them</span><div className="segmented"><button type="button" className={form.connection !== 'electronic' ? 'on' : ''} onClick={() => setForm({ ...form, connection: 'printout' })}>Printed request</button><button type="button" disabled title="Electronic exchange is planned">Electronic (coming)</button></div></div>
        <label className="form-field span-2"><span>Notes</span><input value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Opening hours, sample pickup, turnaround" /></label>
      </div>
      <div className="modal-footer"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button icon={Save} disabled={!valid} onClick={() => onSave({ ...form, id: form.id || slug(form.name), name: form.name.trim() })}>Save partner</Button></div>
    </Modal>
  )
}

/* ---------------- Modules ---------------- */

function ModulesTab() {
  const { state, setModules, setDepartmentActive } = useHospital()
  const activeDepartments = state.departments.filter((item) => item.active !== false && isClinical(item.id)).length
  const off = state.settings.offModules ?? []
  const locks = lockedOn(state.settings)
  const [pkg, setPkg] = useState<string | null>(null)
  const toggle = (id: ModuleId) => {
    const name = moduleById(id).name
    if (off.includes(id)) {
      const next = withRequirements(off, id)
      const extra = (moduleById(id).requires ?? []).filter((need) => off.includes(need)).map((need) => moduleById(need).name)
      setModules(next, `switched on ${name}${extra.length ? ` (and ${extra.join(', ')})` : ''}`)
    } else if (!locks[id]) setModules([...off, id], `switched off ${name}`)
  }
  const chosen = PACKAGES.find((item) => item.id === pkg)
  return (
    <div className="plan-layout">
      <div className="plan-modules">
        <Panel title="Plan & modules" action={<LayoutGrid size={17} className="muted-icon" />}>
          <p className="table-footnote admin-note">Switch on the parts of the system your facility uses. Each module adds its pages and sign-in accounts; switched-off modules disappear for everyone and are not charged. Your price is worked out automatically. Patient records, staff, roles, audit and administration are always included. Your data is kept when you switch something off.</p>
          <div className="package-row">{PACKAGES.map((item) => <button key={item.id} type="button" className="package-card" onClick={() => setPkg(item.id)}><b>{item.name}</b><span>{item.description}</span><small>{item.on.length} modules</small></button>)}</div>
          {MODULE_GROUPS.map((group) => (
            <div key={group} className="module-group">
              <span className="detail-heading">{group}</span>
              <div className="module-grid">
                {MODULES.filter((item) => item.group === group).map((item) => {
                  const on = !off.includes(item.id)
                  const lock = on ? locks[item.id] : undefined
                  return (
                    <label key={item.id} className={`module-tile ${on ? 'on' : ''} ${lock ? 'locked' : ''}`} title={lock}>
                      <span><b>{item.name}</b><small>{item.description}</small>{lock && <em className="module-lock">{lock}</em>}{!on && item.requires?.length ? <em className="module-lock">Also switches on {item.requires.map((need) => moduleById(need).name).join(', ')}</em> : null}</span>
                      <span className="switch"><input type="checkbox" checked={on} disabled={Boolean(lock)} onChange={() => toggle(item.id)} aria-label={`${item.name} ${on ? 'on' : 'off'}`} /><span /></span>
                    </label>
                  )
                })}
              </div>
            </div>
          ))}
          <div className="module-group">
            <span className="detail-heading">Departments ({activeDepartments} on)</span>
            <DepartmentSwitches departments={state.departments} on={(id) => state.departments.find((item) => item.id === id)?.active !== false} onToggle={(id) => setDepartmentActive(id, state.departments.find((item) => item.id === id)?.active === false)} locked={(id) => { const n = state.patients.filter((patient) => patient.department === id && patient.status !== 'discharged').length; return n ? `${n} patient${n === 1 ? '' : 's'} here now` : undefined }} />
          </div>
          <p className="table-footnote">The first {state.pricing.includedDepartments} departments are included; each one after that counts towards your price. Choosing a package changes services only. Add new departments and units under Departments.</p>
        </Panel>
      </div>
      <div className="plan-bill"><BillSummary collapsed /><PlatformInvoices /></div>
      {chosen && (
        <Modal open onClose={() => setPkg(null)} title={`Switch to the ${chosen.name} package?`} subtitle={chosen.description} size="sm">
          <p className="record-hint">On: {chosen.on.map((id) => moduleById(id).name).join(', ')}.</p>
          {MODULES.some((item) => !chosen.on.includes(item.id)) && <p className="record-hint">Off: {MODULES.filter((item) => !chosen.on.includes(item.id)).map((item) => item.name).join(', ')}.</p>}
          <div className="modal-footer"><Button variant="ghost" onClick={() => setPkg(null)}>Cancel</Button><Button onClick={() => { setModules(MODULES.filter((item) => !chosen.on.includes(item.id)).map((item) => item.id), `chose the ${chosen.name} package`); setPkg(null) }}>Use this package</Button></div>
        </Modal>
      )}
    </div>
  )
}
