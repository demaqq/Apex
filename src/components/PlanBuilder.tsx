import { DepartmentIcon } from './ui'
import { DEPARTMENT_MODULE, isClinical, lockedOn, moduleById, MODULE_GROUPS, MODULES, PACKAGES, planFrom, toggleDepartment, toggleModule, type Plan } from '../lib/modules'
import { nested } from '../lib/access'
import type { Department } from '../types'

/** Switches for the departments a facility runs. Laboratory, imaging and pharmacy are services further down. */
export function DepartmentSwitches({ departments, on, onToggle, locked }: { departments: Department[]; on: (id: string) => boolean; onToggle: (id: string) => void; locked?: (id: string) => string | undefined }) {
  return (
    <div className="dept-switches">
      {nested(departments).filter((item) => isClinical(item.id)).map((item) => {
        const active = on(item.id)
        const lock = active ? locked?.(item.id) : undefined
        const needs = DEPARTMENT_MODULE[item.id]
        return (
          <label key={item.id} className={`dept-switch ${active ? 'on' : ''} ${lock ? 'locked' : ''}`}>
            <DepartmentIcon id={item.id} size={17} />
            <span><b>{item.name}</b>{lock ? <small>{lock}</small> : needs && <small>With {moduleById(needs).name}</small>}</span>
            <span className="switch"><input type="checkbox" checked={active} disabled={Boolean(lock)} onChange={() => onToggle(item.id)} aria-label={`${item.name} department`} /><span /></span>
          </label>
        )
      })}
    </div>
  )
}

/** Choose a size, then switch departments and services on or off. Used by new clients and by the administrator's first set-up. */
export function PlanBuilder({ plan, onChange, packageId, onPackage, departments }: { plan: Plan; onChange: (plan: Plan) => void; packageId: string | null; onPackage: (id: string) => void; departments: Department[] }) {
  const locks = lockedOn({ offModules: plan.off })
  return <>
    <span className="detail-heading">1 · How big are you?</span>
    <div className="package-row">
      {PACKAGES.map((item) => (
        <button key={item.id} type="button" aria-pressed={packageId === item.id} className={`package-card ${packageId === item.id ? 'on' : ''}`} onClick={() => { onPackage(item.id); onChange({ ...planFrom(item), departments: item.departments.filter((id) => departments.some((d) => d.id === id)) }) }}>
          <b>{item.name}</b><span>{item.description}</span><small>{item.departments.length} departments · {item.on.length} services</small>
        </button>
      ))}
    </div>
    <p className="record-hint">This is only a starting point. Switch anything on or off below and the price follows.</p>

    <div className="module-group">
      <span className="detail-heading">2 · Your departments ({plan.departments.filter(isClinical).length})</span>
      <DepartmentSwitches departments={departments} on={(id) => plan.departments.includes(id)} onToggle={(id) => onChange(toggleDepartment(plan, id))} />
    </div>

    <div className="module-group"><span className="detail-heading">3 · Your services ({MODULES.length - plan.off.length})</span></div>
    {MODULE_GROUPS.map((group) => (
      <div key={group} className="module-group plan-services">
        <span className="plan-subheading">{group}</span>
        <div className="module-grid">
          {MODULES.filter((item) => item.group === group).map((item) => {
            const on = !plan.off.includes(item.id)
            const lock = on ? locks[item.id] : undefined
            return (
              <label key={item.id} className={`module-tile ${on ? 'on' : ''} ${lock ? 'locked' : ''}`}>
                <span><b>{item.name}</b><small>{item.description}</small>{lock && <em className="module-lock">{lock}</em>}{!on && item.requires?.length ? <em className="module-lock">Also switches on {item.requires.map((need) => moduleById(need).name).join(', ')}</em> : null}</span>
                <span className="switch"><input type="checkbox" checked={on} disabled={Boolean(lock)} onChange={() => onChange(toggleModule(plan, item.id))} aria-label={item.name} /><span /></span>
              </label>
            )
          })}
        </div>
      </div>
    ))}
  </>
}
