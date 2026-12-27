/**
 * What every written document of the books shares, whichever store writes it (ERP cards 014, 015, 027): its number, the
 * answer a repeated press gets, the transaction that is tried again.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { currentAuditActorUserId } from "@/lib/audit-actor-context"
import { prisma } from "@/lib/prisma"
import { readBanError } from "@/lib/erp/change-ban"
import { documentNumber, type BookKind } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { MoneyKind } from "@/lib/erp/money-documents"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

/** The organization's wall clock as the database keeps it. */
export const wallClock = (date: Date) => date.toISOString().slice(0, 19)
export const asWallClock = (text: string) => new Date(`${text}.000Z`)

// The closing of a month

/** One copy, however many bundles hold this file. */
const shared = globalThis as typeof globalThis & { __erpClosing?: AsyncLocalStorage<boolean> }
const closingStorage = (shared.__erpClosing ??= new AsyncLocalStorage<boolean>())
/** What the closing writes while only the section of documents is closed (rule D-6.6): of it the date of the books alone is asked. */
export const asClosing = <T>(run: () => Promise<T>): Promise<T> => closingStorage.run(true, run)

// The number

/**
 * The next number of this organization's kind of document in this year, under a lock of the counter: two documents
 * written at once get two numbers. The counter's row is made by the first document of the year, so a new year starts
 * from 1 (rules A-66, A-68).
 */
export async function nextNumber(tx: Tx, orgId: string, legalEntityId: string, kind: BookKind | MoneyKind, year: number): Promise<string> {
  return (await nextNumbers(tx, orgId, legalEntityId, kind, year, 1))[0]
}
/** So many numbers at once, in a row: the cards of a loaded table of debts (card 042). */
export async function nextNumbers(tx: Tx, orgId: string, legalEntityId: string, kind: BookKind | MoneyKind, year: number, count: number): Promise<string[]> {
  if (count < 1) return []
  const entity: { prefix: string } | null = await tx.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { prefix: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_document_number:${orgId}:${legalEntityId}:${kind}:${year}`}))`
  const counter: { last: number } = await tx.erpDocumentCounter.upsert({
    where: { organizationId_legalEntityId_kind_year: { organizationId: orgId, legalEntityId, kind, year } },
    create: { organizationId: orgId, legalEntityId, kind, year, last: count },
    update: { last: { increment: count } },
    select: { last: true },
  })
  if (counter.last > 999999) throw new ErpRefusal("NUMBERS_RUN_OUT", 409)
  return Array.from({ length: count }, (_, index) => documentNumber(entity.prefix, counter.last - count + 1 + index, kind))
}

/** A press of the same key gets the same answer: the document as that press left it. */
export async function pressedBefore(orgId: string, key: string | undefined): Promise<{ documentId: string } | null> {
  if (!key) return null
  return prisma.erpPostingReceipt.findFirst({ where: { organizationId: orgId, key }, select: { documentId: true } })
}
export async function keepReceipt(tx: Tx, orgId: string, key: string | undefined, documentId: string, action: "post" | "unpost" | "mark", postingNo: number) {
  if (key) await tx.erpPostingReceipt.create({ data: { organizationId: orgId, key, documentId, action, postingNo } })
}

export const isPrisma = (error: unknown, code: string) => typeof error === "object" && error !== null && (error as { code?: string }).code === code
/** A deadlock is tried again; a key pressed twice at once gets the first press's answer. */
export async function inTransaction<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
  const who = currentAuditActorUserId() ?? "", closing = closingStorage.getStore() === true
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx: Tx) => {
        // The database asks the dates of the ban (card 046): of this person, and whether it is the closing that posts a month again.
        if (who || closing) await tx.$executeRaw`SELECT set_config('app.erp_user', ${who}, true), set_config('app.erp_closing', ${closing ? "on" : ""}, true)`
        return run(tx)
      }, { timeout: 20_000 })
    } catch (error) {
      const text = String((error as { message?: string })?.message ?? "")
      const closed = readBanError(text)
      if (closed) throw new ErpRefusal("PERIOD_CLOSED", 409, closed)
      if (attempt < 3 && (isPrisma(error, "P2034") || text.includes("40P01") || text.includes("deadlock detected"))) continue
      throw error
    }
  }
}
