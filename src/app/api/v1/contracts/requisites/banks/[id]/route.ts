/**
 * One of our other bank accounts (src/app/api/v1/contracts/requisites/banks): PUT corrects it, DELETE takes it out of
 * the list. Both by whoever may write «Наши реквизиты» (`settings` write).
 *
 * Taking out is `isActive = false`, never a delete: a contract made with the account keeps what it printed, and
 * «Финансы» keep the row. An account that «Финансы» load bank statements into stays — 409 `USED_BY_FINANCE`, it is
 * taken out there: a statement is loaded only into an active account.
 */
import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { normaliseOurBankAccount, ourBankAccountLabel } from "@/lib/clm/our-bank-accounts"
import { OUR_BANK_SELECT, readAccountBody, sameAsMain, takenBy } from "../shared"

type RouteContext = { params: Promise<{ id: string }> }

const notFound = () => NextResponse.json({ success: false, error: "Not found", code: "NOT_FOUND" }, { status: 404 })

export const PUT = withRlsAuth<RouteContext>("settings", "write", async (req: NextRequest, auth, { params }) => {
  if (auth.role !== "superadmin" && !(await orgHasModule(auth.orgId, "contracts"))) return moduleDisabledResponse("contracts")
  const { id } = await params
  const read = await readAccountBody(req)
  if ("error" in read) return read.error
  const account = normaliseOurBankAccount(read.account)

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${auth.orgId} FOR NO KEY UPDATE`
    const before = await tx.bankAccount.findFirst({ where: { id, organizationId: auth.orgId, isActive: true }, select: OUR_BANK_SELECT })
    if (!before) return { refused: "NOT_FOUND" as const }
    const active = await tx.bankAccount.findMany({ where: { organizationId: auth.orgId, isActive: true }, select: { id: true, accountNumber: true } })
    if ((await sameAsMain(tx, auth.orgId, account.accountNumber)) || takenBy(active, account.accountNumber, id)) return { refused: "ACCOUNT_EXISTS" as const }
    const after = await tx.bankAccount.update({
      where: { id },
      data: {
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
    await logAudit(auth.orgId, "update", "bank_account", id, ourBankAccountLabel(after), { userId: auth.userId, oldValue: before, newValue: after }, tx)
    return { before, after }
  })
  if ("refused" in result) {
    if (result.refused === "NOT_FOUND") return notFound()
    return NextResponse.json({ success: false, error: "This account is already in the list", code: "ACCOUNT_EXISTS", field: "accountNumber" }, { status: 409 })
  }
  return NextResponse.json({ success: true, data: result.after })
})

export const DELETE = withRlsAuth<RouteContext>("settings", "write", async (_req, auth, { params }) => {
  if (auth.role !== "superadmin" && !(await orgHasModule(auth.orgId, "contracts"))) return moduleDisabledResponse("contracts")
  const { id } = await params
  const before = await prisma.bankAccount.findFirst({ where: { id, organizationId: auth.orgId, isActive: true }, select: OUR_BANK_SELECT })
  if (!before) return notFound()
  if ((await prisma.bankStatement.count({ where: { organizationId: auth.orgId, bankAccountId: id } })) > 0) {
    return NextResponse.json({ success: false, error: "Finance loads bank statements into this account", code: "USED_BY_FINANCE" }, { status: 409 })
  }
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.bankAccount.update({ where: { id }, data: { isActive: false } })
    await logAudit(auth.orgId, "delete", "bank_account", id, ourBankAccountLabel(before), { userId: auth.userId, oldValue: before }, tx)
  })
  return NextResponse.json({ success: true })
})
