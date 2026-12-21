/**
 * POST { voen } — «Заполнить и проверить» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»).
 *
 * The wizard's lookup and the counterparty check in one press: the tax registry's card (name, address, director —
 * the wizard fills the counterparty from it), the risk list, the changes of the last twelve months and the overdue
 * tax debt (src/lib/companies/az-taxpayer-check.ts), and the company this organization already has with that VÖEN,
 * as `registry-lookup` gives it. The check is kept for the organization (one row per VÖEN, its date is shown on the
 * counterparty card and in the list); the contract and the company card are written by the wizard's own POST.
 *
 * The counterparty card's «Проверить снова» asks the same route.
 *
 * Auth: contracts:write — the same as making the contract.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { normaliseVoen, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"
import { checkTaxpayer } from "@/lib/companies/az-taxpayer-check"
import { saveTaxCheck } from "@/lib/clm/counterparty-check-store"

const bodySchema = z.object({ voen: z.string().max(40) }).strict()

const CARD_SELECT = {
  id: true,
  name: true,
  address: true,
  director: true,
  bankName: true,
  bankCode: true,
  bankSwift: true,
  bankAccount: true,
  bankVoen: true,
  bankCorrAccount: true,
} as const

export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  const voen = parsed.success ? normaliseVoen(parsed.data.voen) : null
  if (!parsed.success || !voen) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })

  // VÖEN is not unique in the table (a branch, an old duplicate): the oldest card is the one, as in the CRM's own lookup.
  const duplicate = await prisma.company.findFirst({
    where: { organizationId: orgId, voen },
    select: CARD_SELECT,
    orderBy: { createdAt: "asc" },
  })
  try {
    const facts = await checkTaxpayer(voen)
    if (!facts) return NextResponse.json({ error: "Not in the registry", code: "NOT_FOUND", duplicate }, { status: 404 })
    const check = await saveTaxCheck(orgId, userId ?? null, facts)
    return NextResponse.json({ success: true, data: { card: facts.card, check, duplicate } })
  } catch (error) {
    if (!(error instanceof RegistryUnavailableError)) throw error
    console.warn("[contracts/wizard/registry-check] unavailable", error.message)
    return NextResponse.json({ error: "Registry unavailable", code: "REGISTRY_UNAVAILABLE", duplicate }, { status: 502 })
  }
})
