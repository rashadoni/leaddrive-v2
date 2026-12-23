/**
 * S6 CPQ — Quote list (GET) + Quote create (POST).
 *
 * GET  /api/v1/quotes      — org-scoped list with status + dealId filters
 * POST /api/v1/quotes      — create a draft Quote (optionally with initial line items)
 *
 * Auth: `withRlsAuth("offers", …)` — role (offers read / write), the `sales`
 * module (`offers` → `sales` in LEGACY_MODULE_MAP) and the person's own module
 * mask, all in requireAuth. Until 2026-11-17 these were on `withRls`: its role
 * check found the scope through ROUTE_MODULE_MAP, the module was checked inline,
 * but the mask (User.hiddenModules) was not — a person from whom the admin hid
 * Sales still read and edited quotes through the API.
 *
 * State machine: only `draft` quotes can be created via POST. Transition
 * to `sent` / `viewed` / `accepted` etc. happens via PATCH on
 * `/api/v1/quotes/[id]` and is validated by `transitionQuote()` from
 * `src/lib/cpq/state-machine.ts`.
 *
 * Auto-rollup: when initial line items are supplied, `rollUpQuote()`
 * computes line totals + subtotal + totalAmount inside a single
 * `prisma.$transaction` so the persisted state is always consistent.
 */
import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { QUOTE_CUSTOMER_INCLUDE } from "@/lib/cpq/quote-customer"
import { createQuoteAnswer } from "@/lib/cpq/create-quote"

export const GET = withRlsAuth("offers", "read", async (req, { orgId }) => {
  const { searchParams } = new URL(req.url)
  const status = searchParams.get("status") || ""
  const dealId = searchParams.get("dealId") || ""
  const page = parseInt(searchParams.get("page") || "1")
  const limit = parseInt(searchParams.get("limit") || "50")
  if (isNaN(page) || isNaN(limit) || page < 1 || limit < 1 || limit > 200) {
    return NextResponse.json({ error: "Invalid page or limit" }, { status: 400 })
  }

  try {
    const where: Prisma.QuoteWhereInput = {
      organizationId: orgId,
      ...(status ? { status } : {}),
      ...(dealId ? { dealId } : {}),
    }
    // Explicit `select` rather than `include` — the list endpoint
    // intentionally OMITS `trackingToken` and `rejectedReason`. Both
    // are capability-grade fields: a leaked token lets anyone with the
    // URL flip status `sent → viewed`; rejectedReason is bound-AAD
    // PII. Detail GET surfaces them under tighter scrutiny; list-
    // shaped logging / pagination caching shouldn't carry either.
    const [quotes, total] = await Promise.all([
      prisma.quote.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          quoteNumber: true,
          version: true,
          dealId: true,
          status: true,
          validUntil: true,
          currency: true,
          subtotal: true,
          discountAmount: true,
          discountPct: true,
          totalAmount: true,
          termMonths: true,
          notes: true,
          sentAt: true,
          viewedAt: true,
          acceptedAt: true,
          rejectedAt: true,
          createdAt: true,
          updatedAt: true,
          deal: { select: { id: true, name: true, company: { select: { name: true } } } },
          customerName: true,
          ...QUOTE_CUSTOMER_INCLUDE,
          creator: { select: { id: true, name: true } },
          _count: { select: { lineItems: true } },
          // The «Məhsullar» column and the search: which product is in which quote.
          lineItems: { select: { productName: true }, orderBy: { sortOrder: "asc" } },
          // trackingToken: NOT exposed in list responses (capability).
          // rejectedReason: NOT exposed (PII bound-AAD; surface via detail GET only).
        },
      }),
      prisma.quote.count({ where }),
    ])

    return NextResponse.json({ quotes, total, page, limit })
  } catch (err) {
    console.error("[quotes] GET error:", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("offers", "write", async (req, auth) => {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  return createQuoteAnswer(body, auth)
})
