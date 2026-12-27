import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Download, FileCheck2, Info, Printer, ScanLine, Table2 } from 'lucide-react'
import { downloadHtml, imagingChecks, modalityOf, printHtml, sentOutLabel, catalogueItem } from '../lib/diagnostics'
import { downloadCsv } from '../lib/format'
import { imagingFormFor, imagingReportHtml } from '../lib/imagingForms'
import { getImage } from '../lib/imageStore'
import { ADULT_AGE, canVerifyReport, fieldId, flagOf, isNumber, isShown, labReportCsv, labRows, rangeText } from '../lib/labForms'
import { useHospital } from '../store/HospitalStore'
import type { ClinicalOrder } from '../types'
import { Flag, nextLine } from './LabResult'
import { AttachImagesButton, canAttachImages, ImageStrip } from './OrderImages'
import { Button, Chip, Modal } from './ui'

/** The radiologist's report for the exact study: what was seen, measurements and the impression, in one save. */
export function ImagingReportForm({ order: initial, onClose }: { order: ClinicalOrder; onClose: () => void }) {
  const { state, currentRole, level, saveReport, notify } = useHospital()
  const order = state.orders.find((item) => item.id === initial.id) ?? initial
  const patient = state.patients.find((item) => item.id === order.patientId)
  const outside = order.externalProviderId ? sentOutLabel(order, state.providers, state.network) : ''
  // An outside centre sends its own report, so that is copied as text.
  const sections = useMemo(() => outside ? [] : imagingFormFor(order, state.investigations, patient), [order, state.investigations, patient, outside])
  const [values, setValues] = useState<Record<string, string>>(order.report?.values ?? {})
  const [impression, setImpression] = useState(order.report?.comment ?? order.result ?? '')
  const [urgent, setUrgent] = useState(Boolean(order.report?.calledTo))
  const [calledTo, setCalledTo] = useState(order.report?.calledTo ?? '')
  const [error, setError] = useState('')
  if (!patient) return null

  const mayVerify = canVerifyReport('Imaging', currentRole, level)
  const set = (id: string, value: string) => { setValues((all) => ({ ...all, [id]: value })); setError('') }
  const normals = sections.flatMap((section) => section.fields.filter((field) => field.normalText && !field.optional).map((field) => [fieldId(section, field), field.normalText!] as const))
  const empty = normals.filter(([id]) => !values[id]?.trim())
  const checks = outside ? [] : imagingChecks(patient, modalityOf(order, state.investigations), state.orders, catalogueItem(order, state.investigations)?.prep)
  const critical = labRows(sections, values, patient).some((row) => row.flag.startsWith('critical'))

  const save = (verify: boolean) => {
    const wrong = sections.flatMap((section) => section.fields.filter((field) => field.type === 'number' && isShown(section, field, values) && values[fieldId(section, field)]?.trim() && !isNumber(values[fieldId(section, field)])))[0]
    if (wrong) { setError(`${wrong.label} must be a number, e.g. 12 or -1.5.`); return }
    if (impression.trim().length < 8) { setError(outside ? 'Copy the outside report before saving.' : 'Write the impression before saving.'); return }
    if ((urgent || critical) && !calledTo.trim()) { setError('Write who was told about the urgent finding.'); return }
    if (saveReport(order.id, { values, comment: impression, calledTo: urgent || critical ? calledTo : '' }, verify)) onClose()
  }
  const printBlank = () => {
    const html = imagingReportHtml({ facility: state.settings, patient, order, catalogue: state.investigations, blank: true })
    if (!printHtml(html)) { downloadHtml(`form-${order.id}.html`, html); notify('Printing is blocked here, so the form was downloaded instead', 'warning') }
  }

  return (
    <Modal open onClose={onClose} title={order.title} subtitle={`Imaging report form · ${order.id}`} size="lg">
      <div className="context-banner"><ScanLine size={21} /><div><b>{patient.name} · {patient.mrn}</b><span>{patient.age} years · {patient.sex} · {order.priority} · {patient.complaint} · requested by {order.createdBy}</span></div></div>
      {checks.length > 0 && <div className="dx-checks">{checks.map((check) => <Chip key={check.text} tone={check.tone}>{check.text}</Chip>)}</div>}
      {outside && <div className="handoff-note"><Info size={17} /><span>Done outside: {outside}. Copy the report from the returned form.</span></div>}
      {!outside && patient.age < ADULT_AGE && <div className="handoff-note"><Info size={17} /><span>Measurement ranges are for adults, so nothing is flagged for this patient. Interpret for age.</span></div>}
      <div className="report-images"><div><b>Images</b><span>{order.images?.length ? `${order.images.length} attached. Clinicians see them with the report.` : 'None attached yet.'}</span></div>{canAttachImages(order, currentRole) && <AttachImagesButton order={order} />}</div>
      <ImageStrip order={order} />
      {sections.length > 0 && <div className="lab-form imaging-form" onKeyDown={nextLine}>
        {sections.map((section) => (
          <fieldset key={section.id}>
            <legend>{section.title}</legend>
            {section.fields.filter((field) => isShown(section, field, values)).map((field) => {
              const id = fieldId(section, field)
              const value = values[id] ?? ''
              const range = rangeText(field, patient)
              if (field.type === 'long') return (
                <div key={id} className="finding">
                  <div><label htmlFor={`f-${id}`}>{field.label}</label>{field.normalText && !value.trim() && <button type="button" className="text-button" aria-label={`${field.label}: normal`} onClick={() => set(id, field.normalText!)}>Normal</button>}</div>
                  <textarea id={`f-${id}`} rows={field.normalText ? 2 : 5} value={value} onChange={(event) => set(id, event.target.value)} />
                </div>
              )
              return (
                <label key={id} className={`lab-line ${field.type}`}>
                  <span><b>{field.label}</b>{range && <small>{field.type === 'choice' ? 'Expected' : 'Range'}: {range}</small>}</span>
                  <span className="lab-entry">
                    {field.type === 'choice'
                      ? <select value={value} onChange={(event) => set(id, event.target.value)}><option value="">—</option>{field.options!.map((option) => <option key={option}>{option}</option>)}</select>
                      : <input value={value} inputMode={field.type === 'number' && !/T-score/.test(field.label) ? 'decimal' : undefined} autoComplete="off" onChange={(event) => set(id, event.target.value)} />}
                    {field.unit && <em>{field.unit}</em>}
                  </span>
                  <span className="lab-flag"><Flag flag={flagOf(field, value, patient)} /></span>
                </label>
              )
            })}
          </fieldset>
        ))}
      </div>}
      {!outside && <div className="lab-tools">
        {normals.length > 1 && <Button size="sm" variant="secondary" icon={Check} disabled={!empty.length} onClick={() => { setValues((all) => ({ ...all, ...Object.fromEntries(empty) })); setError('') }}>The rest is normal</Button>}
        <Button size="sm" variant="ghost" icon={Printer} onClick={printBlank}>Print empty form</Button>
      </div>}
      <label className="form-field"><span>{outside ? 'Outside report' : 'Impression'} <b>*</b></span><textarea rows={outside ? 7 : 3} value={impression} onChange={(event) => { setImpression(event.target.value); setError('') }} placeholder={outside ? 'Copy the report as it was written' : 'The answer to the clinical question, and any advice'} /></label>
      {!outside && <label className="check-row urgent-check"><input type="checkbox" checked={urgent || critical} disabled={critical} onChange={(event) => { setUrgent(event.target.checked); setError('') }} />Urgent finding: the team must be told now</label>}
      {(urgent || critical) && <div className="lab-critical"><AlertTriangle size={17} /><div><label className="form-field"><span>Told to (name and time)</span><input value={calledTo} onChange={(event) => { setCalledTo(event.target.value); setError('') }} placeholder="Phone the team, then write who took the call" /></label></div></div>}
      {!outside && !mayVerify && <div className="handoff-note"><Info size={17} /><span>Clinicians see this as awaiting verification until a radiologist verifies it.</span></div>}
      {error && <div className="inline-error" role="alert"><AlertTriangle size={16} />{error}</div>}
      <div className="modal-footer lab-footer">
        {outside ? <Button icon={FileCheck2} onClick={() => save(true)}>Save result</Button> : <>
          <Button variant={mayVerify ? 'secondary' : 'primary'} onClick={() => save(false)}>Save for verification</Button>
          {mayVerify && <Button icon={FileCheck2} onClick={() => save(true)}>Save & verify</Button>}
        </>}
      </div>
    </Modal>
  )
}

