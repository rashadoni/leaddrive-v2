/**
 * What an approved request prepares (docs/module-plans/sign-approvals.md, step 3).
 *
 *   payment  → a DRAFT payment order in Finance, to the colleague who asked. Its author is that
 *              colleague, so Finance's own rule holds: nobody approves an order raised for themselves.
 *              Money never leaves by itself.
 *   purchase → a request in «Təchizat», sent to the purchasers at once — it is already approved.
 *
 * After the commit of the decision and once: the request's row is locked, what was prepared is written
 * on it in the same transaction. What failed is picked up by the ten-minute tick (`runPendingOutcomes`).
 * An organization without the module gets nothing; the approved request and its PDF remain.
 */
import { nextOrderNumber, orderPrefix } from "@/lib/finance/payment-order-number"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { organizationHasModule } from "@/lib/org-module-check"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { nextProcurementSeq, procurementNumber } from "@/lib/procurement/numbering"
import { notifyProcurement, purchasersOf } from "@/lib/procurement/notify"
import { emitPurchaseRequestSubmitted } from "@/lib/procurement/events"
import { requestHeading } from "@/lib/requests/text"
import type { After, RequestItem } from "@/lib/requests/types"

const MODULE_OF = { payment: "finance", purchase: "procurement" } as const

/** Which outcomes this organization can have: a kind offers only these. */
export async function possibleOutcomes(orgId: string): Promise<{ payment: boolean; purchase: boolean }> {
  const [payment, purchase] = await Promise.all([organizationHasModule(orgId, MODULE_OF.payment), organizationHasModule(orgId, MODULE_OF.purchase)])
  return { payment, purchase }
}

export async function outcomeFor(orgId: string, after: After): Promise<"payment" | "purchase" | null> {
  return after !== "none" && (await organizationHasModule(orgId, MODULE_OF[after])) ? after : null
}

const ABOUT = {
  az: (n: number) => `Sorğu № ${n}`,
  ru: (n: number) => `Заявка № ${n}`,
  en: (n: number) => `Request No. ${n}`,
}
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null

interface Approved {
  id: string; number: number; typeKey: string; typeName: string | null; title: string | null; note: string | null; amount: Prisma.Decimal | null; currency: string | null; date: Date | null
  periodStart: Date | null; periodEnd: Date | null; startTime: string | null; endTime: string | null; items: unknown; createdBy: string; status: string; after: string | null; outcomeId: string | null; companyId: string | null
}

async function nextPaymentNumber(tx: Prisma.TransactionClient, orgId: string): Promise<string> {
  // as POST /api/finance/payment-orders counts, in the organization's language; a number taken meanwhile is tried again by the caller
  const [org, numbers] = await Promise.all([
    tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    tx.paymentOrder.findMany({ where: { organizationId: orgId }, select: { orderNumber: true } }),
  ])
  return nextOrderNumber(orderPrefix(org?.settings), numbers.map((order: { orderNumber: string }) => order.orderNumber))
}

type Prepared = { kind: "payment_order" | "purchase_request"; id: string; number: string; title: string; author: string }

