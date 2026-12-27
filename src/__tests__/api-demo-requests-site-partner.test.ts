/**
 * A demo request from biznesdoktoru.az reaches the site's partner at once
 * (owner, 2026-11-25), to the address typed in Demo Center; any other origin,
 * a missing address or a mail failure leaves the request and its answer as before.
 */
import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  findOrganization: vi.fn(),
  sendPartner: vi.fn(),
  tellOwner: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: { demoRequest: { create: mocks.create, findFirst: vi.fn(async () => null) }, organization: { findFirst: mocks.findOrganization } },
}))
vi.mock("@/lib/rls-context", () => ({
  runWithRlsBypass: (operation: () => unknown) => Promise.resolve().then(operation),
}))
vi.mock("@/lib/demo-center/email", () => ({
  sendDemoRequestPartnerNotification: mocks.sendPartner,
}))
vi.mock("@/lib/access-gate/asks", () => ({ tellOwnerOfAsk: mocks.tellOwner }))
vi.mock("@/lib/access-gate/company", () => ({ checkCompany: vi.fn(async () => ({ voen: "9900000001", state: "active", name: "Nar Klinika" })) }))

import { POST } from "@/app/api/v1/public/demo-requests/route"
import { issueDemoFormChallenge } from "@/lib/demo-center/form-challenge"

function solvedChallenge() {
  const challenge = issueDemoFormChallenge(Date.now() - 30_000)
  for (let number = 0; number <= challenge.maxNumber; number += 1) {
    if (createHash("sha256").update(`${challenge.salt}${number}`).digest("hex") === challenge.challenge) return { ...challenge, number }
  }
  throw new Error("unsolvable challenge")
}

const API_URL = "https://app.leaddrivecrm.org/api/v1/public/demo-requests"
const SALES_ORG = "org-sales"
const PARTNER = "partner@agency.example"

const created = {
  id: "demo-request-7",
  name: "Leyla Həsənova",
  company: "Nar Klinika",
  jobTitle: "Direktor",
  email: "leyla@narklinika.example",
  emailNormalized: "leyla@narklinika.example",
  locale: "az",
  phone: "+994501112233",
  message: "biznesdoktoru.az saytından. Maraqlanır: Satış modulu",
  requestedModules: ["crm"],
}

function payload(extra: Record<string, unknown> = {}) {
  return {
    voen: "9900000001",
    name: created.name,
    company: created.company,
    jobTitle: created.jobTitle,
    email: created.email,
    phone: created.phone,
    message: created.message,
    requestedModules: created.requestedModules,
    locale: "az",
    consent: true,
    noCopy: true,
    challenge: solvedChallenge(),
    ...extra,
  }
}

function post(origin: string | null, body: unknown = payload()) {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (origin) headers.Origin = origin
  return POST(new Request(API_URL, { method: "POST", headers, body: JSON.stringify(body) }))
}

