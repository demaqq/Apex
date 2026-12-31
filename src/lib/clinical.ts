import { chartAlerts } from './charts'
import { specialtyFor } from './specialty'
import type { ClinicalOrder, Consciousness, DepartmentId, FormularyItem, OrderKind, OrderStatus, Patient, Prescription, Vitals } from '../types'

/* ---------------- NEWS2 ---------------- */

export interface News2 {
  score: number
  band: 'Low' | 'Low–medium' | 'Medium' | 'High'
  /** True when any single parameter scores 3 (triggers urgent review on its own). */
  redFlag: boolean
  detail: string[]
}

/** National Early Warning Score 2 (Royal College of Physicians, scale 1 for SpO₂). Adults only. */
export function news2(v: Vitals, onOxygen = false, consciousness: Consciousness = 'Alert'): News2 {
  const parts: Array<[string, number]> = []
  const rr = v.rr <= 8 ? 3 : v.rr <= 11 ? 1 : v.rr <= 20 ? 0 : v.rr <= 24 ? 2 : 3
  const spo2 = v.spo2 <= 91 ? 3 : v.spo2 <= 93 ? 2 : v.spo2 <= 95 ? 1 : 0
  const air = onOxygen ? 2 : 0
  const sbp = v.bpSys <= 90 ? 3 : v.bpSys <= 100 ? 2 : v.bpSys <= 110 ? 1 : v.bpSys <= 219 ? 0 : 3
  const hr = v.hr <= 40 ? 3 : v.hr <= 50 ? 1 : v.hr <= 90 ? 0 : v.hr <= 110 ? 1 : v.hr <= 130 ? 2 : 3
  const cvpu = consciousness === 'Alert' ? 0 : 3
  const temp = v.temp <= 35 ? 3 : v.temp <= 36 ? 1 : v.temp <= 38 ? 0 : v.temp <= 39 ? 1 : 2
  parts.push([`RR ${v.rr}`, rr], [`SpO₂ ${v.spo2}%`, spo2], ['Supplemental oxygen', air], [`SBP ${v.bpSys}`, sbp], [`HR ${v.hr}`, hr], [consciousness, cvpu], [`Temp ${v.temp}°C`, temp])
  const score = parts.reduce((sum, [, points]) => sum + points, 0)
  const redFlag = parts.some(([, points]) => points === 3)
  const band = score >= 7 ? 'High' : score >= 5 ? 'Medium' : redFlag ? 'Low–medium' : 'Low'
  return { score, band, redFlag, detail: parts.filter(([, points]) => points > 0).map(([label, points]) => `${label} (+${points})`) }
}

export function patientNews2(patient: Patient): News2 | null {
  if (patient.age < 16) return null
  const latest = patient.observations?.[0]
  return news2(patient.vitals, latest?.onOxygen ?? false, latest?.consciousness ?? (patient.vitals.gcs < 15 ? 'New confusion' : 'Alert'))
}

export const newsTone = (score: number) => (score >= 7 ? 'danger' : score >= 5 ? 'warning' : 'success') as 'danger' | 'warning' | 'success'

/** Response expected for a NEWS2 score (RCP guidance, simplified). */
export function newsResponse(n: News2) {
  if (n.score >= 7) return 'Emergency response: immediate review by a clinician with critical-care skills; continuous monitoring.'
  if (n.score >= 5) return 'Urgent response: urgent review by the ward doctor; observations at least hourly.'
  if (n.redFlag) return 'A single parameter scored 3: urgent ward-based review.'
  if (n.score >= 1) return 'Ward-based response: observations at least 4–6 hourly; inform the nurse in charge.'
  return 'Routine observations at least 12 hourly.'
}

/** Abnormal observation flags with paediatric limits for children under 12. */
export function observationFlags(v: Vitals, age: number) {
  const child = age < 12
  const infant = age < 1
  const flags: string[] = []
  if (infant ? v.hr > 180 || v.hr < 100 : child ? v.hr > 150 || v.hr < 70 : v.hr > 120 || v.hr < 45) flags.push(`HR ${v.hr}`)
  if (infant ? v.rr > 60 || v.rr < 30 : child ? v.rr > 30 || v.rr < 15 : v.rr > 24 || v.rr < 9) flags.push(`RR ${v.rr}`)
  if (v.spo2 < (infant ? 90 : 94)) flags.push(`SpO₂ ${v.spo2}%`)
  if (v.bpSys < (infant ? 40 : child ? 80 : 90) || v.bpSys >= 180) flags.push(`BP ${v.bpSys}/${v.bpDia}`)
  if (infant ? v.temp >= 37.6 || v.temp < 36.5 : v.temp >= 38.5 || v.temp < 35.5) flags.push(`T ${v.temp}°C`)
  if (v.gcs < 15) flags.push(`GCS ${v.gcs}`)
  return flags
}

