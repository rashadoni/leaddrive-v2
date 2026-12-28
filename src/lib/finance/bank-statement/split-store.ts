/**
 * One transfer for several documents in the database (rules — split.ts; owner 2026-12-28, docs/mockups/bank-many).
 *
 * Every document gets a payment of its own by the same path as its own button, on the bank's day; a payment already
 * written by hand is only tied to the line. The rest of the money is a row of the registry with its name. All of it is one
 * transaction under the line's lock, and all of it is taken back at once (`undoLine`).
 *
 * An advance is such a rest: it waits with the other side's name and pays the next invoice or bill when somebody presses
 * «use it» on its card. The money itself does not move then, so no figure changes: only what it was for.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { BillNotFoundError, BillPaymentRefused } from "@/lib/finance/bill-payment"
import { recordBillPaymentInTx } from "@/lib/finance/bill-store"
import { OPEN_BILL_STATUSES, OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { foldText } from "@/lib/finance/money/money"
import type { AdvanceSeen } from "@/lib/finance/types"
import { accountsInBooks, invoiceInBooks, linesTaken } from "@/lib/invoices/books-link"
import { recordInvoicePaymentInTx } from "@/lib/invoices/record-invoice-payment"
import { BANK_LINE_SOURCE } from "./sources"
import { divide, docKey, fits, restWords, type PartKind, type RestWord, type SplitDoc } from "./split"
import { BankError, cents, day, lockedLine, matchLine, reference, toNumber, whatWaits, type After } from "./store"

/** `amount` — what the person saw going to it: a document that moved since is not paid a different sum in silence. */
export interface SplitPart { kind: PartKind; id: string; amount: number }
export interface SplitDecision { parts: readonly SplitPart[]; rest: RestWord | null }

const PARTY = { select: { name: true } } as const
type Tx = Prisma.TransactionClient
type Target = SplitDoc & { kind: PartKind; companyId: string | null }

/** The document as it is now, under the line's lock; what cannot be paid by this line is refused. */
async function readTarget(tx: Tx, orgId: string, part: SplitPart): Promise<Target> {
  const where = { id: part.id, organizationId: orgId }
  if (part.kind === "invoice") {
    const row = await tx.invoice.findFirst({ where: { ...where, status: { in: OPEN_INVOICE_STATUSES } }, select: { invoiceNumber: true, balanceDue: true, currency: true, dueDate: true, companyId: true, recipientName: true, company: PARTY } })
    if (!row) throw new BankError("TARGET_GONE")
    if (await invoiceInBooks(orgId, part.id, tx as never)) throw new BankError("INVOICE_IN_BOOKS")
    return { kind: "invoice", id: part.id, number: row.invoiceNumber, party: row.company?.name ?? row.recipientName, companyId: row.companyId, amount: toNumber(row.balanceDue), currency: row.currency, day: null, due: row.dueDate ? day(row.dueDate) : null }
  }
  if (part.kind === "bill") {
    const row = await tx.bill.findFirst({ where: { ...where, status: { in: OPEN_BILL_STATUSES } }, select: { billNumber: true, balanceDue: true, currency: true, dueDate: true, vendorId: true, vendorName: true } })
    if (!row) throw new BankError("TARGET_GONE")
    return { kind: "bill", id: part.id, number: row.billNumber, party: row.vendorName, companyId: row.vendorId, amount: toNumber(row.balanceDue), currency: row.currency, day: null, due: row.dueDate ? day(row.dueDate) : null }
  }
  // Written by hand before: it stands for one movement of the bank only.
  const free = { ...where, bankLine: { is: null }, bankPart: { is: null } }
  if (part.kind === "invoicePayment") {
    const row = await tx.invoicePayment.findFirst({ where: free, select: { amount: true, currency: true, paymentDate: true, invoice: { select: { invoiceNumber: true, companyId: true, recipientName: true, company: PARTY } } } })
    if (!row) throw new BankError("ALREADY_LINKED")
    return { kind: "invoicePayment", id: part.id, number: row.invoice.invoiceNumber, party: row.invoice.company?.name ?? row.invoice.recipientName, companyId: row.invoice.companyId, amount: toNumber(row.amount), currency: row.currency, day: day(row.paymentDate) }
  }
  const row = await tx.billPayment.findFirst({ where: free, select: { amount: true, currency: true, paymentDate: true, bill: { select: { billNumber: true, vendorId: true, vendorName: true } } } })
  if (!row) throw new BankError("ALREADY_LINKED")
  return { kind: "billPayment", id: part.id, number: row.bill.billNumber, party: row.bill.vendorName, companyId: row.bill.vendorId, amount: toNumber(row.amount), currency: row.currency, day: day(row.paymentDate) }
}

