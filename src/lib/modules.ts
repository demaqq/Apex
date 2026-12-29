import type { DepartmentId, FacilitySettings, HospitalState, ModuleId, PlatformInvoice, PriceList, RoleId, Tenant, TenantUsage } from '../types'

export interface ModuleDef {
  id: ModuleId
  name: string
  group: 'Front office' | 'Clinical care' | 'Diagnostics' | 'Services' | 'Operations' | 'Education'
  description: string
  /** Pages the module adds. */
  routes: string[]
  /** Sign-in accounts that only make sense with this module. */
  roles?: RoleId[]
  /** Other modules this one needs. */
  requires?: ModuleId[]
}

/** Every part of the product a client can switch on or off. Patient records, staff, audit and administration are the always-on platform. */
export const MODULES: ModuleDef[] = [
  { id: 'reception', name: 'Reception & cashier', group: 'Front office', description: 'Check-in, queue numbers and payment before triage, clinics, tests and admission.', routes: ['/front-desk'], roles: ['receptionist'] },
  { id: 'appointments', name: 'Appointments & telehealth', group: 'Front office', description: 'Clinic booking, follow-up visits and video consultations.', routes: ['/telehealth'] },
  { id: 'billing', name: 'Billing & insurance claims', group: 'Front office', description: 'Episode invoices, payments and insurer claims.', routes: ['/billing'], roles: ['billing'] },
  { id: 'triage', name: 'Emergency & triage', group: 'Clinical care', description: 'ESI triage, waiting room and emergency department board.', routes: ['/triage'] },
  { id: 'telemedicine', name: 'Telemedicine', group: 'Clinical care', description: 'Video consultations with a virtual waiting room, patient join link, consent, e-prescription and remote vitals.', routes: ['/telemedicine'] },
  { id: 'opd', name: 'Outpatient clinics (OPD)', group: 'Clinical care', description: 'Clinic queues for every department, called from reception.', routes: ['/opd'], requires: ['reception'] },
  { id: 'wards', name: 'Inpatient wards', group: 'Clinical care', description: 'Bed board, shift handover and medication rounds.', routes: ['/beds', '/handover', '/med-round'] },
  { id: 'specialty', name: 'Specialty charts & dashboards', group: 'Clinical care', description: 'Partograph, SAM, neuro, ANC, oncology and other department charts.', routes: ['/specialty'] },
  { id: 'review', name: 'Supervision & co-signing', group: 'Clinical care', description: 'Intern and resident notes reviewed by seniors.', routes: ['/review'] },
  { id: 'network', name: 'Care network & referrals', group: 'Clinical care', description: 'Interdepartmental referrals, consults and live department capacity.', routes: ['/network', '/departments'] },
  { id: 'laboratory', name: 'Laboratory', group: 'Diagnostics', description: 'Specimen worklist, results and verification, test catalogue.', routes: ['/lab'], roles: ['laboratory'] },
  { id: 'imaging', name: 'Imaging & radiology', group: 'Diagnostics', description: 'X-ray, ultrasound, CT, MRI and more: worklist, images and reports.', routes: ['/imaging'], roles: ['diagnostics', 'radiographer'] },
  { id: 'pharmacy', name: 'Pharmacy & stock', group: 'Services', description: 'Verification, dispensing, e-prescription pickup and inventory.', routes: ['/pharmacy'], roles: ['pharmacist'] },
  { id: 'theatres', name: 'Operating theatres', group: 'Services', description: 'Theatre lists, safety checklist and anaesthesia records.', routes: ['/theatres'], roles: ['theatre'] },
  { id: 'services', name: 'Therapy & blood bank', group: 'Services', description: 'Physiotherapy, nutrition and blood bank worklists.', routes: ['/services'], roles: ['allied'] },
  { id: 'teaching', name: 'Teaching & assessment', group: 'Education', description: 'Teaching hospital or diagnostic centre: trainee ladders, workplace-based assessments and portfolios.', routes: ['/teaching'] },
  { id: 'operations', name: 'Operations centre', group: 'Operations', description: 'Live hospital command view for managers and coordinators.', routes: ['/ops'] },
]

export const MODULE_GROUPS = ['Front office', 'Clinical care', 'Diagnostics', 'Services', 'Operations', 'Education'] as const

export const moduleById = (id: ModuleId) => MODULES.find((item) => item.id === id)!

export const isOn = (settings: Pick<FacilitySettings, 'offModules'>, id: ModuleId) => !(settings.offModules ?? []).includes(id)

/** Pages hidden because their module is off (plus any switched off the old way). */
export function disabledRoutes(settings: Pick<FacilitySettings, 'offModules' | 'disabledModules'>) {
  return [...(settings.disabledModules ?? []), ...MODULES.filter((item) => !isOn(settings, item.id)).flatMap((item) => item.routes)]
}

