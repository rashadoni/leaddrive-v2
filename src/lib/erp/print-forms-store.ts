/** What the printed sheets of a document are made of (ERP card 037; rules D-41, B-901): the document, both sides with their requisites, who signs. Only reading. */
import { prisma } from "@/lib/prisma"
import { bankAccountLabel } from "@/lib/erp/bank-accounts"
import { bankAccountLabels } from "@/lib/erp/bank-accounts-store"
import { moneySides } from "@/lib/erp/cash-book-store"
import { wallClock } from "@/lib/erp/document-writes"
import type { BookKind } from "@/lib/erp/documents"
import type { DocumentCard } from "@/lib/erp/documents-store"
import { readPrintSigners } from "@/lib/erp/legal-entity-store"
import type { PaymentCard } from "@/lib/erp/payments-store"
import { cashOrderSheet, goodsSheet, printFormOf, type CashOrderSheet, type GoodsSheet, type PrintForm, type PrintParty } from "@/lib/erp/print-forms"
import type { ReturnCard } from "@/lib/erp/returns-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { readParties, type SheetParty } from "@/lib/erp/settlement-sheets"
import type { PrintLanguage } from "@/lib/erp/sum-words"

const asParty = (one: SheetParty): PrintParty => ({ name: one.name, requisites: one.requisites.join(", ") })

export async function readCashOrderSheet(orgId: string, card: PaymentCard, language: PrintLanguage): Promise<CashOrderSheet> {
  const day = card.date.slice(0, 10)
  const [{ ours }, signers, sides] = [await readParties(orgId, card.legalEntityId, card.counterpartyId ?? "", day), await readPrintSigners(orgId, card.legalEntityId, day), await moneySides(orgId, day, day, [card.id])]
  const bank = card.otherBankAccountId ? (await bankAccountLabels(orgId, [card.otherBankAccountId])).get(card.otherBankAccountId) : undefined
  const into = card.kind === "cash_in"
  const of = sides.flatMap((one) => (into ? one.came : one.went) ?? [])
  const codes = (list: readonly (string | null)[]) => [...new Set(list.filter((one): one is string => Boolean(one)))].join(", ")
  const [own, other] = [codes(of.map((one) => one.own)), codes(of.map((one) => one.other))]
  return cashOrderSheet(card, asParty(ours), signers, into ? { debit: own, credit: other } : { debit: other, credit: own }, bank ? bankAccountLabel(bank) : "", language)
}
export async function readGoodsSheet(orgId: string, card: DocumentCard, sums: boolean, language: PrintLanguage): Promise<GoodsSheet> {
  const { ours, theirs } = await readParties(orgId, card.legalEntityId, card.counterpartyId ?? "", card.date.slice(0, 10))
  return goodsSheet(card, asParty(ours), asParty(theirs), sums, language)
}

export async function readReturnSheet(orgId: string, card: ReturnCard, sums: boolean, language: PrintLanguage): Promise<GoodsSheet> {
  const { ours, theirs } = await readParties(orgId, card.legalEntityId, card.counterpartyId, card.date.slice(0, 10))
  const amount = fromUnits(card.lines.reduce((sum, line) => sum + toUnits(line.amount, SCALE.money), 0n), SCALE.money)
  return goodsSheet({ kind: card.kind, number: card.number, date: card.date, lines: card.lines, totals: { amount, vat: card.totals.vat, total: card.totals.total } }, asParty(ours), asParty(theirs), sums, language)
}

export interface PrintedLast { id: string; kind: BookKind; number: string; date: string; party: string }
/** The newest document of each sheet: what «Печать из документа» offers first. */
export async function readLastPrinted(orgId: string, forms: readonly PrintForm[], legalEntityId?: string): Promise<Partial<Record<PrintForm, PrintedLast>>> {
  const KINDS: Record<PrintForm, BookKind> = { cashIn: "cash_in", cashOut: "cash_out", receipt: "receipt", sale: "sale" }
  const found = await Promise.all(forms.map(async (form): Promise<[PrintForm, PrintedLast] | null> => {
    const row: { id: string; kind: string; number: string; date: Date; counterpartyId: string | null; operation: string | null } | null = await prisma.erpDocument.findFirst({
      where: { organizationId: orgId, kind: KINDS[form], state: "posted", ...(legalEntityId ? { legalEntityId } : {}), ...(form === "receipt" ? { OR: [{ operation: null }, { operation: "goods" }] } : {}) },
      orderBy: [{ date: "desc" }, { number: "desc" }], select: { id: true, kind: true, number: true, date: true, counterpartyId: true, operation: true },
    })
    if (!row || !printFormOf(KINDS[form] as Parameters<typeof printFormOf>[0], row.operation)) return null
    const party: { name: string } | null = row.counterpartyId ? await prisma.company.findFirst({ where: { organizationId: orgId, id: row.counterpartyId }, select: { name: true } }) : null
    return [form, { id: row.id, kind: KINDS[form], number: row.number, date: wallClock(row.date), party: party?.name ?? "" }]
  }))
  return Object.fromEntries(found.filter((one): one is [PrintForm, PrintedLast] => one !== null))
}