/** An invoice or a bill gets its payment on the bank's day, and its part of the line. */
async function payPart(tx: Tx, orgId: string, userId: string | null, line: { id: string; currency: string; bookedAt: Date; bankAccountId: string; bankReference: string | null; purpose: string | null }, kind: "invoice" | "bill", id: string, amount: number, after: After[]): Promise<{ kind: "invoice_payment" | "bill_payment"; invoicePaymentId?: string; billPaymentId?: string }> {
  const said = { currency: line.currency, paymentMethod: "bank_transfer", paymentDate: line.bookedAt, reference: reference(line), notes: line.purpose?.slice(0, 500) ?? null, createdBy: userId }
  if (kind === "invoice") {
    const result = await recordInvoicePaymentInTx(tx, { orgId, invoiceId: id, amount, ...said })
    if (result.kind === "not_found") throw new BankError("TARGET_GONE")
    if (result.kind === "currency_mismatch") throw new BankError("CURRENCY_MISMATCH")
    after.push(async () => {
      const { afterInvoicePaymentRecorded } = await import("@/lib/invoices/record-invoice-payment")
      afterInvoicePaymentRecorded(orgId, result.invoice, result.newBalanceDue)
    })
    return { kind: "invoice_payment", invoicePaymentId: result.payment.id }
  }
  const result = await recordBillPaymentInTx(tx, orgId, { billId: id, amount: new Prisma.Decimal(String(amount)), ...said })
  after.push(async () => {
    const { notifyBillPaymentRecorded } = await import("@/lib/finance/telegram-notify")
    await notifyBillPaymentRecorded({ id: result.bill.id, billNumber: result.bill.billNumber, vendorName: result.bill.vendorName, paymentAmount: amount, remainingBalance: result.balanceDue.toNumber(), currency: result.payment.currency }, orgId)
  })
  return { kind: "bill_payment", billPaymentId: result.payment.id }
}

/** What the parts were refused by is said in the Bank's own words. */
function refused(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new BankError("ALREADY_LINKED")
  if (error instanceof BillPaymentRefused) {
    if (error.code === "OVER_BALANCE") throw new BankError("SPLIT_MOVED")
    throw new BankError(error.code === "CURRENCY_DIFFERS" ? "CURRENCY_MISMATCH" : error.code === "BILL_IN_BOOKS" ? "BILL_IN_BOOKS" : "TARGET_GONE")
  }
  if (error instanceof BillNotFoundError) throw new BankError("TARGET_GONE")
  throw error
}
const settle = async (after: readonly After[]) => {
  for (const step of after) await Promise.resolve(step()).catch((error) => console.error("[bank line] after division", error instanceof Error ? error.message : error))
}

