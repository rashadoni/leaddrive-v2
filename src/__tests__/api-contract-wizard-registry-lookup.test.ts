/**
 * POST /api/v1/contracts/wizard/registry-lookup — «VÖEN ilə doldur» under the contracts module (audit 2026-12-03,
 * «договоры без других модулей»). The wizard asked the CRM's lookup and the CRM's company card: an organization with
 * Contracts and no CRM got 403 and read it as «реестр не отвечает». Here: the registry's card, and this organization's
 * company with that VÖEN with its bank, for contracts:write; nothing written. Prisma, the session and the registry are
 * stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({ prisma: { company: { findFirst: vi.fn() } } }))
vi.mock("@/lib/api-auth", () => ({ requireAuth: vi.fn(), isAuthError: vi.fn((v: unknown) => v instanceof NextResponse) }))
vi.mock("@/lib/companies/az-taxpayer-registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/companies/az-taxpayer-registry")>()
  return { ...real, lookupTaxpayer: vi.fn() }
})

import { POST } from "@/app/api/v1/contracts/wizard/registry-lookup/route"
import { prisma } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"
import { lookupTaxpayer, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"

const db = prisma as unknown as { company: { findFirst: ReturnType<typeof vi.fn> } }
const ORG = "org-1"
const kaspi = { id: "co-kaspi", name: "Kaspi", address: "Bakı", director: null, bankName: "ABB", bankAccount: "AZ77IBAZ3801", bankCode: null, bankSwift: null, bankVoen: null, bankCorrAccount: null }
const card = { voen: "1307137771", name: "«Kaspi Logistika» MMC", legalForm: "MMC", legalAddress: "Bakı, Xətai r.", director: "Fərid Qəhrəmanov", active: true, vatPayer: true }

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost:3000/api/v1/contracts/wizard/registry-lookup", { method: "POST", body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: "user-1", role: "manager", email: "m@x.az", name: "M" } as never)
  db.company.findFirst.mockResolvedValue(kaspi)
  vi.mocked(lookupTaxpayer).mockResolvedValue(card as never)
})

describe("the wizard's VÖEN lookup under the contracts module", () => {
  it("asks for contracts:write, not for the CRM's companies", async () => {
    await post({ voen: "1307137771" })
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1)).toEqual(["contracts", "write"])
  })

  it("answers the registry's card and this organization's company with that VÖEN, with its bank", async () => {
    const res = await post({ voen: "1307137771" })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.card.name).toBe("«Kaspi Logistika» MMC")
    expect(json.data.duplicate).toEqual(kaspi)
    // only this organization's companies, the oldest card first
    expect(db.company.findFirst.mock.calls[0][0]).toMatchObject({ where: { organizationId: ORG, voen: "1307137771" }, orderBy: { createdAt: "asc" } })
  })

  it("a VÖEN that is not ten digits is refused before anyone is asked", async () => {
    const res = await post({ voen: "12345" })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe("INVALID_VOEN")
    expect(lookupTaxpayer).not.toHaveBeenCalled()
  })

  it("not in the registry and the registry down are told apart, and the known company still comes back", async () => {
    vi.mocked(lookupTaxpayer).mockResolvedValueOnce(null)
    let res = await post({ voen: "1307137771" })
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: "NOT_FOUND", duplicate: kaspi })

    vi.mocked(lookupTaxpayer).mockRejectedValueOnce(new RegistryUnavailableError("timeout"))
    res = await post({ voen: "1307137771" })
    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({ code: "REGISTRY_UNAVAILABLE", duplicate: kaspi })
  })
})
