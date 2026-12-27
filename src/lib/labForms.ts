import { esc, FORM_CSS, labSectionOf, catalogueItem } from './diagnostics'
import { LADDERS } from './teaching'
import type { ClinicalOrder, FacilitySettings, InvestigationItem, LabReport, Patient } from '../types'

/** One line on a result form. */
export interface LabField {
  key: string
  label: string
  type: 'number' | 'choice' | 'text' | 'long'
  unit?: string
  /** Reference limits; `male` replaces them for male patients. */
  low?: number
  high?: number
  male?: [number, number]
  /** Limits that must be phoned to the ward. */
  critical?: [number | undefined, number | undefined]
  /** Range in words where a number would mislead (e.g. hCG). Never flagged. */
  reference?: string
  options?: string[]
  /** The expected finding. Anything else is flagged as abnormal. */
  normal?: string[]
  /** Shown only once another line has one of these values. */
  when?: { key: string; is: string[] }
  /** The sentence written when this structure is normal (imaging). */
  normalText?: string
  /** Not every study includes it, so it is never filled as normal together with the rest. */
  optional?: boolean
  sex?: 'Male' | 'Female'
}

export interface LabTemplate { id: string; title: string; match: RegExp; not?: RegExp; fields: LabField[] }
export type LabFlag = '' | 'low' | 'high' | 'critical low' | 'critical high' | 'abnormal'

const num = (key: string, label: string, unit: string, low?: number, high?: number, extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'number', unit, low, high, ...extra })
const pick = (key: string, label: string, options: string[], normal?: string[], extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'choice', options, normal, ...extra })
const line = (key: string, label: string, extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'text', ...extra })
const long = (key: string, label: string, extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'long', ...extra })

const GRADES = ['Negative', 'Trace', '1+', '2+', '3+', '4+']
const REACTIVE = ['Non-reactive', 'Reactive', 'Invalid']
const TITRES = ['Non-reactive', '1:20', '1:40', '1:80', '1:160', '1:320', '1:640']
const GROWN = { key: 'growth', is: ['Growth', 'Mixed growth'] }
const SIR = ['Sensitive', 'Intermediate', 'Resistant']
const sensitivity = (...drugs: string[]) => drugs.map((drug) => pick(`s-${drug.toLowerCase().replace(/\W+/g, '-')}`, drug, SIR, ['Sensitive'], { when: GROWN }))
const culture = (drugs: string[], extra: LabField[] = []): LabField[] => [
  ...extra,
  pick('growth', 'Culture', ['No growth', 'Growth', 'Mixed growth', 'Contaminated'], ['No growth']),
  line('hours', 'Incubated for (hours or days)'),
  line('organism', 'Organism', { when: GROWN }),
  ...sensitivity(...drugs),
]

/**
 * The result forms. An order can match several ("FBC, CRP and renal profile"): each adds its own section.
 * Ranges are for adults in the units used by the starting catalogue.
 */