/** The transfer divided between the documents a person ticked, and the rest called by its name. */
export async function splitLine(orgId: string, userId: string | null, lineId: string, decision: SplitDecision): Promise<void> {
  const after: After[] = []
  const theirs = await accountsInBooks(orgId)
  try {
    await prisma.$transaction(async (tx: Tx) => {
      const stored = await lockedLine(tx, orgId, lineId)
      if (stored.status !== "new") throw new BankError("ALREADY_DECIDED")
      if (theirs.has(stored.bankAccountId) || (await linesTaken(orgId, [stored.id], tx)).size > 0) throw new BankError("LINE_IN_BOOKS")
      const line = whatWaits(stored)
      const about = matchLine(line)
      const side = about.direction

      // Read in one order whoever divides: two transfers paying the same documents wait for each other instead of locking up.
      const targets: Target[] = []
      for (const part of [...decision.parts].sort((a, b) => a.id.localeCompare(b.id))) {
        const target = await readTarget(tx, orgId, part)
        if (target.currency !== line.currency) throw new BankError("CURRENCY_MISMATCH")
        if (!fits(about, target)) throw new BankError("TARGET_GONE")
        targets.push(target)
      }
      const { shares, rest } = divide(about.amount, targets)
      const seen = new Map(decision.parts.map((part) => [docKey(part), part.amount]))
      const saw = shares.every((share) => cents(seen.get(share.key) ?? -1) === cents(share.amount) && share.amount > 0)
      // A payment written by hand is this money whole, or it is not this one.
      const whole = targets.every((target) => target.kind === "invoice" || target.kind === "bill" || shares.find((share) => share.key === docKey(target))!.left === 0)
      if (!saw || !whole || shares.length !== decision.parts.length) throw new BankError("SPLIT_MOVED")
      if (cents(rest) > 0 && (!decision.rest || !restWords(side).includes(decision.rest))) throw new BankError("REST_UNSAID", { rest })
      if (shares.length === 0 && !stored.parts?.length) throw new BankError("TARGET_GONE")

      const parts: Omit<Prisma.BankLinePartCreateManyInput, "organizationId" | "lineId">[] = []
      for (const target of targets) {
        const amount = shares.find((share) => share.key === docKey(target))!.amount
        if (target.kind === "invoice" || target.kind === "bill") parts.push({ ...(await payPart(tx, orgId, userId, line, target.kind, target.id, amount, after)), amount })
        else parts.push(target.kind === "invoicePayment" ? { kind: "linked_invoice_payment", invoicePaymentId: target.id, amount } : { kind: "linked_bill_payment", billPaymentId: target.id, amount })
      }
      if (cents(rest) > 0) {
        const companies = [...new Set(targets.map((target) => target.companyId))]
        const entry = await tx.paymentRegistryEntry.create({ data: {
          organizationId: orgId, direction: side === "in" ? "incoming" : "outgoing", amount: rest, currency: line.currency,
          counterpartyName: targets[0]?.party || line.counterpartyName || "—", counterpartyId: companies.length === 1 ? companies[0] : null,
          sourceType: BANK_LINE_SOURCE, sourceId: line.id, category: `bank:${decision.rest}`, paymentDate: line.bookedAt, description: line.purpose?.slice(0, 500) ?? null, createdBy: userId,
        } })
        parts.push({ kind: "other", category: decision.rest, registryEntryId: entry.id, amount: rest })
      }
      await tx.bankLinePart.createMany({ data: parts.map((part) => ({ organizationId: orgId, lineId: line.id, ...part })) })
      await tx.bankStatementLine.update({ where: { id: line.id }, data: { status: "done", outcome: "split", category: null, decidedBy: userId, decidedAt: new Date() } })
      await logAudit(orgId, "update", "bank_statement_line", line.id, `${day(line.bookedAt)} ${String(line.amount)} ${line.currency}`, {
        newValue: { decision: "split", parts: shares.map((share) => ({ target: share.key, amount: share.amount })), ...(cents(rest) > 0 ? { rest, category: decision.rest } : {}) }, userId: userId ?? undefined,
      }, tx)
    }, { timeout: 30_000 })
  } catch (error) { refused(error) }
  await settle(after)
}

// ─── Advances ────────────────────────────────────────────────────────────────

/** Whose advance and in which currency: a customer's money for an invoice, ours with a supplier for a bill. */
export interface AdvanceOwner { side: "in" | "out"; companyId: string | null; name: string | null; currency: string }

