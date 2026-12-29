import { Receipt } from 'lucide-react'
import { Panel } from './ui'
import { estimateBill, money, type Bill } from '../lib/modules'
import { useHospital } from '../store/HospitalStore'

/** A monthly price with its breakdown: platform, modules, departments and usage. */
export function BillPanel({ bill, currency, title, collapsed = false, note }: { bill: Bill; currency: string; title: string; collapsed?: boolean; note: string }) {
  const { lines, total, usage, vat, vatRate } = bill
  const group = (kind: string) => lines.filter((line) => line.kind === kind)
  const section = (label: string, kind: string) => group(kind).length > 0 && (
    <div className="bill-group">
      <span>{label}</span>
      {group(kind).map((line) => <div key={line.label} className="bill-line"><div><b>{line.label}</b>{line.kind !== 'module' && <small>{line.detail}</small>}</div><strong>{money(line.amount, currency)}</strong></div>)}
    </div>
  )
  return (
    <Panel className="bill-panel" title={title} action={<Receipt size={17} className="muted-icon" />}>
      <div className="panel-pad">
      <div className="bill-total"><span>Per month</span><strong>{money(total, currency)}</strong><small className="bill-vat">incl. VAT {vatRate}% · {money(vat, currency)}</small><small>{usage.modules} modules · {usage.departments} departments · {usage.users} staff</small></div>
      {collapsed && <p className="bill-note">{note}</p>}
      <details className="bill-details" open={!collapsed}>
        <summary>{collapsed ? 'How this is calculated' : 'Breakdown'}</summary>
        {section('Platform', 'platform')}
        {section(`Modules (${group('module').length})`, 'module')}
        {section('Departments', 'departments')}
        {section('Usage', 'usage')}
      </details>
      {!collapsed && <p className="bill-note">{note}</p>}
      </div>
    </Panel>
  )
}

/** This facility's estimated monthly invoice. */
export function BillSummary({ title = 'Your monthly price', collapsed = false }: { title?: string; collapsed?: boolean }) {
  const { state } = useHospital()
  return <BillPanel bill={estimateBill(state, state.pricing)} currency={state.pricing.currency} title={title} collapsed={collapsed} note={collapsed ? 'Calculated automatically by Northstar Cloud from the modules you switch on and your usage over the last 30 days. It updates as you change your plan.' : 'Usage is counted over the last 30 days and billed monthly.'} />
}
