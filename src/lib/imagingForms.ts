import { esc, FORM_CSS, modalityOf } from './diagnostics'
import { ADULT_AGE, FLAG_TEXT, labRows, reportRows, type LabField, type LabSection, when } from './labForms'
import type { ClinicalOrder, FacilitySettings, InvestigationItem, Patient } from '../types'

/**
 * Report forms for imaging. Each study lists what has to be looked at, with the sentence used when it is normal,
 * and the measurements that belong to it. Measurement ranges are for adults.
 */
interface StudyForm { id: string; title: string; match: RegExp; not?: RegExp; fields: LabField[] }

const see = (key: string, label: string, normalText: string, extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'long', normalText, ...extra })
const num = (key: string, label: string, unit: string, low?: number, high?: number, extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'number', unit, low, high, ...extra })
const pick = (key: string, label: string, options: string[], normal?: string[], extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'choice', options, normal, ...extra })
const line = (key: string, label: string, extra: Partial<LabField> = {}): LabField => ({ key, label, type: 'text', ...extra })

const BIRADS = ['0 — more imaging needed', '1 — negative', '2 — benign', '3 — probably benign', '4 — suspicious', '5 — highly suggestive of malignancy', '6 — known malignancy']
const BONES = see('bones', 'Bones', 'No fracture, dislocation or destructive bone lesion.')
const CT = '(?:\\bCT\\b|computed tomography)'
const MRI = '(?:\\bMRI\\b|\\bMR\\b)'
const US = '(?:ultrasound|sonograph|\\bUS\\b)'
const XR = '(?:x-?ray|radiograph|\\bCXR\\b)'
/** Both words, in either order. */
const both = (a: string, b: string) => new RegExp(`(?=.*${a})(?=.*(?:${b}))`, 'i')