/**
 * Observations that cannot be real (a typo such as heart rate 900 or SpO₂ 150 %). Wide enough for infants and very sick
 * patients, so it only catches entry errors. Returns the readings to re-check, or an empty list.
 */
export function implausibleVitals(v: Partial<Vitals>): string[] {
  const limits: Array<[keyof Vitals, string, number, number]> = [
    ['hr', 'heart rate', 20, 300], ['rr', 'respiratory rate', 4, 100], ['spo2', 'SpO₂', 50, 100], ['bpSys', 'systolic BP', 30, 300],
    ['bpDia', 'diastolic BP', 10, 200], ['temp', 'temperature', 25, 45], ['gcs', 'GCS', 3, 15], ['pain', 'pain score', 0, 10],
  ]
  const wrong = limits.filter(([key, , low, high]) => v[key] !== undefined && (!Number.isFinite(v[key]) || v[key]! < low || v[key]! > high)).map(([, label]) => label)
  if (v.bpSys !== undefined && v.bpDia !== undefined && v.bpDia >= v.bpSys && !wrong.includes('diastolic BP')) wrong.push('diastolic BP (must be below systolic)')
  return wrong
}

/* ---------------- Order stages ---------------- */

export const ORDER_STAGES: Record<OrderKind, string[]> = {
  Laboratory: ['Requested', 'Sample taken', 'Awaiting verification', 'Verified'],
  Imaging: ['Requested', 'Images taken', 'Awaiting verification', 'Reported'],
  Medication: ['Prescribed', 'Verified', 'Dispensed', 'Administered'],
  Procedure: ['Requested', 'Scheduled', 'Performed'],
  Physiotherapy: ['Requested', 'Assessed', 'In treatment', 'Completed'],
  Nutrition: ['Requested', 'Assessed', 'Plan issued'],
  'Blood bank': ['Requested', 'Sample received', 'Crossmatched', 'Issued', 'Transfused'],
}

export const EXTERNAL_STAGES = ['Sent out', 'Done outside', 'Result entered']

/** Stages for an order: investigations sent to a referral partner follow a shorter pipeline. */
export function stagesFor(order: Pick<ClinicalOrder, 'kind' | 'externalProviderId'>) {
  return order.externalProviderId?.startsWith('net:') ? ['Sent electronically', 'Received by partner', 'Result returned'] : order.externalProviderId ? EXTERNAL_STAGES : ORDER_STAGES[order.kind]
}

export function orderStage(order: ClinicalOrder) {
  const stages = stagesFor(order)
  // Read from what has been recorded, so orders saved with the older, longer list of steps still show correctly.
  if (order.kind === 'Laboratory' && !order.externalProviderId) return order.status === 'completed' ? 3 : order.result ? 2 : order.status === 'in-progress' ? 1 : 0
  // "Scheduled" was the second step before; those studies have not been done yet.
  if (order.kind === 'Imaging' && !order.externalProviderId) return order.status === 'completed' ? 3 : order.result ? 2 : order.acquired || (order.status === 'in-progress' && order.stage !== 1) ? 1 : 0
  if (order.stage !== undefined) return Math.min(order.stage, stages.length - 1)
  return order.status === 'completed' ? stages.length - 1 : order.status === 'in-progress' ? 1 : 0
}

export function statusForStage(order: Pick<ClinicalOrder, 'kind' | 'externalProviderId'>, stage: number): OrderStatus {
  const last = stagesFor(order).length - 1
  return stage >= last ? 'completed' : stage === 0 ? 'ordered' : 'in-progress'
}

/** True when the next thing to do is write the result. The laboratory and the radiologist go straight to it: saving also logs the sample or the images. */
export const needsResult = (order: ClinicalOrder, role?: string | null) => {
  const next = orderStage(order) + 1
  // A test done outside needs no step in between; one sent electronically waits for the partner to receive it.
  if (order.externalProviderId) return order.externalProviderId.startsWith('net:') ? next === EXTERNAL_STAGES.length - 1 : next < EXTERNAL_STAGES.length
  if (order.kind === 'Laboratory') return next <= 2 && role === 'laboratory'
  return order.kind === 'Imaging' && next <= 2 && role === 'diagnostics'
}

