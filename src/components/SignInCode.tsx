import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button, Modal } from './ui'
import { CloudError, rpc } from '../lib/cloud'
import { appLink } from '../lib/integrations'
import { useHospital } from '../store/HospitalStore'

/** Groups of five are easier to read out over the phone. */
const spaced = (code: string) => code.replace(/(.{5})(?=.)/g, '$1-')

/** Shared system: a one-time code with which a person creates their account, or sets a new password. */
export function SignInCodeModal({ name, email, staffId, tenantId, onClose }: { name: string; email: string; staffId?: string; tenantId?: string; onClose: () => void }) {
  const { saveNow, logSecurity } = useHospital()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!copied) return; const timer = window.setTimeout(() => setCopied(false), 2500); return () => window.clearTimeout(timer) }, [copied])
  const link = appLink('/welcome')
  const create = async () => {
    setBusy(true); setError('')
    try {
      // The person has to be in the database before a code can be made for them.
      if (!(await saveNow())) throw new CloudError('Not everything is saved yet. Check the connection and try again.', 'offline')
      setCode(spaced(await rpc<string>('create_invite', tenantId ? { p_tenant: tenantId } : { p_staff: staffId })))
      logSecurity('settings', `Created a sign-in code for ${name}`)
    } catch (failure) { setError(failure instanceof CloudError ? failure.message : 'Please try again.') }
    setBusy(false)
  }
  const copy = () => { navigator.clipboard.writeText(`${link}\nCode: ${code}`).then(() => setCopied(true)).catch(() => setError('Select the code and copy it by hand.')) }
  return (
    <Modal open onClose={onClose} title={`Sign-in code for ${name}`} subtitle={email} size="sm">
      {!code
        ? <p className="record-hint">With this code {name} creates their account, or sets a new password if they forgot theirs. It works once, for 7 days. Earlier codes for them stop working.</p>
        : <div className="signin-code"><span>Open</span><b className="mono">{link}</b><span>and enter</span><strong className="mono" data-testid="signin-code">{code}</strong><p className="record-hint">Give it to {name} only. It is not shown again.</p></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-footer"><Button variant="ghost" onClick={onClose}>{code ? 'Done' : 'Cancel'}</Button>{code ? <Button icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Copied' : 'Copy link and code'}</Button> : <Button disabled={busy} onClick={() => void create()}>{busy ? 'Creating…' : 'Create code'}</Button>}</div>
    </Modal>
  )
}
