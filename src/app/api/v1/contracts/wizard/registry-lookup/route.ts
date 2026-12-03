/**
 * POST { voen } — the wizard's «VÖEN ilə doldur» (audit 2026-12-03, «договоры без других модулей»).
 *
 * The wizard asked `/api/v1/companies/registry-lookup` and then `/api/v1/companies/<id>`: both belong to the CRM
 * module, so an organization with Contracts and no CRM got 403 and read it as «реестр не отвечает». This is the same
 * lookup under the contracts module: the tax registry's card, and the company this organization already has with that
 * VÖEN — with its address, director and bank, which the wizard fills the counterparty from. Nothing is written here:
 * the company card is created or updated by the wizard's own POST, when the contract is made.
 *
 * Auth: contracts:write — the same as making the contract.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { lookupTaxpayer, normaliseVoen, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"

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

export const POST = withRlsAuth("contracts", "write", async (req, { orgId }) => {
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
    const card = await lookupTaxpayer(voen)
    if (!card) return NextResponse.json({ error: "Not in the registry", code: "NOT_FOUND", duplicate }, { status: 404 })
    return NextResponse.json({ success: true, data: { card, duplicate } })
  } catch (error) {
    if (!(error instanceof RegistryUnavailableError)) throw error
    console.warn("[contracts/wizard/registry-lookup] unavailable", error.message)
    return NextResponse.json({ error: "Registry unavailable", code: "REGISTRY_UNAVAILABLE", duplicate }, { status: 502 })
  }
})