export const STUDY_FORMS: StudyForm[] = [
  // X-ray
  { id: 'cxr', title: 'Chest X-ray', match: both(XR, 'chest|\\bCXR\\b'), fields: [
    see('lungs', 'Lungs', 'Lungs are clear. No consolidation, collapse or mass.'), see('pleura', 'Pleura', 'No pleural effusion or pneumothorax.'), see('heart', 'Heart and mediastinum', 'Heart size and mediastinal contours are normal.'), see('hila', 'Hila', 'Hila are normal.'), see('bones', 'Bones and soft tissues', 'No acute bony abnormality.'), line('lines', 'Lines and tubes'),
  ] },
  { id: 'xspine', title: 'X-ray spine', match: both(XR, 'spine|cervical|lumbar|thoracic|dorsal|sacr'), fields: [see('align', 'Alignment', 'Normal alignment.'), see('bodies', 'Vertebral bodies', 'Vertebral body heights are preserved. No fracture.'), see('discs', 'Disc spaces', 'Disc spaces are preserved.'), see('posterior', 'Posterior elements', 'Pedicles and posterior elements are intact.'), see('soft', 'Soft tissues', 'Paravertebral soft tissues are normal.')] },
  { id: 'xabdo', title: 'X-ray abdomen', match: both(XR, 'abdom|\\bKUB\\b'), fields: [see('gas', 'Bowel gas', 'Normal bowel gas pattern. No dilated loops.'), see('free', 'Free gas', 'No free intraperitoneal gas.'), see('calc', 'Calcification', 'No abnormal calcification.'), see('bones', 'Bones', 'No bony abnormality.')] },
  { id: 'xpelvis', title: 'X-ray pelvis and hips', match: both(XR, 'pelvi|\\bhips?\\b'), fields: [see('ring', 'Pelvic ring', 'Pelvic ring is intact.'), see('hips', 'Hips', 'Both hips are congruent. No fracture of the femoral necks.'), see('si', 'Sacroiliac joints and symphysis', 'Sacroiliac joints and pubic symphysis are normal.'), see('soft', 'Soft tissues', 'Soft tissues are normal.')] },
  { id: 'xlimb', title: 'X-ray limb', match: both(XR, 'limb|forearm|\\barm\\b|humer|elbow|wrist|hand|finger|thumb|shoulder|clavic|femur|thigh|knee|tibia|fibula|\\bleg\\b|ankle|foot|feet|\\btoe|heel|calcane|scaph|radius|ulna'), fields: [pick('side', 'Side', ['Right', 'Left', 'Both']), line('views', 'Views'), BONES, see('joints', 'Joints', 'Joint alignment and spaces are preserved. No effusion.'), see('soft', 'Soft tissues', 'No soft-tissue swelling or radiopaque foreign body.')] },
  // Ultrasound
  { id: 'usabdo', title: 'Ultrasound abdomen', match: both(US, 'abdom|liver|biliary|renal|kidney|\\bKUB\\b'), fields: [
    see('liver', 'Liver', 'Normal size and echotexture. No focal lesion.'), see('gb', 'Gallbladder', 'No gallstones or wall thickening.'), num('cbd', 'Common bile duct', 'mm', undefined, 7), see('pancreas', 'Pancreas', 'Visualised pancreas is normal.'), num('spleen', 'Spleen length', 'cm', undefined, 13),
    num('rk', 'Right kidney length', 'cm', 9, 13), num('lk', 'Left kidney length', 'cm', 9, 13), see('kidneys', 'Kidneys', 'Normal cortical echogenicity. No stones or hydronephrosis.'), see('aorta', 'Aorta', 'Normal calibre abdominal aorta.'), see('fluid', 'Free fluid', 'No free fluid.'),
  ] },
  { id: 'uspelvis', title: 'Ultrasound pelvis', match: both(US, 'pelvi|transvaginal|prostat|gynae'), not: /obstetric|pregnan|fetal/i, fields: [
    see('uterus', 'Uterus', 'Normal size and echotexture. No fibroid.', { sex: 'Female' }), num('endo', 'Endometrial thickness', 'mm', undefined, undefined, { sex: 'Female' }), see('ro', 'Right ovary', 'Normal size, no cyst or mass.', { sex: 'Female' }), see('lo', 'Left ovary', 'Normal size, no cyst or mass.', { sex: 'Female' }), see('pod', 'Pouch of Douglas', 'No free fluid.', { sex: 'Female' }),
    num('prostate', 'Prostate volume', 'mL', undefined, 30, { sex: 'Male' }), see('sv', 'Seminal vesicles', 'Normal.', { sex: 'Male' }), see('bladder', 'Bladder', 'Normal wall, no stone or mass.'), num('pvr', 'Post-void residual', 'mL', undefined, 100),
  ] },
  { id: 'obs', title: 'Obstetric ultrasound', match: both(US, 'obstetric|pregnan|fetal|foetal|antenatal'), fields: [
    pick('number', 'Number of fetuses', ['1', '2', '3 or more']), pick('heart', 'Fetal heart activity', ['Present', 'Absent'], ['Present']), num('fhr', 'Fetal heart rate', 'bpm', 110, 160), pick('lie', 'Presentation', ['Cephalic', 'Breech', 'Transverse', 'Variable (early)']),
    num('crl', 'Crown–rump length', 'mm'), num('bpd', 'Biparietal diameter', 'mm'), num('hc', 'Head circumference', 'mm'), num('ac', 'Abdominal circumference', 'mm'), num('fl', 'Femur length', 'mm'), line('ga', 'Gestational age by scan'), line('edd', 'Expected date of delivery'), num('efw', 'Estimated fetal weight', 'g'),
    pick('placenta', 'Placental site', ['Anterior', 'Posterior', 'Fundal', 'Lateral', 'Low-lying', 'Praevia'], ['Anterior', 'Posterior', 'Fundal', 'Lateral'], { reference: 'clear of the cervix' }), num('afi', 'Amniotic fluid index', 'cm', 5, 25), num('cervix', 'Cervical length', 'mm', 25), see('anatomy', 'Fetal anatomy', 'No abnormality seen in the structures examined.'),
  ] },
  { id: 'neck', title: 'Ultrasound neck and thyroid', match: both(US, 'neck|thyroid'), fields: [see('right', 'Right lobe', 'Normal size and echotexture. No nodule.'), see('left', 'Left lobe', 'Normal size and echotexture. No nodule.'), num('isthmus', 'Isthmus', 'mm', undefined, 5), pick('tirads', 'TI-RADS (highest)', ['TR1 — benign', 'TR2 — not suspicious', 'TR3 — mildly suspicious', 'TR4 — moderately suspicious', 'TR5 — highly suspicious'], ['TR1 — benign', 'TR2 — not suspicious'], { reference: 'TR1–TR2, if a nodule is present' }), see('nodes', 'Lymph nodes', 'No enlarged or suspicious cervical nodes.')] },
  { id: 'usbreast', title: 'Breast ultrasound', match: both(US, 'breast'), fields: [see('right', 'Right breast', 'No cyst or solid mass.'), see('left', 'Left breast', 'No cyst or solid mass.'), see('axilla', 'Axillae', 'No suspicious axillary nodes.'), pick('birads', 'BI-RADS category', BIRADS, BIRADS.slice(1, 3), { reference: '1–2' })] },
  { id: 'cranial', title: 'Cranial ultrasound', match: both(US, 'cranial'), fields: [see('vent', 'Ventricles', 'Ventricles are normal in size.'), see('ivh', 'Haemorrhage', 'No germinal matrix or intraventricular haemorrhage.'), see('para', 'Parenchyma', 'Normal periventricular echogenicity. No cysts.'), see('midline', 'Midline', 'Midline structures are normal. No shift.')] },
  // Echo and Doppler
  { id: 'echo', title: 'Echocardiogram', match: /echocardio|\becho\b|\bTTE\b/i, fields: [
    num('ef', 'Ejection fraction', '%', 54, undefined, { male: [52, Infinity], critical: [20, undefined] }), num('lvidd', 'LV diastolic diameter', 'mm', 38, 52, { male: [42, 58] }), num('ivs', 'Septal thickness', 'mm', 6, 9, { male: [6, 10] }), num('la', 'Left atrial diameter', 'mm', 27, 38, { male: [30, 40] }), num('tapse', 'TAPSE', 'mm', 17), num('rvsp', 'RV systolic pressure', 'mmHg', undefined, 36),
    see('lv', 'Left ventricle', 'Normal size and systolic function. No regional wall-motion abnormality.'), see('rv', 'Right ventricle', 'Normal size and function.'), see('valves', 'Valves', 'Normal valve morphology. No significant stenosis or regurgitation.'), see('peri', 'Pericardium', 'No pericardial effusion.'), line('other', 'Thrombus, shunt or other'),
  ] },
  { id: 'veins', title: 'Doppler lower-limb veins', match: /(?=.*doppler)(?=.*(vein|venous|\bDVT\b))/i, fields: [pick('dvt', 'Deep vein thrombosis', ['Not seen', 'Right', 'Left', 'Both sides'], ['Not seen']), see('right', 'Right deep veins', 'Fully compressible with normal flow from groin to calf.'), see('left', 'Left deep veins', 'Fully compressible with normal flow from groin to calf.'), line('extent', 'Highest level of thrombus', { when: { key: 'dvt', is: ['Right', 'Left', 'Both sides'] } }), see('sup', 'Superficial veins', 'No superficial thrombophlebitis.')] },
  { id: 'carotid', title: 'Carotid Doppler', match: /carotid/i, not: /\bCT\b|\bMR|angiogra/i, fields: [num('rpsv', 'Right ICA peak velocity', 'cm/s', undefined, 125), num('lpsv', 'Left ICA peak velocity', 'cm/s', undefined, 125), ...[['rs', 'Right ICA stenosis'], ['ls', 'Left ICA stenosis']].map(([key, label]) => pick(key, label, ['None', 'Under 50%', '50–69%', '70% or more', 'Near occlusion', 'Occluded'], ['None', 'Under 50%'], { reference: 'under 50%' })), see('plaque', 'Plaque', 'No significant plaque.'), see('vert', 'Vertebral arteries', 'Forward flow in both vertebral arteries.')] },
  // CT
  { id: 'cthead', title: 'CT head', match: both(CT, 'head|brain'), not: /angiogra/i, fields: [see('bleed', 'Haemorrhage', 'No intracranial haemorrhage.'), see('ischaemia', 'Grey–white differentiation', 'Preserved. No established infarct.'), see('mass', 'Mass effect', 'No mass, midline shift or herniation.'), see('vent', 'Ventricles and cisterns', 'Normal for age.'), see('bone', 'Skull', 'No skull fracture.'), see('sinus', 'Sinuses and mastoids', 'Clear.')] },
  { id: 'cta', title: 'CT angiography head and neck', match: /(?=.*\bCT\b)(?=.*angiogra)(?=.*(head|neck|brain|carotid|willis))/i, fields: [see('arch', 'Aortic arch', 'Normal arch and great-vessel origins.'), see('carotid', 'Carotid arteries', 'No significant stenosis or dissection.'), see('vert', 'Vertebral and basilar arteries', 'Patent. No dissection.'), see('willis', 'Circle of Willis', 'No large-vessel occlusion or aneurysm.'), see('brain', 'Brain', 'No haemorrhage or established infarct.')] },
  { id: 'ctpa', title: 'CT pulmonary angiogram', match: /\bCTPA\b|CT pulmonary/i, fields: [pick('pe', 'Pulmonary embolism', ['Not seen', 'Central', 'Lobar', 'Segmental', 'Subsegmental', 'Study not diagnostic'], ['Not seen']), see('rv', 'Right heart', 'No right ventricular strain.'), num('mpa', 'Main pulmonary artery', 'mm', undefined, 30), see('lungs', 'Lungs', 'No infarct, consolidation or mass.'), see('pleura', 'Pleura', 'No effusion or pneumothorax.'), see('med', 'Mediastinum', 'No enlarged nodes. Normal aorta.')] },
  { id: 'ctchest', title: 'CT chest', match: both(CT, 'chest|thorax|\\bHRCT\\b'), not: /pulmonary angio|CTPA/i, fields: [see('lungs', 'Lungs', 'No nodule, consolidation or interstitial change.'), see('airways', 'Airways', 'Central airways are patent.'), see('pleura', 'Pleura', 'No effusion or pneumothorax.'), see('med', 'Mediastinum and hila', 'No enlarged lymph nodes.'), see('heart', 'Heart and great vessels', 'Normal. No pericardial effusion.'), see('bones', 'Bones and chest wall', 'No destructive bone lesion.')] },
  { id: 'ctabdo', title: 'CT abdomen and pelvis', match: both(CT, 'abdom|pelvi|\\bKUB\\b'), fields: [see('liver', 'Liver and biliary tree', 'No focal liver lesion or biliary dilatation.'), see('organs', 'Pancreas, spleen and adrenals', 'Normal.'), see('kidneys', 'Kidneys and ureters', 'No stone, mass or hydronephrosis.'), see('bowel', 'Bowel and appendix', 'No obstruction or wall thickening. Appendix is normal.'), see('free', 'Free gas and fluid', 'None.'), see('vessels', 'Vessels and nodes', 'Normal calibre aorta. No enlarged nodes.'), see('pelvis', 'Pelvic organs', 'Normal.'), see('bones', 'Bones and lung bases', 'No significant abnormality.')] },
  { id: 'ctspine', title: 'CT spine', match: both(CT, 'spine|cervical|lumbar'), fields: [see('align', 'Alignment', 'Normal alignment.'), see('bones', 'Vertebrae', 'No fracture or destructive lesion.'), see('canal', 'Spinal canal', 'No bony canal narrowing.'), see('discs', 'Discs and foramina', 'No significant disc protrusion or foraminal narrowing.'), see('soft', 'Soft tissues', 'No prevertebral swelling.')] },
  // MRI
  { id: 'mrbrain', title: 'MRI brain', match: both(MRI, 'brain|head'), fields: [see('dwi', 'Diffusion', 'No restricted diffusion.'), see('para', 'Brain parenchyma', 'Normal signal. No mass.'), see('blood', 'Blood products', 'No haemorrhage or microbleeds.'), see('vent', 'Ventricles and extra-axial spaces', 'Normal for age. No collection.'), see('post', 'Posterior fossa and pituitary', 'Normal.'), see('flow', 'Major flow voids', 'Preserved.'), see('enh', 'Enhancement (if contrast given)', 'No abnormal enhancement.', { optional: true })] },
  { id: 'mrspine', title: 'MRI spine', match: both(MRI, 'spine|cervical|lumbar|thoracic'), fields: [see('align', 'Alignment and vertebrae', 'Normal alignment and marrow signal.'), see('discs', 'Discs', 'No significant disc protrusion.'), see('canal', 'Spinal canal', 'No canal narrowing.'), see('cord', 'Cord and conus', 'Normal cord signal. Conus ends at a normal level.'), see('roots', 'Nerve roots and foramina', 'No nerve root compression.'), see('soft', 'Soft tissues', 'No collection or mass.')] },
  { id: 'mrknee', title: 'MRI knee', match: both(MRI, 'knee'), fields: [pick('side', 'Side', ['Right', 'Left']), see('mm', 'Medial meniscus', 'Intact.'), see('lm', 'Lateral meniscus', 'Intact.'), see('cruc', 'Cruciate ligaments', 'ACL and PCL are intact.'), see('coll', 'Collateral ligaments', 'Intact.'), see('ext', 'Extensor mechanism', 'Intact.'), see('cart', 'Cartilage and bone', 'No cartilage defect or marrow oedema.'), see('eff', 'Effusion', 'No significant joint effusion.')] },
  { id: 'mrcp', title: 'MRCP', match: /\bMRCP\b/i, fields: [see('ihd', 'Intrahepatic ducts', 'Not dilated.'), num('cbd', 'Common bile duct', 'mm', undefined, 7), see('stones', 'Duct stones', 'No filling defect.'), see('gb', 'Gallbladder', 'No gallstones.'), see('pd', 'Pancreatic duct', 'Not dilated.'), see('panc', 'Pancreas', 'Normal.')] },
  // Other
  { id: 'pet', title: 'PET-CT (FDG)', match: /\bPET\b/i, fields: [num('glucose', 'Glucose at injection', 'mg/dL', undefined, 200), line('dose', 'FDG activity and uptake time'), see('hn', 'Head and neck', 'No abnormal FDG uptake.'), see('chest', 'Chest', 'No abnormal FDG uptake.'), see('abdo', 'Abdomen and pelvis', 'No abnormal FDG uptake.'), see('bone', 'Bones and marrow', 'No abnormal FDG uptake.'), line('suv', 'Highest SUVmax and site')] },
  { id: 'mammo', title: 'Mammography', match: /mammo/i, fields: [pick('density', 'Breast density', ['A — almost entirely fatty', 'B — scattered', 'C — heterogeneously dense', 'D — extremely dense']), see('right', 'Right breast', 'No mass, suspicious calcification or distortion.'), see('left', 'Left breast', 'No mass, suspicious calcification or distortion.'), see('axilla', 'Axillae and skin', 'Normal.'), pick('birads', 'BI-RADS category', BIRADS, BIRADS.slice(1, 3), { reference: '1–2' })] },
  { id: 'barium', title: 'Barium swallow', match: /barium|contrast swallow/i, fields: [see('phase', 'Swallowing phase', 'No aspiration or residue.'), see('oes', 'Oesophagus', 'Normal calibre and mucosa. No stricture.'), see('mot', 'Motility', 'Normal peristalsis.'), see('goj', 'Gastro-oesophageal junction', 'No hiatus hernia. Reflux not seen.')] },
  { id: 'hsg', title: 'Hysterosalpingogram', match: /\bHSG\b|hysterosalping/i, fields: [see('cavity', 'Uterine cavity', 'Normal shape and outline.'), ...[['rt', 'Right tube'], ['lt', 'Left tube']].map(([key, label]) => pick(key, label, ['Patent, free spill', 'Proximal block', 'Distal block', 'Hydrosalpinx', 'Not seen'], ['Patent, free spill']))] },
  { id: 'dexa', title: 'DEXA bone density', match: /\bDE?XA\b|bone density/i, fields: [num('ls', 'Lumbar spine T-score', '', -1), num('fn', 'Femoral neck T-score', '', -1), num('hip', 'Total hip T-score', '', -1), num('lsbmd', 'Lumbar spine density', 'g/cm²'), num('fnbmd', 'Femoral neck density', 'g/cm²'), line('frax', 'FRAX 10-year risk')] },
  { id: 'bonescan', title: 'Bone scan', match: /bone scan/i, fields: [line('dose', 'Tracer activity'), see('skeleton', 'Skeleton', 'Symmetrical physiological uptake. No focal lesion.'), see('soft', 'Kidneys and soft tissues', 'Normal excretion.')] },
  { id: 'thyscan', title: 'Thyroid scan', match: /thyroid (scan|scinti|uptake)/i, not: /ultrasound/i, fields: [line('dose', 'Tracer and activity'), see('uptake', 'Distribution', 'Even uptake in both lobes. No hot or cold nodule.'), num('pct', 'Uptake', '%'), line('ectopic', 'Ectopic or retrosternal uptake')] },
  { id: 'biopsy', title: 'Image-guided biopsy', match: /biopsy|\bFNA/i, fields: [pick('consent', 'Written consent', ['Obtained', 'Not obtained'], ['Obtained']), line('site', 'Target and side'), line('needle', 'Needle and number of passes'), line('sample', 'Samples and where sent'), pick('comp', 'Immediate complication', ['None', 'Bleeding', 'Pneumothorax', 'Other'], ['None']), line('after', 'Aftercare')] },
  { id: 'drain', title: 'Image-guided drain', match: /drain/i, fields: [pick('consent', 'Written consent', ['Obtained', 'Not obtained'], ['Obtained']), line('site', 'Collection and approach'), line('size', 'Drain type and size'), num('volume', 'Volume drained', 'mL'), line('fluid', 'Appearance, and samples sent'), pick('comp', 'Immediate complication', ['None', 'Bleeding', 'Pneumothorax', 'Other'], ['None']), line('after', 'Aftercare')] },
]

