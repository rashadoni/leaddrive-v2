/**
 * The printed sheets of the settlements (ERP card 036): «Qarşılıqlı üzləşmə aktı» with our half and the mirror of it, «Zərf» — an envelope for
 * it —, and «Qarşılıqlı əvəzləşdirilmə aktı» of a correction (rules R-05, R-08). The words of the sheets are Azerbaijani and the operations
 * of an act Russian, whatever the reader's language is: so the program prints them. This file says what stands on them; the PDF is drawn beside.
 */
import { prisma } from "@/lib/prisma"
import { readCompanyMark, type MarkImage } from "@/lib/company-marks"
import { WITHOUT_CONTRACT } from "@/lib/erp/contracts"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import type { AdjustmentCard } from "@/lib/erp/adjustments-store"
import { partOf } from "@/lib/erp/adjustments"
import { readPrintSigners } from "@/lib/erp/legal-entity-store"
import { sheetNumber } from "@/lib/erp/operations"
import { actDay, inColumns, mirrored, sumWithout } from "@/lib/erp/reconciliation"
import type { ReconciliationCard } from "@/lib/erp/reconciliation-store"

export interface SheetParty { name: string; requisites: string[]; address: string; signer: { name: string; position: string } }
interface EntityRow { name: string; fullName: string; voen: string; address: string; phone: string; bankName: string; bankAccount: string }
interface CompanyRow { name: string; fullName: string | null; voen: string | null; address: string | null; city: string | null; phone: string | null; bankName: string | null; bankAccount: string | null; director: string | null }
const DIRECTOR = "Direktor"
const requisites = (row: { voen: string | null; address: string | null; phone: string | null; bankName: string | null; bankAccount: string | null }) =>
  [row.voen && `VÖEN: ${row.voen}`, row.address, row.phone && `Tel.: ${row.phone}`, [row.bankAccount && `H/h: ${row.bankAccount}`, row.bankName].filter(Boolean).join(", ")].filter((one): one is string => Boolean(one))

export async function readParties(orgId: string, legalEntityId: string, counterpartyId: string, on: string): Promise<{ ours: SheetParty; theirs: SheetParty; voen: string }> {
  const [entity, company, signers] = (await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { name: true, fullName: true, voen: true, address: true, phone: true, bankName: true, bankAccount: true } }),
    prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { name: true, fullName: true, voen: true, address: true, city: true, phone: true, bankName: true, bankAccount: true, director: true } }),
    readPrintSigners(orgId, legalEntityId, on),
  ])) as [EntityRow | null, CompanyRow | null, Awaited<ReturnType<typeof readPrintSigners>>]
  return {
    voen: entity?.voen ?? "",
    ours: { name: entity?.fullName || entity?.name || "", requisites: entity ? requisites(entity) : [], address: entity?.address ?? "", signer: { name: signers.director?.fullName ?? "", position: signers.director?.position || DIRECTOR } },
    theirs: { name: company?.fullName || company?.name || "", requisites: company ? requisites(company) : [], address: [company?.address, company?.city].filter(Boolean).join(", "), signer: { name: company?.director ?? "", position: DIRECTOR } },
  }
}

export interface ActRowText { text: string; debit: string; credit: string }
export interface ActHalf { name: string; rows: ActRowText[]; turnover: ActRowText; closing: ActRowText }
export interface ActSheetData { title: string; opening: string; halves: [ActHalf, ActHalf]; debt: string; copies: string; ours: SheetParty; theirs: SheetParty; stamp: MarkImage | null; signature: MarkImage | null }

