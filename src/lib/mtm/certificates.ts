/**
 * Personnel → «Arayışlar»: a certificate for a bank, an embassy, a kindergarten (owner 2026-12-24, step 4 of
 * docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»; the store is certificates-store.ts).
 *
 *   work  where the person works, in which position and since when;
 *   pay   the same and the monthly salary in force on the day.
 *
 * A person asks in «Kabinetim» or in Time; HR see who asks and press «Hazırla». A certificate goes out in one of two ways:
 * as a file with the company's signature and stamp the person takes themselves, or printed, to be signed by hand. HR may
 * also make one without being asked.
 *
 * The salary is the one of the position, before taxes: the CRM does not count wages yet, and the certificate does not say
 * it does. In Azerbaijani like the module's other papers; a sample no lawyer has read.
 *
 * Pure — the form, the sheet on the screen and the PDF read the same words.
 */
import { payText, type Pay } from "@/lib/mtm/positions"

export const CERTIFICATE_KINDS = ["work", "pay"] as const
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number]
export const CERTIFICATE_DELIVERIES = ["file", "paper"] as const
export type CertificateDelivery = (typeof CERTIFICATE_DELIVERIES)[number]
export const CERTIFICATE_NUMBER_SUFFIX = "A"
export const CERTIFICATE_NUMBER_MAX = 30
export const CERTIFICATE_ADDRESSEE_MAX = 150
export const CERTIFICATE_NOTE_MAX = 300
export const CERTIFICATE_REASON_MAX = 300

/** Everything the issued row keeps sealed. */
export interface CertificateDetails {
  employee: string
  company: { company: string; director: string | null; directorTitle: string | null }
  position: string | null
  unit: string
  hiredOn: string
  pay: Pay | null
}
export type CertificateState = "asked" | "ready" | "declined" | "withdrawn"
export const certificateState = (row: { issuedAt: unknown; declinedAt: unknown; withdrawnAt: unknown }): CertificateState => (row.issuedAt ? "ready" : row.declinedAt ? "declined" : row.withdrawnAt ? "withdrawn" : "asked")

const oneLine = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

export type CertificateProblem = `${"kind" | "addressee" | "note" | "number" | "issuedOn" | "delivery" | "reason"}:${"required" | "long" | "date" | "range" | "taken" | "marks"}`
export interface CertificateAsk { kind: CertificateKind; addressee: string; note: string | null }
export function readCertificateAsk(raw: unknown): { ok: true; input: CertificateAsk } | { ok: false; problem: CertificateProblem } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const kind = CERTIFICATE_KINDS.find((one) => one === r.kind)
  if (!kind) return { ok: false, problem: "kind:required" }
  const addressee = oneLine(r.addressee), note = oneLine(r.note)
  if (addressee.length > CERTIFICATE_ADDRESSEE_MAX) return { ok: false, problem: "addressee:long" }
  if (note.length > CERTIFICATE_NOTE_MAX) return { ok: false, problem: "note:long" }
  return { ok: true, input: { kind, addressee, note: note || null } }
}
export interface CertificateIssue { addressee: string; number: string; issuedOn: string; delivery: CertificateDelivery }
export function readCertificateIssue(raw: unknown, today: string): { ok: true; input: CertificateIssue } | { ok: false; problem: CertificateProblem } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const addressee = oneLine(r.addressee), number = oneLine(r.number)
  if (addressee.length > CERTIFICATE_ADDRESSEE_MAX) return { ok: false, problem: "addressee:long" }
  if (!number) return { ok: false, problem: "number:required" }
  if (number.length > CERTIFICATE_NUMBER_MAX) return { ok: false, problem: "number:long" }
  if (!r.issuedOn) return { ok: false, problem: "issuedOn:required" }
  if (!isDay(r.issuedOn)) return { ok: false, problem: "issuedOn:date" }
  // It says what is so today: not dated ahead, and not long ago.
  if (r.issuedOn > today || Date.parse(today) - Date.parse(r.issuedOn) > 31 * 86_400_000) return { ok: false, problem: "issuedOn:range" }
  const delivery = CERTIFICATE_DELIVERIES.find((one) => one === r.delivery)
  if (!delivery) return { ok: false, problem: "delivery:required" }
  return { ok: true, input: { addressee, number, issuedOn: r.issuedOn, delivery } }
}

/** The number after the last one of the year: «4-A» → «5-A». */
export function nextCertificateNumber(last: string | null): string {
  const digits = last?.match(/\d+/)
  return last && digits ? last.replace(digits[0], String(Number(digits[0]) + 1).padStart(digits[0].length, "0")) : `1-${CERTIFICATE_NUMBER_SUFFIX}`
}

export function readCertificateDetails(value: unknown): CertificateDetails | null {
  const r = value && typeof value === "object" ? (value as Partial<CertificateDetails>) : null
  return r && typeof r.employee === "string" && typeof r.hiredOn === "string" && r.company ? (r as CertificateDetails) : null
}

const BLANK = "______"
const dotted = (value: string | null | undefined) => (value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : BLANK)
const or = (value: string | null | undefined) => value?.trim() || BLANK
export interface CertificateText { company: string; title: string; date: string; paragraphs: string[]; signer: string }
export function certificateText(input: { kind: CertificateKind; number: string; issuedOn: string; addressee: string; details: CertificateDetails }): CertificateText {
  const d = input.details
  return {
    company: or(d.company.company), title: `ARAYIŞ № ${or(input.number)}`, date: dotted(input.issuedOn),
    paragraphs: [
      `Bu arayış təsdiq edir ki, ${or(d.employee)} ${dotted(d.hiredOn)} tarixindən hazırkı vaxtadək ${or(d.company.company)} şirkətində işləyir.`,
      `Vəzifəsi: ${[or(d.position), d.unit].filter(Boolean).join(", ")}.`,
      ...(input.kind === "pay" ? [`Aylıq vəzifə maaşı: ${d.pay ? `${payText(d.pay.cents)} ${d.pay.currency}` : BLANK}. Məbləğ vergi və icbari ödənişlər tutulmadan əvvəl göstərilib.`] : []),
      input.addressee ? `Arayış təqdim olunmaq üçün verilir: ${input.addressee}.` : "Arayış tələb olunan yerə təqdim edilmək üçün verilir.",
    ],
    signer: [d.company.directorTitle || "Direktor", d.company.director].filter(Boolean).join(" "),
  }
}
