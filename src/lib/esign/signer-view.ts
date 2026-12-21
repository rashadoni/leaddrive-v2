/**
 * A signer as the contract card reads one — the same shape from every route
 * that returns signers (a contract's envelopes, a price protocol's or act's,
 * the answer to «send», «remind» and a corrected number), so the card draws
 * one row for all of them.
 *
 * Never here: `tokenHash`, `codeHash` and the signature payload.
 */
import { maskSignerPhone } from "@/lib/esign/signer-contact"

export const SIGNER_VIEW_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  order: true,
  role: true,
  status: true,
  viewedAt: true,
  signedAt: true,
  declinedAt: true,
  createdAt: true,
  signatureMethod: true,
  signedIpAddress: true,
  codeRequired: true,
  codeVerifiedAt: true,
  codeChannel: true,
  codePhone: true,
  whatsappStatus: true,
  whatsappStatusAt: true,
  whatsappError: true,
  emailSentAt: true,
  lastRemindedAt: true,
  manualRemindedAt: true,
} as const

export interface SignerRow {
  id: string
  fullName: string
  email: string | null
  phone: string | null
  order: number
  role: string
  status: string
  viewedAt: Date | null
  signedAt: Date | null
  declinedAt: Date | null
  createdAt: Date
  signatureMethod: string | null
  signedIpAddress: string | null
  codeRequired: boolean
  codeVerifiedAt: Date | null
  codeChannel: string | null
  codePhone: string | null
  whatsappStatus: string | null
  whatsappStatusAt: Date | null
  whatsappError: string | null
  emailSentAt: Date | null
  lastRemindedAt: Date | null
  manualRemindedAt: Date | null
}

/** «Напомнить» again no sooner than this after the last one. */
export const MANUAL_REMINDER_GAP_MS = 3 * 60 * 60_000

export function signerView(row: SignerRow, now: Date = new Date()) {
  const remindedAt = row.manualRemindedAt
  const nextReminderAt = remindedAt ? new Date(remindedAt.getTime() + MANUAL_REMINDER_GAP_MS) : null
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    order: row.order,
    role: row.role,
    status: row.status,
    viewedAt: row.viewedAt,
    signedAt: row.signedAt,
    declinedAt: row.declinedAt,
    createdAt: row.createdAt,
    signatureMethod: row.signatureMethod ?? null,
    signedIpAddress: row.signedIpAddress ?? null,
    codeRequired: row.codeRequired,
    /** How the signature was confirmed, as the signature sheet prints it. */
    code: row.codeVerifiedAt
      ? { verifiedAt: row.codeVerifiedAt, channel: row.codeChannel ?? "whatsapp", phoneMasked: maskSignerPhone(row.codePhone ?? row.phone) }
      : null,
    whatsapp: row.whatsappStatus ? { status: row.whatsappStatus, at: row.whatsappStatusAt, error: row.whatsappError } : null,
    emailSentAt: row.emailSentAt,
    remindedAt: remindedAt && row.lastRemindedAt ? (remindedAt > row.lastRemindedAt ? remindedAt : row.lastRemindedAt) : (remindedAt ?? row.lastRemindedAt),
    /** When «Напомнить» may be pressed again; null — now. */
    nextReminderAt: nextReminderAt && nextReminderAt > now ? nextReminderAt : null,
  }
}

export type SignerView = ReturnType<typeof signerView>
