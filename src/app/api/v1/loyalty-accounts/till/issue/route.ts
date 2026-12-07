/**
 * POST /api/v1/loyalty-accounts/till/issue
 *   body: { contactId, rewardId | redemptionId, code? , withoutCode? }
 *
 * Hand a reward over at the till (owner 2026-12-06, mockup «Касса» and «Защита
 * карты» — «Давай»). With the company's «Код клиента при выдаче награды» on
 * (it is, unless turned off) the hand-over needs the code the customer was
 * sent; without a code only an administrator hands it over, and the record
 * says so. The check of the code, the count of wrong tries, the spending of
 * the points and the redemption are one transaction on locked rows: two taps
 * hand over one reward, and a wrong code costs a try even when the request is
 * repeated in parallel. The till's staff hand over — whoever writes loyalty, and
 * the Sales role (owner 2026-12-07, «Касса делает всё»).
 */
import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import {
  checkRewardCode,
  isLoyaltyAdmin,
  readRewardCode,
  readTillTarget,
  rewardCodeHash,
  rewardCodeSecret,
  tillTargetKey,
  type Confirmation,
} from "@/lib/loyalty/till-guard"
import { claimReward, handOverWaiting, lockCodeRow, tillPolicy, type ClaimOutcome } from "@/lib/loyalty/till"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"

type Refusal =
  | { refused: "none" | "expired" | "locked" }
  | { refused: "wrong"; attemptsLeft: number }

export const POST = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  const orgId = auth.orgId
  if (!mayOperateTill(auth.role)) {
    return NextResponse.json({ error: "Only the till's staff do this", code: "NOT_TILL_STAFF" }, { status: 403 })
  }
  const body = (await req.json().catch(() => null)) as
    | { contactId?: unknown; rewardId?: unknown; redemptionId?: unknown; code?: unknown; withoutCode?: unknown }
    | null
  const contactId = typeof body?.contactId === "string" ? body.contactId.trim() : ""
  const target = readTillTarget(body)
  if (!contactId || !target || target.kind === "points") {
    return NextResponse.json({ error: "`contactId` and one of `rewardId` / `redemptionId` are required" }, { status: 400 })
  }

  const policy = await tillPolicy(orgId)
  let confirmation: Confirmation
  let typed: string | null = null
  if (!policy.guard.rewardCode) {
    confirmation = "off"
  } else if (body?.withoutCode === true) {
    if (!isLoyaltyAdmin(auth.role)) {
      return NextResponse.json(
        { error: "Only an administrator hands a reward over without the customer's code", code: "ADMIN_ONLY" },
        { status: 403 },
      )
    }
    confirmation = "admin"
  } else {
    typed = readRewardCode(body?.code)
    if (!typed) return NextResponse.json({ error: "The customer's six-digit code is required", code: "CODE_REQUIRED" }, { status: 400 })
    confirmation = "code"
  }

  const account: { id: string } | null = await prisma.loyaltyAccount.findFirst({
    where: { organizationId: orgId, contactId },
    select: { id: true },
  })
  if (!account) return NextResponse.json({ error: "This customer has no points yet", code: "NO_ACCOUNT" }, { status: 409 })

  const secret = rewardCodeSecret()
  if (confirmation === "code" && !secret) {
    return NextResponse.json({ error: "Codes are not available", code: "CODE_UNAVAILABLE" }, { status: 503 })
  }

  const now = new Date()
  const key = tillTargetKey(target)
  let outcome: ClaimOutcome | Refusal
  try {
    outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<ClaimOutcome | Refusal> => {
      const row = await lockCodeRow(tx, orgId, account.id)
      if (confirmation === "code") {
        const check = checkRewardCode(row, key, rewardCodeHash(secret!, row.id, key, typed!), now)
        if (!check.ok) {
          if (check.reason === "wrong") {
            await tx.loyaltyTillCode.updateMany({ where: { id: row.id, organizationId: orgId }, data: { codeAttempts: { increment: 1 } } })
            return { refused: "wrong", attemptsLeft: check.attemptsLeft }
          }
          return { refused: check.reason }
        }
      }
      const handed =
        target.kind === "reward"
          ? await claimReward(tx, target.rewardId, { orgId, contactId, origin: "till", issuedBy: auth.userId, confirmation, now })
          : await handOverWaiting(tx, target.redemptionId, { orgId, contactId, issuedBy: auth.userId, confirmation, now })
      // Handed over or not, a checked code is spent: it confirmed this one attempt.
      if (handed.ok || confirmation === "code") {
        await tx.loyaltyTillCode.updateMany({
          where: { id: row.id, organizationId: orgId },
          data: { codeHash: null, codeExpiresAt: null, target: null },
        })
      }
      return handed
    })
  } catch (error) {
    console.error("[loyalty till issue] failed:", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Failed to hand the reward over" }, { status: 500 })
  }

  if ("refused" in outcome) {
    const code = { none: "CODE_NONE", expired: "CODE_EXPIRED", locked: "CODE_LOCKED", wrong: "CODE_WRONG" }[outcome.refused]
    return NextResponse.json(
      { error: "The code does not match", code, ...(outcome.refused === "wrong" ? { attemptsLeft: outcome.attemptsLeft } : {}) },
      { status: 422 },
    )
  }
  if (!outcome.ok) {
    return NextResponse.json(
      {
        error: "This reward cannot be handed over",
        code: outcome.reason.toUpperCase(),
        ...(outcome.reason === "insufficient" ? { available: outcome.available, needed: outcome.needed } : {}),
      },
      { status: 409 },
    )
  }

  return NextResponse.json({
    success: true,
    redemptionId: outcome.redemptionId,
    reward: { name: outcome.rewardName, pointsSpent: outcome.pointsSpent },
    points: outcome.points,
    confirmation,
  })
})
