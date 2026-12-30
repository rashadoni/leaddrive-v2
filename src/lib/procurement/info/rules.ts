/** «Məlumat sorğusu» — RFI (docs/module-plans/procurement-merge.md, stage 8): questions to suppliers before anything is bought. Pure. */
import type { Answers, AskedQuestion } from "@/lib/procurement/questions"
import type { InquiryCard, InquiryLang } from "@/lib/procurement/inquiry/rules"

export const infoNumber = (seq: number) => `RFI-${String(seq).padStart(4, "0")}`
export const supplierInfoPath = (token: string) => `/supplier/info/${token}`
export type InfoState = "open" | "ended"
/** The job may be a minute behind the clock. */
export const infoState = (info: { status: string; dueAt: Date | string }, now: Date): InfoState => (info.status === "open" && new Date(info.dueAt).getTime() > now.getTime() ? "open" : "ended")

export interface InfoRow { id: string; number: string; title: string; state: InfoState; dueAt: string; asked: number; answered: number; fits: number; questions: number }
export interface InfoCard {
  id: string; number: string; title: string; about: string | null; state: InfoState; dueAt: string; createdAt: string; createdBy: string | null
  questions: AskedQuestion[]
  request: { id: string; number: string; title: string } | null
  invites: (InquiryCard["invites"][number] & { answers: Answers | null; fits: boolean | null })[]
}
/** What the page of the supplier is told: never who else was asked. */
export interface SupplierInfoView {
  state: InfoState; number: string; title: string; about: string | null; lang: InquiryLang; dueAt: string; today: string
  buyer: { name: string; phone: string | null; email: string | null; person: string | null }; supplier: string
  questions: AskedQuestion[]
  answer: { answers: Answers; contactName: string | null; at: string } | null
  declined: { at: string } | null
  ownFiles: { id: string; name: string; size: number }[]
}
/** Whom a tender starts with: those the company marked, else everybody who answered. */
export function suppliersForTender(invites: readonly Pick<InfoCard["invites"][number], "supplier" | "state" | "fits">[]): string[] {
  const chosen = invites.filter((one) => one.fits === true)
  return (chosen.length ? chosen : invites.filter((one) => one.state === "answered" && one.fits !== false)).map((one) => one.supplier.id)
}
/** «8 of 10 said yes»: how the answers to one yes-or-no question fall. */
export function yesCount(questionId: string, invites: readonly { answers: Answers | null }[]): { yes: number; no: number } {
  const said = invites.flatMap((one) => one.answers?.[questionId] ?? [])
  return { yes: said.filter((one) => one === "yes").length, no: said.filter((one) => one === "no").length }
}
