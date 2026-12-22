/**
 * «Kassa» — what the cash desk reads and writes (docs/module-plans/trial-and-pos.md, stage 1).
 *
 * Every function runs inside the route's tenant context (`withRlsAuth`): the tables are under FORCE
 * RLS. The money of a receipt is counted here, from the catalog's prices, by the same functions the
 * screen uses (`sale.ts`) — the screen sends products and quantities, never amounts.
 *
 * A sale or a return is one transaction under the organization's cash desk lock: the receipt's
 * number is the next one, the shift is re-read open, and a second press with the same key answers
 * the first receipt. A receipt is never rewritten or deleted (the migration's trigger); a return is a
 * receipt of its own that names the one it returns.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { containsInsensitive } from "@/lib/list-view"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import {
  countCart, countReturn, expectedCashCents, fromCents, readBarcode, readMoney, returnSplit, settlePayment, toCents,
  type CartProblem, type PaymentInput, type PaymentProblem, type PosCartLine, type PosItem, type PosReceiptLine,
  type ReturnProblem, type ReturnedLine,
} from "./sale"

type Tx = Prisma.TransactionClient

/** What a product must be to stand at the till: on sale, with one price for one unit, paid once. */
const AT_THE_TILL = {
  isActive: true,
  priceMode: "fixed",
  price: { gt: 0 },
  OR: [{ billingPeriod: null }, { billingPeriod: "once" }],
} satisfies Prisma.ProductWhereInput

export const POS_CATALOG_PAGE = 60