export const SERVICE_KINDS: OrderKind[] = ['Physiotherapy', 'Nutrition', 'Blood bank']

/* ---------------- Medicines ---------------- */

export const INTERACTIONS: Array<[string, string, 'High' | 'Moderate', string]> = [
  ['warfarin', 'aspirin', 'High', 'Increased bleeding risk. Avoid unless clearly indicated; monitor INR and watch for bleeding.'],
  ['warfarin', 'ibuprofen', 'High', 'Increased bleeding risk, including gastrointestinal bleeding. Avoid the combination.'],
  ['enalapril', 'spironolactone', 'Moderate', 'Risk of high potassium. Monitor potassium and creatinine.'],
  ['clopidogrel', 'omeprazole', 'Moderate', 'Omeprazole may reduce the antiplatelet effect of clopidogrel. Consider pantoprazole.'],
  ['morphine', 'diazepam', 'High', 'Additive respiratory and central nervous system depression. Use the lowest doses and monitor closely.'],
  ['morphine', 'midazolam', 'High', 'Additive respiratory depression and sedation. Monitor closely and have naloxone available.'],
  ['digoxin', 'furosemide', 'Moderate', 'Diuretic-induced low potassium raises the risk of digoxin toxicity. Monitor potassium.'],
  ['metoprolol', 'labetalol', 'High', 'Two beta-blockers: risk of profound bradycardia and hypotension.'],
  ['aspirin', 'ibuprofen', 'Moderate', 'Ibuprofen can reduce aspirin’s antiplatelet effect and adds gastrointestinal bleeding risk.'],
]

export function interactionBetween(a: string, b: string) {
  return INTERACTIONS.find(([x, y]) => (x === a && y === b) || (x === b && y === a)) ?? null
}

const PENICILLINS = ['amoxicillin', 'ampicillin', 'flucloxacillin', 'cloxacillin', 'dicloxacillin', 'piperacillin', 'penicillin', 'benzylpenicillin', 'phenoxymethylpenicillin', 'benzathine penicillin', 'procaine penicillin', 'co-amoxiclav', 'amoxicillin-clavulanate']
const CEPHALOSPORINS = ['ceftriaxone', 'cefazolin', 'cefalexin', 'cephalexin', 'cefuroxime', 'cefixime', 'cefotaxime', 'ceftazidime', 'cefepime', 'cefadroxil']
const NSAIDS = ['ibuprofen', 'aspirin', 'diclofenac', 'naproxen', 'indomethacin', 'ketorolac', 'piroxicam', 'meloxicam', 'mefenamic acid', 'celecoxib']
const SULFONAMIDES = ['sulfamethoxazole', 'cotrimoxazole', 'co-trimoxazole', 'trimethoprim-sulfamethoxazole', 'sulfadiazine', 'sulfasalazine']

/** Words a recorded allergy may use (matched anywhere in it) and the generics it covers. */
const ALLERGY_CLASSES: Record<string, string[]> = {
  penicillin: PENICILLINS,
  amoxicillin: PENICILLINS,
  ampicillin: PENICILLINS,
  'beta-lactam': [...PENICILLINS, ...CEPHALOSPORINS],
  cephalosporin: CEPHALOSPORINS,
  aspirin: ['aspirin'],
  nsaid: NSAIDS,
  'anti-inflammator': NSAIDS,
  codeine: ['codeine', 'morphine'],
  sulfonamide: SULFONAMIDES,
  sulfa: SULFONAMIDES,
  sulpha: SULFONAMIDES,
}

/** True only when every entry says "no known allergies": then there is nothing to warn about. A real allergy next to it (two people recording at once) still shows. */
export const noKnownAllergies = (allergies: string[]) => allergies.length > 0 && allergies.every((allergy) => /no known/i.test(allergy))

export interface PrescribingWarning { level: 'High' | 'Moderate'; text: string }

