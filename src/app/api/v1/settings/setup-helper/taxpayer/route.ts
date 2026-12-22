/**
 * POST /api/v1/settings/setup-helper/taxpayer { voen } — the helper's first step: the company's own name, address and
 * director from the tax register, and whether the register counts it a payer of ƏDV. Nothing is written: the step
 * shows the card, and «Верно, подтвердить» saves it through «Настройки → Счета» (PUT /api/v1/settings/invoice).
 *
 * The same register the contracts wizard asks (src/lib/companies/az-taxpayer-registry.ts), under the right to change
 * settings — an organization with «Finance» and no «Contracts» cannot use the wizard's own lookup.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { lookupTaxpayer, normaliseVoen, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"

const bodySchema = z.object({ voen: z.string().max(40) }).strict()
const LOOKUP_RATE = { maxRequests: 10, windowMs: 60_000 }

export const POST = withRlsAuth("settings", "write", async (req, { orgId, userId }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  const voen = parsed.success ? normaliseVoen(parsed.data.voen) : null
  if (!voen) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })
  if (!checkRateLimit(`setup-helper-taxpayer:${orgId}:${userId ?? "anon"}`, LOOKUP_RATE)) {
    return NextResponse.json({ error: "Too many lookups", code: "RATE_LIMITED" }, { status: 429 })
  }
  try {
    const card = await lookupTaxpayer(voen)
    if (!card) return NextResponse.json({ error: "Not in the register", code: "NOT_FOUND" }, { status: 404 })
    return NextResponse.json({ data: { voen: card.voen, name: card.name, address: card.legalAddress, director: card.director, active: card.active, vatPayer: card.vatPayer } })
  } catch (error) {
    if (!(error instanceof RegistryUnavailableError)) throw error
    console.warn("[settings/setup-helper/taxpayer] unavailable", error.message)
    return NextResponse.json({ error: "Register unavailable", code: "REGISTRY_UNAVAILABLE" }, { status: 502 })
  }
})