export const LAB_TEMPLATES: LabTemplate[] = [
  { id: 'fbc', title: 'Full blood count', match: /full blood count|complete blood count|\bFBC\b|\bCBC\b/i, fields: [
    num('hb', 'Haemoglobin', 'g/dL', 12, 16, { male: [13, 17], critical: [7, 20] }), num('rbc', 'Red cells', '×10¹²/L', 3.8, 5.2, { male: [4.5, 5.9] }), num('hct', 'Haematocrit', '%', 36, 46, { male: [40, 52] }),
    num('mcv', 'MCV', 'fL', 80, 100), num('mch', 'MCH', 'pg', 27, 33), num('mchc', 'MCHC', 'g/dL', 32, 36),
    num('wbc', 'White cells', '×10⁹/L', 4, 11, { critical: [1, 50] }), num('neut', 'Neutrophils', '%', 40, 75), num('lymph', 'Lymphocytes', '%', 20, 45), num('mono', 'Monocytes', '%', 2, 10), num('eos', 'Eosinophils', '%', 0, 6), num('baso', 'Basophils', '%', 0, 2),
    num('plt', 'Platelets', '×10⁹/L', 150, 400, { critical: [20, 1000] }),
  ] },
  { id: 'esr', title: 'ESR', match: /\bESR\b/i, fields: [num('esr', 'ESR (1 hour)', 'mm/h', undefined, 20)] },
  { id: 'film', title: 'Peripheral blood film', match: /peripheral.*(film|smear)|blood smear/i, fields: [long('red', 'Red cells'), long('white', 'White cells'), long('plt', 'Platelets'), line('parasites', 'Blood parasites'), long('impression', 'Impression')] },
  { id: 'coag', title: 'Coagulation screen', match: /coag|\bINR\b|\bAPTT\b/i, fields: [num('pt', 'PT', 's', 11, 14), num('inr', 'INR', '', 0.8, 1.2, { critical: [undefined, 5] }), num('aptt', 'APTT', 's', 25, 35, { critical: [undefined, 100] })] },
  { id: 'retic', title: 'Reticulocyte count', match: /reticulocyte/i, fields: [num('retic', 'Reticulocytes', '%', 0.5, 2.5)] },
  { id: 'renal', title: 'U&E and creatinine', match: /U&E|renal (profile|function)|creatinine|\bRFT\b/i, fields: [
    num('na', 'Sodium', 'mmol/L', 135, 145, { critical: [120, 160] }), num('k', 'Potassium', 'mmol/L', 3.5, 5.1, { critical: [2.8, 6.2] }), num('cl', 'Chloride', 'mmol/L', 98, 107), num('hco3', 'Bicarbonate', 'mmol/L', 22, 29, { critical: [10, 40] }),
    num('urea', 'Urea', 'mg/dL', 15, 45), num('cr', 'Creatinine', 'mg/dL', 0.6, 1.2, { critical: [undefined, 7.5] }), num('egfr', 'eGFR', 'mL/min/1.73 m²', 60),
  ] },
  { id: 'lft', title: 'Liver function tests', match: /liver (function|profile)|\bLFTs?\b/i, fields: [
    num('tbil', 'Total bilirubin', 'mg/dL', 0.2, 1.2), num('dbil', 'Direct bilirubin', 'mg/dL', 0, 0.3), num('alt', 'ALT', 'U/L', 7, 40), num('ast', 'AST', 'U/L', 10, 40), num('alp', 'ALP', 'U/L', 40, 130), num('ggt', 'GGT', 'U/L', 5, 40, { male: [8, 60] }), num('tp', 'Total protein', 'g/dL', 6.4, 8.3), num('alb', 'Albumin', 'g/dL', 3.5, 5),
  ] },
  { id: 'crp', title: 'CRP', match: /\bCRP\b|C-reactive/i, fields: [num('crp', 'C-reactive protein', 'mg/L', undefined, 5)] },
  { id: 'glucose', title: 'Glucose', match: /glucose|blood sugar|\bFBS\b|\bRBS\b/i, fields: [num('fasting', 'Fasting glucose', 'mg/dL', 70, 100, { critical: [50, 450] }), num('random', 'Random glucose', 'mg/dL', 70, 140, { critical: [50, 450] })] },
  { id: 'hba1c', title: 'HbA1c', match: /HbA1c/i, fields: [num('hba1c', 'HbA1c', '%', undefined, 5.7)] },
  { id: 'lipid', title: 'Lipid profile', match: /lipid/i, fields: [num('chol', 'Total cholesterol', 'mg/dL', undefined, 200), num('tg', 'Triglycerides', 'mg/dL', undefined, 150), num('hdl', 'HDL cholesterol', 'mg/dL', 50, undefined, { male: [40, Infinity] }), num('ldl', 'LDL cholesterol', 'mg/dL', undefined, 130)] },
  { id: 'troponin', title: 'Troponin I', match: /troponin/i, fields: [num('tni', 'Troponin I (hs)', 'ng/L', undefined, 26)] },
  { id: 'abg', title: 'Arterial blood gas', match: /blood gas|\bABG\b/i, fields: [
    num('ph', 'pH', '', 7.35, 7.45, { critical: [7.2, 7.6] }), num('pco2', 'pCO₂', 'mmHg', 35, 45, { critical: [20, 70] }), num('po2', 'pO₂', 'mmHg', 80, 100, { critical: [40, undefined] }), num('hco3', 'HCO₃⁻', 'mmol/L', 22, 26), num('be', 'Base excess', 'mmol/L', -2, 2), num('so2', 'O₂ saturation', '%', 95), num('fio2', 'FiO₂ at sampling', '%', undefined, undefined, { reference: 'Room air 21' }),
  ] },
  { id: 'lactate', title: 'Lactate', match: /lactate/i, fields: [num('lactate', 'Lactate', 'mmol/L', 0.5, 2, { critical: [undefined, 4] })] },
  { id: 'bone', title: 'Calcium, magnesium and phosphate', match: /\bCa, Mg|calcium|magnesium|phosphate|bone profile/i, fields: [num('ca', 'Calcium', 'mg/dL', 8.6, 10.2, { critical: [6.5, 13] }), num('mg', 'Magnesium', 'mg/dL', 1.7, 2.4, { critical: [1, 4.9] }), num('po4', 'Phosphate', 'mg/dL', 2.5, 4.5, { critical: [1, undefined] })] },
  { id: 'urate', title: 'Uric acid', match: /\burate\b|uric acid/i, fields: [num('urate', 'Uric acid', 'mg/dL', 2.4, 6, { male: [3.4, 7] })] },
  { id: 'tft', title: 'Thyroid function tests', match: /thyroid function|\bTFTs?\b|\bTSH\b/i, fields: [num('tsh', 'TSH', 'mIU/L', 0.4, 4), num('ft4', 'Free T4', 'ng/dL', 0.8, 1.8), num('ft3', 'Free T3', 'pg/mL', 2.3, 4.2)] },
  { id: 'hcg', title: 'Beta-hCG', match: /hCG/i, fields: [num('hcg', 'Beta-hCG', 'mIU/mL', undefined, undefined, { reference: 'Not pregnant < 5' })] },
  { id: 'psa', title: 'PSA', match: /\bPSA\b/, fields: [num('psa', 'Total PSA', 'ng/mL', undefined, 4)] },
  { id: 'ca125', title: 'CA-125', match: /CA-?125/i, fields: [num('ca125', 'CA-125', 'U/mL', undefined, 35)] },
  { id: 'hiv', title: 'HIV rapid test', match: /\bHIV\b/i, not: /viral load/i, fields: [pick('t1', 'Test 1', REACTIVE, ['Non-reactive']), pick('t2', 'Test 2', REACTIVE, ['Non-reactive'], { when: { key: 't1', is: ['Reactive'] } }), pick('t3', 'Test 3', REACTIVE, ['Non-reactive'], { when: { key: 't1', is: ['Reactive'] } }), line('kits', 'Kits and lot numbers'), pick('final', 'Final result', ['Negative', 'Positive', 'Inconclusive — repeat in 14 days'], ['Negative'])] },
  { id: 'hbsag', title: 'HBsAg', match: /HBs ?Ag/i, fields: [pick('hbsag', 'HBsAg', REACTIVE, ['Non-reactive'])] },
  { id: 'hcv', title: 'HCV antibody', match: /\bHCV\b/i, not: /viral load/i, fields: [pick('hcv', 'HCV antibody', REACTIVE, ['Non-reactive'])] },
  { id: 'vdrl', title: 'VDRL / RPR', match: /\bVDRL\b|\bRPR\b/i, fields: [pick('vdrl', 'VDRL / RPR', REACTIVE, ['Non-reactive']), line('titre', 'Titre', { when: { key: 'vdrl', is: ['Reactive'] } })] },
  { id: 'widal', title: 'Widal and Weil-Felix', match: /widal|weil/i, fields: [['o', 'S. typhi O'], ['h', 'S. typhi H'], ['ox19', 'Proteus OX19'], ['ox2', 'Proteus OX2'], ['oxk', 'Proteus OXK']].map(([key, label]) => pick(key, label, TITRES, ['Non-reactive', '1:20', '1:40', '1:80'], { reference: 'up to 1:80' })) },
  { id: 'bculture', title: 'Blood culture', match: /blood culture/i, fields: culture(['Ampicillin', 'Ceftriaxone', 'Ceftazidime', 'Ciprofloxacin', 'Gentamicin', 'Meropenem', 'Oxacillin', 'Vancomycin'], [line('bottles', 'Positive bottles (e.g. 1 of 2)')]) },
  { id: 'uculture', title: 'Urine culture', match: /urine culture/i, fields: culture(['Ampicillin', 'Amoxicillin-clavulanate', 'Ceftriaxone', 'Ciprofloxacin', 'Gentamicin', 'Nitrofurantoin', 'Trimethoprim-sulfamethoxazole', 'Meropenem'], [line('count', 'Colony count (CFU/mL)')]) },
  { id: 'wculture', title: 'Wound swab culture', match: /(wound|pus|swab).*(culture|swab)|swab culture/i, fields: culture(['Ampicillin', 'Ceftriaxone', 'Ciprofloxacin', 'Clindamycin', 'Gentamicin', 'Meropenem', 'Oxacillin', 'Vancomycin'], [long('gram', 'Gram stain')]) },
  { id: 'afb', title: 'AFB smear and GeneXpert', match: /\bAFB\b|genexpert/i, fields: [pick('smear', 'AFB smear', ['Negative', 'Scanty', '1+', '2+', '3+'], ['Negative']), pick('mtb', 'GeneXpert: MTB', ['Not detected', 'Detected — trace', 'Detected — very low', 'Detected — low', 'Detected — medium', 'Detected — high', 'Invalid / error'], ['Not detected']), pick('rif', 'Rifampicin resistance', ['Not detected', 'Detected', 'Indeterminate'], ['Not detected'], { when: { key: 'mtb', is: ['Detected — trace', 'Detected — very low', 'Detected — low', 'Detected — medium', 'Detected — high'] } })] },
  { id: 'malaria', title: 'Malaria blood film / RDT', match: /malaria/i, fields: [pick('rdt', 'RDT', ['Negative', 'P. falciparum', 'P. vivax', 'Mixed', 'Invalid'], ['Negative']), pick('film', 'Blood film', ['No parasites seen', 'Parasites seen'], ['No parasites seen']), pick('species', 'Species', ['P. falciparum', 'P. vivax', 'P. malariae', 'P. ovale', 'Mixed'], undefined, { when: { key: 'film', is: ['Parasites seen'] } }), line('density', 'Parasite density (per µL or 1+ to 4+)', { when: { key: 'film', is: ['Parasites seen'] } })] },
  { id: 'stool', title: 'Stool examination', match: /stool/i, fields: [pick('consistency', 'Consistency', ['Formed', 'Semi-formed', 'Loose', 'Watery'], ['Formed', 'Semi-formed']), pick('blood', 'Blood', ['Absent', 'Present'], ['Absent']), pick('mucus', 'Mucus', ['Absent', 'Present'], ['Absent']), pick('op', 'Ova and parasites', ['None seen', 'Seen'], ['None seen']), line('organism', 'Parasite seen', { when: { key: 'op', is: ['Seen'] } }), pick('wbc', 'White cells (per HPF)', ['None', '0–5', '6–10', '> 10', 'Full field'], ['None', '0–5']), pick('rbc', 'Red cells (per HPF)', ['None', '0–5', '6–10', '> 10', 'Full field'], ['None'])] },
  { id: 'urinalysis', title: 'Urinalysis', match: /urinalysis|urine (analysis|dipstick|microscopy)/i, fields: [
    pick('colour', 'Colour', ['Yellow', 'Pale yellow', 'Dark yellow', 'Red', 'Brown'], ['Yellow', 'Pale yellow']), pick('look', 'Appearance', ['Clear', 'Slightly turbid', 'Turbid'], ['Clear']), num('ph', 'pH', '', 4.5, 8), num('sg', 'Specific gravity', '', 1.005, 1.03),
    ...([['protein', 'Protein'], ['glucose', 'Glucose'], ['ketones', 'Ketones'], ['blood', 'Blood'], ['bili', 'Bilirubin']] as const).map(([key, label]) => pick(key, label, GRADES, ['Negative'])), pick('uro', 'Urobilinogen', ['Normal', 'Raised'], ['Normal']), pick('nitrite', 'Nitrite', ['Negative', 'Positive'], ['Negative']), pick('leuk', 'Leucocyte esterase', GRADES, ['Negative']),
    pick('wbc', 'White cells (per HPF)', ['0–5', '6–10', '11–20', '> 20', 'Full field'], ['0–5']), pick('rbc', 'Red cells (per HPF)', ['0–2', '3–5', '6–10', '> 10', 'Full field'], ['0–2']), pick('bact', 'Bacteria', ['None', 'Few', 'Moderate', 'Many'], ['None', 'Few']), line('casts', 'Casts, crystals or other'),
  ] },
  { id: 'csf', title: 'CSF analysis', match: /\bCSF\b/i, fields: [pick('look', 'Appearance', ['Clear and colourless', 'Turbid', 'Bloodstained', 'Xanthochromic'], ['Clear and colourless']), num('wbc', 'White cells', '/µL', 0, 5, { critical: [undefined, 100] }), num('neut', 'Neutrophils', '%'), num('lymph', 'Lymphocytes', '%'), num('rbc', 'Red cells', '/µL', 0, 5), num('protein', 'Protein', 'mg/dL', 15, 45), num('glucose', 'Glucose', 'mg/dL', 40, 70, { critical: [30, undefined] }), pick('gram', 'Gram stain', ['No organisms seen', 'Organisms seen'], ['No organisms seen']), line('organism', 'Organisms', { when: { key: 'gram', is: ['Organisms seen'] } }), pick('ink', 'India ink / CrAg', ['Negative', 'Positive'], ['Negative'])] },
  { id: 'crossmatch', title: 'Crossmatch', match: /cross-?match/i, fields: [pick('abo', 'Patient ABO group', ['A', 'B', 'AB', 'O']), pick('rh', 'Rh (D)', ['Positive', 'Negative']), long('units', 'Unit numbers and result of each'), pick('compat', 'Compatibility', ['Compatible', 'Incompatible'], ['Compatible'])] },
  { id: 'group', title: 'Blood group and antibody screen', match: /group and save|blood group|group & save/i, fields: [pick('abo', 'ABO group', ['A', 'B', 'AB', 'O']), pick('rh', 'Rh (D)', ['Positive', 'Negative']), pick('screen', 'Antibody screen', ['Negative', 'Positive'], ['Negative'])] },
  { id: 'vl', title: 'Viral load', match: /viral load/i, fields: [pick('detected', 'Target', ['Not detected', 'Detected'], ['Not detected']), num('copies', 'Viral load', '', undefined, undefined, { reference: 'copies/mL or IU/mL', when: { key: 'detected', is: ['Detected'] } }), line('method', 'Platform and limit of detection')] },
  { id: 'histo', title: 'Histopathology', match: /histopath|biopsy/i, fields: [line('site', 'Specimen and site'), long('macro', 'Macroscopy'), long('micro', 'Microscopy'), long('dx', 'Diagnosis')] },
  { id: 'pap', title: 'Cervical cytology', match: /cervical cytology|\bpap\b/i, fields: [pick('adequacy', 'Specimen adequacy', ['Satisfactory', 'Unsatisfactory'], ['Satisfactory']), pick('category', 'Result (Bethesda)', ['NILM', 'ASC-US', 'ASC-H', 'LSIL', 'HSIL', 'AGC', 'Squamous cell carcinoma', 'Adenocarcinoma'], ['NILM']), long('findings', 'Other findings and recommendation')] },
  { id: 'fnac', title: 'Fine-needle aspiration cytology', match: /fine-?needle|\bFNAC?\b/i, fields: [line('site', 'Site'), long('micro', 'Microscopy'), long('dx', 'Cytological diagnosis')] },
]

