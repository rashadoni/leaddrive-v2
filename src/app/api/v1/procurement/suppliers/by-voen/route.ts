/**
 * POST { voen, again? } — a new supplier by its VÖEN (owner 2026-12-29: «почему тут мы не сделали, чтоб добавлялся
 * подрядчик через VÖEN»). Answers what the window has to say next: this organization already has the company, or here is
 * its card from the tax registry. Nothing is written: «Yadda saxla» saves the supplier as before.
 *
 * A supplier with this VÖEN is told at once and the registry is not asked: there is nothing to fill. `again` — the
 * person wants a second card anyway (a branch) — asks it.
 *
 * The CRM's own lookup (`/api/v1/companies/registry-lookup`) belongs to the CRM module; an organization with
 * «Təchizat» alone would get 403 there. Auth: procurement:write — the same as adding the supplier.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { cityOfAddress, lookupTaxpayer, normaliseVoen, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission } from "@/lib/permissions"
import { prisma } from "@/lib/prisma"
import { SUPPLIER_CATEGORY } from "@/lib/procurement/suppliers"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"

const bodySchema = z.object({ voen: z.string().max(40), again: z.boolean().optional() }).strict()
const LOOKUP_RATE = { maxRequests: 20, windowMs: 60_000 }
const KNOWN_SELECT = { id: true, name: true, status: true } as const

export const POST = withRlsAuth("procurement", "write", async (req, auth) => {
  const { orgId, userId, role } = auth
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  const voen = parsed.success ? normaliseVoen(parsed.data.voen) : null
  if (!parsed.success || !voen) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })

  if (!parsed.data.again) {
    // The one in use first: an old card switched off must not hide it.
    const supplier: { id: string; name: string; status: string } | null = await prisma.company.findFirst({
      where: { organizationId: orgId, voen, category: SUPPLIER_CATEGORY },
      select: KNOWN_SELECT,
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    })
    if (supplier) {
      return NextResponse.json({ success: true, data: { supplier: { id: supplier.id, name: supplier.name, active: supplier.status === "active" }, company: null, card: null, problem: null } })
    }
  }

  if (!checkRateLimit(`supplier-by-voen:${orgId}:${userId ?? "anon"}`, LOOKUP_RATE)) {
    return NextResponse.json({ error: "Too many lookups", code: "RATE_LIMITED" }, { status: 429 })
  }

  // The same company among the clients is no obstacle, only worth knowing — to those who may read the client list.
  const readsCompanies = checkPermission(role, "companies", "read") && (await readerHasModule(auth, "crm"))
  const company: { id: string; name: string } | null = readsCompanies
    ? await prisma.company.findFirst({
        where: { organizationId: orgId, voen, NOT: { category: SUPPLIER_CATEGORY } },
        select: { id: true, name: true },
        orderBy: { createdAt: "asc" },
      })
    : null

  try {
    const found = await lookupTaxpayer(voen)
    const card = found && {
      name: found.name,
      director: found.director,
      address: found.legalAddress,
      city: cityOfAddress(found.legalAddress),
      active: found.active,
      vatPayer: found.vatPayer,
    }
    return NextResponse.json({ success: true, data: { supplier: null, company, card, problem: card ? null : "NOT_FOUND" } })
  } catch (error) {
    if (!(error instanceof RegistryUnavailableError)) throw error
    console.warn("[procurement/suppliers/by-voen] unavailable", error.message)
    return NextResponse.json({ success: true, data: { supplier: null, company, card: null, problem: "UNAVAILABLE" } })
  }
})
