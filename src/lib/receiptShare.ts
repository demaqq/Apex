/**
 * Receipts sent to the patient's own WhatsApp or Telegram from the reception or billing desk, with the hospital's
 * channels added at the end so every receipt also invites the patient to follow them.
 *
 * Sending uses the messaging app on the desk computer or phone (click-to-chat links), so it needs no API keys.
 * Bot links carry a start code that says which channel brought the subscriber, never who the patient is.
 */
import { invoiceTotals } from '../data'
import type { FacilitySettings, Invoice, Patient, SocialChannels } from '../types'
import { formatDate, formatMoney } from './format'

export type ReceiptChannel = 'WhatsApp' | 'Telegram'

/** Digits for wa.me (international form, no plus). Ethiopian local forms (09…, 07…) are accepted. */
export function waDigits(raw?: string) {
  if (!raw) return null
  const compact = raw.replace(/[\s().-]/g, '')
  const digits = compact.replace(/^\+/, '')
  if (!/^\d+$/.test(digits)) return null
  if (/^0[79]\d{8}$/.test(digits)) return `251${digits.slice(1)}`
  if (/^[79]\d{8}$/.test(digits)) return `251${digits}`
  if (/^251[79]\d{8}$/.test(digits)) return digits
  if (compact.startsWith('+') && /^\d{9,15}$/.test(digits)) return digits
  return null
}

/** A Telegram username (5–32 letters, digits or _), from "@name", "name" or a t.me link. */
export function tgUsername(raw?: string) {
  if (!raw) return null
  const value = raw.trim().replace(/^https?:\/\//i, '').replace(/^(t\.me|telegram\.me)\//i, '').replace(/^@/, '').split(/[/?#]/)[0]
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(value) ? value : null
}

/** A public link for a Telegram channel or group: a username, or an invite link (t.me/+…). */
export function tgLink(raw?: string) {
  if (!raw?.trim()) return null
  const invite = raw.trim().match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(\+[A-Za-z0-9_-]{6,}|joinchat\/[A-Za-z0-9_-]{6,})$/i)
  if (invite) return `https://t.me/${invite[1]}`
  const name = tgUsername(raw)
  return name ? `https://t.me/${name}` : null
}

/** Bot deep link. The start code only names the source (e.g. receipt_whatsapp) so the bot can count subscribers by channel. */
export function botLink(raw: string | undefined, source: string) {
  const name = tgUsername(raw)
  if (!name) return null
  return `https://t.me/${name}?start=${source.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)}`
}

/** Only https links on known hosts, so a typo cannot put an odd link in front of patients. */
export function safeLink(raw: string | undefined, hosts: string[]) {
  if (!raw?.trim()) return null
  const value = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^www\./, '')
    return url.protocol === 'https:' && hosts.includes(host) ? url.toString() : null
  } catch { return null }
}

export interface FollowLink { id: keyof SocialChannels; label: string; url: string }

/** Every channel the facility has set up, as links ready to share. */
export function followLinks(social: SocialChannels | undefined, source: string): FollowLink[] {
  if (!social) return []
  const wa = waDigits(social.whatsappNumber)
  const links: Array<FollowLink | null> = [
    social.telegramChannel ? withUrl('telegramChannel', 'Telegram channel', tgLink(social.telegramChannel)) : null,
    social.telegramBot ? withUrl('telegramBot', 'Results and reminders bot', botLink(social.telegramBot, source)) : null,
    social.telegramGroup ? withUrl('telegramGroup', 'Patient community group', tgLink(social.telegramGroup)) : null,
    social.whatsappChannel ? withUrl('whatsappChannel', 'WhatsApp channel', safeLink(social.whatsappChannel, ['whatsapp.com'])) : null,
    wa ? withUrl('whatsappNumber', 'WhatsApp us', `https://wa.me/${wa}`) : null,
    social.facebook ? withUrl('facebook', 'Facebook', safeLink(social.facebook, ['facebook.com', 'fb.com', 'm.facebook.com'])) : null,
    social.instagram ? withUrl('instagram', 'Instagram', safeLink(social.instagram, ['instagram.com'])) : null,
    social.tiktok ? withUrl('tiktok', 'TikTok', safeLink(social.tiktok, ['tiktok.com'])) : null,
  ]
  return links.filter((item): item is FollowLink => Boolean(item))
}