/** The module a role needs to sign in, if any. */
export const moduleForRole = (role: RoleId) => MODULES.find((item) => item.roles?.includes(role))

/** Modules that must stay on because another switched-on module needs them, or because patients need a way in. */
export function lockedOn(settings: Pick<FacilitySettings, 'offModules'>): Partial<Record<ModuleId, string>> {
  const locks: Partial<Record<ModuleId, string>> = {}
  MODULES.filter((item) => isOn(settings, item.id)).forEach((item) => item.requires?.forEach((needed) => { locks[needed] = `Needed by ${item.name}` }))
  const entry: ModuleId[] = ['reception', 'triage']
  const onEntry = entry.filter((id) => isOn(settings, id))
  if (onEntry.length === 1) locks[onEntry[0]] = locks[onEntry[0]] ?? 'Patients need a way in: keep reception or triage'
  return locks
}

/** Switching a module on also switches on what it needs. */
export function withRequirements(off: ModuleId[], turnOn: ModuleId): ModuleId[] {
  const needed = new Set<ModuleId>([turnOn, ...(moduleById(turnOn).requires ?? [])])
  return off.filter((id) => !needed.has(id))
}

export const DEFAULT_PRICES: PriceList = {
  currency: 'USD',
  vatRate: 15,
  platform: 150,
  modules: { reception: 60, appointments: 40, billing: 50, triage: 60, opd: 50, wards: 80, specialty: 60, review: 25, network: 30, laboratory: 90, imaging: 110, pharmacy: 80, theatres: 90, services: 40, operations: 30, teaching: 120, telemedicine: 70 },
  perDepartment: 15,
  perUser: 4,
  perBed: 2,
  perVisit: 0.4,
  perLabTest: 0.1,
  perImagingStudy: 0.3,
  perTrainee: 3,
  perTeleconsult: 0.5,
  includedDepartments: 3,
  includedUsers: 10,
}

/** Departments that need a module to work. Laboratory, radiology and pharmacy are the module itself, so they are not charged twice. */
export const DEPARTMENT_MODULE: Record<string, ModuleId> = { emergency: 'triage', or: 'theatres', ward: 'wards', icu: 'wards', nicu: 'wards', laboratory: 'laboratory', radiology: 'imaging', pharmacy: 'pharmacy' }
const SUPPORT_DEPARTMENTS: DepartmentId[] = ['laboratory', 'radiology', 'pharmacy']
/** Departments a client chooses and is charged for. */
export const isClinical = (id: DepartmentId) => !SUPPORT_DEPARTMENTS.includes(id)

/** What a client says about its size before it is live. */
export interface SizeEstimate { users: number; beds: number; visits: number }
export interface Plan { off: ModuleId[]; departments: DepartmentId[]; size: SizeEstimate }

export interface PlanPackage { id: string; name: string; description: string; type: FacilitySettings['type']; on: ModuleId[]; departments: DepartmentId[]; size: SizeEstimate }

/** Packages a client can start from, smallest first. Everything can be switched afterwards. */
export const PACKAGES: PlanPackage[] = [
  { id: 'clinic', name: 'Small clinic', type: 'Clinic', description: 'A few doctors: reception, outpatient clinics, lab and pharmacy.', on: ['reception', 'appointments', 'opd', 'laboratory', 'pharmacy', 'billing'], departments: ['internal-medicine', 'pediatrics'], size: { users: 8, beds: 0, visits: 400 } },
  { id: 'medium', name: 'Medium clinic', type: 'Clinic', description: 'Several specialties with imaging, referrals and video visits.', on: ['reception', 'appointments', 'opd', 'laboratory', 'pharmacy', 'billing', 'imaging', 'network', 'telemedicine'], departments: ['internal-medicine', 'pediatrics', 'obgyn', 'dermatology', 'ent'], size: { users: 25, beds: 0, visits: 1500 } },
  { id: 'hospital', name: 'General hospital', type: 'Hospital', description: 'Emergency, wards, OPD, lab, imaging and pharmacy.', on: ['reception', 'appointments', 'billing', 'triage', 'opd', 'wards', 'network', 'laboratory', 'imaging', 'pharmacy', 'review'], departments: ['emergency', 'internal-medicine', 'surgery', 'pediatrics', 'obgyn', 'orthopedics', 'ward', 'icu'], size: { users: 80, beds: 60, visits: 3000 } },
  { id: 'referral', name: 'Large hospital', type: 'Hospital', description: 'Everything, including theatres, specialty charts, teaching and operations centre.', on: MODULES.map((item) => item.id), departments: ['emergency', 'internal-medicine', 'cardiology', 'neurology', 'endocrinology', 'surgery', 'orthopedics', 'pediatrics', 'nicu', 'obgyn', 'oncology', 'ophthalmology', 'ent', 'dermatology', 'psychiatry', 'ward', 'icu', 'or'], size: { users: 250, beds: 250, visits: 8000 } },
]

