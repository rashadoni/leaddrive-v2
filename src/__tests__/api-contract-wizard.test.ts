/**
 * /api/v1/contracts/wizard — the route around the wizard's decisions
 * (src/lib/clm/contract-wizard.ts, tested on its own in lib-contract-wizard).
 *
 * What is checked here is what the route writes and refuses: a preview writes
 * nothing; a contract is never made with an empty required field; a company
 * card gains only what it lacked, in the same transaction as the contract; a
 * person without the right to change companies cannot make one through the
 * wizard; a company or deal of another tenant is not found. Since 2026-11-30
 * also the contract's own terms — number, date, end date, amount — as the
 * person set them, and the ready-made templates (starter-templates.ts), whose
 * real texts are rendered here. Prisma and the session are stand-ins, the
 * substituter and the wizard's logic are real.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    bankAccount: { findMany: vi.fn() },
    contractTemplate: { findFirst: vi.fn(), findMany: vi.fn() },
    deal: { findFirst: vi.fn() },
    company: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    contract: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
    contractVersion: { create: vi.fn() },
    currency: { findFirst: vi.fn() },
    user: { findFirst: vi.fn(async () => null) },
    $transaction: vi.fn(),
  },
  logAudit: vi.fn(),
}))
vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn((v: unknown) => v instanceof NextResponse),
}))
vi.mock("@/lib/permissions", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/permissions")>()
  return { ...real, checkPermission: vi.fn(() => true) }
})
vi.mock("@/lib/field-filter", () => ({
  getFieldPermissions: vi.fn(async () => ({})),
  filterWritableFields: (data: Record<string, unknown>) => data,
}))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => undefined) }))
vi.mock("@/lib/territory-routing", () => ({ routeNewCompanyToTerritories: vi.fn(async () => 0) }))
vi.mock("@/lib/prisma-decimal", () => ({ normalizeContractRow: (c: unknown) => c }))

import { GET, POST } from "@/app/api/v1/contracts/wizard/route"
import { prisma, logAudit } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"
import { checkPermission } from "@/lib/permissions"
import { createNotification } from "@/lib/notifications"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any
const ORG = "org-1"

const settings = {
  invoice: {
    companyName: "«Nümunə» MMC",
    companyVoen: "1402578361",
    companyAddress: "Bakı, Nəsimi r.",
    directorName: "Rəşad Rəhimov",
    bankName: "Kapital Bank",
    bankAccount: "AZ21AIIB38000000001944",
    defaultCurrency: "AZN",
  },
}

const template = {
  id: "tpl-1",
  organizationId: ORG,
  name: "Alğı-satqı müqaviləsi",
  version: 4,
  isActive: true,
  defaultContractType: "service_agreement",
  defaultDurationMonths: 12,
  clauses: [
    { id: "c1", title: "1. Predmet", body: "{{counterparty_name}} alır: {{predmet}}." },
    { id: "c2", title: "2. Məbləğ", body: "{{contract_amount}} {{contract_currency}}" },
  ],
  variables: [
    { name: "counterparty_name", type: "string", required: true },
    { name: "predmet", type: "string", required: true, label: "Müqavilənin predmeti" },
    { name: "contract_amount", type: "string", required: true },
    { name: "contract_currency", type: "string", required: true },
  ],
}

const deal = {
  id: "deal-1",
  name: "Kaspi — 400 palet",
  valueAmount: { toString: () => "48000" },
  currency: "AZN",
  company: null,
}

const existingCompany = {
  id: "co-kaspi",
  name: "Kaspi",
  voen: "1307137771",
  address: null,
  director: null,
  externalSource: null,
  bankName: null,
  bankCode: null,
  bankSwift: null,
  bankAccount: null,
  bankVoen: null,
  bankCorrAccount: null,
}

const counterparty = {
  voen: "1307137771",
  name: "«Kaspi Logistika» MMC",
  address: "Bakı, Xətai r., Babək pr. 12",
  director: "Fərid Qəhrəmanov",
  bank: { bankName: "ABB", bankAccount: "AZ77IBAZ38010019441234567890", bankSwift: "IBAZAZ2X" },
  saveBank: true,
}

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost:3000/api/v1/contracts/wizard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

let tx: { customField: { findMany: ReturnType<typeof vi.fn> }; company: { updateMany: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> }; contract: { create: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> }; contractVersion: { create: ReturnType<typeof vi.fn> } }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: "user-1", role: "manager", email: "m@x.az", name: "M" } as never)
  vi.mocked(checkPermission).mockReturnValue(true)
  db.organization.findUnique.mockResolvedValue({ name: "Org", settings })
  db.bankAccount.findMany.mockResolvedValue([])
  db.contractTemplate.findFirst.mockResolvedValue(template)
  db.deal.findFirst.mockResolvedValue(deal)
  db.company.findFirst.mockImplementation(async ({ where }: { where: { id?: string; voen?: string } }) =>
    where.voen === "1307137771" || where.id === "co-kaspi" ? existingCompany : null,
  )
  // The numbers the organization already has (the offer continues them) and whether a typed one is taken.
  db.contract.findMany.mockResolvedValue([])
  db.contract.findFirst.mockResolvedValue(null)
  db.currency.findFirst.mockResolvedValue(null)
  tx = {
    customField: { findMany: vi.fn(async () => []) },
    company: { updateMany: vi.fn(async () => ({ count: 1 })), create: vi.fn(async ({ data }: { data: { name: string } }) => ({ id: "co-new", name: data.name })) },
    // findMany: the wizard's made-up number is checked for being free (src/lib/clm/contract-safety.ts).
    contract: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "ctr-1", ...data })), findMany: vi.fn(async () => []) },
    contractVersion: { create: vi.fn(async () => ({ id: "cv-1" })) },
  }
  db.$transaction.mockImplementation(async (cb: (t: typeof tx) => unknown) => cb(tx))
})

describe("POST /api/v1/contracts/wizard", () => {
  it("preview: the document with the deal's money and the requisites, and nothing written", async () => {
    const res = await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-1", counterparty, ourBank: "settings", typed: {} }))
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.renderedBody).toContain("«Kaspi Logistika» MMC alır: ________.")
    expect(data.renderedBody).toContain("48 000,00 AZN")
    expect(data.renderedBody).toContain("Kapital Bank")
    expect(data.missing).toEqual(["predmet"])
    expect(data.asked).toEqual([{ name: "predmet", type: "string", required: true, label: "Müqavilənin predmeti" }])
    // the VÖEN found the existing card; what it would gain is named, not written
    expect(data.company).toEqual({ action: "update", id: "co-kaspi", name: "Kaspi", fields: ["director", "address", "bankName", "bankSwift", "bankAccount"] })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it("refuses to make a contract while a required field is empty", async () => {
    const res = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty, ourBank: "settings", typed: {} }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "MISSING_FIELDS", missing: ["predmet"] })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it("makes the draft and completes the existing card in one transaction, never renaming it", async () => {
    const res = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty, ourBank: "settings", typed: { predmet: "Taxta palet" } }))
    expect(res.status).toBe(201)

    expect(tx.company.create).not.toHaveBeenCalled()
    expect(tx.company.updateMany).toHaveBeenCalledWith({
      where: { id: "co-kaspi", organizationId: ORG },
      data: {
        director: "Fərid Qəhrəmanov",
        address: "Bakı, Xətai r., Babək pr. 12",
        bankName: "ABB",
        bankSwift: "IBAZAZ2X",
        bankAccount: "AZ77IBAZ38010019441234567890",
      },
    })
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract).toMatchObject({
      organizationId: ORG,
      status: "draft",
      title: "Alğı-satqı müqaviləsi — «Kaspi Logistika» MMC",
      type: "service_agreement",
      templateId: "tpl-1",
      templateVersion: 4,
      companyId: "co-kaspi",
      dealId: "deal-1",
      valueAmount: 48000,
      currency: "AZN",
    })
    expect(contract.renderedBody).toContain("alır: Taxta palet.")
    expect(contract.renderedBody).not.toMatch(/\{\{|________/)
    expect(contract.endDate.getTime() - contract.startDate.getTime()).toBeGreaterThan(360 * 86400_000)
    // version 1 pins the same text
    expect(tx.contractVersion.create.mock.calls[0][0].data).toMatchObject({ versionNo: 1, renderedBody: contract.renderedBody, source: "draft" })
    expect(vi.mocked(logAudit).mock.calls.map((c) => [c[1], c[2]])).toEqual([["create", "contract"], ["update", "company"]])
    // the company's requisites changed from the wizard: the journal row names who did it
    const companyRow = vi.mocked(logAudit).mock.calls.find((c) => c[2] === "company")!
    expect(companyRow[5]).toMatchObject({ userId: "user-1", newValue: { via: "contract-wizard" } })
  })

  it("makes a new company card when the CRM has none, with the bank when asked", async () => {
    db.company.findFirst.mockResolvedValue(null)
    const res = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty: { ...counterparty, voen: "1700000001" }, typed: { predmet: "x" } }))
    expect(res.status).toBe(201)
    expect(tx.company.create.mock.calls[0][0].data).toMatchObject({
      organizationId: ORG,
      name: "«Kaspi Logistika» MMC",
      voen: "1700000001",
      bankAccount: "AZ77IBAZ38010019441234567890",
    })
    expect(tx.contract.create.mock.calls[0][0].data.companyId).toBe("co-new")
  })

  it("the bell about the new card speaks the language of the screen it was made on", async () => {
    // Prod walk 2026-12-04: «Новая компания» in Russian over an Azerbaijani screen.
    db.company.findFirst.mockResolvedValue(null)
    db.organization.findUnique.mockResolvedValue({ name: "Org", settings, modules: { crm: true, contracts: true } })
    const made = req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty: { ...counterparty, voen: "1700000001" }, typed: { predmet: "x" } })
    made.cookies.set("NEXT_LOCALE", "az")
    expect((await POST(made)).status).toBe(201)
    await vi.waitFor(() => expect(vi.mocked(createNotification)).toHaveBeenCalled())
    expect(vi.mocked(createNotification).mock.calls[0][0]).toMatchObject({
      title: "Yeni şirkət",
      message: expect.stringContaining("Kaspi Logistika» MMC» şirkəti əlavə olundu"),
      entityType: "company",
      entityId: "co-new",
    })
  })

  it("in an organization with Contracts alone the bell about the new card is the contract's: a company's notice is shown to nobody there", async () => {
    db.company.findFirst.mockResolvedValue(null)
    db.organization.findUnique.mockResolvedValue({ name: "Org", settings, modules: { contracts: true } })
    const made = req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty: { ...counterparty, voen: "1700000001" }, typed: { predmet: "x" } })
    expect((await POST(made)).status).toBe(201)
    await vi.waitFor(() => expect(vi.mocked(createNotification)).toHaveBeenCalled())
    expect(vi.mocked(createNotification).mock.calls[0][0]).toMatchObject({ entityType: "contract", entityId: "ctr-1" })
  })

  it("without a deal the amount is the person's to fill, and named as such; the currency is the organization's", async () => {
    const res = await POST(req({ preview: false, templateId: "tpl-1", counterparty, typed: { predmet: "x" } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "MISSING_FIELDS", missing: ["contract_amount"] })
  })

  it("someone without the right to change companies cannot change one through the wizard", async () => {
    vi.mocked(checkPermission).mockReturnValue(false)
    const res = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty, typed: { predmet: "x" } }))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: "COMPANY_WRITE_DENIED" })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it("…but may still make a contract for a card that needs no change", async () => {
    vi.mocked(checkPermission).mockReturnValue(false)
    const full = { ...existingCompany, address: counterparty.address, director: counterparty.director }
    db.company.findFirst.mockResolvedValue(full)
    const res = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty: { ...counterparty, saveBank: false }, typed: { predmet: "x" } }))
    expect(res.status).toBe(201)
    expect(tx.company.updateMany).not.toHaveBeenCalled()
  })

  it("does not find another tenant's company, deal or template", async () => {
    db.company.findFirst.mockResolvedValue(null)
    let res = await POST(req({ preview: true, templateId: "tpl-1", companyId: "co-other-org", counterparty }))
    expect(res.status).toBe(404)
    expect(db.company.findFirst.mock.calls.at(-1)[0].where).toMatchObject({ id: "co-other-org", organizationId: ORG })

    db.deal.findFirst.mockResolvedValue(null)
    res = await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-other", counterparty }))
    expect(res.status).toBe(404)

    db.contractTemplate.findFirst.mockResolvedValue(null)
    res = await POST(req({ preview: true, templateId: "tpl-other", counterparty }))
    expect(res.status).toBe(404)
  })

  it("refuses a bank account that is not this organisation's, and a malformed VÖEN", async () => {
    let res = await POST(req({ preview: true, templateId: "tpl-1", counterparty, ourBank: "ba-foreign" }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "INVALID_OUR_BANK" })
    res = await POST(req({ preview: true, templateId: "tpl-1", counterparty: { ...counterparty, voen: "12345" } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "INVALID_VOEN" })
  })

  it("a blank contract is the requisites alone, typed as «other»", async () => {
    const res = await POST(req({ preview: false, templateId: null, counterparty, typed: {} }))
    expect(res.status).toBe(201)
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract.type).toBe("other")
    expect(contract.renderedBody.startsWith("TƏRƏFLƏRİN REKVİZİTLƏRİ")).toBe(true)
  })
})

describe("the parties' e-mail addresses (owner 2026-12-09: «почту клиента CRM брала из карточки компании сама»)", () => {
  // A template made from a Word contract whose notices clause names both addresses (word-template-draft.ts): the
  // standard fields are declared as the template page saves them — the addresses required.
  const notices = {
    ...template,
    clauses: [{ id: "c1", title: "3. Bildirişlər", body: "Bildirişlər ({{our_email}} / {{counterparty_email}}) ünvanlarından göndərilir." }],
    variables: [
      { name: "our_email", type: "string", required: true },
      { name: "counterparty_email", type: "string", required: true },
    ],
  }
  const withEmail = { ...settings, invoice: { ...settings.invoice, companyEmail: "info@numune.az" } }

  beforeEach(() => {
    db.contractTemplate.findFirst.mockResolvedValue(notices)
    db.organization.findUnique.mockResolvedValue({ name: "Org", settings: withEmail })
  })

  it("the card's address fills the text by itself: ours from «Bizim rekvizitlər», the client's from its company card", async () => {
    db.company.findFirst.mockResolvedValue({ ...existingCompany, email: "office@kaspi.az" })
    const res = await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-1", counterparty }))
    const { data } = await res.json()
    expect(data.renderedBody).toContain("Bildirişlər (info@numune.az / office@kaspi.az) ünvanlarından")
    expect(data.asked.map((v: { name: string }) => v.name)).toEqual([])
    expect(data.standard).toEqual(["our_email", "counterparty_email"])
    // the card keeps its own address: nothing to write
    expect(data.company.fields).not.toContain("email")
  })

  it("a card without one: the manager is asked, the contract waits for the answer, and the card keeps it for the next one", async () => {
    // existingCompany has no e-mail
    const preview = await (await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-1", counterparty }))).json()
    expect(preview.data.asked).toEqual([{ name: "counterparty_email", type: "string", required: true }])
    expect(preview.data.renderedBody).toContain("(info@numune.az / ________)")

    const refused = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty }))
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ code: "MISSING_FIELDS", missing: ["counterparty_email"] })
    expect(tx.contract.create).not.toHaveBeenCalled()

    const answered = await (await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-1", counterparty, typed: { counterparty_email: "office@kaspi.az" } }))).json()
    // the field stays on step 3 while the card has none, so a typo can still be corrected there
    expect(answered.data.asked.map((v: { name: string }) => v.name)).toEqual(["counterparty_email"])
    expect(answered.data.company.fields).toContain("email")

    const res = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty, typed: { counterparty_email: "office@kaspi.az" } }))
    expect(res.status).toBe(201)
    expect(tx.contract.create.mock.calls[0][0].data.renderedBody).toContain("(info@numune.az / office@kaspi.az)")
    expect(tx.company.updateMany.mock.calls[0][0].data).toMatchObject({ email: "office@kaspi.az" })
  })

  it("a new company card is made with the typed address; something that is no address stays in the text, not on the card", async () => {
    db.company.findFirst.mockResolvedValue(null)
    const made = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty: { ...counterparty, voen: "1700000001" }, typed: { counterparty_email: "office@kaspi.az" } }))
    expect(made.status).toBe(201)
    expect(tx.company.create.mock.calls[0][0].data).toMatchObject({ voen: "1700000001", email: "office@kaspi.az" })

    vi.clearAllMocks()
    db.$transaction.mockImplementation(async (cb: (t: typeof tx) => unknown) => cb(tx))
    db.contract.findMany.mockResolvedValue([])
    const odd = await POST(req({ preview: false, templateId: "tpl-1", dealId: "deal-1", counterparty: { ...counterparty, voen: "1700000001" }, typed: { counterparty_email: "Kaspi-nin poçtu" } }))
    expect(odd.status).toBe(201)
    expect(tx.company.create.mock.calls[0][0].data).not.toHaveProperty("email")
  })

  it("our side without an address in «Bizim rekvizitlər» is asked too", async () => {
    db.organization.findUnique.mockResolvedValue({ name: "Org", settings })
    db.company.findFirst.mockResolvedValue({ ...existingCompany, email: "office@kaspi.az" })
    const { data } = await (await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-1", counterparty }))).json()
    expect(data.asked.map((v: { name: string }) => v.name)).toEqual(["our_email"])
  })
})

describe("the contract's own terms (owner 2026-11-30)", () => {
  const terms = { number: "İC-7", date: "2026-12-01", endDate: "2027-11-30", amount: 14400, currency: "AZN" }

  it("saves the number, dates and amount a person set, and the text names them", async () => {
    const res = await POST(req({ preview: false, templateId: "tpl-1", counterparty, typed: { predmet: "x" }, terms }))
    expect(res.status).toBe(201)
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract).toMatchObject({ contractNumber: "İC-7", valueAmount: 14400, currency: "AZN" })
    expect(contract.startDate.toISOString().slice(0, 10)).toBe("2026-12-01")
    expect(contract.endDate.toISOString().slice(0, 10)).toBe("2027-11-30")
    expect(contract.renderedBody).toContain("14 400,00 AZN")
  })

  it("what a person typed wins over the deal's money, and an emptied amount stays empty", async () => {
    let res = await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-1", counterparty, terms: { ...terms, amount: 500 } }))
    expect((await res.json()).data.renderedBody).toContain("500,00 AZN")
    res = await POST(req({ preview: true, templateId: "tpl-1", dealId: "deal-1", counterparty, terms: { ...terms, amount: null } }))
    const { data } = await res.json()
    expect(data.missing).toContain("contract_amount")
    expect(data.terms).toMatchObject({ amount: null, currency: "AZN" })
  })

  it("with no number typed offers the next of the contract's year, saves it and names it in the text", async () => {
    db.contract.findMany.mockResolvedValue([{ contractNumber: "2026-007" }, { contractNumber: "2026-012" }, { contractNumber: "2026-abc" }, { contractNumber: "2026-0123-x" }])
    const res = await POST(req({ preview: false, starter: "nda", counterparty, typed: { purpose: "əməkdaşlıq" }, terms: { ...terms, number: null } }))
    expect(res.status).toBe(201)
    expect(db.contract.findMany.mock.calls.at(-1)[0].where).toEqual({ organizationId: ORG, contractNumber: { startsWith: "2026-" } })
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract.contractNumber).toBe("2026-013")
    expect(contract.renderedBody).toContain("№ 2026-013")
  })

  it("a number another contract has is refused: the preview says so, and nothing is written", async () => {
    db.contract.findFirst.mockResolvedValue({ id: "ctr-old" })
    let res = await POST(req({ preview: true, templateId: "tpl-1", counterparty, typed: { predmet: "x" }, terms }))
    expect((await res.json()).data.terms).toMatchObject({ number: "İC-7", numberTaken: true })
    expect(db.contract.findFirst.mock.calls.at(-1)[0].where).toEqual({ organizationId: ORG, contractNumber: "İC-7" })

    res = await POST(req({ preview: false, templateId: "tpl-1", counterparty, typed: { predmet: "x" }, terms }))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: "CONTRACT_NUMBER_TAKEN" })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it("refuses an end date before the contract's date, and a day that is not in the calendar", async () => {
    let res = await POST(req({ preview: true, templateId: "tpl-1", counterparty, terms: { ...terms, endDate: "2026-11-30" } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "END_BEFORE_START" })
    res = await POST(req({ preview: true, templateId: "tpl-1", counterparty, terms: { ...terms, date: "2026-02-30" } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "INVALID_DATE" })
  })

  it("an emptied end date makes a contract without one — the template's default is not put back", async () => {
    const res = await POST(req({ preview: false, templateId: "tpl-1", counterparty, typed: { predmet: "x" }, terms: { ...terms, endDate: null } }))
    expect(res.status).toBe(201)
    expect(tx.contract.create.mock.calls[0][0].data).not.toHaveProperty("endDate")
  })
})

describe("ready-made templates in the wizard", () => {
  const terms = { number: null, date: "2026-12-01", endDate: "2027-11-30", amount: null, currency: "AZN" }

  it("a lease from the ready-made text: its own kind, no template row, the requisites in the text's language", async () => {
    const res = await POST(
      req({ preview: false, starter: "lease", counterparty, ourBank: "settings", lang: "ru", typed: { property: "Bakı ş., Nizami küç. 10, 85 kv.m ofis", monthly_rent: 1200 }, terms }),
    )
    expect(res.status).toBe(201)
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract).toMatchObject({ type: "lease", title: "İcarə müqaviləsi — «Kaspi Logistika» MMC", currency: "AZN" })
    // a ready-made template is not a row of contract_templates: no link to break
    expect(contract).not.toHaveProperty("templateId")
    expect(contract).not.toHaveProperty("valueAmount")
    const body: string = contract.renderedBody
    expect(body.startsWith("İCARƏ MÜQAVİLƏSİ")).toBe(true)
    expect(body).toContain("«Nümunə» MMC, səlahiyyətli nümayəndəsi Rəşad Rəhimov şəxsində (bundan sonra — «İcarəyə verən»)")
    expect(body).toContain("«Kaspi Logistika» MMC, səlahiyyətli nümayəndəsi Fərid Qəhrəmanov şəxsində (bundan sonra — «İcarəçi»)")
    expect(body).toContain("Bakı şəhəri, 01.12.2026")
    expect(body).toContain("Aylıq icarə haqqı 1200 AZN təşkil edir")
    expect(body).toContain("30.11.2027 tarixinədək qüvvədədir")
    // the interface speaks Russian; the Azerbaijani text closes with Azerbaijani requisites
    expect(body).toContain("TƏRƏFLƏRİN REKVİZİTLƏRİ")
    expect(body).not.toContain("РЕКВИЗИТЫ")
    expect(body).not.toMatch(/\{\{|________/)
    expect(vi.mocked(logAudit).mock.calls[0][5]).toMatchObject({ newValue: { via: "wizard", templateId: null, starter: "lease" } })
  })

  it("the role tick turns the parties around", async () => {
    const res = await POST(req({ preview: true, starter: "lease", counterparty, typed: { we_let: false, property: "anbar", monthly_rent: 900 }, terms }))
    const body: string = (await res.json()).data.renderedBody
    expect(body).toContain("«Kaspi Logistika» MMC, səlahiyyətli nümayəndəsi Fərid Qəhrəmanov şəxsində (bundan sonra — «İcarəyə verən»)")
    expect(body).toContain("«Nümunə» MMC, səlahiyyətli nümayəndəsi Rəşad Rəhimov şəxsində (bundan sonra — «İcarəçi»)")
  })

  it("asks its own questions in the interface's language and never the contract's terms as fields of the text", async () => {
    const res = await POST(req({ preview: true, starter: "service", counterparty, lang: "ru", typed: {}, terms }))
    const { data } = await res.json()
    const asked = Object.fromEntries((data.asked as Array<{ name: string; label: string }>).map((v) => [v.name, v.label]))
    expect(asked.service_subject).toBe("Какие услуги оказываются?")
    expect(asked.we_provide).toBe("Услуги оказываем мы (мы — Исполнитель)")
    // the amount is empty, so the text cannot be made — and it is named as missing
    expect(data.missing).toEqual(["contract_amount", "service_subject"])
  })

  it("a text that names the amount is not made without one", async () => {
    const res = await POST(req({ preview: false, starter: "service", counterparty, typed: { service_subject: "mühasibat uçotu" }, terms }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "MISSING_FIELDS", missing: ["contract_amount"] })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it("does not find a ready-made template that is not there, and takes one template, not two", async () => {
    let res = await POST(req({ preview: true, starter: "employment", counterparty, terms }))
    expect(res.status).toBe(404)
    res = await POST(req({ preview: true, starter: "lease", templateId: "tpl-1", counterparty, terms }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "TWO_TEMPLATES" })
  })
})

describe("«renews by itself» in the wizard", () => {
  const terms = { number: "İC-9", date: "2026-12-01", endDate: "2027-11-30", amount: 12000, currency: "AZN" }
  const service = { starter: "service", counterparty, ourBank: "settings", typed: { service_subject: "mühasibat uçotunun aparılması" } }

  it("ticked: the contract carries the setting, and the ready-made text says it in the contract's own words", async () => {
    const res = await POST(req({ preview: false, ...service, terms: { ...terms, autoRenew: { months: 12, noticeDays: 30 } } }))
    expect(res.status).toBe(201)
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract).toMatchObject({ autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30 })
    const body: string = contract.renderedBody
    expect(body).toContain("30.11.2027 tarixinədək qüvvədədir")
    expect(body).toContain("azı 30 təqvim günü əvvəl Tərəflərdən heç biri müqaviləni uzatmaq istəmədiyini")
    expect(body).toContain("növbəti 12 ay müddətinə uzadılmış sayılır")
    // the term is written once, not in both wordings
    expect(body.split("tarixinədək qüvvədədir").length - 1).toBe(1)
    expect(body).not.toMatch(/\{\{|________/)
  })

  it("not ticked: no setting and no such clause — the contract ends on its date", async () => {
    const res = await POST(req({ preview: false, ...service, terms }))
    expect(res.status).toBe(201)
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract.autoRenew ?? false).toBe(false)
    expect(contract).not.toHaveProperty("autoRenewMonths")
    expect(contract.renderedBody).not.toContain("uzadılmış sayılır")
    expect(contract.renderedBody.split("tarixinədək qüvvədədir").length - 1).toBe(1)
  })

  it("the preview shows the same text and names the setting back", async () => {
    const res = await POST(req({ preview: true, ...service, terms: { ...terms, autoRenew: { months: 6, noticeDays: 14 } } }))
    const { data } = await res.json()
    expect(data.terms.autoRenew).toEqual({ months: 6, noticeDays: 14 })
    expect(data.renderedBody).toContain("azı 14 təqvim günü əvvəl")
    expect(data.renderedBody).toContain("növbəti 6 ay müddətinə")
    // the tick's fields are the wizard's own: never questions of the text
    expect(data.asked.map((f: { name: string }) => f.name).filter((n: string) => n.startsWith("contract_auto_renew"))).toEqual([])
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it("a template whose text has no such clause still keeps the setting — the text is the person's to complete", async () => {
    const res = await POST(req({ preview: false, templateId: "tpl-1", counterparty, typed: { predmet: "x" }, terms: { ...terms, autoRenew: { months: 3, noticeDays: 0 } } }))
    expect(res.status).toBe(201)
    const contract = tx.contract.create.mock.calls[0][0].data
    expect(contract).toMatchObject({ autoRenew: true, autoRenewMonths: 3, autoRenewNoticeDays: 0 })
    expect(contract.renderedBody).not.toContain("uzadılmış sayılır")
  })

  it("a contract with no end date cannot renew, and terms out of range are refused", async () => {
    let res = await POST(req({ preview: false, ...service, terms: { ...terms, endDate: null, autoRenew: { months: 12, noticeDays: 30 } } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: "AUTO_RENEW_NEEDS_END_DATE" })
    for (const autoRenew of [{ months: 0, noticeDays: 30 }, { months: 121, noticeDays: 30 }, { months: 12, noticeDays: 366 }, { months: 1.5, noticeDays: 30 }]) {
      res = await POST(req({ preview: false, ...service, terms: { ...terms, autoRenew } }))
      expect(res.status).toBe(400)
    }
    expect(db.$transaction).not.toHaveBeenCalled()
  })
})

describe("GET /api/v1/contracts/wizard", () => {
  it("counts only a template's own fields — the standard ones fill themselves", async () => {
    db.contractTemplate.findMany.mockResolvedValue([template])
    const res = await GET(new NextRequest("http://localhost:3000/api/v1/contracts/wizard?deal=deal-1"))
    const { data } = await res.json()
    expect(data.templates).toEqual([
      {
        id: "tpl-1",
        name: "Alğı-satqı müqaviləsi",
        description: undefined,
        defaultContractType: "service_agreement",
        defaultDurationMonths: 12,
        clauseCount: 2,
        ownFieldCount: 1,
        termFields: ["contract_amount", "contract_currency"],
        autoRenewClause: false,
        ready: null,
      },
    ])
    expect(data.our).toEqual({ name: "«Nümunə» MMC", voen: "1402578361", address: "Bakı, Nəsimi r.", director: "Rəşad Rəhimov", email: null })
    expect(data.ourBanks.map((b: { id: string }) => b.id)).toEqual(["settings"])
    expect(data.deal).toMatchObject({ id: "deal-1", valueAmount: 48000, currency: "AZN", company: null })
  })

  it("an own wording of a ready-made template is named with that one's place and words; the ready-made one is not offered twice", async () => {
    db.contractTemplate.findMany.mockResolvedValue([{ ...template, id: "tpl-word", name: "Xidmət müqaviləsi", starterKey: "service", isActive: true }])
    const { data } = await (await GET(new NextRequest("http://localhost:3000/api/v1/contracts/wizard?lang=az"))).json()
    expect(data.templates[0].ready).toEqual({ key: "service", order: 0, description: expect.any(String) })
    expect(data.templates[0].ready.description.length).toBeGreaterThan(10)
    expect(data.starters.map((s: { key: string }) => s.key)).not.toContain("service")
    // each ready-made one names its place, so the wording stands where «Xidmət müqaviləsi» stood
    expect(data.starters.map((s: { order: number }) => s.order)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it("offers the ready-made templates in the person's language, the next number and the organization's currency", async () => {
    db.contractTemplate.findMany.mockResolvedValue([])
    db.contract.findMany.mockResolvedValue([{ contractNumber: `${new Date().getUTCFullYear()}-004` }])
    const res = await GET(new NextRequest("http://localhost:3000/api/v1/contracts/wizard?lang=ru"))
    const { data } = await res.json()
    expect(data.templates).toEqual([])
    expect(data.starters.map((s: { key: string }) => s.key)).toEqual(["service", "sale", "supply", "lease", "works", "loan", "nda"])
    const lease = data.starters.find((s: { key: string }) => s.key === "lease")
    expect(lease).toMatchObject({ name: "Договор аренды", textLang: "az", defaultContractType: "lease", defaultDurationMonths: 12 })
    // the rent is the lease's own field; the contract's total is not what its text needs
    expect(lease.termFields).not.toContain("contract_amount")
    expect(data.starters.find((s: { key: string }) => s.key === "service").termFields).toContain("contract_amount")
    expect(data.suggestedNumber).toBe(`${new Date().getUTCFullYear()}-005`)
    expect(data.defaultCurrency).toBe("AZN")
    expect(data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it("?company= — opened from the company's «Договоры» tab: its card, only of this organization", async () => {
    db.contractTemplate.findMany.mockResolvedValue([])
    const res = await GET(new NextRequest("http://localhost:3000/api/v1/contracts/wizard?company=co-kaspi"))
    const { data } = await res.json()
    expect(data.company).toMatchObject({ id: "co-kaspi", voen: "1307137771", bank: expect.any(Object) })
    expect(db.company.findFirst.mock.calls.at(-1)[0].where).toEqual({ id: "co-kaspi", organizationId: ORG })

    const foreign = await GET(new NextRequest("http://localhost:3000/api/v1/contracts/wizard?company=co-other-org"))
    expect((await foreign.json()).data.company).toBeNull()
  })
})