function withUrl(id: keyof SocialChannels, label: string, url: string | null): FollowLink | null {
  return url ? { id, label, url } : null
}

export interface ReceiptInput {
  invoice: Invoice
  patient?: Patient
  settings: FacilitySettings
  channel: ReceiptChannel
  /** Service names can reveal health information: listed only when the patient asks. */
  itemised: boolean
  receiptNo?: string
}

/** The message the patient receives. Plain text so it reads the same in every app. */
export function receiptText({ invoice, patient, settings, channel, itemised, receiptNo }: ReceiptInput) {
  const totals = invoiceTotals(invoice)
  const paid = (invoice.payments ?? []).filter((pay) => pay.method !== 'Insurer')
  const paidSum = paid.reduce((sum, pay) => sum + pay.amount, 0)
  // A settled invoice owes nothing, even when no separate payment entry was kept.
  const balance = invoice.status === 'Paid' ? 0 : Math.max(0, Math.round((totals.patientPayable - paidSum) * 100) / 100)
  const money = (value: number) => formatMoney(value, invoice.currency)
  const refund = invoice.refund?.to === 'Patient' ? invoice.refund : undefined
  const firstName = patient?.name.split(' ')[0]
  const lines = [
    `${settings.name} · ${invoice.status === 'Paid' ? 'Receipt' : 'Invoice'}`,
    `${invoice.id}${receiptNo ? ` · ${receiptNo}` : ''} · ${formatDate(invoice.issuedAt)}`,
    patient ? `${firstName ? `For ${firstName}` : ''}${patient.mrn ? ` · ${patient.mrn}` : ''}` : '',
    '',
    ...(itemised ? [...invoice.items.map((item) => `• ${item.description}${item.quantity > 1 ? ` × ${item.quantity}` : ''}: ${money(item.quantity * item.unitPrice)}`), ''] : []),
    ...(invoice.discount > 0 ? [`Subtotal: ${money(totals.subtotal)}`, `Discount or waiver: −${money(invoice.discount)}`] : []),
    `Total: ${money(totals.total)} (VAT ${totals.vatRate}% included)`,
    invoice.insuranceCovered > 0 ? `Covered by ${invoice.insuranceProvider?.split(' · ')[0] ?? 'insurance'}: −${money(invoice.insuranceCovered)}` : '',
    paid.length ? `Paid: ${money(paidSum)} by ${[...new Set(paid.map((pay) => pay.method.toLowerCase()))].join(' and ')}` : '',
    refund ? `Refunded: ${money(refund.amount)} on ${formatDate(refund.at)}` : '',
    balance > 0 ? `Still to pay: ${money(balance)}` : 'Nothing left to pay.',
    '',
    `Thank you for choosing ${settings.name}.${settings.phone ? ` Questions: ${settings.phone}` : ''}`,
  ]
  const social = settings.social
  const follow = social?.inReceipts === false ? [] : followLinks(social, `receipt_${channel.toLowerCase()}`)
  if (follow.length) lines.push('', 'Stay in touch for health tips, results and news:', ...follow.map((link) => `${link.label}: ${link.url}`))
  return lines.filter((line, index, all) => line !== '' || (index > 0 && all[index - 1] !== '')).join('\n').trim()
}

/** Opens a chat with the patient's number with the message filled in. Without a number, WhatsApp asks for the contact. */
export function whatsappUrl(phone: string | null, text: string) {
  return `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`
}

/**
 * Telegram cannot fill in a message to a person by username, so with a username we open their chat (the text is
 * copied first). Without one, the share sheet lets reception pick the contact with the message filled in.
 */
export function telegramUrl(username: string | null, text: string, social?: SocialChannels) {
  if (username) return `https://t.me/${username}`
  const link = tgLink(social?.telegramChannel) ?? botLink(social?.telegramBot, 'receipt_telegram')
  return link ? `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}` : `https://t.me/share/url?url=${encodeURIComponent(text)}`
}
