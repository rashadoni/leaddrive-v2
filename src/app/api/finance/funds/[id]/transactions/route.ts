import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { z, ZodError } from "zod"
import { prisma } from "@/lib/prisma"
import { PAGE_SIZE, getCurrencySymbol } from "@/lib/constants"
import { decimalToNumber, normalizeFundTransactionRow } from "@/lib/prisma-decimal"
import { withRlsAuth } from "@/lib/with-rls"
import {
  AggregateVersionConflictError,
  IdempotencyConflictError,
  findCommandReceipt,
  hashCanonicalJson,
  isUniqueConstraintError,
  storeCommandReceipt,
} from "@/lib/event-platform"
import {
  FundArchivedError,
  FundChangedConcurrentlyError,
  FundNotFoundError,
  InsufficientFundBalanceError,
  exactPositiveMoney,
  recordFundMovementInTx,
} from "@/lib/finance/fund-movement"

const COMMAND_TYPE = "finance.RecordFundTransaction.v1"
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._~-]{7,199}$/

const createTransactionSchema = z.object({
  type: z.enum(["deposit", "withdrawal", "transfer_in", "transfer_out", "auto_allocation"]),
  amount: z.union([z.string().min(1).max(64), z.number().positive().max(999999999)]),
  description: z.string().max(500).optional().nullable(),
}).strict()

type RouteContext = { params: Promise<{ id: string }> }

function receiptResponse(receipt: { responseBody: unknown; responseStatus: number }) {
  return NextResponse.json(receipt.responseBody, { status: receipt.responseStatus })
}

export const GET = withRlsAuth<RouteContext>(
  "finance",
  "read",
  async (_req, auth, { params }) => {
    const { id: fundId } = await params
    const transactions = await prisma.fundTransaction.findMany({
      where: { fundId, organizationId: auth.orgId },
      orderBy: { createdAt: "desc" },
      take: PAGE_SIZE.DEFAULT,
    })
    return NextResponse.json({ data: transactions.map(normalizeFundTransactionRow) })
  },
)

export const POST = withRlsAuth<RouteContext>(
  "finance",
  "write",
  async (req, auth, { params }) => {
    const { id: fundId } = await params
    const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? ""
    if (!IDEMPOTENCY_KEY.test(idempotencyKey)) {
      return NextResponse.json(
        { error: "Idempotency-Key header is required (8-200 URL-safe characters)" },
        { status: 400 },
      )
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    let data: z.infer<typeof createTransactionSchema>
    try {
      data = createTransactionSchema.parse(body)
    } catch (error) {
      if (error instanceof ZodError) {
        return NextResponse.json({
          error: `Invalid data: ${error.issues.map((issue) => issue.message).join(", ")}`,
          details: error.flatten().fieldErrors,
        }, { status: 400 })
      }
      return NextResponse.json({ error: "Invalid request" }, { status: 400 })
    }

    let amount: string
    try {
      amount = exactPositiveMoney(data.amount)
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Invalid amount" },
        { status: 400 },
      )
    }

    const normalizedCommand = {
      fundId,
      type: data.type,
      amount,
      description: data.description?.trim() || null,
    }
    const requestHash = hashCanonicalJson(normalizedCommand)
    const receiptIdentity = {
      organizationId: auth.orgId,
      commandType: COMMAND_TYPE,
      idempotencyKey,
      requestHash,
    }
    const commandId = randomUUID()
    const correlationId = randomUUID()

    try {
      const response = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const existingReceipt = await findCommandReceipt(tx, receiptIdentity)
        if (existingReceipt) return existingReceipt

        const moved = await recordFundMovementInTx(tx, {
          orgId: auth.orgId,
          fundId,
          type: data.type,
          amount,
          description: normalizedCommand.description,
          relatedType: "manual",
          createdBy: auth.userId,
          commandId,
          correlationId,
        })
        const transaction = moved.transaction
        const updatedFund = { currentBalance: moved.balance }
        const appended = { eventId: moved.eventId, aggregateVersion: moved.aggregateVersion }

        const balance = decimalToNumber(updatedFund.currentBalance)
        const balanceExact = new Prisma.Decimal(updatedFund.currentBalance).toFixed(4)
        const aggregateVersion = Number(appended.aggregateVersion)
        const normalizedTransaction = normalizeFundTransactionRow(transaction)
        const responseData = {
          ...normalizedTransaction,
          createdAt: transaction.createdAt instanceof Date
            ? transaction.createdAt.toISOString()
            : transaction.createdAt,
          balance,
          balanceExact,
          eventId: appended.eventId,
          aggregateVersion,
        }
        const responseBody = {
          data: responseData,
          // Preserve the existing direct-API response shape while the finance
          // hook unwraps `data`; both paths receive the same exact metadata.
          balance,
          balanceExact,
          eventId: appended.eventId,
          aggregateVersion,
        }
        return storeCommandReceipt(tx, {
          ...receiptIdentity,
          responseStatus: 201,
          responseBody,
          eventIds: [appended.eventId],
        })
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })

      return receiptResponse(response)
    } catch (error) {
      // A concurrent request may finish the same key while this transaction is
      // running. Its unique receipt INSERT wins; all local mutations roll back,
      // then the committed response is replayed exactly.
      if (isUniqueConstraintError(error)) {
        try {
          const receipt = await findCommandReceipt(prisma, receiptIdentity)
          if (receipt) return receiptResponse(receipt)
        } catch (receiptError) {
          if (receiptError instanceof IdempotencyConflictError) {
            return NextResponse.json(
              { error: receiptError.message, code: receiptError.code },
              { status: 409 },
            )
          }
          console.error("[finance-fund-event] receipt reconciliation failed", receiptError)
          return NextResponse.json({ error: "Fund transaction outcome requires reconciliation" }, { status: 500 })
        }
      }
      if (error instanceof IdempotencyConflictError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
      }
      if (error instanceof AggregateVersionConflictError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
      }
      if (error instanceof FundNotFoundError) {
        return NextResponse.json({ error: "Fund not found" }, { status: 404 })
      }
      if (error instanceof FundArchivedError) {
        return NextResponse.json({ error: "Archived fund cannot accept transactions" }, { status: 409 })
      }
      if (error instanceof FundChangedConcurrentlyError) {
        return NextResponse.json(
          { error: "Fund changed concurrently; retry with the same Idempotency-Key" },
          { status: 409, headers: { "Retry-After": "1" } },
        )
      }
      if (error instanceof InsufficientFundBalanceError) {
        return NextResponse.json({
          error: `Insufficient fund balance. Balance: ${decimalToNumber(error.balance).toLocaleString(undefined)} ${getCurrencySymbol(error.currency)}, requested: ${decimalToNumber(error.requested).toLocaleString(undefined)} ${getCurrencySymbol(error.currency)}`,
          code: "INSUFFICIENT_BALANCE",
          details: { left: decimalToNumber(error.balance), currency: error.currency },
        }, { status: 400 })
      }
      if (error && typeof error === "object" && "code" in error
          && (error as { code?: unknown }).code === "P2034") {
        return NextResponse.json(
          { error: "Concurrent fund update; retry with the same Idempotency-Key" },
          { status: 409, headers: { "Retry-After": "1" } },
        )
      }
      console.error("[finance-fund-event] transaction failed", error)
      return NextResponse.json({ error: "Fund transaction could not be committed" }, { status: 500 })
    }
  },
)
