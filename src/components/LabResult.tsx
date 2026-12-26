import { useMemo, useState, type KeyboardEvent } from 'react'
import { AlertTriangle, Check, Download, FileCheck2, FlaskConical, Info, Printer, Table2 } from 'lucide-react'
import { sentOutLabel, downloadHtml, printHtml } from '../lib/diagnostics'
import { downloadCsv, formatDateTime } from '../lib/format'
import { ADULT_AGE, canVerifyReport, fieldId, flagOf, isNumber, isShown, labFormFor, labReportCsv, labReportHtml, labRows, rangeText, reportRows, type LabFlag } from '../lib/labForms'
import { useHospital } from '../store/HospitalStore'
import type { ClinicalOrder } from '../types'
import { Button, Chip, Modal } from './ui'

/** Only routine descriptive tests can be filled as normal in one tap; never HIV, hepatitis, cultures or blood groups. */
const QUICK_NORMAL = ['stool', 'urinalysis']

const FLAG_LABEL: Record<Exclude<LabFlag, ''>, string> = { low: 'Low', high: 'High', 'critical low': 'Critical low', 'critical high': 'Critical high', abnormal: 'Abnormal' }
export function Flag({ flag }: { flag: LabFlag }) {
  return flag ? <Chip tone={flag.startsWith('critical') ? 'danger' : 'warning'}>{FLAG_LABEL[flag]}</Chip> : null
}

/** Enter moves to the next line, so results can be typed straight down a form. */
export function nextLine(event: KeyboardEvent<HTMLElement>) {
  const at = event.target as HTMLElement
  if (event.key !== 'Enter' || !['INPUT', 'SELECT'].includes(at.tagName)) return
  event.preventDefault()
  const inputs = [...event.currentTarget.querySelectorAll<HTMLElement>('input, select, textarea')]
  inputs[inputs.indexOf(at) + 1]?.focus()
}