/** Findings and impression for the patient record. */
export function ImagingReportText({ order }: { order: ClinicalOrder }) {
  const rows = order.report?.rows ?? []
  return <>
    <p>{order.result}</p>
    {rows.length > 0 && <details className="report-findings"><summary>Findings</summary><dl>{rows.map((row) => <div key={`${row.section}-${row.label}`}><dt>{row.label}</dt><dd>{row.value} {row.unit} <Flag flag={row.flag} /></dd></div>)}</dl></details>}
    {order.report && <small className="record-hint">{order.report.by}{order.report.verifiedBy ? ` · verified by ${order.report.verifiedBy}` : order.externalProviderId ? '' : ' · not yet verified'}{order.report.calledTo ? ` · told: ${order.report.calledTo}` : ''}</small>}
  </>
}

const MAX_PRINTED = 4

/** The formal report as it will print, with key images if wanted. */
export function ImagingReportModal({ order: initial, onClose }: { order: ClinicalOrder; onClose: () => void }) {
  const { state, notify } = useHospital()
  const order = state.orders.find((item) => item.id === initial.id) ?? initial
  const patient = state.patients.find((item) => item.id === order.patientId)
  const outside = order.externalProviderId ? sentOutLabel(order, state.providers, state.network) : undefined
  const [withImages, setWithImages] = useState(true)
  const [pictures, setPictures] = useState<string[]>([])
  const images = order.images
  useEffect(() => {
    let live = true
    Promise.all((images ?? []).slice(0, MAX_PRINTED).map(async (image) => image.full ?? await getImage(image.id) ?? image.thumb)).then((list) => { if (live) setPictures(list) })
    return () => { live = false }
  }, [images])
  const html = useMemo(() => patient ? imagingReportHtml({ facility: state.settings, patient, order, catalogue: state.investigations, outside, images: withImages ? pictures : [] }) : '', [patient, order, state.settings, state.investigations, outside, withImages, pictures])
  if (!patient) return null
  const file = `imaging-report-${patient.mrn}-${order.id}`
  return (
    <Modal open onClose={onClose} title="Imaging report" subtitle={`${order.title} · ${patient.name}`} size="lg">
      <iframe className="request-preview" title="Imaging report preview" srcDoc={html} sandbox="" />
      <ImageStrip order={order} />
      {images && images.length > 0 && <label className="check-row urgent-check"><input type="checkbox" checked={withImages} onChange={(event) => setWithImages(event.target.checked)} />Print images with the report{images.length > MAX_PRINTED ? ` (first ${MAX_PRINTED})` : ''}</label>}
      <p className="record-hint">To save a PDF, choose Print and then “Save as PDF”.</p>
      <div className="modal-footer">
        <Button variant="secondary" icon={Table2} onClick={() => downloadCsv(`${file}.csv`, labReportCsv(order, patient))}>Export CSV</Button>
        <Button variant="secondary" icon={Download} onClick={() => downloadHtml(`${file}.html`, html)}>Download</Button>
        <Button icon={Printer} onClick={() => { if (!printHtml(html)) { downloadHtml(`${file}.html`, html); notify('Printing is blocked here, so the report was downloaded instead', 'warning') } }}>Print</Button>
      </div>
    </Modal>
  )
}