export interface LabSection { id: string; title: string; fields: LabField[] }

/** Reads a catalogue range such as "< 5 mg/L" or "0.5–2.0 mmol/L". */
export function parseRange(text = ''): Pick<LabField, 'low' | 'high' | 'unit'> | null {
  const between = text.match(/^\s*(-?[\d.]+)\s*[–-]\s*(-?[\d.]+)\s*(.*)$/)
  if (between) return { low: Number(between[1]), high: Number(between[2]), unit: between[3].trim() }
  const single = text.match(/^\s*([<>])\s*([\d.]+)\s*(.*)$/)
  if (!single) return null
  return { ...(single[1] === '<' ? { high: Number(single[2]) } : { low: Number(single[2]) }), unit: single[3].trim() }
}

/** The form for an order: one section per test in it. Tests the laboratory added itself get a single line with their catalogue range. */
export function labFormFor(order: Pick<ClinicalOrder, 'title' | 'kind'>, catalogue: InvestigationItem[]): LabSection[] {
  const found = LAB_TEMPLATES.filter((item) => item.match.test(order.title) && !item.not?.test(order.title))
  if (!found.length) {
    const item = catalogueItem(order, catalogue)
    const range = parseRange(item?.refRange)
    return [{ id: 'result', title: order.title, fields: [range ? { key: 'value', label: item!.name, type: 'number', ...range } : { key: 'value', label: 'Result', type: 'text', reference: item?.refRange }, ...(range ? [] : [{ key: 'unit', label: 'Unit', type: 'text' as const }])] }]
  }
  return found.map((template) => {
    const only = template.fields.length === 1 && template.fields[0].type === 'number' ? template.fields[0] : null
    // The laboratory sets its own range for single-value tests in the catalogue.
    const own = only && parseRange(catalogue.find((item) => item.kind === 'Laboratory' && template.match.test(item.name) && !template.not?.test(item.name))?.refRange)
    if (!only || !own) return template
    const sameUnit = !own.unit || own.unit === only.unit
    return { ...template, fields: [{ ...only, low: own.low, high: own.high, male: undefined, unit: own.unit || only.unit, critical: sameUnit ? only.critical : undefined }] }
  })
}

