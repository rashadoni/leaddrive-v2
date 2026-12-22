/**
 * «Помощник настройки» — its two routes (owner 2026-12-21). The read says which steps the organization's modules call
 * for and which are done, from where the settings keep each thing; the lookup asks the tax register about the
 * company's own VÖEN. Neither writes. Prisma, the session and the register are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const db = vi.hoisted(() => ({
  organization: { findUnique: vi.fn(), update: vi.fn() },
  bankAccount: { count: vi.fn() },
  channelConfig: { count: vi.fn() },
}))
vi.mock("@/lib/prisma", () => ({ prisma: db, logAudit: vi.fn() }))
vi.mock("@/lib/api-auth", () => ({ requireAuth: vi.fn(), isAuthError: vi.fn((v: unknown) => v instanceof NextResponse) }))
const mail = vi.hoisted(() => ({ state: null as { status: string; domain: string; fromEmail: string } | null }))
vi.mock("@/lib/company-mail/sender", () => ({ companyMailState: vi.fn(async () => mail.state) }))
vi.mock("@/lib/companies/az-taxpayer-registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/companies/az-taxpayer-registry")>()
  return { ...real, lookupTaxpayer: vi.fn() }
})

import { GET } from "@/app/api/v1/settings/setup-helper/route"
import { POST } from "@/app/api/v1/settings/setup-helper/taxpayer/route"
import { requireAuth } from "@/lib/api-auth"
import { lookupTaxpayer, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"

const ORG = "org-1"
let user = 0
const organization = (modules: Record<string, boolean>, invoice: Record<string, unknown> = {}) => ({ plan: "starter", addons: [], features: [], modules, settings: { invoice } })
const read = async () => (await (await GET(new NextRequest("http://localhost:3000/api/v1/settings/setup-helper"), undefined as never)).json()).data
const lookup = (body: unknown) => POST(new NextRequest("http://localhost:3000/api/v1/settings/setup-helper/taxpayer", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}), undefined as never)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: `user-${++user}`, role: "admin", email: "a@x.az", name: "A" } as never)
  db.bankAccount.count.mockResolvedValue(0)
  db.channelConfig.count.mockResolvedValue(0)
  mail.state = null
})

describe("what the helper shows", () => {
  it("is asked under the right to change settings", async () => {
    db.organization.findUnique.mockResolvedValue(organization({ crm: true }))
    await read()
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1, 3)).toEqual(["settings", "write"])
  })

  it("is nothing for a company with the CRM alone", async () => {
    db.organization.findUnique.mockResolvedValue(organization({ crm: true, sales: true }))
    expect(await read()).toEqual({ available: false })
    expect(db.bankAccount.count).not.toHaveBeenCalled()
  })

  it("a new company with «Finance» and channels has four steps, none done", async () => {
    db.organization.findUnique.mockResolvedValue(organization({ crm: true, finance: true, omnichannel: true }))
    const data = await read()
    expect(data.available).toBe(true)
    expect(data.home).toBe("finance")
    expect(data.steps).toEqual([{ id: "company", done: false }, { id: "tax", done: false }, { id: "bank", done: false }, { id: "channels", done: false }])
    expect(data.facts.tax).toEqual({ regime: null, rate: null })
  })

  it("a step set up on its own settings page is done here, without the helper ever opened", async () => {
    db.organization.findUnique.mockResolvedValue(organization({ finance: true, omnichannel: true }, {
      companyName: " «Nümunə Ticarət» MMC ", companyVoen: "1234567890", companyAddress: "Bakı ş., Nizami küç. 10", directorName: "Əli Məmmədov",
      defaultTaxRate: 0.18, bankName: "Nümunə Bank", bankAccount: "AZ21NABZ00000000137010001944",
    }))
    db.channelConfig.count.mockResolvedValue(2)
    const data = await read()
    expect(data.steps.map((step: { done: boolean }) => step.done)).toEqual([true, true, true, true])
    expect(data.facts.company).toEqual({ name: "«Nümunə Ticarət» MMC", voen: "1234567890", address: "Bakı ş., Nizami küç. 10", director: "Əli Məmmədov" })
    expect(data.facts.tax).toEqual({ regime: null, rate: 0.18 })
    expect(data.facts.channels).toEqual({ whatsapp: 2, mail: "none", mailDomain: null })
    // only WhatsApp numbers that work are counted, in this organization
    expect(db.channelConfig.count.mock.calls[0][0].where).toEqual({ organizationId: ORG, channelType: "whatsapp", isActive: true })
  })

  it("the company's mail counts once its domain is proven, not while it waits for its records", async () => {
    db.organization.findUnique.mockResolvedValue(organization({ omnichannel: true }))
    mail.state = { status: "pending", domain: "numune.az", fromEmail: "info@numune.az" }
    expect((await read()).steps).toEqual([{ id: "channels", done: false }])
    mail.state = { status: "verified", domain: "numune.az", fromEmail: "info@numune.az" }
    const data = await read()
    expect(data.home).toBe("channels")
    expect(data.steps).toEqual([{ id: "channels", done: true }])
    expect(data.facts.channels).toEqual({ whatsapp: 0, mail: "live", mailDomain: "numune.az" })
  })

  it("an account «Finance» already has is the bank step done; a company with contracts alone is asked nothing about ƏDV", async () => {
    db.organization.findUnique.mockResolvedValue(organization({ contracts: true }))
    db.bankAccount.count.mockResolvedValue(1)
    const data = await read()
    expect(data.home).toBe("contracts")
    expect(data.steps).toEqual([{ id: "company", done: false }, { id: "bank", done: true }])
    expect(db.channelConfig.count).not.toHaveBeenCalled()
  })

  it("a regime word that is not one of the three is not shown back", async () => {
    db.organization.findUnique.mockResolvedValue(organization({ finance: true }, { taxRegime: "offshore" }))
    expect((await read()).facts.tax).toEqual({ regime: null, rate: null })
  })
})

describe("the company's own card from the tax register", () => {
  it("answers the name, address, director and whether the register counts it a payer of ƏDV — and writes nothing", async () => {
    vi.mocked(lookupTaxpayer).mockResolvedValue({ voen: "1234567890", name: "«Nümunə Ticarət» MMC", legalForm: "MMC", legalAddress: "Bakı ş., Nizami küç. 10", director: "Əli Məmmədov", active: true, vatPayer: true })
    const res = await lookup({ voen: "1234 567 890" })
    expect(res.status).toBe(200)
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1, 3)).toEqual(["settings", "write"])
    expect(vi.mocked(lookupTaxpayer).mock.calls[0][0]).toBe("1234567890")
    expect((await res.json()).data).toEqual({ voen: "1234567890", name: "«Nümunə Ticarət» MMC", address: "Bakı ş., Nizami küç. 10", director: "Əli Məmmədov", active: true, vatPayer: true })
    expect(db.organization.update).not.toHaveBeenCalled()
  })

  it("says what went wrong by its code", async () => {
    expect([(await lookup({ voen: "12345" })).status, (await (await lookup({ voen: "abc" })).json()).code]).toEqual([400, "INVALID_VOEN"])
    expect(lookupTaxpayer).not.toHaveBeenCalled()
    vi.mocked(lookupTaxpayer).mockResolvedValueOnce(null)
    const missing = await lookup({ voen: "1234567890" })
    expect([missing.status, (await missing.json()).code]).toEqual([404, "NOT_FOUND"])
    vi.mocked(lookupTaxpayer).mockRejectedValueOnce(new RegistryUnavailableError("timeout"))
    const silent = await lookup({ voen: "1234567890" })
    expect([silent.status, (await silent.json()).code]).toEqual([502, "REGISTRY_UNAVAILABLE"])
  })

  it("takes ten lookups a minute from one person", async () => {
    vi.mocked(lookupTaxpayer).mockResolvedValue(null)
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) statuses.push((await lookup({ voen: "1234567890" })).status)
    expect(statuses).toEqual([...Array(10).fill(404), 429])
  })
})
