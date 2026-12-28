import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { z, ZodError } from "zod"
import { prisma } from "@/lib/prisma"
import { normalizeFundRow } from "@/lib/prisma-decimal"
import { kafkaFundBalances, readFundBalanceSource, withBalanceOrigin } from "@/lib/finance/fund-balance-source"
import { FundChangedConcurrentlyError, FundNotFoundError } from "@/lib/finance/fund-movement"
import { archiveFundInTx, FundCurrencyImmutableError, updateFundInTx } from "@/lib/finance/fund-write"
import { withRlsAuth } from "@/lib/with-rls"

const updateFundSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).optional().nullable(),
  targetAmount: z.union([z.string().min(1).max(64), z.number(), z.null()]).optional(),
  // Currency belongs to the event stream identity. Accept the existing value
  // for old clients, but never permit an in-place currency conversion.
  currency: z.string().regex(/^[A-Z]{3}$/, "currency must be a 3-letter ISO code").optional(),
  color: z.string().max(20).optional().nullable(),
}).strict()

type RouteContext = { params: Promise<{ id: string }> }

function exactNullableMoney(value: string | number | null): Prisma.Decimal | null {
  if (value === null) return null
  let amount: Prisma.Decimal
  try {
    amount = new Prisma.Decimal(String(value))
  } catch {
    throw new TypeError("targetAmount must be a decimal number")
  }
  if (!amount.isFinite() || amount.lt(0) || amount.gt("999999999")) {
    throw new RangeError("targetAmount must be between zero and 999999999")
  }
  if (amount.decimalPlaces() > 4) throw new RangeError("targetAmount supports at most 4 decimal places")
  return amount
}

function concurrencyResponse() {
  return NextResponse.json(
    { error: "Concurrent fund update; retry the request" },
    { status: 409, headers: { "Retry-After": "1" } },
  )
}

export const GET = withRlsAuth<RouteContext>(
  "finance",
  "read",
  async (_req, auth, { params }) => {
    const { id } = await params
    const fund = await prisma.fund.findFirst({
      where: { id, organizationId: auth.orgId },
      include: { rules: true },
    })
    if (!fund) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const { source } = await readFundBalanceSource(auth.orgId)
    const kafka = source === "kafka" ? await kafkaFundBalances(auth.orgId) : new Map()
    return NextResponse.json({ data: withBalanceOrigin(normalizeFundRow(fund), source, kafka) })
  },
)

export const PUT = withRlsAuth<RouteContext>(
  "finance",
  "write",
  async (req, auth, { params }) => {
    const { id } = await params
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    let data: z.infer<typeof updateFundSchema>
    try {
      data = updateFundSchema.parse(body)
    } catch (error) {
      if (error instanceof ZodError) {
        return NextResponse.json({ error: "Validation failed", details: error.flatten().fieldErrors }, { status: 400 })
      }
      return NextResponse.json({ error: "Invalid request" }, { status: 400 })
    }

    let exactTarget: Prisma.Decimal | null | undefined
    try {
      exactTarget = data.targetAmount === undefined ? undefined : exactNullableMoney(data.targetAmount)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Invalid targetAmount" },
        { status: 400 },
      )
    }

    try {
      const fund = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        return updateFundInTx(tx, auth.orgId, id, { ...data, targetAmount: exactTarget })
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })

      return NextResponse.json({ data: normalizeFundRow(fund) })
    } catch (error) {
      if (error instanceof FundNotFoundError) return NextResponse.json({ error: "Not found" }, { status: 404 })
      if (error instanceof FundCurrencyImmutableError) {
        return NextResponse.json({ error: "Fund currency is immutable after creation" }, { status: 409 })
      }
      if (error && typeof error === "object" && "code" in error
          && (error as { code?: unknown }).code === "P2034") return concurrencyResponse()
      console.error("[finance-fund-event] metadata update failed", error)
      return NextResponse.json({ error: "Fund update could not be committed" }, { status: 500 })
    }
  },
)

export const DELETE = withRlsAuth<RouteContext>(
  "finance",
  "delete",
  async (_req, auth, { params }) => {
    const { id } = await params
    try {
      const archived = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        return archiveFundInTx(tx, auth.orgId, id)
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })

      return NextResponse.json({ data: { success: true, archived: true, changed: archived } })
    } catch (error) {
      if (error instanceof FundNotFoundError) return NextResponse.json({ error: "Not found" }, { status: 404 })
      if (error instanceof FundChangedConcurrentlyError) return concurrencyResponse()
      if (error && typeof error === "object" && "code" in error
          && (error as { code?: unknown }).code === "P2034") return concurrencyResponse()
      console.error("[finance-fund-event] archive failed", error)
      return NextResponse.json({ error: "Fund archive could not be committed" }, { status: 500 })
    }
  },
)