export const fieldId = (section: LabSection, field: LabField) => `${section.id}.${field.key}`
export const isShown = (section: LabSection, field: LabField, values: Record<string, string>) => !field.when || field.when.is.includes(values[`${section.id}.${field.when.key}`] ?? '')

const limits = (field: LabField, patient?: Pick<Patient, 'sex'>): [number | undefined, number | undefined] => {
  if (field.male && patient?.sex === 'Male') return [field.male[0], Number.isFinite(field.male[1]) ? field.male[1] : undefined]
  return [field.low, field.high]
}

export function rangeText(field: LabField, patient?: Pick<Patient, 'sex'>) {
  if (field.reference) return field.reference
  if (field.type === 'choice') return field.normal && !field.key.startsWith('s-') ? field.normal[0] : ''
  const [low, high] = limits(field, patient)
  return low !== undefined && high !== undefined ? `${low}–${high}` : high !== undefined ? `< ${high}` : low !== undefined ? `≥ ${low}` : ''
}

const NUMBER = /^\s*([<>])?\s*(-?\d+(?:\.\d+)?)\s*$/
export const isNumber = (value: string) => NUMBER.test(value)

/** Adult limits do not fit younger patients, so nothing is flagged automatically for them. */
export const ADULT_AGE = 16

export function flagOf(field: LabField, value: string | undefined, patient?: Pick<Patient, 'sex' | 'age'>): LabFlag {
  if (!value?.trim()) return ''
  if (field.type === 'choice') return field.normal && !field.normal.includes(value) ? 'abnormal' : ''
  const read = field.type === 'number' && value.match(NUMBER)
  if (!read || (patient && patient.age < ADULT_AGE)) return ''
  const amount = Number(read[2]) + (read[1] === '<' ? -1e-9 : read[1] === '>' ? 1e-9 : 0)
  if (field.critical?.[0] !== undefined && amount < field.critical[0]) return 'critical low'
  if (field.critical?.[1] !== undefined && amount > field.critical[1]) return 'critical high'
  const [low, high] = limits(field, patient)
  if (low !== undefined && amount < low) return 'low'
  // "< 5" means 5 itself is already raised; "4–11" includes both ends.
  if (high !== undefined && (low === undefined ? amount >= high : amount > high)) return 'high'
  return ''
}

