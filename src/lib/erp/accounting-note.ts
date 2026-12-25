/**
 * «Бухгалтерская справка» (ERP card 027, rules D-4.6, D-4.7): the sheet of an «Операция» or of the storno of a document —
 * the organization with its requisites, «Содержание операции», the entries with the account, the analytics and the quantity
 * of each side, the sum, «Содержание проводки», and who made it. The sheet is data; accounting-note-pdf.ts draws it.
 */
import { createTranslator } from "next-intl"
import { prisma } from "@/lib/prisma"
import { WITHOUT_CONTRACT } from "@/lib/erp/contracts"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import { contentWord } from "@/lib/erp/entry-analytics"
import { isListed, sheetNumber, sumOf } from "@/lib/erp/operations"
import type { AboutShown, OperationCard } from "@/lib/erp/operations-store"
import type { EntrySide, MovementEntry } from "@/lib/erp/movements-store"

export interface NoteSide { account: string; about: string[]; quantity: string }
export interface NoteRow { debit: NoteSide; credit: NoteSide; amount: string; content: string }
export interface NoteWords {
  organization: string; content: string; debit: string; credit: string; account: string; about: string; quantity: string; amount: string; entryContent: string; total: string; performer: string; signature: string; name: string
}
export interface AccountingNote { organization: string; requisites: string[]; title: string; content: string; rows: NoteRow[]; total: string; performer: string; words: NoteWords }

const WORDS = ["organization", "content", "debit", "credit", "account", "about", "quantity", "amount", "entryContent", "total", "performer", "signature", "name"] as const
type Say = (key: string, values?: Record<string, string>) => string
const NO_FIGURE = /^-?0*(?:\.0*)?$/

/** The sheet in a language; `locale` — the reader's. */
export async function accountingNote(orgId: string, card: OperationCard, locale: "az" | "ru" | "en"): Promise<AccountingNote> {
  const messages = (await import(`../../../messages/${locale}.json`)).default
  const sayOf = (namespace: string) => createTranslator({ locale, messages, namespace }) as unknown as Say
  const t = sayOf("erpWork.operations.note")
  const entries = sayOf("erpWork.entries")
  const rates = sayOf("erpDocuments.rates")
  const entity = (await prisma.erpLegalEntity.findFirst({
    where: { organizationId: orgId, id: card.legalEntityId }, select: { name: true, fullName: true, voen: true, address: true, phone: true, bankName: true, bankAccount: true },
  })) as { name: string; fullName: string; voen: string; address: string; phone: string; bankName: string; bankAccount: string } | null
  const said = (one: { kind: string; text: string; document?: { kind: string; number: string; date: string } }): string => {
    if (one.document) return t("paper", { name: entries(`papers.${one.document.kind}`), number: one.document.number, date: documentDateText(one.document.date).slice(0, 10) })
    if (one.kind === "vatRates" && isListed(one.kind)) return entries("rate", { rate: rates(one.text) })
    return one.kind === "contracts" && one.text === WITHOUT_CONTRACT ? entries("withoutContract") : one.text
  }
  const figure = (value: string | null, scale: number) => (value === null || NO_FIGURE.test(value) ? "" : formatFigure(value, scale))
  const written = (code: string | null, about: readonly AboutShown[], quantity: string): NoteSide => ({ account: code ?? "", about: about.map(said), quantity: figure(quantity, SCALE.quantity) })
  const booked = (side: EntrySide): NoteSide => ({ account: side.code ?? "", about: side.about.map(said), quantity: figure(side.quantity, SCALE.quantity) })
  const word = (entry: MovementEntry) => entry.content ?? entries(`content.${contentWord(entry.kind, card.reversed?.kind ?? "")}`)
  const rows: NoteRow[] = card.movements
    ? card.movements.entries.map((entry) => ({ debit: booked(entry.debit), credit: booked(entry.credit), amount: formatFigure(entry.amount, SCALE.money), content: word(entry) }))
    : card.lines.map((line) => ({
      debit: written(line.debit, line.debitAbout, line.debitQuantity), credit: written(line.credit, line.creditAbout, line.creditQuantity), amount: formatFigure(line.amount, SCALE.money), content: line.content,
    }))
  const bank = [entity?.bankAccount && t("bankAccount", { account: entity.bankAccount }), entity?.bankName].filter(Boolean).join(", ")
  return {
    organization: entity?.fullName || entity?.name || card.legalEntityName,
    requisites: [[entity?.voen && `VÖEN ${entity.voen}`, entity?.address, entity?.phone && t("phone", { phone: entity.phone })].filter(Boolean).join(" · "), bank].filter(Boolean),
    title: t("title", { number: sheetNumber(card.number), date: documentDateText(card.date).slice(0, 10) }),
    content: card.content || (card.reversed ? t("reversal", { document: said({ kind: "", text: "", document: card.reversed }) }) : ""),
    rows, total: formatFigure(card.movements ? sumOf(card.movements.entries) : card.amount, SCALE.money), performer: card.authorName,
    words: Object.fromEntries(WORDS.map((key) => [key, t(key)])) as unknown as NoteWords,
  }
}