const figure = (sum: string) => (/[1-9]/.test(sum) ? formatFigure(sum, SCALE.money) : "")
const written = (text: string, one: { debit: string; credit: string }): ActRowText => ({ text, debit: figure(one.debit), credit: figure(one.credit) })
/** The sheet of the act; `withMarks` — «möhürlü və imzalı»: the stamp and the signature of the company are put only when the organization of the act is that company. */
export async function actSheet(orgId: string, card: ReconciliationCard, withMarks: boolean): Promise<ActSheetData> {
  const { ours, theirs, voen } = await readParties(orgId, card.legalEntityId, card.counterpartyId, card.dateTo)
  const marks = withMarks ? await companyMarks(orgId, voen) : { stamp: null, signature: null }
  const { totals } = card
  const opening = inColumns(totals.opening), closing = inColumns(totals.closing), turnover = { debit: totals.debit, credit: totals.credit }
  const half = (name: string, word: "ours" | "theirs"): ActHalf => {
    const side = <T extends { debit: string; credit: string }>(one: T) => (word === "ours" ? one : mirrored(one))
    return { name, rows: [written("Dövrün əvvəlinə qalıq", side(opening)), ...card.lines.map((line) => written(line[word], side(line)))], turnover: written("Dövr üzrə dövriyyə", side(turnover)), closing: written("Dövrün sonuna qalıq", side(closing)) }
  }
  const owed = /[1-9]/.test(totals.closing)
  const creditor = totals.closing.startsWith("-") ? theirs.name : ours.name
  return {
    title: "Qarşılıqlı Üzləşmə Aktı", ours, theirs, ...marks,
    opening: `Biz aşağıda imza edənlər, ${ours.name} və ${theirs.name}, ${actDay(card.dateFrom)} – ${actDay(card.dateTo)} dövrü üzrə qarşılıqlı hesablaşmaların vəziyyətini yoxladıq${card.contractName && card.contractName !== WITHOUT_CONTRACT ? ` (müqavilə: ${card.contractName})` : ""}:`,
    halves: [half(ours.name, "ours"), half(theirs.name, "theirs")],
    debt: owed ? `${actDay(card.dateTo)} tarixinə ${creditor} xeyrinə borc ${formatFigure(sumWithout(totals.closing), SCALE.money)} AZN təşkil edir.` : `${actDay(card.dateTo)} tarixinə tərəflərin bir-birinə borcu yoxdur.`,
    copies: "Üzləşmə aktı iki nüsxədə tərtib edilib.",
  }
}
async function companyMarks(orgId: string, voen: string): Promise<{ stamp: MarkImage | null; signature: MarkImage | null }> {
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const invoice = ((organization?.settings as { invoice?: Record<string, unknown> } | null)?.invoice ?? {}) as Record<string, unknown>
  if (!voen || String(invoice.companyVoen ?? "").replace(/\s/g, "") !== voen) return { stamp: null, signature: null }
  const [stamp, signature] = await Promise.all([readCompanyMark(orgId, invoice, "stamp"), readCompanyMark(orgId, invoice, "signature")])
  return { stamp, signature }
}

export interface OffsetSheetData { title: string; opening: string; tables: { head: string; rows: { document: string; contract: string; amount: string }[]; total: string }[]; result: string; ours: SheetParty; theirs: SheetParty }
const PAPERS: Record<string, string> = { sale: "Satış", receipt: "Daxilolma", bank_in: "Hesaba mədaxil", bank_out: "Hesabdan məxaric", cash_in: "Kassaya mədaxil", cash_out: "Kassadan məxaric" }
const HEADS: Record<AdjustmentCard["operation"], [string, string]> = {
  customer_advances: ["Alıcının avansları", "Alıcının borcları"], supplier_advances: ["Təchizatçıya verilmiş avanslar", "Təchizatçıya borclar"], debts: ["Bizim borcumuz", "Qarşı tərəfin borcu"], writeoff: ["", "Silinən borclar"],
}
/** «Qarşılıqlı əvəzləşdirilmə aktı»: what was taken, what it closed, and both sign. */
export async function offsetSheet(orgId: string, card: AdjustmentCard): Promise<OffsetSheetData> {
  const { ours, theirs } = await readParties(orgId, card.legalEntityId, card.counterpartyId ?? "", card.date.slice(0, 10))
  const day = documentDateText(card.date).slice(0, 10)
  const table = (part: "taken" | "closed", head: string) => ({
    head, total: formatFigure(card.amount, SCALE.money),
    rows: partOf(card.lines, part).map((line) => ({
      document: line.document ? `${PAPERS[line.document.kind] ?? ""} ${sheetNumber(line.document.number)}, ${documentDateText(line.document.date).slice(0, 10)}`.trim() : "", contract: line.contractName === WITHOUT_CONTRACT ? "Müqaviləsiz" : line.contractName, amount: formatFigure(line.amount, SCALE.money),
    })),
  })
  const [taken, closed] = HEADS[card.operation]
  return {
    title: `Qarşılıqlı əvəzləşdirilmə aktı № ${sheetNumber(card.number)}, ${day}`, ours, theirs,
    opening: `Biz aşağıda imza edənlər, ${ours.name} və ${theirs.name}, qarşılıqlı borcların aşağıdakı kimi əvəzləşdirilməsi barədə bu aktı tərtib etdik:`,
    tables: [...(taken ? [table("taken", taken)] : []), table("closed", closed)], result: `Əvəzləşdirilən məbləğ: ${formatFigure(card.amount, SCALE.money)} AZN.`,
  }
}