async function prepare(orgId: string, requestId: string, now: Date): Promise<Prepared | null> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "id" FROM "approval_requests" WHERE "id" = ${requestId} AND "organizationId" = ${orgId} FOR UPDATE`
    const request = (await tx.approvalRequest.findFirst({ where: { id: requestId, organizationId: orgId } })) as Approved | null
    if (!request || request.status !== "approved" || request.outcomeId || !request.after) return null
    const [author, organization] = await Promise.all([
      tx.user.findFirst({ where: { id: request.createdBy, organizationId: orgId }, select: { name: true } }),
      tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    ])
    const locale = organizationLocale(organization?.settings)
    const heading = requestHeading(locale, { ...request, periodStart: day(request.periodStart), periodEnd: day(request.periodEnd), items: [] })
    const about = (ABOUT[locale] ?? ABOUT.az)(request.number)
    let made: Prepared
    if (request.after === "payment") {
      if (!request.amount || !request.currency) return null
      const order = await tx.paymentOrder.create({
        data: {
          organizationId: orgId,
          orderNumber: await nextPaymentNumber(tx, orgId),
          counterpartyName: (author?.name || "—").slice(0, 200),
          amount: Number(request.amount),
          currency: request.currency,
          purpose: `${about}. ${heading}`.slice(0, 2000),
          createdBy: request.createdBy,
        },
        select: { id: true, orderNumber: true },
      })
      made = { kind: "payment_order", id: order.id, number: order.orderNumber, title: heading, author: request.createdBy }
    } else {
      const items = (Array.isArray(request.items) ? request.items : []) as RequestItem[]
      if (items.length === 0) return null
      const seq = await nextProcurementSeq(tx, orgId, "request")
      const title = (request.title || heading).slice(0, 300)
      const purchase = await tx.purchaseRequest.create({
        data: {
          organizationId: orgId, seq, title, status: "submitted", submittedAt: now, neededBy: request.date, requestedById: request.createdBy,
          note: [about, request.note].filter(Boolean).join(". ").slice(0, 4000),
          items: { create: items.map((item, index) => ({ organizationId: orgId, name: item.name, quantity: new Prisma.Decimal(item.quantity), sortOrder: index })) },
        },
        select: { id: true },
      })
      made = { kind: "purchase_request", id: purchase.id, number: procurementNumber("request", seq), title, author: request.createdBy }
    }
    await tx.approvalRequest.update({ where: { id: request.id }, data: { outcomeKind: made.kind, outcomeId: made.id } })
    await tx.approvalEvent.create({ data: { organizationId: orgId, requestId: request.id, kind: made.kind, text: made.number, createdAt: now } })
    return made
  })
}

/** Best effort: the decision stands whether or not its outcome could be prepared now. */
export async function settleOutcome(orgId: string, requestId: string, now: Date = new Date()): Promise<Prepared | null> {
  try {
    const request = await prisma.approvalRequest.findFirst({ where: { id: requestId, organizationId: orgId, status: "approved", outcomeId: null, after: { not: null } }, select: { after: true } })
    if (!request || !(await outcomeFor(orgId, request.after as After))) return null
    let made: Prepared | null = null
    for (let attempt = 0; ; attempt += 1) {
      try {
        made = await prepare(orgId, requestId, now)
        break
      } catch (error) {
        // the payment order's number was taken between reading and writing
        if (attempt >= 4 || !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error
      }
    }
    if (!made) return null
    logAudit(orgId, "create", made.kind, made.id, made.number, { newValue: { approvalRequestId: requestId }, userId: made.author })
    if (made.kind === "purchase_request") {
      await notifyProcurement({ orgId, actorId: made.author, entityType: "purchase_request", entityId: made.id, recipients: await purchasersOf(orgId), event: { kind: "request.submitted", number: made.number, title: made.title } })
      await emitPurchaseRequestSubmitted(orgId, made.id)
    }
    return made
  } catch (error) {
    console.error("[requests] outcome not prepared:", error instanceof Error ? error.name : typeof error)
    return null
  }
}

/** Approved within two days and still without what it should have prepared: tried again. */
export async function runPendingOutcomes(now: Date = new Date()): Promise<{ prepared: number }> {
  const due = (await runWithRlsBypass(async () =>
    prisma.approvalRequest.findMany({
      where: { status: "approved", after: { not: null }, outcomeId: null, decidedAt: { gte: new Date(now.getTime() - 48 * 3600_000), lte: new Date(now.getTime() - 60_000) }, organization: { isActive: true } },
      orderBy: { decidedAt: "asc" },
      take: 50,
      select: { id: true, organizationId: true },
    }),
  )) as Array<{ id: string; organizationId: string }>
  let prepared = 0
  for (const request of due) if (await runWithTenant(request.organizationId, async () => settleOutcome(request.organizationId, request.id, now))) prepared += 1
  return { prepared }
}
