/** What the two routes of our other bank accounts share: the body, the columns answered, the «already there» checks. */
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { ourBankAccountProblem, sameAccount, type OurBankAccountInput } from "@/lib/clm/our-bank-accounts"

export const OUR_BANK_SELECT = {
  id: true,
  bankName: true,
  bankCode: true,
  swiftCode: true,
  accountNumber: true,
  corrAccount: true,
  bankVoen: true,
  currency: true,
  isDefault: true,
} as const

const text = (max: number) => z.string().max(max).optional().default("")
const bodySchema = z
  .object({
    bankName: text(300),
    bankCode: text(60),
    swiftCode: text(40),
    accountNumber: text(80),
    corrAccount: text(80),
    bankVoen: text(40),
    currency: text(10),
  })
  .strict()

/** The account sent, checked: the field and what is wrong with it, or the account. */
export async function readAccountBody(req: NextRequest): Promise<{ account: OurBankAccountInput } | { error: NextResponse }> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return { error: NextResponse.json({ success: false, error: "Invalid JSON", code: "BAD_REQUEST" }, { status: 400 }) }
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return { error: NextResponse.json({ success: false, error: "Invalid account", code: "BAD_REQUEST" }, { status: 400 }) }
  const problem = ourBankAccountProblem(parsed.data)
  if (problem) {
    return { error: NextResponse.json({ success: false, error: `${problem.field}: ${problem.problem}`, code: "ACCOUNT_INVALID", ...problem }, { status: 400 }) }
  }
  return { account: parsed.data }
}

/** The account is «Наши реквизиты»'s main one. */
export async function sameAsMain(tx: Prisma.TransactionClient, orgId: string, accountNumber: string): Promise<boolean> {
  const org = await tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const invoice = ((org?.settings ?? {}) as Record<string, unknown>).invoice as Record<string, unknown> | undefined
  return sameAccount(typeof invoice?.bankAccount === "string" ? invoice.bankAccount : null, accountNumber)
}

/** Another active row already holds the account. */
export function takenBy(rows: ReadonlyArray<{ id: string; accountNumber: string | null }>, accountNumber: string, except?: string): boolean {
  return rows.some((row) => row.id !== except && sameAccount(row.accountNumber, accountNumber))
}