export const offFor = (on: ModuleId[]) => MODULES.filter((item) => !on.includes(item.id)).map((item) => item.id)
export const planFrom = (item: PlanPackage): Plan => ({ off: offFor(item.on), departments: [...item.departments], size: { ...item.size } })

/** Departments that stop working when these modules are off are switched off with them. */
const keepWorking = (departments: DepartmentId[], off: ModuleId[]) => departments.filter((id) => !DEPARTMENT_MODULE[id] || !off.includes(DEPARTMENT_MODULE[id]))

export function toggleModule(plan: Plan, id: ModuleId): Plan {
  if (plan.off.includes(id)) return { ...plan, off: withRequirements(plan.off, id) }
  if (lockedOn({ offModules: plan.off })[id]) return plan
  const off = [...plan.off, id]
  return { ...plan, off, departments: keepWorking(plan.departments, off) }
}

/** Switching a department on also switches on the module it works with. */
export function toggleDepartment(plan: Plan, id: DepartmentId): Plan {
  if (plan.departments.includes(id)) return { ...plan, departments: plan.departments.filter((item) => item !== id) }
  const needed = DEPARTMENT_MODULE[id]
  return { ...plan, off: needed ? withRequirements(plan.off, needed) : plan.off, departments: [...plan.departments, id] }
}

/** Expected monthly usage of a client that has no records yet: about 2 lab tests per visit and 3 imaging studies per 10 visits. */
export function expectedUsage(plan: Plan): TenantUsage {
  const on = (id: ModuleId) => !plan.off.includes(id)
  return { users: plan.size.users, beds: on('wards') ? plan.size.beds : 0, visits: plan.size.visits, labTests: on('laboratory') ? plan.size.visits * 2 : 0, imagingStudies: on('imaging') ? Math.round(plan.size.visits * 0.3) : 0, departments: plan.departments.filter(isClinical).length }
}

const DAY = 86_400_000

export interface BillLine { label: string; detail: string; amount: number; kind: 'platform' | 'module' | 'departments' | 'usage' }

/** This facility's usage over the last 30 days, counted from its records. */
export function liveUsage(state: Pick<HospitalState, 'settings' | 'staff' | 'beds' | 'patients' | 'orders' | 'departments'> & Partial<Pick<HospitalState, 'assessments' | 'appointments' | 'serverCounts'>>, now = Date.now()): TenantUsage {
  const since = now - 30 * DAY
  const recent = (at?: string) => Boolean(at) && new Date(at!).getTime() >= since
  const { visits, labTests, imagingStudies, trainees, teleconsults } = state.serverCounts?.usage ?? {}
  return {
    users: state.staff.filter((member) => !member.suspended && member.status !== 'Pending approval').length,
    beds: state.beds.length,
    visits: visits ?? state.patients.filter((patient) => recent(patient.arrival)).length,
    labTests: labTests ?? state.orders.filter((order) => order.kind === 'Laboratory' && !order.externalProviderId && recent(order.createdAt)).length,
    imagingStudies: imagingStudies ?? state.orders.filter((order) => order.kind === 'Imaging' && !order.externalProviderId && recent(order.createdAt)).length,
    departments: state.departments.filter((department) => department.active !== false && isClinical(department.id)).length,
    trainees: trainees ?? new Set((state.assessments ?? []).filter((item) => recent(item.at)).map((item) => item.traineeId)).size,
    teleconsults: teleconsults ?? (state.appointments ?? []).filter((item) => item.mode === 'Video' && item.status === 'Completed' && recent(item.endedAt ?? item.startsAt)).length,
  }
}

