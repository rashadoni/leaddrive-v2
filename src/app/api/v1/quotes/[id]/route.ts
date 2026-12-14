/**
 * S6 CPQ — Quote single-row endpoints.
 *
 * Auth: `withRlsAuth("offers", read | write | delete)` — role and the `sales`
 * module, see the parent `route.ts` header. Deleting needs `offers` delete,
 * which the built-in matrix gives only to admin (as for contracts); an
 * organization can grant it per role with «Tam» in the roles table.
 *
 * GET    /api/v1/quotes/[id]   — fetch one quote with line items
 * PATCH  /api/v1/quotes/[id]   — update fields + state transitions + line-item replace + auto-rollup
 * DELETE /api/v1/quotes/[id]   — delete quote (cascades to line items)
 *
 * State machine: `transitionQuote()` from `src/lib/cpq/state-machine.ts`
 * validates every status change. The route also stamps the lifecycle
 * timestamp matching the target state (sent → sentAt, etc.).
 *
 * `rejectedReason` PII wrap: per architect's slice-2 P2 suggestion +
 * `Quote.rejectedReason` docblock, the field is encrypted via the
 * Phase 7 slice-3 column-bound AAD helpers on WRITE and soft-decrypted
 * on READ. Migration-tolerant fallback chain (bound → legacy → plaintext)
 * inside `softDecryptForTenantBound` handles legacy / pre-encryption rows
 * — see `memory/project_phase7_slice2_inventory.md` for the canonical
 * pattern.
 *
 * Auto-rollup: any PATCH that touches lineItems, discountAmount, or
 * discountPct or the quote's terms triggers a `rollUpQuoteBlocks()` recompute inside the same
 * `prisma.$transaction` so subtotal/totalAmount/per-line lineTotal
 * stay consistent.
 */