/** Allergy, interaction and duplicate-therapy checks for a new medicine. */
export function prescribingWarnings(med: FormularyItem, patient: Patient, active: Prescription[], formulary: FormularyItem[]): PrescribingWarning[] {
  const warnings: PrescribingWarning[] = []
  // "Not yet recorded" (or nothing at all) is not the same as "no known allergies": ask before prescribing.
  if (!patient.allergies.some((allergy) => !/not yet|unknown/i.test(allergy))) warnings.push({ level: 'Moderate', text: 'Allergy status not recorded yet. Ask the patient about allergies before prescribing.' })
  for (const allergy of patient.allergies) {
    const key = allergy.toLowerCase()
    if (key.includes('no known')) continue
    const generic = med.generic.toLowerCase()
    const hits = Object.entries(ALLERGY_CLASSES).filter(([cls]) => key.includes(cls)).flatMap(([, generics]) => generics)
    if (key.includes(generic) || hits.includes(generic)) warnings.push({ level: 'High', text: `Recorded allergy: ${allergy}. ${med.name} may cross-react.` })
    // A small share of people allergic to penicillin also react to cephalosporins: a caution, not a bar.
    else if (CEPHALOSPORINS.includes(generic) && (PENICILLINS.some((name) => key.includes(name)) || /penicillin/.test(key))) warnings.push({ level: 'Moderate', text: `Recorded allergy: ${allergy}. Cephalosporins such as ${med.name} rarely cross-react; check what the reaction was before giving it.` })
  }
  const otherGenerics = active
    .filter((rx) => rx.patientId === patient.id && ['Pending', 'Verified', 'Dispensed'].includes(rx.status))
    .flatMap((rx) => rx.items.map((item) => formulary.find((f) => f.id === item.medicationId)))
    .filter((item): item is FormularyItem => Boolean(item))
  for (const other of otherGenerics) {
    if (other.generic === med.generic) warnings.push({ level: 'Moderate', text: `Duplicate therapy: ${other.name} is already prescribed.` })
    const hit = interactionBetween(med.generic, other.generic)
    if (hit) warnings.push({ level: hit[2], text: `${hit[2]} interaction with ${other.name}: ${hit[3]}` })
  }
  if (med.contraindications.length) warnings.push({ level: 'Moderate', text: `Check contraindications: ${med.contraindications.join('; ')}.` })
  return warnings
}

/* ---------------- Theatres ---------------- */

export const THEATRE_STAGES = ['Scheduled', 'Pre-op check', 'In theatre', 'Recovery', 'Handed over']
export const THEATRE_ACTIONS = ['Start pre-op check', 'Send to theatre', 'Move to recovery', 'Hand over to ward']
export const SAFETY_CHECKLIST = ['Identity, site and procedure confirmed', 'Consent signed', 'Site marked', 'Anaesthesia safety check complete', 'Allergies reviewed', 'Blood loss risk assessed']
export const ASA: Record<number, string> = { 1: 'Healthy', 2: 'Mild systemic disease', 3: 'Severe systemic disease', 4: 'Constant threat to life', 5: 'Moribund' }
export const THEATRES = ['Theatre 1', 'Theatre 2', 'Theatre 3']

/* ---------------- Clinical evaluation ---------------- */

export const EXAM_SYSTEMS = ['General appearance', 'Cardiovascular', 'Respiratory', 'Abdomen', 'Neurological', 'Musculoskeletal', 'Skin', 'Head, ears, nose and throat']

export const ICD10: Array<[string, string]> = [
  ['J18.9', 'Pneumonia, unspecified'],
  ['I21.4', 'Non-ST elevation myocardial infarction'],
  ['I50.9', 'Heart failure, unspecified'],
  ['I63.9', 'Cerebral infarction, unspecified'],
  ['J45.901', 'Asthma with acute exacerbation'],
  ['J44.1', 'COPD with acute exacerbation'],
  ['A41.9', 'Sepsis, unspecified organism'],
  ['E11.9', 'Type 2 diabetes mellitus'],
  ['E10.10', 'Diabetic ketoacidosis'],
  ['N17.9', 'Acute kidney injury'],
  ['K92.2', 'Gastrointestinal haemorrhage'],
  ['O14.9', 'Pre-eclampsia'],
  ['H66.90', 'Otitis media'],
  ['G43.909', 'Migraine'],
  ['L03.90', 'Cellulitis'],
  ['S52.509', 'Fracture of lower end of radius'],
  ['A15.0', 'Pulmonary tuberculosis'],
  ['D64.9', 'Anaemia, unspecified'],
]

/* ---------------- Growth (illustrative, not WHO data) ---------------- */

/** Approximate median weight in kg by age 1–10 years. */
export const WEIGHT_MEDIAN: Record<'Male' | 'Female', number[]> = {
  Male: [9.6, 12.2, 14.3, 16.3, 18.3, 20.5, 22.9, 25.4, 28.1, 31.2],
  Female: [8.9, 11.5, 13.9, 16.1, 18.2, 20.2, 22.4, 25.0, 28.2, 31.9],
}