type StoredAdvance = { id: string; lineId: string; amount: unknown; registryEntryId: string; registryEntry: { counterpartyId: string | null; counterpartyName: string }; line: { id: string; bookedAt: Date } }
async function advancesOf(db: Pick<Tx, "bankLinePart">, orgId: string, owner: AdvanceOwner): Promise<StoredAdvance[]> {
  const rows = await db.bankLinePart.findMany({
    where: { organizationId: orgId, category: "advance", line: { direction: owner.side, currency: owner.currency } },
    select: { id: true, lineId: true, amount: true, registryEntryId: true, registryEntry: { select: { counterpartyId: true, counterpartyName: true } }, line: { select: { id: true, bookedAt: true } } },
    orderBy: [{ line: { bookedAt: "asc" } }, { id: "asc" }],
  }) as unknown as StoredAdvance[]
  const name = foldText(owner.name ?? "").trim()
  // The company's card says whose it is; without one on either side — the name as it is written.
  return rows.filter(({ registryEntry: entry }) => (entry.counterpartyId && owner.companyId ? entry.counterpartyId === owner.companyId : !!name && foldText(entry.counterpartyName).trim() === name))
}

/** What the other side paid ahead and nothing has used yet; null — nothing. */
export async function loadAdvance(orgId: string, owner: AdvanceOwner): Promise<AdvanceSeen | null> {
  const rows = await advancesOf(prisma, orgId, owner)
  if (rows.length === 0) return null
  return { total: rows.reduce((sum, row) => sum + cents(toNumber(row.amount)), 0) / 100, currency: owner.currency, parts: rows.map((row) => ({ id: row.id, amount: toNumber(row.amount), on: day(row.line.bookedAt) })) }
}

/** The advances pay this invoice or bill, the oldest first, up to what is owed on it. How much of them went. */
export async function applyAdvance(orgId: string, userId: string | null, target: { kind: "invoice" | "bill"; id: string }): Promise<{ used: number; currency: string }> {
  const after: After[] = []
  let used = 0
  let currency = ""
  try {
    await prisma.$transaction(async (tx: Tx) => {
      const doc = await readTarget(tx, orgId, { ...target, amount: 0 })
      currency = doc.currency
      const owner: AdvanceOwner = { side: target.kind === "invoice" ? "in" : "out", companyId: doc.companyId, name: doc.party, currency }
      const asked = await advancesOf(tx, orgId, owner)
      // Pressed twice at once, the second waits here and then finds what the first has left.
      for (const id of [...new Set(asked.map((row) => row.lineId))].sort()) await lockedLine(tx, orgId, id)
      let left = cents((await readTarget(tx, orgId, { ...target, amount: 0 })).amount)
      for (const row of await advancesOf(tx, orgId, owner)) {
        if (left <= 0) break
        const has = cents(toNumber(row.amount))
        const amount = Math.min(left, has) / 100
        const line = await lockedLine(tx, orgId, row.lineId)
        const paid = await payPart(tx, orgId, userId, line, target.kind, target.id, amount, after)
        if (cents(amount) === has) {
          // The same part says something else now: were it deleted, its line would wait for a word again.
          await tx.bankLinePart.update({ where: { id: row.id }, data: { ...paid, category: null, registryEntryId: null } })
          await tx.paymentRegistryEntry.deleteMany({ where: { id: row.registryEntryId, organizationId: orgId } })
        } else {
          const rest = (has - cents(amount)) / 100
          await tx.bankLinePart.update({ where: { id: row.id }, data: { amount: rest } })
          await tx.paymentRegistryEntry.updateMany({ where: { id: row.registryEntryId, organizationId: orgId }, data: { amount: rest } })
          await tx.bankLinePart.create({ data: { organizationId: orgId, lineId: row.lineId, amount, ...paid } })
        }
        left -= cents(amount)
        used += cents(amount)
      }
      if (used === 0) throw new BankError("TARGET_GONE")
      await logAudit(orgId, "update", target.kind, target.id, doc.number ?? "", { newValue: { advance: used / 100, currency }, userId: userId ?? undefined }, tx)
    })
  } catch (error) { refused(error) }
  await settle(after)
  return { used: used / 100, currency }
}
