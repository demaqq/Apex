import { useMemo, useState } from 'react'
import { AlertTriangle, Copy, MessageCircle, Send } from 'lucide-react'
import { Button, Modal } from './ui'
import { useHospital } from '../store/HospitalStore'
import { followLinks, receiptText, telegramUrl, tgUsername, waDigits, whatsappUrl, type ReceiptChannel } from '../lib/receiptShare'
import { formatDateTime } from '../lib/format'

/** Reception or billing sends the receipt to the patient's own WhatsApp or Telegram, with the hospital's channels at the end. */
export function SendReceipt({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const { state, can, notify, recordReceiptSent } = useHospital()
  const invoice = state.invoices.find((item) => item.id === invoiceId)
  const patient = state.patients.find((item) => item.id === invoice?.patientId)
  const [channel, setChannel] = useState<ReceiptChannel>(patient?.telegram && !patient.phone ? 'Telegram' : 'WhatsApp')
  const [phone, setPhone] = useState(patient?.phone ?? '')
  const [telegram, setTelegram] = useState(patient?.telegram ?? '')
  const [itemised, setItemised] = useState(false)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState('')
  /** The link to offer when the browser blocked the new window. */
  const [blocked, setBlocked] = useState('')
  // Only a settled invoice has a receipt number (older records keep it on the visit).
  const receiptNo = invoice?.status === 'Paid' ? invoice.receipt ?? (patient?.visit?.invoiceId === invoiceId ? patient.visit.receipt : undefined) : undefined
  const text = useMemo(() => invoice ? receiptText({ invoice, patient, settings: state.settings, channel, itemised, receiptNo }) : '', [invoice, patient, state.settings, channel, itemised, receiptNo])
  const follow = followLinks(state.settings.social, 'receipt')
  if (!invoice) return null

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); return true } catch { return false }
  }

  const contact = () => channel === 'WhatsApp'
    ? { phone: patient?.phone ? undefined : phone.trim() }
    : { telegram: (telegram.trim() && tgUsername(telegram)) || undefined }

  const send = async () => {
    setError(''); setBlocked('')
    if (!consent) { setError(`Confirm the patient asked to get it on ${channel}.`); return }
    let url: string
    let copied: Promise<boolean> | null = null
    if (channel === 'WhatsApp') {
      const digits = waDigits(phone)
      if (!digits) { setError('Enter the patient’s WhatsApp number, e.g. 0911 234 567 or +251 911 234 567.'); return }
      url = whatsappUrl(digits, text)
    } else {
      const name = telegram.trim() ? tgUsername(telegram) : null
      if (telegram.trim() && !name) { setError('That is not a Telegram username. Use letters, digits and _ (e.g. @abebe_k), or leave it blank to pick the contact in Telegram.'); return }
      if (name) copied = copy()
      url = telegramUrl(name, text, state.settings.social)
    }
    // Opened straight from the click: after waiting for the clipboard, Safari would block it.
    const opened = window.open(url, '_blank')
    if (opened) { try { opened.opener = null } catch { /* already on the other site */ } }
    const onClipboard = copied ? await copied : true
    // Nothing is logged as sent until a chat has really opened.
    if (!opened) { setBlocked(url); return }
    recordReceiptSent(invoice.id, channel, contact())
    if (!onClipboard) { setError('Telegram is open, but the text could not be copied. Select the message above, copy it and paste it in the chat.'); return }
    if (copied) notify('Receipt copied. Paste it in the Telegram chat', 'info')
    onClose()
  }

  const last = invoice.sent?.[invoice.sent.length - 1]
  return (
    <Modal open onClose={onClose} title={`Send ${invoice.status === 'Paid' ? 'receipt' : 'invoice'} ${invoice.id}`} subtitle={patient ? `${patient.name} · ${patient.mrn}` : undefined} size="md">
      <div className="segmented chart-seg" role="radiogroup" aria-label="Send by">
        {(['WhatsApp', 'Telegram'] as ReceiptChannel[]).map((item) => <button key={item} type="button" role="radio" aria-checked={channel === item} className={channel === item ? 'on' : ''} onClick={() => { if (item !== channel) { setChannel(item); setConsent(false); setBlocked('') } setError('') }}>{item === 'WhatsApp' ? <MessageCircle size={13} /> : <Send size={13} />}{item}</button>)}
      </div>
      <div className="form-grid form-grid-2 receipt-send-form">
        {channel === 'WhatsApp'
          ? <label className="form-field"><span>Patient’s WhatsApp number</span><input type="tel" value={phone} onChange={(event) => { setPhone(event.target.value); setError('') }} placeholder="0911 234 567" /></label>
          : <label className="form-field"><span>Telegram username <small className="muted-text">optional</small></span><input value={telegram} onChange={(event) => { setTelegram(event.target.value); setError('') }} placeholder="@username, or blank to pick the contact" /></label>}
        <label className="check-row"><input type="checkbox" checked={itemised} onChange={(event) => setItemised(event.target.checked)} /><span>List the services <small className="muted-text">Service names can reveal health information. Only when the patient asks.</small></span></label>
      </div>
      <span className="detail-heading">Message</span>
      <pre className="receipt-preview" aria-label="Message preview">{text}</pre>
      {follow.length === 0 && <p className="record-hint">{can('manage') ? 'Add your Telegram and WhatsApp channels in Admin › Facility so every receipt invites the patient to follow you.' : 'Ask the administrator to add the hospital’s Telegram and WhatsApp channels, so receipts invite patients to follow them.'}</p>}
      {last && <p className="record-hint">Last sent by {last.channel} {formatDateTime(last.at)} by {last.by}.</p>}
      <label className="check-row consent-row"><input type="checkbox" checked={consent} onChange={(event) => { setConsent(event.target.checked); setError('') }} /><span>The patient asked to get it on {channel}, on their own {channel === 'WhatsApp' ? 'number' : 'account'}</span></label>
      {blocked && <div className="inline-error" role="alert"><AlertTriangle size={16} /><span>The browser blocked the new window, so nothing was sent. <a href={blocked} target="_blank" rel="noreferrer" onClick={() => { recordReceiptSent(invoice.id, channel, contact()); setTimeout(onClose) }}>Open {channel} here</a></span></div>}
      {error && <div className="inline-error" role="alert"><AlertTriangle size={16} />{error}</div>}
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <div className="footer-actions">
          <Button variant="secondary" icon={Copy} onClick={async () => notify(await copy() ? 'Receipt text copied' : 'Could not copy. Select the text instead', 'info')}>Copy text</Button>
          <Button icon={channel === 'WhatsApp' ? MessageCircle : Send} onClick={send}>Open {channel}</Button>
        </div>
      </div>
    </Modal>
  )
}
