/**
 * «Сроки оплаты» (ERP card 031, rules A-27, A-28, A-28a): the day a debt is to be paid by. The general setting says how many
 * days, a contract may say its own, a document its own day. Read by the screen and the server alike.
 */
import { z } from "zod"
import type { DocumentKind } from "@/lib/erp/documents"

export const TERM_DAYS_MAX = 3650
const days = z.number().int().min(0).max(TERM_DAYS_MAX)
/** «Alıcılar tərəfindən borcun ödəniş müddəti», «Təchizatçılara ödəniş etmə müddəti», «Təqdim edilmiş hesabların ödəniş müddəti» (working days). */
export const paymentTermsSchema = z.object({ customerDays: days, supplierDays: days, invoiceDays: days }).strict()
export type PaymentTerms = z.infer<typeof paymentTermsSchema>
/** With nothing set a debt is late the day after its document. */
export const NO_TERMS: PaymentTerms = { customerDays: 0, supplierDays: 0, invoiceDays: 0 }

export interface ContractTerm { dueSet: boolean; dueDays: number }

/** The documents that open a debt: these have «Срок оплаты». */
export const hasTerm = (kind: DocumentKind): kind is "receipt" | "sale" => kind === "receipt" || kind === "sale"
/** The contract's days when it has them, the general ones otherwise (rule A-28a). */
export function termDays(kind: "receipt" | "sale", terms: PaymentTerms, contract?: ContractTerm | null): number {
  if (contract?.dueSet) return contract.dueDays
  return kind === "sale" ? terms.customerDays : terms.supplierDays
}
export function addDays(day: string, count: number): string {
  const at = new Date(`${day}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + count)
  return at.toISOString().slice(0, 10)
}
/** «Срок оплаты» as the program puts it: the date of the document and the days; it goes with the date (rule A-28). */
export const usualDueDate = (kind: "receipt" | "sale", date: string, terms: PaymentTerms, contract?: ContractTerm | null): string => addDays(date.slice(0, 10), termDays(kind, terms, contract))

/** Days a debt is late by on this day; 0 — not late: the day itself is still in time. */
export function daysLate(dueDate: string, on: string): number {
  return Math.max(0, Math.round((Date.parse(`${on}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000))
}