/** The result form for the exact tests on the request. One save records the sample, the result and, if qualified, the verification. */
export function LabResultModal({ order: initial, onClose }: { order: ClinicalOrder; onClose: () => void }) {
  const { state, currentRole, level, saveReport, notify } = useHospital()
  const order = state.orders.find((item) => item.id === initial.id) ?? initial
  const patient = state.patients.find((item) => item.id === order.patientId)
  const sections = useMemo(() => labFormFor(order, state.investigations), [order, state.investigations])
  const [values, setValues] = useState<Record<string, string>>(order.report?.values ?? {})
  const [comment, setComment] = useState(order.report?.comment ?? order.result ?? '')
  const [calledTo, setCalledTo] = useState(order.report?.calledTo ?? '')
  const [error, setError] = useState('')
  if (!patient) return null

  const outside = order.externalProviderId ? sentOutLabel(order, state.providers, state.network) : ''
  const mayVerify = canVerifyReport('Laboratory', currentRole, level)
  const set = (id: string, value: string) => { setValues((all) => ({ ...all, [id]: value })); setError('') }
  const critical = labRows(sections, values, patient).filter((row) => row.flag.startsWith('critical'))
  const findings = sections.flatMap((section) => section.fields.filter((field) => QUICK_NORMAL.includes(section.id) && field.type === 'choice' && field.normal && !field.when).map((field) => ({ id: fieldId(section, field), normal: field.normal![0] })))

  const save = (verify: boolean) => {
    const wrong = sections.flatMap((section) => section.fields.filter((field) => field.type === 'number' && isShown(section, field, values) && values[fieldId(section, field)]?.trim() && !isNumber(values[fieldId(section, field)])))[0]
    if (wrong) { setError(`${wrong.label} must be a number, e.g. 4.2 or < 0.01. Put words in the comment.`); return }
    if (!labRows(sections, values, patient).length && comment.trim().length < 3) { setError('Enter at least one result, or write the result in the comment.'); return }
    if (saveReport(order.id, { values, comment, calledTo: critical.length ? calledTo : '' }, verify)) onClose()
  }
  const printBlank = () => {
    const html = labReportHtml({ facility: state.settings, patient, order, catalogue: state.investigations, blank: true })
    if (!printHtml(html)) { downloadHtml(`form-${order.id}.html`, html); notify('Printing is blocked here, so the form was downloaded instead', 'warning') }
  }

  return (
    <Modal open onClose={onClose} title={order.title} subtitle={`Laboratory result form · ${order.id}`} size="lg">
      <div className="context-banner"><FlaskConical size={21} /><div><b>{patient.name} · {patient.mrn}</b><span>{patient.age} years · {patient.sex} · {order.priority} · requested by {order.createdBy}{order.specimen ? ` · ${order.specimen.id}` : ''}</span></div></div>
      {outside && <div className="handoff-note"><Info size={17} /><span>Done outside: {outside}. Copy the result from the returned form. If its reference range differs, say so in the comment.</span></div>}
      {patient.age < ADULT_AGE && <div className="handoff-note"><Info size={17} /><span>The ranges shown are for adults, so values are not flagged for this patient. Interpret for age.</span></div>}
      <div className="lab-form" onKeyDown={nextLine}>
        {sections.map((section) => (
          <fieldset key={section.id}>
            <legend>{section.title}</legend>
            {section.fields.filter((field) => isShown(section, field, values)).map((field) => {
              const id = fieldId(section, field)
              const value = values[id] ?? ''
              const range = rangeText(field, patient)
              return (
                <label key={id} className={`lab-line ${field.type}`}>
                  <span><b>{field.label}</b>{range && <small>{field.type === 'choice' ? 'Expected' : 'Range'}: {range}</small>}</span>
                  <span className="lab-entry">
                    {field.type === 'choice'
                      ? <select value={value} onChange={(event) => set(id, event.target.value)}><option value="">—</option>{field.options!.map((option) => <option key={option}>{option}</option>)}</select>
                      : field.type === 'long' ? <textarea rows={2} value={value} onChange={(event) => set(id, event.target.value)} />
                        : <input value={value} inputMode={field.type === 'number' ? 'decimal' : undefined} autoComplete="off" onChange={(event) => set(id, event.target.value)} />}
                    {field.unit && <em>{field.unit}</em>}
                  </span>
                  <span className="lab-flag"><Flag flag={flagOf(field, value, patient)} /></span>
                </label>
              )
            })}
          </fieldset>
        ))}
      </div>
      <div className="lab-tools">{findings.length >= 3 && <Button size="sm" variant="secondary" icon={Check} onClick={() => setValues((all) => ({ ...Object.fromEntries(findings.map((item) => [item.id, item.normal])), ...Object.fromEntries(Object.entries(all).filter(([, value]) => value)) }))}>Fill empty findings as normal</Button>}<Button size="sm" variant="ghost" icon={Printer} onClick={printBlank}>Print empty form</Button></div>
      <label className="form-field"><span>Comment</span><textarea rows={2} value={comment} onChange={(event) => { setComment(event.target.value); setError('') }} placeholder="Anything the clinician should know (optional)" /></label>
      {critical.length > 0 && <div className="lab-critical" role="status"><AlertTriangle size={17} /><div><b>Critical: {critical.map((row) => `${row.label} ${row.value}`).join(', ')}</b><label className="form-field"><span>Told to (name and time)</span><input value={calledTo} onChange={(event) => setCalledTo(event.target.value)} placeholder="Phone the ward now, then write who took the call" /></label></div></div>}
      {!outside && !mayVerify && <div className="handoff-note"><Info size={17} /><span>Clinicians see this as awaiting verification until a qualified member of the laboratory verifies it.</span></div>}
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

/** The reported lines with range and flag, for the patient record and the worklist. */
export function LabReportTable({ order }: { order: ClinicalOrder }) {
  const rows = reportRows(order)
  if (!rows.length) return <p>{order.result}</p>
  return <>
    <table className="lab-table">
      <thead><tr><th>Test</th><th>Result</th><th>Range</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={`${row.section}-${row.label}`} className={row.flag ? 'flagged' : ''}><td>{index > 0 && rows[index - 1].section !== row.section || (index === 0 && rows.some((item) => item.section !== row.section)) ? <small>{row.section}</small> : null}{row.label}</td><td><b>{row.value}</b> {row.unit} <Flag flag={row.flag} /></td><td>{row.range}</td></tr>)}</tbody>
    </table>
    {order.report?.comment && <p>{order.report.comment}</p>}
    <small className="record-hint">{order.report?.by} · {order.report && formatDateTime(order.report.at)}{order.report?.verifiedBy ? ` · verified by ${order.report.verifiedBy}` : ''}</small>
  </>
}

/** The formal report as it will print, with print and export. */
export function LabReportModal({ order: initial, onClose }: { order: ClinicalOrder; onClose: () => void }) {
  const { state, notify } = useHospital()
  const order = state.orders.find((item) => item.id === initial.id) ?? initial
  const patient = state.patients.find((item) => item.id === order.patientId)
  const outside = order.externalProviderId ? sentOutLabel(order, state.providers, state.network) : undefined
  const html = useMemo(() => patient ? labReportHtml({ facility: state.settings, patient, order, catalogue: state.investigations, outside }) : '', [patient, order, state.settings, state.investigations, outside])
  if (!patient) return null
  const file = `lab-report-${patient.mrn}-${order.id}`
  return (
    <Modal open onClose={onClose} title="Laboratory report" subtitle={`${order.title} · ${patient.name}`} size="lg">
      <iframe className="request-preview" title="Laboratory report preview" srcDoc={html} sandbox="" />
      <p className="record-hint">To save a PDF, choose Print and then “Save as PDF”.</p>
      <div className="modal-footer">
        <Button variant="secondary" icon={Table2} onClick={() => downloadCsv(`${file}.csv`, labReportCsv(order, patient))}>Export CSV</Button>
        <Button variant="secondary" icon={Download} onClick={() => downloadHtml(`${file}.html`, html)}>Download</Button>
        <Button icon={Printer} onClick={() => { if (!printHtml(html)) { downloadHtml(`${file}.html`, html); notify('Printing is blocked here, so the report was downloaded instead', 'warning') } }}>Print</Button>
      </div>
    </Modal>
  )
}