export interface LabRow { section: string; label: string; value: string; unit: string; range: string; flag: LabFlag }

/** Every completed line, in form order. With `blank`, all lines (for a form to fill in by hand). */
export function labRows(sections: LabSection[], values: Record<string, string>, patient?: Patient, blank = false): LabRow[] {
  return sections.flatMap((section) => section.fields
    .filter((field) => blank || (isShown(section, field, values) && values[fieldId(section, field)]?.trim()))
    .map((field) => ({ section: section.title, label: field.label, value: blank ? '' : values[fieldId(section, field)].trim(), unit: field.unit ?? '', range: rangeText(field, patient), flag: blank ? '' as const : flagOf(field, values[fieldId(section, field)], patient) })))
}

/** The rows of a saved report. They are kept with the result, so a later change to a range never rewrites an old report. */
export const reportRows = (order: ClinicalOrder): LabRow[] => order.report?.rows ?? []

/** One line of text for places that show results as text (timeline, alerts, handover). */
export const labSummary = (rows: LabRow[], comment: string) => [
  rows.map((row) => `${row.label} ${row.value}${row.unit ? ` ${row.unit}` : ''}${row.flag ? ` (${row.flag})` : ''}`).join(' · '),
  comment.trim(),
].filter(Boolean).join(rows.length ? '. ' : '')