/** The price follows automatically from the modules that are on, the usage and the super admin's price list. */
export function billFor(usage: TenantUsage, offModules: ModuleId[], prices: PriceList, discount = 0, extras: Array<{ label: string; amount: number }> = [], expected = false) {
  const window = expected ? 'expected per month' : 'in the last 30 days'
  const on = MODULES.filter((item) => !offModules.includes(item.id))
  const has = (id: ModuleId) => !offModules.includes(id)
  const lines: BillLine[] = [
    { label: 'Platform', detail: 'Patient records, staff, roles, audit and administration', amount: prices.platform, kind: 'platform' },
    ...on.map((item) => ({ label: item.name, detail: 'Module', amount: prices.modules[item.id] ?? 0, kind: 'module' as const })),
    { label: 'Clinical departments', detail: `${usage.departments} active · first ${prices.includedDepartments} included`, amount: Math.max(0, usage.departments - prices.includedDepartments) * prices.perDepartment, kind: 'departments' },
    { label: 'Staff accounts', detail: `${usage.users} active · first ${prices.includedUsers} included`, amount: Math.max(0, usage.users - prices.includedUsers) * prices.perUser, kind: 'usage' },
    ...(has('wards') ? [{ label: 'Beds', detail: `${usage.beds} beds`, amount: usage.beds * prices.perBed, kind: 'usage' as const }] : []),
    { label: 'Patient visits', detail: `${usage.visits.toLocaleString()} ${window}`, amount: usage.visits * prices.perVisit, kind: 'usage' },
    ...(has('laboratory') ? [{ label: 'Laboratory tests', detail: `${usage.labTests.toLocaleString()} ${expected ? window : 'done here in 30 days'}`, amount: usage.labTests * prices.perLabTest, kind: 'usage' as const }] : []),
    ...(has('telemedicine') ? [{ label: 'Video consultations', detail: `${usage.teleconsults ?? 0} ${expected ? window : 'completed in 30 days'}`, amount: (usage.teleconsults ?? 0) * (prices.perTeleconsult ?? 0), kind: 'usage' as const }] : []),
    ...(has('teaching') ? [{ label: 'Trainees assessed', detail: `${usage.trainees ?? 0} ${window}`, amount: (usage.trainees ?? 0) * (prices.perTrainee ?? 0), kind: 'usage' as const }] : []),
    ...(has('imaging') ? [{ label: 'Imaging studies', detail: `${usage.imagingStudies.toLocaleString()} ${expected ? window : 'done here in 30 days'}`, amount: usage.imagingStudies * prices.perImagingStudy, kind: 'usage' as const }] : []),
  ]
  extras.forEach((extra) => lines.push({ label: extra.label, detail: 'Custom service', amount: extra.amount, kind: 'module' }))
  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0)
  const off = Math.round(subtotal * Math.min(100, Math.max(0, discount))) / 100
  if (off > 0) lines.push({ label: 'Discount', detail: `${discount}% agreed with the provider`, amount: -off, kind: 'platform' })
  const total = subtotal - off
  const vatRate = prices.vatRate ?? 15
  return { lines, subtotal, total, vat: Math.round(total * vatRate / (100 + vatRate) * 100) / 100, vatRate, usage: { ...usage, modules: on.length } }
}

/** This facility's monthly bill. */
export function estimateBill(state: Pick<HospitalState, 'settings' | 'staff' | 'beds' | 'patients' | 'orders' | 'departments' | 'tenants'> & Partial<Pick<HospitalState, 'services' | 'assessments' | 'appointments'>>, prices: PriceList, now = Date.now()) {
  const tenant = state.tenants?.find((item) => item.live)
  const extras = (state.services ?? []).filter((item) => item.custom && item.status === 'Live' && item.monthlyFee).map((item) => ({ label: item.name, amount: item.monthlyFee! }))
  return billFor(liveUsage(state, now), state.settings.offModules ?? [], prices, tenant?.discount ?? 0, extras)
}

/** Any client's monthly bill (this facility's usage is counted live). */
export function tenantBill(tenant: Tenant, state: Parameters<typeof estimateBill>[0], prices: PriceList) {
  return tenant.live ? estimateBill(state, prices) : billFor(tenant.usage, tenant.offModules, prices, tenant.discount, [], !['Active', 'Suspended'].includes(tenant.status))
}

export type Bill = ReturnType<typeof billFor>

/** The parts of a bill worth keeping on an invoice. */
export const invoiceLines = (bill: Bill) => bill.lines.filter((line) => line.amount !== 0).map(({ label, detail, amount }) => ({ label, detail, amount: Math.round(amount * 100) / 100 }))

/** Month a subscription invoice covers (invoices made before months were recorded count for the month they were issued). */
export const periodOf = (invoice: Pick<PlatformInvoice, 'period' | 'issuedAt'>) => invoice.period ?? invoice.issuedAt.slice(0, 7)
export const periodName = (period: string) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

/** Active clients that have no subscription invoice for the month yet. */
export const unbilledTenants = (state: Pick<HospitalState, 'tenants' | 'platformInvoices' | 'settings'>, period: string) => state.tenants.filter((tenant) => (tenant.live ? state.settings.subscription ?? tenant.status : tenant.status) === 'Active'
  && !state.platformInvoices.some((item) => item.purpose === 'Subscription' && item.status !== 'Rejected' && (tenant.live ? !item.tenantId : item.tenantId === tenant.id) && periodOf(item) === period))

export const money = (amount: number, currency = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(amount)
