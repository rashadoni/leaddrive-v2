import { withRlsAuth } from "@/lib/with-rls"
import { bankAccountSchema } from "@/lib/erp/bank-accounts"
import { accountsOnCards, createBankAccount, readBankAccounts } from "@/lib/erp/bank-accounts-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Банковские счета» of our organizations (ERP card 031, rules A-60, A-61): the list, and the accounts of the organizations' cards that are not in it. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const [accounts, onCards, legalEntities] = await Promise.all([
    readBankAccounts(auth.orgId, legalEntityFilter(req.nextUrl.searchParams).legalEntityId), accountsOnCards(auth.orgId), listLegalEntities(auth.orgId),
  ])
  return ok({ accounts, onCards, legalEntities: legalEntities.map(({ id, name }) => ({ id, name })), mayWrite: rightsOf(auth).money })
}))

export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = bankAccountSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ account: await createBankAccount(orgId, userId, parsed.data) }, 201)
}))