/** Students and interns enter results and residents write reports; someone qualified verifies them. */
export function canVerifyReport(kind: ClinicalOrder['kind'], role: string | null, level?: string | null) {
  if (kind === 'Imaging') return role === 'diagnostics' && level !== 'Radiology resident'
  if (role !== 'laboratory') return false
  const step = LADDERS.Laboratory.find((item) => item.id === level)
  return !step || step.rank >= 3
}

export const specimenOf = (order: Pick<ClinicalOrder, 'title' | 'kind'>, catalogue: InvestigationItem[]) => catalogueItem(order, catalogue)?.specimen
  ?? (/gas/i.test(order.title) ? 'Arterial blood' : /blood culture/i.test(order.title) ? 'Blood' : 'Venous blood')

export const when = (iso?: string) => iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
export const FLAG_TEXT: Record<LabFlag, string> = { '': '', low: 'L', high: 'H', 'critical low': 'LL · critical', 'critical high': 'HH · critical', abnormal: 'Abnormal' }

export interface LabReportInput { facility: FacilitySettings; patient: Patient; order: ClinicalOrder; catalogue: InvestigationItem[]; outside?: string; blank?: boolean }

/** The formal laboratory report, or with `blank` an empty form to fill in at the bench. */
export function labReportHtml({ facility, patient, order, catalogue, outside, blank }: LabReportInput) {
  const report: LabReport | undefined = blank ? undefined : order.report
  const rows = blank ? labRows(labFormFor(order, catalogue), {}, patient, true) : reportRows(order)
  const sections = [...new Set(rows.map((row) => row.section))]
  const verified = !blank && order.status === 'completed'
  const body = sections.map((section) => `<tr class="group"><th colspan="5">${esc(section)}</th></tr>${rows.filter((row) => row.section === section).map((row) => `<tr${row.flag ? ' class="flagged"' : ''}><td>${esc(row.label)}</td><td class="value">${esc(row.value)}</td><td>${esc(row.unit)}</td><td>${esc(row.range)}</td><td>${esc(FLAG_TEXT[row.flag])}</td></tr>`).join('')}`).join('')
  const status = blank ? 'RESULT FORM' : verified ? 'LABORATORY REPORT' : 'PROVISIONAL REPORT'
  const comment = blank ? '' : report ? report.comment : order.result ?? ''
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(order.title)} · ${esc(patient.name)}</title><style>${FORM_CSS}
  .group th{background:#e6e6e6;text-transform:none;font-size:12.5px}.value{font-weight:700;min-width:70px;overflow-wrap:anywhere;white-space:pre-wrap}.flagged .value,.flagged td:last-child{font-weight:800}.flagged td{background:#f7f2e4}
  tr{break-inside:avoid}.notice{border:1.5px solid #111;padding:6px 9px;font-weight:700;margin:10px 0}${blank ? 'td{height:30px}' : ''}
  @media(max-width:560px){body{padding:12px;font-size:12px}dl{grid-template-columns:1fr 1fr}th,td{padding:5px}}
  </style></head><body>
  <header><div><h1>${esc(facility.name)}</h1><div class="muted">${esc(['Clinical laboratory', facility.city, facility.country].filter(Boolean).join(' · '))}${facility.phone ? ` · ${esc(facility.phone)}` : ''}</div></div>
  <div style="text-align:right"><b>${status}</b><div class="muted mono">${esc(order.id)}</div></div></header>
  ${!blank && !verified ? '<div class="notice">Not yet verified. Do not use as a final report.</div>' : ''}
  <dl><div><dt>Patient</dt><dd>${esc(patient.name)}</dd></div><div><dt>MRN</dt><dd class="mono">${esc(patient.mrn)}</dd></div><div><dt>Age / sex</dt><dd>${esc(patient.age)} · ${esc(patient.sex)}</dd></div>
  <div><dt>Test</dt><dd>${esc(order.title)}</dd></div><div><dt>Section</dt><dd>${esc(labSectionOf(order, catalogue))}</dd></div><div><dt>Priority</dt><dd>${esc(order.priority)}</dd></div>
  <div><dt>Requested by</dt><dd>${esc(order.createdBy)}</dd></div><div><dt>Requested</dt><dd>${esc(when(order.createdAt))}</dd></div><div><dt>Specimen</dt><dd>${esc(order.specimen ? `${order.specimen.type} · ${order.specimen.id}` : specimenOf(order, catalogue))}</dd></div>
  ${order.specimen ? `<div><dt>Sample ${order.specimen.received ? 'received' : 'taken'}</dt><dd>${esc(when(order.specimen.collectedAt))}</dd></div>` : ''}${report ? `<div><dt>Reported</dt><dd>${esc(when(report.at))}</dd></div>` : ''}${outside ? `<div><dt>Done at</dt><dd>${esc(outside)}</dd></div>` : ''}</dl>
  ${rows.length ? `<table><thead><tr><th>Test</th><th>Result</th><th>Unit</th><th>Reference</th><th>Flag</th></tr></thead><tbody>${body}</tbody></table>` : ''}
  ${patient.age < ADULT_AGE && rows.length ? '<p class="muted">Adult reference ranges are shown and values are not flagged. Interpret for the patient’s age.</p>' : ''}
  ${blank || comment ? `<h2>${rows.length || blank ? 'Comment' : 'Result'}</h2><div class="box" style="white-space:pre-wrap">${esc(comment)}</div>` : ''}
  ${report?.calledTo ? `<p><b>Critical result reported to:</b> ${esc(report.calledTo)}, ${esc(when(report.at))}</p>` : ''}
  <div class="sign"><div>${report ? `<b>${esc(report.by)}</b><br>` : ''}${outside ? 'Entered by' : 'Performed by'} — name, signature and date</div><div>${report?.verifiedBy ? `<b>${esc(report.verifiedBy)}</b> · ${esc(when(report.verifiedAt))}<br>` : ''}${outside ? 'Checked by' : 'Verified by'} — name, signature and stamp</div></div>
  <footer>${blank ? 'Enter these results in the record under the request number above.' : 'Results relate only to the specimen received. Confidential patient information.'}</footer>
  </body></html>`
}

export function labReportCsv(order: ClinicalOrder, patient: Patient): Array<Array<string | number | undefined>> {
  const report = order.report
  return [
    ['Request', 'Patient', 'MRN', 'Test', 'Section', 'Line', 'Result', 'Unit', 'Reference', 'Flag', 'Performed by', 'Reported', 'Verified by', 'Verified', 'Comment'],
    ...(reportRows(order).length ? reportRows(order) : [{ section: '', label: 'Result', value: order.result ?? '', unit: '', range: '', flag: '' }]).map((row) => [order.id, patient.name, patient.mrn, order.title, row.section, row.label, row.value, row.unit, row.range, row.flag, report?.by, when(report?.at), report?.verifiedBy, when(report?.verifiedAt), report?.comment]),
  ]
}