const CONTRAST = pick('contrast', 'Contrast', ['None', 'IV', 'Oral', 'IV and oral'])

/** The report form: how it was done, then a section for each study in the request. Unknown studies get a plain findings box. */
export function imagingFormFor(order: Pick<ClinicalOrder, 'title' | 'kind'>, catalogue: InvestigationItem[], patient?: Pick<Patient, 'sex'>): LabSection[] {
  const found = STUDY_FORMS.filter((item) => item.match.test(order.title) && !item.not?.test(order.title))
  const modality = modalityOf(order, catalogue)
  return [
    { id: 'exam', title: 'Examination', fields: [line('technique', 'Technique'), ...(modality === 'CT' || modality === 'MRI' ? [CONTRAST, line('agent', 'Agent and dose', { when: { key: 'contrast', is: ['IV', 'Oral', 'IV and oral'] } })] : []), line('compare', 'Compared with')] },
    ...(found.length ? found.map((item) => ({ ...item, fields: item.fields.filter((field) => !field.sex || !patient || field.sex === patient.sex || !['Male', 'Female'].includes(patient.sex)) }))
      : [{ id: 'study', title: order.title, fields: [{ key: 'findings', label: 'Findings', type: 'long' as const }] }]),
  ]
}

export interface ImagingReportInput { facility: FacilitySettings; patient: Patient; order: ClinicalOrder; catalogue: InvestigationItem[]; outside?: string; blank?: boolean; images?: string[] }