function partnerIs(email: string | null) {
  mocks.findOrganization.mockResolvedValue({ settings: { theme: "x", demoCenter: { sitePartnerEmails: email ? { "biznesdoktoru.az": email } : {} } } })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("DEMO_LEAD_ORGANIZATION_ID", SALES_ORG)
  vi.stubEnv("VOICE_AGENT_ORGANIZATION_ID", "")
  mocks.create.mockResolvedValue(created)
  mocks.sendPartner.mockResolvedValue({ success: true })
  mocks.tellOwner.mockResolvedValue(true)
  partnerIs(PARTNER)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("demo request from a partner site", () => {
  it.each(["https://biznesdoktoru.az", "https://www.biznesdoktoru.az"])("emails the partner once, at once, from %s", async (origin) => {
    const response = await post(origin)

    expect(response.status).toBe(201)
    expect(mocks.sendPartner).toHaveBeenCalledTimes(1)
    expect(mocks.sendPartner).toHaveBeenCalledWith({
      to: PARTNER,
      site: "biznesdoktoru.az",
      company: created.company,
      name: created.name,
      email: created.email,
      phone: created.phone,
      at: expect.any(Date),
    })
    // the address is read from the sales organisation, nowhere else
    expect(mocks.findOrganization).toHaveBeenCalledWith(expect.objectContaining({ where: { id: SALES_ORG, isActive: true } }))
    // the owner is asked as for any other request
    expect(mocks.tellOwner).toHaveBeenCalledTimes(1)
  })

  it("remembers the partner's site as the request's source — it names whose demo this is", async () => {
    await post("https://www.biznesdoktoru.az", payload({ source: "website" }))
    expect(mocks.create.mock.calls[0][0].data.source).toBe("biznesdoktoru.az")
    expect(mocks.create.mock.calls[0][0].select.source).toBe(true)

    // From LeadDrive's own site, or from anywhere else, the form cannot name itself a partner's.
    for (const origin of ["https://leaddrivecrm.org", "https://attacker.example", null]) {
      mocks.create.mockClear()
      await post(origin, payload({ source: "biznesdoktoru.az" }))
      expect(mocks.create.mock.calls[0][0].data).not.toHaveProperty("source")
    }
  })

  it("tells the partner how to reach the person, not what else he wrote", async () => {
    mocks.create.mockResolvedValue({ ...created, phone: null })
    await post("https://biznesdoktoru.az")

    const letter = mocks.sendPartner.mock.calls[0][0]
    expect(letter).toMatchObject({ name: created.name, email: created.email, phone: null })
    expect(letter).not.toHaveProperty("jobTitle")
    expect(letter).not.toHaveProperty("message")
  })

  it("does not email the partner for requests from other sites or without an Origin", async () => {
    for (const origin of ["https://leaddrivecrm.org", "https://attacker.example", "http://biznesdoktoru.az", null]) {
      const response = await post(origin)
      expect(response.status).toBe(201)
    }
    expect(mocks.sendPartner).not.toHaveBeenCalled()
    expect(mocks.findOrganization).not.toHaveBeenCalled()
  })

  it("emails nobody when no address is set", async () => {
    partnerIs(null)
    const response = await post("https://biznesdoktoru.az")

    expect(response.status).toBe(201)
    expect(mocks.sendPartner).not.toHaveBeenCalled()
  })

  it("emails nobody when the stored value is not an address", async () => {
    mocks.findOrganization.mockResolvedValue({ settings: { demoCenter: { sitePartnerEmails: { "biznesdoktoru.az": "not an email" } } } })
    await post("https://biznesdoktoru.az")
    expect(mocks.sendPartner).not.toHaveBeenCalled()
  })

  it("emails nobody when Demo Center has no sales organisation", async () => {
    vi.stubEnv("DEMO_LEAD_ORGANIZATION_ID", "")
    const response = await post("https://biznesdoktoru.az")

    expect(response.status).toBe(201)
    expect(mocks.findOrganization).not.toHaveBeenCalled()
    expect(mocks.sendPartner).not.toHaveBeenCalled()
  })

  it.each([
    ["the mail provider throws", () => mocks.sendPartner.mockRejectedValue(new Error("smtp down"))],
    ["the mail provider refuses", () => mocks.sendPartner.mockResolvedValue({ success: false, error: "SMTP not configured" })],
    ["the settings cannot be read", () => mocks.findOrganization.mockRejectedValue(new Error("db down"))],
  ])("keeps the request and its answer when %s", async (_label, arrange) => {
    arrange()
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const response = await post("https://biznesdoktoru.az")

    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toMatchObject({ success: true, requestId: created.id, waiting: true })
    expect(mocks.tellOwner).toHaveBeenCalledTimes(1)
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()
  })

  it("does not email the partner about a request the bot checks dropped", async () => {
    const response = await post("https://biznesdoktoru.az", payload({ website: "https://spam.example" }))

    expect(response.status).toBe(201)
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.sendPartner).not.toHaveBeenCalled()
  })
})
