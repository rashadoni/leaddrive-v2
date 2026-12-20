/**
 * Our other bank accounts, from the contracts module (owner 2026-12-20, «сделай» on «несколько банковских счетов в
 * договорах»). The main account stays «Наши реквизиты»'s own (`settings.invoice`); these are the organization's
 * `BankAccount` rows — the same list «Финансы» keeps — which the wizard offers in «Наш банк».
 *
 * GET — the active accounts, to anyone who reads contracts. POST — a new one, by whoever may write «Наши реквизиты»
 * (`settings` write, an administrator): the same right as the main account. Rules — src/lib/clm/our-bank-accounts.ts.
 */
import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { readAccountBody, OUR_BANK_SELECT, sameAsMain, takenBy } from "./shared"
import { normaliseOurBankAccount, OUR_BANK_ACCOUNTS_MAX, ourBankAccountLabel } from "@/lib/clm/our-bank-accounts"

export const GET = withRlsAuth("contracts", "read", async (_req, auth) => {
  if (auth.role !== "superadmin" && !(await orgHasModule(auth.orgId, "contracts"))) return moduleDisabledResponse("contracts")
  const [accounts, currency] = await Promise.all([
    prisma.bankAccount.findMany({
      where: { organizationId: auth.orgId, isActive: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      select: OUR_BANK_SELECT,
    }),
    resolveOrgDefaultCurrency(auth.orgId),
  ])
  return NextResponse.json({ success: true, data: { accounts, currency, max: OUR_BANK_ACCOUNTS_MAX } })
})

export const POST = withRlsAuth("settings", "write", async (req: NextRequest, auth) => {
  if (auth.role !== "superadmin" && !(await orgHasModule(auth.orgId, "contracts"))) return moduleDisabledResponse("contracts")
  const read = await readAccountBody(req)
  if ("error" in read) return read.error
  const account = normaliseOurBankAccount(read.account)

  const created = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // Under the organization's row: two people adding the same account at once get one.
    await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${auth.orgId} FOR NO KEY UPDATE`
    const active = await tx.bankAccount.findMany({ where: { organizationId: auth.orgId, isActive: true }, select: { id: true, accountNumber: true } })
    if (active.length >= OUR_BANK_ACCOUNTS_MAX) return { refused: "TOO_MANY" as const }
    if ((await sameAsMain(tx, auth.orgId, account.accountNumber)) || takenBy(active, account.accountNumber)) return { refused: "ACCOUNT_EXISTS" as const }
    const row = await tx.bankAccount.create({
      data: {
        organizationId: auth.orgId,
        accountName: ourBankAccountLabel(account),
        bankName: account.bankName,
        bankCode: account.bankCode || null,
        swiftCode: account.swiftCode || null,
        accountNumber: account.accountNumber,
        corrAccount: account.corrAccount || null,
        bankVoen: account.bankVoen || null,
        currency: account.currency,
      },
      select: OUR_BANK_SELECT,
    })
    // the journal row in the same transaction: who added it is never lost
    await logAudit(auth.orgId, "create", "bank_account", row.id, ourBankAccountLabel(row), { userId: auth.userId, newValue: row }, tx)
    return { row }
  })
  if ("refused" in created) {
    return created.refused === "TOO_MANY"
      ? NextResponse.json({ success: false, error: `At most ${OUR_BANK_ACCOUNTS_MAX} accounts`, code: "TOO_MANY" }, { status: 409 })
      : NextResponse.json({ success: false, error: "This account is already in the list", code: "ACCOUNT_EXISTS", field: "accountNumber" }, { status: 409 })
  }
  return NextResponse.json({ success: true, data: created.row }, { status: 201 })
})