/* ---------------- ED targets ---------------- */

export const ESI_TARGET_MINUTES: Record<number, number> = { 1: 0, 2: 10, 3: 30, 4: 60, 5: 120 }

/* ---------------- Who may move an order forward ---------------- */

let receptionGate = true
/** Set by the store: without the reception module there is no cashier, so unpaid tests are not held. */
export const setReceptionGate = (on: boolean) => { receptionGate = on }

export function canAdvanceOrder(order: ClinicalOrder, role: string) {
  const stage = orderStage(order)
  const last = stagesFor(order).length - 1
  if (stage >= last || role === 'administrator') return false
  // Outpatient tests start only once paid at reception.
  if (receptionGate && order.billing === 'Unpaid' && stage === 0) return false
  if (role === 'provider') return false
  // Referred investigations are tracked by the ward team and laboratory/radiology staff.
  if (order.externalProviderId) return ['physician', 'consultant', 'intern', 'nurse', 'diagnostics', 'laboratory', 'receptionist'].includes(role)
  switch (order.kind) {
    case 'Laboratory': return role === 'laboratory' || (stage === 0 && role === 'nurse')
    // Radiographers take the images; only the radiologist reports.
    case 'Imaging': return role === 'diagnostics' || (role === 'radiographer' && stage === 0)
    case 'Medication': return stage === last - 1 ? role === 'nurse' : role === 'pharmacist'
    case 'Procedure': return ['physician', 'consultant', 'theatre'].includes(role)
    case 'Blood bank': return stage === last - 1 ? role === 'nurse' : role === 'allied' || role === 'laboratory'
    default: return role === 'allied'
  }
}

/** Clinical alerts shown at the top of a patient record (as in Selam). */
export function patientAlerts(patient: Patient, orders: ClinicalOrder[]) {
  const alerts: Array<{ tone: 'danger' | 'warning'; text: string }> = []
  if (patient.vitals.hr) {
    const flags = observationFlags(patient.vitals, patient.age)
    if (flags.length) alerts.push({ tone: 'warning', text: `Abnormal observations: ${flags.join(', ')}` })
  }
  const score = patientNews2(patient)
  if (score && patient.vitals.hr && (score.score >= 5 || score.redFlag)) alerts.push({ tone: score.score >= 7 ? 'danger' : 'warning', text: `NEWS2 ${score.score} (${score.band}): ${newsResponse(score)}` })
  if (patient.escalation) alerts.push({ tone: 'warning', text: `Escalated to the medical team by ${patient.escalation.by} (NEWS2 ${patient.escalation.score})` })
  orders.filter((order) => order.patientId === patient.id && order.kind !== 'Imaging' && order.result && /\b(low|high|critical)\b/i.test(order.result)).forEach((order) => alerts.push({ tone: 'warning', text: `Abnormal result · ${order.title}: ${order.result}` }))
  orders.filter((order) => order.patientId === patient.id && order.kind === 'Imaging' && order.report?.calledTo).forEach((order) => alerts.push({ tone: 'danger', text: `Urgent finding · ${order.title}: ${order.result}` }))
  specialtyFor(patient).alerts.forEach((text) => alerts.push({ tone: 'warning', text }))
  chartAlerts(patient).forEach((flag) => alerts.push({ tone: 'danger', text: flag.text }))
  const allergies = patient.allergies.filter((allergy) => !/no known|not yet/i.test(allergy))
  if (allergies.length) alerts.push({ tone: 'danger', text: `Allergy: ${allergies.join(', ')}` })
  return alerts
}

/** Minutes from request to report, for everything this department reported in the last 24 hours. Null when there is nothing to measure. */
export function turnaround(orders: ClinicalOrder[], department: DepartmentId, now = Date.now()) {
  const groups = new Map<string, number[]>()
  for (const order of orders) {
    if (order.department !== department || !order.report) continue
    const reported = Date.parse(order.report.at)
    const minutes = Math.round((reported - Date.parse(order.createdAt)) / 60_000)
    if (now - reported > 86_400_000 || !(minutes >= 0)) continue
    groups.set(order.title, [...(groups.get(order.title) ?? []), minutes])
  }
  const mean = (list: number[]) => Math.round(list.reduce((sum, value) => sum + value, 0) / list.length)
  const all = [...groups.values()].flat()
  if (!all.length) return null
  return { average: mean(all), reported: all.length, tests: [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 4).map(([title, list]) => ({ title, average: mean(list), count: list.length })) }
}