/** The formal imaging report, or with `blank` an empty form to fill in by hand. */
export function imagingReportHtml({ facility, patient, order, catalogue, outside, blank, images = [] }: ImagingReportInput) {
  const report = blank ? undefined : order.report
  const rows = blank ? labRows(imagingFormFor(order, catalogue, patient), {}, patient, true) : reportRows(order)
  const final = !blank && order.status === 'completed'
  const impression = blank ? '' : report ? report.comment : order.result ?? ''
  const sections = [...new Set(rows.map((row) => row.section))]
  const body = sections.map((section) => `<h2>${esc(section)}</h2><table><tbody>${rows.filter((row) => row.section === section).map((row) => `<tr${row.flag ? ' class="flagged"' : ''}><th>${esc(row.label)}</th><td>${esc(row.value)}${row.value && row.unit ? ` ${esc(row.unit)}` : ''}${blank && row.unit ? `<small>${esc(row.unit)}</small>` : ''}${row.flag ? ` <b>${esc(FLAG_TEXT[row.flag])}</b>` : ''}${row.range && (row.flag || blank) ? `<small>Reference ${esc(row.range)}</small>` : ''}</td></tr>`).join('')}</tbody></table>`).join('')
  const taken = order.acquired
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(order.title)} · ${esc(patient.name)}</title><style>${FORM_CSS}
  tbody th{width:32%;background:#fafafa;text-transform:none;font-size:12.5px}td{white-space:pre-wrap;overflow-wrap:anywhere}.flagged td{background:#f7f2e4}tr,.pictures img{break-inside:avoid}
  .notice{border:1.5px solid #111;padding:6px 9px;font-weight:700;margin:10px 0}.impression{border:1.5px solid #111;padding:10px;font-weight:600;white-space:pre-wrap;min-height:${blank ? 90 : 0}px}
  .pictures{display:grid;grid-template-columns:1fr 1fr;gap:8px}.pictures img{width:100%;max-height:95mm;object-fit:contain;background:#000}${blank ? 'td{height:34px}' : ''}
  @media(max-width:560px){body{padding:12px;font-size:12px}dl{grid-template-columns:1fr 1fr}}
  </style></head><body>
  <header><div><h1>${esc(facility.name)}</h1><div class="muted">${esc(['Radiology and imaging', facility.city, facility.country].filter(Boolean).join(' · '))}${facility.phone ? ` · ${esc(facility.phone)}` : ''}</div></div>
  <div style="text-align:right"><b>${blank ? 'REPORT FORM' : final ? 'IMAGING REPORT' : 'PROVISIONAL REPORT'}</b><div class="muted mono">${esc(order.id)}</div></div></header>
  ${!blank && !final ? '<div class="notice">Not yet verified by a radiologist. Do not use as a final report.</div>' : ''}
  <dl><div><dt>Patient</dt><dd>${esc(patient.name)}</dd></div><div><dt>MRN</dt><dd class="mono">${esc(patient.mrn)}</dd></div><div><dt>Age / sex</dt><dd>${esc(patient.age)} · ${esc(patient.sex)}</dd></div>
  <div><dt>Study</dt><dd>${esc(order.title)}</dd></div><div><dt>Modality</dt><dd>${esc(modalityOf(order, catalogue))}</dd></div><div><dt>Priority</dt><dd>${esc(order.priority)}</dd></div>
  <div><dt>Requested by</dt><dd>${esc(order.createdBy)}</dd></div><div><dt>Requested</dt><dd>${esc(when(order.createdAt))}</dd></div><div><dt>Clinical details</dt><dd>${esc(patient.complaint)}</dd></div>
  ${taken ? `<div><dt>Images taken</dt><dd>${esc(when(taken.at))} · ${esc(taken.by)}</dd></div>` : ''}${report ? `<div><dt>Reported</dt><dd>${esc(when(report.at))}</dd></div>` : ''}${outside ? `<div><dt>Done at</dt><dd>${esc(outside)}</dd></div>` : ''}</dl>
  ${body}
  ${patient.age < ADULT_AGE && rows.some((row) => row.range) ? '<p class="muted">Reference ranges are for adults and measurements are not flagged. Interpret for the patient’s age.</p>' : ''}
  <h2>${rows.length || blank ? 'Impression' : 'Report'}</h2><div class="impression">${esc(impression)}</div>
  ${report?.calledTo ? `<p><b>Urgent finding reported to:</b> ${esc(report.calledTo)}, ${esc(when(report.at))}</p>` : ''}
  ${images.length ? `<h2>Key images</h2><div class="pictures">${images.map((src) => `<img src="${esc(src)}" alt="">`).join('')}</div>` : ''}
  <div class="sign"><div>${report ? `<b>${esc(report.by)}</b><br>` : ''}${outside ? 'Entered by' : 'Reported by'} — name, signature and date</div><div>${report?.verifiedBy ? `<b>${esc(report.verifiedBy)}</b> · ${esc(when(report.verifiedAt))}<br>` : ''}${outside ? 'Checked by' : 'Verified by radiologist'} — name, signature and stamp</div></div>
  <footer>${blank ? 'Enter this report in the record under the request number above.' : 'Confidential patient information. Read together with the clinical findings.'}</footer>
  </body></html>`
}