import { NextResponse } from "next/server"
import { Prisma, type QuoteLineItem } from "@prisma/client"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { asNonNegative, asPositive, lineItemSchema, quoteTermsProblem, quoteTermsShape, resolveQuoteLines, rollUpQuoteBlocks } from "@/lib/cpq/line-input"
import {
  transitionQuote,
  timestampFieldFor,
} from "@/lib/cpq/state-machine"
import { acceptedLineOf, spawnContractFromQuote } from "@/lib/cpq/accept-quote"
import { quoteHistory } from "@/lib/cpq/client-link"
import { QUOTE_CUSTOMER_INCLUDE, resolveQuoteCustomer } from "@/lib/cpq/quote-customer"
import { saysTheSameToDeal } from "@/lib/cpq/deal-from-quote"
import { updateDealFromQuote } from "@/lib/cpq/deal-from-quote-store"
import { checkPermission } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import {
  encryptForTenantBoundOrNull,
  softDecryptForTenantBound,
} from "@/lib/crypto/tenant-pii-encryption"
import { quoteStatusNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"

const TABLE = "quotes"

const patchSchema = z
  .object({
    status: z.enum(["draft", "sent", "viewed", "accepted", "rejected", "expired"]).optional(),
    dealId: z.string().min(1).max(50).nullable().optional(),
    /** Who the quote is for when no deal stands behind it (src/lib/cpq/quote-customer.ts). */
    companyId: z.string().min(1).max(50).nullable().optional(),
    contactId: z.string().min(1).max(50).nullable().optional(),
    validUntil: z.string().datetime().nullable().optional(),
    notes: z.string().max(5000).nullable().optional(),
    customerName: z.string().max(200).nullable().optional(),
    rejectedReason: z.string().max(5000).nullable().optional(),
    discountAmount: z.union([z.number(), z.string()]).nullable().optional(),
    discountPct: z.union([z.number(), z.string()]).nullable().optional(),
    ...quoteTermsShape,
    /**
     * If supplied, REPLACES all existing line items in one atomic transaction.
     * To add/remove individual lines without re-sending the whole set,
     * use the per-item line-items endpoint (slice-3).
     */
    lineItems: z.array(lineItemSchema).max(500).optional(),
  })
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

export const GET = withRlsAuth("offers", "read", async (_req, { orgId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const quote = await prisma.quote.findFirst({
      where: { id, organizationId: orgId },
      include: {
        deal: { select: { id: true, name: true, company: { select: { name: true } } } },
        ...QUOTE_CUSTOMER_INCLUDE,
        creator: { select: { id: true, name: true } },
        lineItems: { orderBy: { sortOrder: "asc" } },
      },
    })
    if (!quote) {
      return NextResponse.json({ error: "Quote not found" }, { status: 404 })
    }
    // The contract this quote's acceptance made — the page links to it for good, not only in a toast.
    const spawnedContract = quote.status === "accepted"
      ? await prisma.contract.findFirst({ where: { organizationId: orgId, spawnedFromQuoteId: quote.id }, select: { id: true, contractNumber: true, title: true } })
      : null
    // Bound soft-decrypt rejectedReason; legacy/plaintext rows tolerated.
    //
    // `trackingToken` IS returned in the detail GET. Security model:
    // the token's capability scope (flip `sent → viewed`) is strictly
    // narrower than what the same caller can already do via PATCH
    // (manual state machine transition). So scoped readers receiving
    // the token grant no additional escalation. The risk surfaces only
    // if the response is logged / cached / proxied to a third party —
    // mitigation: callers (e.g. dashboard list endpoint) MUST NOT
    // include this projection.
    const response = {
      ...quote,
      rejectedReason: softDecryptForTenantBound(
        orgId,
        TABLE,
        "rejectedReason",
        quote.rejectedReason,
      ),
      spawnedContract,
      // Sent how and to whom, opened, asked, answered — what the card's history shows.
      history: await quoteHistory(orgId, quote.id),
    }
    return NextResponse.json({ quote: response })
  } catch (err) {
    console.error("[quotes/:id] GET error:", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PATCH = withRlsAuth("offers", "write", async (req, { orgId, userId, role }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    )
  }
  const input = parsed.data

  // Load existing for state-machine + cross-tenant guard.
  const existing = await prisma.quote.findFirst({
    where: { id, organizationId: orgId },
    include: { lineItems: { orderBy: { sortOrder: "asc" } } },
  })
  if (!existing) {
    return NextResponse.json({ error: "Quote not found" }, { status: 404 })
  }

  // Who the quote is for — a deal, or a company or a person (src/lib/cpq/quote-customer.ts). Whoever
  // is named anew must be this organization's; null = nobody; undefined = leave unchanged.
  const roleAccess = orgRoleAccess(orgId)
  const customer = await resolveQuoteCustomer(prisma, {
    organizationId: orgId,
    existing: { dealId: existing.dealId, companyId: existing.companyId, contactId: existing.contactId },
    named: { dealId: input.dealId, companyId: input.companyId, contactId: input.contactId },
    may: {
      companies: checkPermission(role, "companies", "read", roleAccess),
      contacts: checkPermission(role, "contacts", "read", roleAccess),
    },
  })
  if (!customer.ok) {
    return NextResponse.json({ error: customer.error, code: customer.code }, { status: customer.status })
  }

  // State machine — only validate when status actually changes.
  let timestampField: ReturnType<typeof timestampFieldFor> = null
  if (input.status && input.status !== existing.status) {
    const transition = transitionQuote(existing.status, input.status)
    if (!transition.ok) {
      return NextResponse.json(
        { error: `Illegal status transition: ${transition.error}` },
        { status: 400 },
      )
    }
    timestampField = timestampFieldFor(input.status)
  }

  // Cross-tenant guard — reject any line-item productId that doesn't belong to
  // this org. Without this a crafted request could plant a foreign-org product FK.
  if (input.lineItems !== undefined) {
    const lineProductIds = [...new Set(input.lineItems.map((li) => li.productId).filter((id): id is string => !!id))]
    if (lineProductIds.length > 0) {
      const owned = await prisma.product.findMany({
        where: { id: { in: lineProductIds }, organizationId: orgId },
        select: { id: true },
      })
      if (owned.length !== lineProductIds.length) {
        return NextResponse.json({ error: "A line item references an unknown product" }, { status: 400 })
      }
    }
  }

  // Recompute totals when any cost-affecting field is touched. Lines not supplied — the
  // stored ones (their saved `lineTotal`, block, optional flag) are counted as they are.
  const resolved = input.lineItems !== undefined ? resolveQuoteLines(input.lineItems) : null
  const linesForRollup = resolved ?? existing.lineItems.map((li: QuoteLineItem) => ({
    billingPeriod: li.billingPeriod,
    optional: li.optional,
    priceOnRequest: li.priceOnRequest,
    lineTotal: li.lineTotal.toString(),
  }))

  const pick = <T,>(sent: T | undefined, stored: T): T => (sent !== undefined ? sent : stored)
  const rolled = rollUpQuoteBlocks(linesForRollup, {
    discountAmount: input.discountAmount !== undefined ? input.discountAmount ?? 0 : existing.discountAmount.toString(),
    discountPct: pick(input.discountPct, existing.discountPct?.toString() ?? null),
    monthlyDiscountPct: pick(input.monthlyDiscountPct, existing.monthlyDiscountPct?.toString() ?? null),
    yearlyDiscountPct: pick(input.yearlyDiscountPct, existing.yearlyDiscountPct?.toString() ?? null),
    vatPct: pick(input.vatPct, existing.vatPct?.toString() ?? null),
    termMonths: pick(input.termMonths, existing.termMonths),
  })

  try {
    const updated = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Build the update payload. Encrypted rejectedReason goes through
      // the bound-AAD helper; null clears the column.
      const data: Prisma.QuoteUpdateInput = {
        subtotal: rolled.subtotal,
        totalAmount: rolled.totalAmount,
      }
      const percent = (value: number | string | null) => (value != null && Number(value) > 0 ? value.toString() : null)
      if (input.monthlyDiscountPct !== undefined) data.monthlyDiscountPct = percent(input.monthlyDiscountPct)
      if (input.yearlyDiscountPct !== undefined) data.yearlyDiscountPct = percent(input.yearlyDiscountPct)
      if (input.optionalDiscountPct !== undefined) data.optionalDiscountPct = percent(input.optionalDiscountPct)
      if (input.vatPct !== undefined) data.vatPct = percent(input.vatPct)
      if (input.termMonths !== undefined) data.termMonths = input.termMonths
      if (input.trialDays !== undefined) data.trialDays = input.trialDays
      if (input.showTermTotal !== undefined) data.showTermTotal = input.showTermTotal
      if (input.status !== undefined) data.status = input.status
      if (input.validUntil !== undefined) {
        data.validUntil = input.validUntil ? new Date(input.validUntil) : null
      }
      if (input.notes !== undefined) data.notes = input.notes
      if (input.customerName !== undefined) data.customerName = input.customerName
      // The three links change in ONE statement: relation writes go one by one, and a deal set while the
      // company is still there is what `quotes_one_customer_check` refuses.
      if (customer.changed) {
        await tx.quote.updateMany({ where: { id, organizationId: orgId }, data: customer.links })
      }
      if (input.rejectedReason !== undefined) {
        data.rejectedReason =
          input.rejectedReason === null
            ? null
            : encryptForTenantBoundOrNull(
                orgId,
                TABLE,
                "rejectedReason",
                input.rejectedReason,
              )
      }
      if (input.discountAmount !== undefined) {
        data.discountAmount = (input.discountAmount ?? 0).toString()
      }
      if (input.discountPct !== undefined) {
        data.discountPct = input.discountPct != null ? input.discountPct.toString() : null
      }
      // Architect P1 fix — explicit switch instead of `as any` cast.
      // Money-adjacent code stays typed end-to-end; `timestampField`
      // is a narrow union from `timestampFieldFor()`.
      if (timestampField !== null) {
        const now = new Date()
        switch (timestampField) {
          case "sentAt":
            data.sentAt = now
            break
          case "viewedAt":
            data.viewedAt = now
            break
          case "acceptedAt":
            data.acceptedAt = now
            break
          case "rejectedAt":
            data.rejectedAt = now
            break
        }
      }

      await tx.quote.update({
        where: { id },
        data,
      })
      // The quote card's history (src/lib/cpq/client-link.ts): a step our own person recorded by hand
      // stands in it beside what the customer did on the quote's page.
      if (timestampField !== null && (input.status === "sent" || input.status === "accepted" || input.status === "rejected")) {
        await tx.quoteEvent.create({ data: { organizationId: orgId, quoteId: id, kind: input.status, userId: userId ?? null } })
      }

      // Atomic replace of line items when supplied.
      if (resolved !== null) {
        await tx.quoteLineItem.deleteMany({ where: { quoteId: id } })
        if (resolved.length > 0) {
          await tx.quoteLineItem.createMany({
            data: resolved.map((line) => ({ ...line, quoteId: id, priceTiers: line.priceTiers ? (line.priceTiers as unknown as Prisma.InputJsonValue) : undefined })),
          })
        }
      }

      // ── Slice-3 piece-4: Quote → Contract auto-spawn on accept ──
      //
      // Fires on any transition to `accepted` (from draft, sent or viewed —
      // `QUOTE_TRANSITIONS` in `src/lib/cpq/types.ts`). The state machine
      // in this same route already validated the transition before this
      // block runs.
      //
      // Done INSIDE the same `$transaction` as the quote update so a
      // Contract.create failure rolls back the status flip — quote
      // stays at `viewed`, user can retry. Money values come from the
      // rolled totals (the same numbers the route just persisted on
      // the quote), guaranteeing the Contract carries the
      // accepted-at-this-moment amount even if line items get edited
      // later.
      //
      // Idempotency: `Contract.spawnedFromQuoteId @unique` is the
      // physical guarantee — under any race, the second insert
      // violates the constraint and rolls back the transaction. The
      // outer catch surfaces 500 today; piece-4.5 will translate the
      // Prisma P2002 into a clean 409.
      let spawnedContract: { id: string; contractNumber: string } | null = null
      if (input.status === "accepted") {
        // One rule with the customer's own «Согласен» on the quote's page: src/lib/cpq/accept-quote.ts.
        spawnedContract = await spawnContractFromQuote(tx, {
          orgId,
          quote: {
            id,
            quoteNumber: existing.quoteNumber,
            currency: existing.currency,
            ...customer.links,
            customerName: input.customerName !== undefined ? input.customerName : existing.customerName,
          },
          lines: (resolved ?? existing.lineItems).map(acceptedLineOf),
          terms: {
            discountAmount: input.discountAmount !== undefined ? input.discountAmount ?? 0 : existing.discountAmount.toString(),
            discountPct: pick(input.discountPct, existing.discountPct?.toString() ?? null),
            monthlyDiscountPct: pick(input.monthlyDiscountPct, existing.monthlyDiscountPct?.toString() ?? null),
            yearlyDiscountPct: pick(input.yearlyDiscountPct, existing.yearlyDiscountPct?.toString() ?? null),
            vatPct: pick(input.vatPct, existing.vatPct?.toString() ?? null),
            termMonths: pick(input.termMonths, existing.termMonths),
            trialDays: pick(input.trialDays, existing.trialDays),
          },
          rolledTotalAmount: rolled.totalAmount,
          userId: userId ?? null,
        })
      }

      const reloaded = await tx.quote.findUnique({
        where: { id },
        include: {
          deal: { select: { id: true, name: true } },
          ...QUOTE_CUSTOMER_INCLUDE,
          lineItems: { orderBy: { sortOrder: "asc" } },
        },
      })
      return { reloaded, spawnedContract }
    })

    // Bound soft-decrypt rejectedReason on the response. Augment with
    // `spawnedContract` so the UI can navigate to the new contract
    // detail page or toast its number.
    const response = updated.reloaded
      ? {
          ...updated.reloaded,
          rejectedReason: softDecryptForTenantBound(
            orgId,
            TABLE,
            "rejectedReason",
            updated.reloaded.rejectedReason,
          ),
        }
      : null

    // A quote the customer already has and its deal say the same (src/lib/cpq/deal-from-quote.ts): when it is
    // marked sent or accepted, tied to a deal, or its offer changed. A save of anything else — the notes —
    // leaves the deal as its people made it.
    const now = updated.reloaded
    if (now?.dealId && ["sent", "viewed", "accepted"].includes(now.status)
      && (now.status !== existing.status || now.dealId !== existing.dealId || !saysTheSameToDeal(existing, now))) {
      await updateDealFromQuote({ orgId, userId: userId ?? null, quoteId: id })
    }

    // Phase 2a — best-effort notification on quote status transitions.
    // Fires after persistence; never blocks the response.
    if (input.status && input.status !== existing.status) {
      const status = input.status
      if (status === "sent" || status === "accepted" || status === "rejected") {
        notifyInLanguage({
          organizationId: orgId,
          userId: existing.createdBy ?? "",
          type: status === "sent" ? "info" : status === "accepted" ? "success" : "warning",
          text: quoteStatusNotice({ number: existing.quoteNumber ?? id, status }),
          entityType: "quote",
          entityId: id,
          kind: `quote.${status}`,
          push: true,
        }).catch(() => {})
      }
    }

    logAudit(orgId, "update", "quote", id, `${existing.quoteNumber} v${existing.version}`, {
      oldValue: { status: existing.status },
      newValue: { ...(input.status ? { status: input.status } : {}), ...(input.lineItems ? { lines: input.lineItems.length } : {}) },
      userId,
    })
    return NextResponse.json({ quote: response, spawnedContract: updated.spawnedContract })
  } catch (err) {
    // Slice-3 piece-4.5: surface unique-constraint violations from the
    // auto-spawn block as a clean 409. The two paths that can fire:
    //   - `Contract.spawnedFromQuoteId @unique` — a concurrent
    //     PATCH-to-accepted race lost. Idempotency intent: one
    //     contract per quote. Client should retry GET to discover
    //     the existing contract.
    //   - `Quote.@@unique([organizationId, quoteNumber, version])` —
    //     can't happen on PATCH (id-keyed), defensive coverage only.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const target = Array.isArray(err.meta?.target) ? err.meta.target.join(", ") : String(err.meta?.target ?? "unique")
      return NextResponse.json(
        {
          error: "Conflict: a contract has already been spawned from this quote, or the quote unique-key collided",
          target,
        },
        { status: 409 },
      )
    }
    console.error("[quotes/:id] PATCH error:", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsAuth("offers", "delete", async (_req, { orgId, userId }, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const existing = await prisma.quote.findFirst({
      where: { id, organizationId: orgId },
      select: { id: true, quoteNumber: true, version: true, status: true },
    })
    if (!existing) {
      return NextResponse.json({ error: "Quote not found" }, { status: 404 })
    }
    // Cascade kicks in via FK ON DELETE CASCADE on quote_line_items.
    await prisma.quote.delete({ where: { id } })
    logAudit(orgId, "delete", "quote", id, `${existing.quoteNumber} v${existing.version}`, { oldValue: { status: existing.status }, userId })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error("[quotes/:id] DELETE error:", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
