import { randomUUID } from "crypto"
import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { suggestQuoteNumber } from "./quote-number"
import { resolveQuoteCustomer } from "./quote-customer"
import { asNonNegative, asPositive, lineItemSchema, quoteTermsProblem, quoteTermsShape, resolveQuoteLines, rollUpQuoteBlocks } from "./line-input"

const createQuoteSchema = z
  .object({
    /** Without it the CRM numbers the quote itself (`KP-2026-007`, src/lib/cpq/quote-number.ts). */
    quoteNumber: z.string().trim().min(1).max(50).optional(),
    version: z.number().int().min(1).max(1000).optional(),
    dealId: z.string().min(1).max(50).nullable().optional(),
    /** Who the quote is for when no deal stands behind it (src/lib/cpq/quote-customer.ts). */
    companyId: z.string().min(1).max(50).nullable().optional(),
    contactId: z.string().min(1).max(50).nullable().optional(),
    validUntil: z.string().datetime().nullable().optional(),
    currency: z.string().min(3).max(3).optional(),
    discountAmount: z.union([z.number(), z.string()]).nullable().optional(),
    discountPct: z.union([z.number(), z.string()]).nullable().optional(),
    notes: z.string().max(5000).nullable().optional(),
    customerName: z.string().max(200).nullable().optional(),
    ...quoteTermsShape,
    lineItems: z.array(lineItemSchema).max(500).optional(),
  })
  // Same XOR + non-negative rules at the quote level.
  .refine(
    (q) => !(asPositive(q.discountAmount) && asPositive(q.discountPct)),
    { message: "discountAmount and discountPct are mutually exclusive — supply at most one" },
  )
  .refine((q) => asNonNegative(q.discountAmount), { message: "discountAmount must be ≥ 0" })
  .refine((q) => asNonNegative(q.discountPct), { message: "discountPct must be ≥ 0" })
  .superRefine((q, ctx) => {
    const problem = quoteTermsProblem(q)
    if (problem) ctx.addIssue({ code: "custom", message: problem })
  })

/**
 * A new quote, always a draft: the answer of POST /api/v1/quotes and of a connected assistant (src/lib/mcp).
 * Runs inside the tenant scope; `offers` write is the caller's to check.
 */
export async function createQuoteAnswer(body: unknown, { orgId, userId, role }: { orgId: string; userId: string; role: Role }): Promise<NextResponse> {
  const parsed = createQuoteSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    )
  }
  const input = parsed.data

  // Who the quote is for — a deal, or a company or a person (src/lib/cpq/quote-customer.ts). Whoever
  // is named MUST belong to the caller's org: without this, a crafted request could attach a quote to
  // another tenant's deal, company or person by guessing the id.
  const roleAccess = orgRoleAccess(orgId)
  const customer = await resolveQuoteCustomer(prisma, {
    organizationId: orgId,
    existing: { dealId: null, companyId: null, contactId: null },
    named: { dealId: input.dealId, companyId: input.companyId, contactId: input.contactId },
    may: {
      companies: checkPermission(role, "companies", "read", roleAccess),
      contacts: checkPermission(role, "contacts", "read", roleAccess),
    },
  })
  if (!customer.ok) {
    return NextResponse.json({ error: customer.error, code: customer.code }, { status: customer.status })
  }

  // Cross-tenant guard — reject any line-item productId that doesn't belong to
  // this org. Without this a crafted request could plant a foreign-org product FK.
  const lineProductIds = [...new Set((input.lineItems ?? []).map((li) => li.productId).filter((id): id is string => !!id))]
  if (lineProductIds.length > 0) {
    const owned = await prisma.product.findMany({
      where: { id: { in: lineProductIds }, organizationId: orgId },
      select: { id: true },
    })
    if (owned.length !== lineProductIds.length) {
      return NextResponse.json({ error: "A line item references an unknown product" }, { status: 400 })
    }
  }

  // Lines as they will be written (a stepped price is the step the quantity reached, «by
  // agreement» has no price), then the quote's two totals from them — BEFORE persistence.
  const resolved = resolveQuoteLines(input.lineItems || [])
  const rolled = rollUpQuoteBlocks(resolved, input)

  // A number the manager typed is theirs: a clash is a 409. A number the CRM gave is the CRM's: two quotes
  // made in the same moment read the same highest number, so the loser asks again (up to three times).
  const typedNumber = input.quoteNumber ?? null
  for (let attempt = 0; ; attempt++) {
    try {
      const created = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const quote = await tx.quote.create({
          data: {
            organizationId: orgId,
            quoteNumber: typedNumber ?? await suggestQuoteNumber(tx, orgId, new Date()),
            version: input.version ?? 1,
            ...customer.links,
            status: "draft",
            validUntil: input.validUntil ? new Date(input.validUntil) : null,
            currency: input.currency ?? "AZN",
            subtotal: rolled.subtotal,
            discountAmount: (input.discountAmount ?? 0).toString(),
            discountPct: input.discountPct != null ? input.discountPct.toString() : null,
            totalAmount: rolled.totalAmount,
            monthlyDiscountPct: input.monthlyDiscountPct != null ? input.monthlyDiscountPct.toString() : null,
            yearlyDiscountPct: input.yearlyDiscountPct != null ? input.yearlyDiscountPct.toString() : null,
            optionalDiscountPct: input.optionalDiscountPct != null && Number(input.optionalDiscountPct) > 0 ? input.optionalDiscountPct.toString() : null,
            vatPct: input.vatPct != null && Number(input.vatPct) > 0 ? input.vatPct.toString() : null,
            termMonths: input.termMonths ?? null,
            trialDays: input.trialDays ?? null,
            showTermTotal: input.showTermTotal ?? false,
            notes: input.notes ?? null,
            customerName: input.customerName ?? null,
            // The opaque token of the customer's link, `/q/<token>` (and of the
            // 1×1 pixel pasted into letters before 2026-12-06). Generated
            // server-side at creation, so a quote can be sent the moment it
            // exists. 122 bits of UUIDv4 randomness — unguessable.
            trackingToken: randomUUID(),
            createdBy: userId ?? null,
          },
        })

        if (resolved.length > 0) {
          await tx.quoteLineItem.createMany({
            data: resolved.map((line) => ({ ...line, quoteId: quote.id, priceTiers: line.priceTiers ? (line.priceTiers as unknown as Prisma.InputJsonValue) : undefined })),
          })
        }

        return tx.quote.findUnique({
          where: { id: quote.id },
          include: { lineItems: { orderBy: { sortOrder: "asc" } } },
        })
      })

      // Commercial offers are journaled like deals (docs/sales-procurement/README.md, task 5.3).
      if (created) logAudit(orgId, "create", "quote", created.id, `${created.quoteNumber} v${created.version}`, { newValue: { status: created.status, totalAmount: created.totalAmount?.toString() }, userId })
      return NextResponse.json({ quote: created }, { status: 201 })
    } catch (err: unknown) {
      if (err instanceof Prisma.PrismaClientKnownRequestError) {
        // P2002 = unique violation on (organizationId, quoteNumber, version).
        if (err.code === "P2002" && typedNumber === null && attempt < 2) continue
        if (err.code === "P2002") {
          return NextResponse.json(
            {
              error:
                "A quote with this (quoteNumber, version) already exists. To revise, bump `version`.",
            },
            { status: 409 },
          )
        }
      }
      console.error("[quotes] POST error:", err)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }
}