export interface PosContext {
  currency: string
  /** ƏDV inside the prices, in per cent; 0 — the company is not a payer. */
  vatPct: number
  company: { name: string; voen: string; address: string }
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/** The currency the company sells in, the tax inside its prices and the lines that head its receipt. */
export async function posContext(orgId: string): Promise<PosContext> {
  const [currency, organization]: [string, { name: string; settings: unknown } | null] = await Promise.all([
    resolveOrgDefaultCurrency(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
  ])
  const invoice = ((organization?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const rate = invoice.defaultTaxRate
  // The company's default rate (Settings → Invoices, the set-up helper's tax step); unsaid — a payer's 18 %.
  const vatPct = typeof rate === "number" && rate >= 0 && rate <= 1 ? Math.round(rate * 10000) / 100 : 18
  return {
    currency,
    vatPct,
    company: { name: text(invoice.companyName) || organization?.name || "", voen: text(invoice.companyVoen), address: text(invoice.companyAddress) },
  }
}

// ── The catalog at the till ─────────────────────────────────────────────────

type ProductRow = { id: string; name: string; price: number; unit: string | null; sku: string | null }
const PRODUCT_SELECT = { id: true, name: true, price: true, unit: true, sku: true } as const

async function withBarcodes(orgId: string, rows: ProductRow[]): Promise<PosItem[]> {
  if (!rows.length) return []
  const codes: Array<{ productId: string; code: string }> = await prisma.posBarcode.findMany({
    where: { organizationId: orgId, productId: { in: rows.map((row) => row.id) } },
    select: { productId: true, code: true },
    orderBy: { createdAt: "asc" },
  })
  const byProduct = new Map<string, string[]>()
  for (const row of codes) byProduct.set(row.productId, [...(byProduct.get(row.productId) ?? []), row.code])
  return rows.map((row) => ({ ...row, price: fromCents(toCents(row.price)), barcodes: byProduct.get(row.id) ?? [] }))
}

/**
 * The goods the till shows: by name, article or a barcode's beginning; without a search — the first
 * page by name. `total` is every product that may stand at the till, so the screen can say «N more».
 */
export async function readCatalog(orgId: string, search: string): Promise<{ items: PosItem[]; total: number; sellable: number }> {
  const term = search.trim().slice(0, 80)
  const base = { organizationId: orgId, ...AT_THE_TILL } satisfies Prisma.ProductWhereInput
  const sellable: number = await prisma.product.count({ where: base })
  if (!term) {
    const rows: ProductRow[] = await prisma.product.findMany({ where: base, select: PRODUCT_SELECT, orderBy: [{ name: "asc" }, { id: "asc" }], take: POS_CATALOG_PAGE })
    return { items: await withBarcodes(orgId, rows), total: sellable, sellable }
  }
  const coded: Array<{ productId: string }> = readBarcode(term)
    ? await prisma.posBarcode.findMany({ where: { organizationId: orgId, code: { startsWith: term.replace(/[_%\\]/g, "\\$&") } }, select: { productId: true }, take: 200 })
    : []
  const where = {
    AND: [base, { OR: [{ name: containsInsensitive(term) }, { sku: containsInsensitive(term) }, ...(coded.length ? [{ id: { in: coded.map((row) => row.productId) } }] : [])] }],
  } satisfies Prisma.ProductWhereInput
  const [rows, total]: [ProductRow[], number] = await Promise.all([
    prisma.product.findMany({ where, select: PRODUCT_SELECT, orderBy: [{ name: "asc" }, { id: "asc" }], take: POS_CATALOG_PAGE }),
    prisma.product.count({ where }),
  ])
  return { items: await withBarcodes(orgId, rows), total, sellable }
}

/** The one product a scanned code stands for, or null: an unknown code, or a product no longer at the till. */
export async function productByBarcode(orgId: string, code: string): Promise<PosItem | null> {
  const barcode = readBarcode(code)
  if (!barcode) return null
  const hit: { productId: string } | null = await prisma.posBarcode.findUnique({
    where: { organizationId_code: { organizationId: orgId, code: barcode } },
    select: { productId: true },
  })
  if (!hit) return null
  const row: ProductRow | null = await prisma.product.findFirst({ where: { id: hit.productId, organizationId: orgId, ...AT_THE_TILL }, select: PRODUCT_SELECT })
  return row ? (await withBarcodes(orgId, [row]))[0] : null
}

export type BarcodeOutcome =
  | { kind: "kept"; item: PosItem }
  | { kind: "bad_code" }
  | { kind: "unknown_product" }
  | { kind: "taken"; productName: string }

/** Give a product a barcode. One code — one product: a code another product carries is refused by name. */
export async function attachBarcode(orgId: string, productId: string, code: unknown): Promise<BarcodeOutcome> {
  const barcode = readBarcode(code)
  if (!barcode) return { kind: "bad_code" }
  const product: ProductRow | null = await prisma.product.findFirst({ where: { id: productId, organizationId: orgId }, select: PRODUCT_SELECT })
  if (!product) return { kind: "unknown_product" }
  const standing: { productId: string } | null = await prisma.posBarcode.findUnique({
    where: { organizationId_code: { organizationId: orgId, code: barcode } },
    select: { productId: true },
  })
  if (standing && standing.productId !== productId) {
    const other: { name: string } | null = await prisma.product.findFirst({ where: { id: standing.productId, organizationId: orgId }, select: { name: true } })
    // The product it named is gone: the code is free again.
    if (other) return { kind: "taken", productName: other.name }
    await prisma.posBarcode.delete({ where: { organizationId_code: { organizationId: orgId, code: barcode } } })
  }
  if (!standing || standing.productId !== productId) {
    try {
      await prisma.posBarcode.create({ data: { organizationId: orgId, code: barcode, productId } })
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error
      // Two presses at once: the other one wrote it. Whose product it is now is read again by the caller's screen.
    }
  }
  return { kind: "kept", item: (await withBarcodes(orgId, [product]))[0] }
}

// ── The shift ───────────────────────────────────────────────────────────────

export interface ShiftView {
  id: string
  number: number
  currency: string
  openedById: string
  openedByName: string
  openedAt: string
  openingCash: number
  closedAt: string | null
  closedByName: string | null
  expectedCash: number | null
  countedCash: number | null
  closeNote: string | null
}

type ShiftRow = {
  id: string; number: number; currency: string; openedById: string; openedByName: string; openedAt: Date; openingCash: Prisma.Decimal
  closedAt: Date | null; closedByName: string | null; expectedCash: Prisma.Decimal | null; countedCash: Prisma.Decimal | null; closeNote: string | null
}
const SHIFT_SELECT = {
  id: true, number: true, currency: true, openedById: true, openedByName: true, openedAt: true, openingCash: true,
  closedAt: true, closedByName: true, expectedCash: true, countedCash: true, closeNote: true,
} as const

const shiftView = (row: ShiftRow): ShiftView => ({
  id: row.id, number: row.number, currency: row.currency, openedById: row.openedById, openedByName: row.openedByName,
  openedAt: row.openedAt.toISOString(), openingCash: Number(row.openingCash),
  closedAt: row.closedAt?.toISOString() ?? null, closedByName: row.closedByName,
  expectedCash: row.expectedCash === null ? null : Number(row.expectedCash),
  countedCash: row.countedCash === null ? null : Number(row.countedCash), closeNote: row.closeNote,
})

/** One at a time through the organization's cash desk: numbers come in order, a shift is read as it stands. */
async function lockDesk(tx: Tx, orgId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-desk:${orgId}`}, 0))`
}

export async function openShiftOf(orgId: string, userId: string): Promise<ShiftView | null> {
  const row: ShiftRow | null = await prisma.posShift.findFirst({ where: { organizationId: orgId, openedById: userId, closedAt: null }, select: SHIFT_SELECT })
  return row ? shiftView(row) : null
}

export type OpenShiftOutcome = { kind: "opened" | "already"; shift: ShiftView } | { kind: "bad_amount" }

/** Open the cashier's shift with the money the drawer starts with. A shift already open is answered as it is. */
export async function openShift(input: { orgId: string; userId: string; userName: string; openingCash: unknown }): Promise<OpenShiftOutcome> {
  const opening = readMoney(input.openingCash)
  if (opening === null) return { kind: "bad_amount" }
  const currency = await resolveOrgDefaultCurrency(input.orgId)
  return prisma.$transaction(async (tx: Tx) => {
    await lockDesk(tx, input.orgId)
    const standing: ShiftRow | null = await tx.posShift.findFirst({ where: { organizationId: input.orgId, openedById: input.userId, closedAt: null }, select: SHIFT_SELECT })
    if (standing) return { kind: "already" as const, shift: shiftView(standing) }
    const last: { number: number } | null = await tx.posShift.findFirst({ where: { organizationId: input.orgId }, orderBy: { number: "desc" }, select: { number: true } })
    const row: ShiftRow = await tx.posShift.create({
      data: { organizationId: input.orgId, number: (last?.number ?? 0) + 1, currency, openedById: input.userId, openedByName: input.userName, openingCash: opening },
      select: SHIFT_SELECT,
    })
    return { kind: "opened" as const, shift: shiftView(row) }
  })
}

export interface ShiftFigures {
  receipts: number
  returns: number
  sales: number
  cash: number
  card: number
  cashReceipts: number
  cardReceipts: number
  cashReturns: number
  cardReturns: number
  /** What the drawer should hold now. */
  expectedCash: number
}

type MoneyRow = { kind: string; total: Prisma.Decimal; cashAmount: Prisma.Decimal; cardAmount: Prisma.Decimal }

async function shiftFiguresIn(client: Tx | typeof prisma, orgId: string, shift: { id: string; openingCash: Prisma.Decimal | number }): Promise<ShiftFigures> {
  const rows: MoneyRow[] = await client.posSale.findMany({
    where: { organizationId: orgId, shiftId: shift.id },
    select: { kind: true, total: true, cashAmount: true, cardAmount: true },
  })
  let sales = 0, cash = 0, card = 0, cashReturns = 0, cardReturns = 0, receipts = 0, returns = 0, cashReceipts = 0, cardReceipts = 0
  for (const row of rows) {
    const cashCents = toCents(Number(row.cashAmount))
    const cardCents = toCents(Number(row.cardAmount))
    if (row.kind === "refund") {
      returns += 1
      cashReturns += cashCents
      cardReturns += cardCents
      continue
    }
    receipts += 1
    sales += toCents(Number(row.total))
    cash += cashCents
    card += cardCents
    if (cashCents > 0) cashReceipts += 1
    if (cardCents > 0) cardReceipts += 1
  }
  const expected = expectedCashCents({ openingCents: toCents(Number(shift.openingCash)), cashSalesCents: cash, cardSalesCents: card, cashReturnsCents: cashReturns, cardReturnsCents: cardReturns })
  return {
    receipts, returns, sales: fromCents(sales), cash: fromCents(cash), card: fromCents(card), cashReceipts, cardReceipts,
    cashReturns: fromCents(cashReturns), cardReturns: fromCents(cardReturns), expectedCash: fromCents(expected),
  }
}

export async function shiftFigures(orgId: string, shift: { id: string; openingCash: number }): Promise<ShiftFigures> {
  return shiftFiguresIn(prisma, orgId, shift)
}

export type CloseShiftOutcome =
  | { kind: "closed"; shift: ShiftView; figures: ShiftFigures }
  | { kind: "no_shift" }
  | { kind: "bad_amount" }

/**
 * Close the cashier's shift: the counted money is written beside what the drawer should hold. A
 * difference does not stop the close — it is the fact the owner wants to see, with the cashier's note.
 */
export async function closeShift(input: { orgId: string; userId: string; userName: string; countedCash: unknown; note: unknown; now: Date }): Promise<CloseShiftOutcome> {
  const counted = readMoney(input.countedCash)
  if (counted === null) return { kind: "bad_amount" }
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 300) : ""
  return prisma.$transaction(async (tx: Tx) => {
    await lockDesk(tx, input.orgId)
    const standing: ShiftRow | null = await tx.posShift.findFirst({ where: { organizationId: input.orgId, openedById: input.userId, closedAt: null }, select: SHIFT_SELECT })
    if (!standing) return { kind: "no_shift" as const }
    const figures = await shiftFiguresIn(tx, input.orgId, standing)
    const row: ShiftRow = await tx.posShift.update({
      where: { id: standing.id },
      data: { closedAt: input.now, closedById: input.userId, closedByName: input.userName, expectedCash: figures.expectedCash, countedCash: counted, closeNote: note || null },
      select: SHIFT_SELECT,
    })
    return { kind: "closed" as const, shift: shiftView(row), figures }
  })
}

// ── Receipts ────────────────────────────────────────────────────────────────

export interface ReceiptView {
  id: string
  number: number
  kind: "sale" | "refund"
  refundOfId: string | null
  refundOfNumber: number | null
  shiftId: string
  shiftNumber: number
  lines: PosReceiptLine[]
  currency: string
  total: number
  vatPct: number
  vatAmount: number
  cashAmount: number
  cardAmount: number
  cashGiven: number | null
  change: number
  contactId: string | null
  customerName: string | null
  pointsEarned: number | null
  reason: string | null
  cashierId: string
  cashierName: string
  createdAt: string
  /** What earlier returns of this receipt already gave back. */
  returned: number
}

type SaleRow = {
  id: string; number: number; kind: string; refundOfId: string | null; shiftId: string; lines: unknown; currency: string
  total: Prisma.Decimal; vatPct: Prisma.Decimal; vatAmount: Prisma.Decimal; cashAmount: Prisma.Decimal; cardAmount: Prisma.Decimal
  cashGiven: Prisma.Decimal | null; contactId: string | null; customerName: string | null; loyaltyPurchaseId: string | null
  pointsEarned: number | null; reason: string | null; cashierId: string; cashierName: string; createdAt: Date
}
const SALE_SELECT = {
  id: true, number: true, kind: true, refundOfId: true, shiftId: true, lines: true, currency: true, total: true, vatPct: true, vatAmount: true,
  cashAmount: true, cardAmount: true, cashGiven: true, contactId: true, customerName: true, loyaltyPurchaseId: true, pointsEarned: true,
  reason: true, cashierId: true, cashierName: true, createdAt: true,
} as const

const linesOf = (value: unknown): PosReceiptLine[] => (Array.isArray(value) ? (value as PosReceiptLine[]) : [])

function receiptView(row: SaleRow, extra: { shiftNumber: number; refundOfNumber: number | null; returned: number }): ReceiptView {
  const cash = Number(row.cashAmount)
  const given = row.cashGiven === null ? null : Number(row.cashGiven)
  return {
    id: row.id, number: row.number, kind: row.kind === "refund" ? "refund" : "sale", refundOfId: row.refundOfId, refundOfNumber: extra.refundOfNumber,
    shiftId: row.shiftId, shiftNumber: extra.shiftNumber, lines: linesOf(row.lines), currency: row.currency, total: Number(row.total),
    vatPct: Number(row.vatPct), vatAmount: Number(row.vatAmount), cashAmount: cash, cardAmount: Number(row.cardAmount), cashGiven: given,
    change: given === null ? 0 : fromCents(toCents(given) - toCents(cash)), contactId: row.contactId, customerName: row.customerName,
    pointsEarned: row.pointsEarned, reason: row.reason, cashierId: row.cashierId, cashierName: row.cashierName,
    createdAt: row.createdAt.toISOString(), returned: extra.returned,
  }
}

async function viewsOf(client: Tx | typeof prisma, orgId: string, rows: SaleRow[]): Promise<ReceiptView[]> {
  if (!rows.length) return []
  const saleIds = rows.filter((row) => row.kind === "sale").map((row) => row.id)
  const [shifts, originals, refunds]: [Array<{ id: string; number: number }>, Array<{ id: string; number: number }>, Array<{ refundOfId: string | null; total: Prisma.Decimal }>] = await Promise.all([
    client.posShift.findMany({ where: { organizationId: orgId, id: { in: [...new Set(rows.map((row) => row.shiftId))] } }, select: { id: true, number: true } }),
    client.posSale.findMany({ where: { organizationId: orgId, id: { in: rows.flatMap((row) => (row.refundOfId ? [row.refundOfId] : [])) } }, select: { id: true, number: true } }),
    saleIds.length ? client.posSale.findMany({ where: { organizationId: orgId, kind: "refund", refundOfId: { in: saleIds } }, select: { refundOfId: true, total: true } }) : [],
  ])
  const shiftNumber = new Map(shifts.map((row) => [row.id, row.number]))
  const originalNumber = new Map(originals.map((row) => [row.id, row.number]))
  const returnedCents = new Map<string, number>()
  for (const row of refunds) if (row.refundOfId) returnedCents.set(row.refundOfId, (returnedCents.get(row.refundOfId) ?? 0) + toCents(Number(row.total)))
  return rows.map((row) => receiptView(row, {
    shiftNumber: shiftNumber.get(row.shiftId) ?? 0,
    refundOfNumber: row.refundOfId ? originalNumber.get(row.refundOfId) ?? null : null,
    returned: fromCents(returnedCents.get(row.id) ?? 0),
  }))
}

export async function readReceipt(orgId: string, id: string): Promise<ReceiptView | null> {
  const row: SaleRow | null = await prisma.posSale.findFirst({ where: { id, organizationId: orgId }, select: SALE_SELECT })
  return row ? (await viewsOf(prisma, orgId, [row]))[0] : null
}

/** The receipts of one shift, newest first. */
export async function shiftReceipts(orgId: string, shiftId: string, limit = 200): Promise<ReceiptView[]> {
  const rows: SaleRow[] = await prisma.posSale.findMany({ where: { organizationId: orgId, shiftId }, select: SALE_SELECT, orderBy: { number: "desc" }, take: limit })
  return viewsOf(prisma, orgId, rows)
}

/** The last shifts: everybody's for the one who answers for the desk, the cashier's own otherwise. */
export async function lastShifts(orgId: string, viewer: { userId: string; everybody: boolean }, limit = 30): Promise<Array<ShiftView & { figures: ShiftFigures }>> {
  const rows: ShiftRow[] = await prisma.posShift.findMany({
    where: { organizationId: orgId, ...(viewer.everybody ? {} : { openedById: viewer.userId }) },
    select: SHIFT_SELECT,
    orderBy: { number: "desc" },
    take: limit,
  })
  return Promise.all(rows.map(async (row) => ({ ...shiftView(row), figures: await shiftFiguresIn(prisma, orgId, row) })))
}

export async function readShift(orgId: string, id: string): Promise<ShiftView | null> {
  const row: ShiftRow | null = await prisma.posShift.findFirst({ where: { id, organizationId: orgId }, select: SHIFT_SELECT })
  return row ? shiftView(row) : null
}

export type SaleRefusal =
  | { kind: "no_shift" }
  | { kind: "bad_key" }
  | { kind: "cart"; problem: CartProblem; productId?: string }
  | { kind: "payment"; problem: PaymentProblem }
  | { kind: "unknown_customer" }

export type SaleOutcome = { kind: "sold"; repeated: boolean; receipt: ReceiptView } | SaleRefusal

const REQUEST_KEY = /^[A-Za-z0-9_-]{8,80}$/

export interface SaleInput {
  orgId: string
  userId: string
  userName: string
  requestKey: unknown
  cart: readonly PosCartLine[]
  payment: PaymentInput
  contactId: string | null
  now: Date
}

/**
 * Ring up a sale. The lines are counted from the catalog as it stands now; the payment must make
 * the total; the receipt takes the next number of the organization and belongs to the cashier's
 * open shift. The same key again answers the same receipt.
 */
export async function recordSale(input: SaleInput): Promise<SaleOutcome> {
  if (typeof input.requestKey !== "string" || !REQUEST_KEY.test(input.requestKey)) return { kind: "bad_key" }
  const requestKey = input.requestKey
  const context = await posContext(input.orgId)
  const ids = [...new Set(input.cart.map((line) => line.productId).filter((id): id is string => typeof id === "string"))].slice(0, 500)
  const products: ProductRow[] = ids.length
    ? await prisma.product.findMany({ where: { organizationId: input.orgId, id: { in: ids }, ...AT_THE_TILL }, select: PRODUCT_SELECT })
    : []
  const counted = countCart(input.cart, new Map(products.map((row) => [row.id, row])), context.vatPct)
  if (!counted.ok) return { kind: "cart", problem: counted.problem, productId: counted.productId }
  const settled = settlePayment(counted.cart.totalCents, input.payment)
  if (!settled.ok) return { kind: "payment", problem: settled.problem }
  let customerName: string | null = null
  if (input.contactId) {
    const contact: { fullName: string } | null = await prisma.contact.findFirst({ where: { id: input.contactId, organizationId: input.orgId }, select: { fullName: true } })
    if (!contact) return { kind: "unknown_customer" }
    customerName = contact.fullName
  }
  const { cart } = counted
  const { payment } = settled

  return prisma.$transaction(async (tx: Tx) => {
    await lockDesk(tx, input.orgId)
    const twin: SaleRow | null = await tx.posSale.findFirst({ where: { organizationId: input.orgId, requestKey }, select: SALE_SELECT })
    if (twin) return { kind: "sold" as const, repeated: true, receipt: (await viewsOf(tx, input.orgId, [twin]))[0] }
    const shift: { id: string; number: number; currency: string } | null = await tx.posShift.findFirst({
      where: { organizationId: input.orgId, openedById: input.userId, closedAt: null },
      select: { id: true, number: true, currency: true },
    })
    if (!shift) return { kind: "no_shift" as const }
    const last: { number: number } | null = await tx.posSale.findFirst({ where: { organizationId: input.orgId }, orderBy: { number: "desc" }, select: { number: true } })
    const row: SaleRow = await tx.posSale.create({
      data: {
        organizationId: input.orgId, shiftId: shift.id, number: (last?.number ?? 0) + 1, kind: "sale",
        lines: cart.lines as unknown as Prisma.InputJsonValue, currency: shift.currency,
        total: fromCents(cart.totalCents), vatPct: context.vatPct, vatAmount: fromCents(cart.vatCents),
        cashAmount: fromCents(payment.cashCents), cardAmount: fromCents(payment.cardCents),
        cashGiven: payment.cashCents > 0 && payment.givenCents !== null ? fromCents(payment.givenCents) : null,
        contactId: input.contactId, customerName, cashierId: input.userId, cashierName: input.userName, requestKey, createdAt: input.now,
      },
      select: SALE_SELECT,
    })
    return { kind: "sold" as const, repeated: false, receipt: receiptView(row, { shiftNumber: shift.number, refundOfNumber: null, returned: 0 }) }
  })
}

/** The points the loyalty till gave for a sale, written on its receipt after the sale stands. */
export async function notePoints(orgId: string, saleId: string, loyaltyPurchaseId: string, pointsEarned: number): Promise<void> {
  await prisma.posSale.updateMany({ where: { id: saleId, organizationId: orgId }, data: { loyaltyPurchaseId, pointsEarned } })
}

export type ReturnOutcome =
  | { kind: "returned"; repeated: boolean; receipt: ReceiptView; loyaltyPurchaseId: string | null; whole: boolean }
  | { kind: "no_shift" }
  | { kind: "bad_key" }
  | { kind: "not_found" }
  | { kind: "not_a_sale" }
  | { kind: "not_yours" }
  | { kind: "reason_required" }
  | { kind: "lines"; problem: ReturnProblem; productId?: string }

export interface ReturnInput {
  orgId: string
  userId: string
  userName: string
  /** May take a return of any receipt; a cashier returns a receipt of their own open shift. */
  anyReceipt: boolean
  saleId: string
  requestKey: unknown
  /** Null — everything that is left of the receipt. */
  lines: readonly ReturnedLine[] | null
  reason: unknown
  now: Date
}

/**
 * Take a return by a receipt: a receipt of its own in the open shift of the one who takes it (the
 * money leaves that drawer), by the sold receipt's own prices, never more than was sold and is
 * still unreturned. The money goes back the way it came — cash first, then the card.
 */
export async function recordReturn(input: ReturnInput): Promise<ReturnOutcome> {
  if (typeof input.requestKey !== "string" || !REQUEST_KEY.test(input.requestKey)) return { kind: "bad_key" }
  const requestKey = input.requestKey
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : ""
  if (reason.length < 3) return { kind: "reason_required" }

  return prisma.$transaction(async (tx: Tx) => {
    await lockDesk(tx, input.orgId)
    const twin: SaleRow | null = await tx.posSale.findFirst({ where: { organizationId: input.orgId, requestKey }, select: SALE_SELECT })
    if (twin) return { kind: "returned" as const, repeated: true, receipt: (await viewsOf(tx, input.orgId, [twin]))[0], loyaltyPurchaseId: null, whole: false }
    const sale: SaleRow | null = await tx.posSale.findFirst({ where: { id: input.saleId, organizationId: input.orgId }, select: SALE_SELECT })
    if (!sale) return { kind: "not_found" as const }
    if (sale.kind !== "sale") return { kind: "not_a_sale" as const }
    const shift: { id: string; number: number } | null = await tx.posShift.findFirst({
      where: { organizationId: input.orgId, openedById: input.userId, closedAt: null },
      select: { id: true, number: true },
    })
    if (!shift) return { kind: "no_shift" as const }
    if (!input.anyReceipt && sale.shiftId !== shift.id) return { kind: "not_yours" as const }

    const earlier: Array<{ lines: unknown; total: Prisma.Decimal; cashAmount: Prisma.Decimal; cardAmount: Prisma.Decimal }> = await tx.posSale.findMany({
      where: { organizationId: input.orgId, kind: "refund", refundOfId: sale.id },
      select: { lines: true, total: true, cashAmount: true, cardAmount: true },
    })
    const returned = new Map<string, number>()
    let returnedCents = 0, earlierCash = 0, earlierCard = 0
    for (const row of earlier) {
      returnedCents += toCents(Number(row.total))
      earlierCash += toCents(Number(row.cashAmount))
      earlierCard += toCents(Number(row.cardAmount))
      for (const line of linesOf(row.lines)) returned.set(line.productId, Math.round(((returned.get(line.productId) ?? 0) + line.quantity) * 1000) / 1000)
    }
    const sold = linesOf(sale.lines)
    const asked: readonly ReturnedLine[] = input.lines
      ?? sold.map((line) => ({ productId: line.productId, quantity: Math.round((line.quantity - (returned.get(line.productId) ?? 0)) * 1000) / 1000 })).filter((line) => line.quantity > 0)
    const counted = countReturn(sold, returned, asked, { totalCents: toCents(Number(sale.total)), returnedCents, vatPct: Number(sale.vatPct) })
    if (!counted.ok) return { kind: "lines" as const, problem: counted.problem, productId: counted.productId }
    const split = returnSplit({ cashCents: toCents(Number(sale.cashAmount)), cardCents: toCents(Number(sale.cardAmount)) }, { cashCents: earlierCash, cardCents: earlierCard }, counted.totalCents)

    const last: { number: number } | null = await tx.posSale.findFirst({ where: { organizationId: input.orgId }, orderBy: { number: "desc" }, select: { number: true } })
    const row: SaleRow = await tx.posSale.create({
      data: {
        organizationId: input.orgId, shiftId: shift.id, number: (last?.number ?? 0) + 1, kind: "refund", refundOfId: sale.id,
        lines: counted.lines as unknown as Prisma.InputJsonValue, currency: sale.currency,
        total: fromCents(counted.totalCents), vatPct: sale.vatPct, vatAmount: fromCents(counted.vatCents),
        cashAmount: fromCents(split.cashCents), cardAmount: fromCents(split.cardCents),
        contactId: sale.contactId, customerName: sale.customerName, reason,
        cashierId: input.userId, cashierName: input.userName, requestKey, createdAt: input.now,
      },
      select: SALE_SELECT,
    })
    const whole = returnedCents + counted.totalCents >= toCents(Number(sale.total))
    return {
      kind: "returned" as const, repeated: false,
      receipt: receiptView(row, { shiftNumber: shift.number, refundOfNumber: sale.number, returned: 0 }),
      loyaltyPurchaseId: sale.loyaltyPurchaseId, whole,
    }
  })
}
