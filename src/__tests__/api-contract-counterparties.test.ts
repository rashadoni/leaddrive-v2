/**
 * «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): the list, a company's
 * requisites and a person's document, all under the contracts module — a client with Contracts and no CRM has no
 * `/companies` to open. Prisma, the session, the organization's modules and the person-document store are stand-ins;
 * the role matrix and the field-permission filter are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    contract: { findMany: vi.fn() },
    contractMilestone: { findMany: vi.fn() },
    invoice: { findMany: vi.fn() },
    company: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    contact: { findMany: vi.fn(), findFirst: vi.fn() },
    fieldPermission: { findMany: vi.fn() },
    contactIdentityDocument: { deleteMany: vi.fn() },
    // the last tax check of a VÖEN (2026-12-04): none here; the check itself is counterparty-tax-check-postgres
    counterpartyTaxCheck: { findMany: vi.fn(async () => []) },
    user: { findMany: vi.fn(async () => []) },
  },
  logAudit: vi.fn(),
}))
vi.mock("@/lib/api-auth", () => ({ requireAuth: vi.fn(), isAuthError: vi.fn((v: unknown) => v instanceof NextResponse) }))
vi.mock("@/lib/org-module-check", () => ({ readerHasModule: vi.fn() }))
// The real filter, read afresh each call: the module caches field permissions for a minute, and a test sets them.
vi.mock("@/lib/field-filter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/field-filter")>()
  return {
    ...actual,
    getFieldPermissions: vi.fn(async () => {
      const { prisma: db } = await import("@/lib/prisma")
      const rows = (await (db as unknown as { fieldPermission: { findMany: () => Promise<Array<{ fieldName: string; access: string }>> } }).fieldPermission.findMany()) ?? []
      return Object.fromEntries(rows.map((row) => [row.fieldName, row.access]))
    }),
  }
})
vi.mock("@/lib/contacts/person-document-store", () => ({
  loadPersonDocuments: vi.fn(),
  loadPersonDocument: vi.fn(),
  savePersonDocument: vi.fn(),
  contactIdsWithFin: vi.fn(),
}))

import { GET as LIST } from "@/app/api/v1/contracts/counterparties/route"
import { GET as COMPANY, PATCH as PATCH_COMPANY } from "@/app/api/v1/contracts/counterparties/companies/[id]/route"
import { GET as PERSON } from "@/app/api/v1/contracts/counterparties/people/[id]/route"
import { GET as IDENTITY, PUT as PUT_IDENTITY } from "@/app/api/v1/contracts/counterparties/people/[id]/identity/route"
import { prisma, logAudit } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"
import { readerHasModule } from "@/lib/org-module-check"
import { loadPersonDocuments, loadPersonDocument, savePersonDocument, contactIdsWithFin } from "@/lib/contacts/person-document-store"

type Fn = ReturnType<typeof vi.fn>
const db = prisma as unknown as Record<string, Record<string, Fn>>
const signIn = (role: string) => vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1", userId: "u-1", role, email: "x@x.az", name: "X" } as never)
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const list = async (q = "") => (await LIST(new NextRequest(`http://localhost:3000/api/v1/contracts/counterparties${q ? `?q=${encodeURIComponent(q)}` : ""}`))).json()

const DOC = { legalName: "Əliyev Kamran Rauf oğlu", kind: "id_card", fin: "5JK2P7Q", number: "AA 1234567", issuedAt: null, issuedBy: null, country: null, address: null }
const COMPANY_ROW = {
  id: "co-1", externalSource: null, name: "«Xəzər Logistika» MMC", voen: "1400000123", address: "Bakı, Nümunə pr. 21", director: "Rəna Məmmədova",
  phone: null, email: null, bankName: "Nümunə Bank", bankCode: null, bankAccount: "AZ00NUMU0000000000000000021", bankSwift: null, bankVoen: null, bankCorrAccount: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  signIn("manager")
  vi.mocked(readerHasModule).mockResolvedValue(true)
  db.contract.findMany.mockResolvedValue([
    { id: "c1", contractNumber: "2026-003", status: "active", valueAmount: 12000, currency: "AZN", startDate: new Date("2026-01-01"), endDate: new Date("2026-12-27"), autoRenew: false, companyId: "co-1", contactId: null },
    { id: "c2", contractNumber: "2026-014", status: "active", valueAmount: 7800, currency: "AZN", startDate: new Date("2026-12-02"), endDate: new Date("2027-12-01"), autoRenew: false, companyId: null, contactId: "ct-1" },
  ])
  db.contractMilestone.findMany.mockResolvedValue([])
  db.invoice.findMany.mockResolvedValue([{ contractId: "c1", status: "overdue", balanceDue: 450, currency: "AZN" }])
  db.company.findMany.mockResolvedValue([{ id: "co-1", name: "«Xəzər Logistika» MMC", voen: "1400000123" }])
  db.contact.findMany.mockResolvedValue([{ id: "ct-1", fullName: "Kamran Əliyev" }])
  db.fieldPermission.findMany.mockResolvedValue([])
  vi.mocked(loadPersonDocuments).mockResolvedValue(new Map([["ct-1", DOC as never]]))
  vi.mocked(contactIdsWithFin).mockResolvedValue([])
})

describe("GET /api/v1/contracts/counterparties", () => {
  it("is the contracts module's — contracts:read, not the CRM's companies", async () => {
    await list()
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1, 3)).toEqual(["contracts", "read"])
  })

  it("a company and a private person, a person's FİN by its last three signs only", async () => {
    const { data } = await list()
    expect(data.counterparties.map((l: { kind: string; name: string }) => `${l.kind}:${l.name}`)).toEqual(["company:«Xəzər Logistika» MMC", "person:Əliyev Kamran Rauf oğlu"])
    const person = data.counterparties[1]
    expect(person.finTail).toBe("••••P7Q")
    expect(JSON.stringify(data)).not.toContain("5JK2P7Q")
  })

  it("with Finance: the debt of each line; without it: no debt and no invoice is read", async () => {
    expect((await list()).data).toMatchObject({ debtShown: true, counterparties: [{ debt: [{ currency: "AZN", debt: 450 }] }, { debt: [] }] })
    vi.mocked(readerHasModule).mockResolvedValue(false)
    db.invoice.findMany.mockClear()
    const { data } = await list()
    expect(data.debtShown).toBe(false)
    expect(data.counterparties.every((l: { debt: unknown }) => l.debt === null)).toBe(true)
    expect(db.invoice.findMany).not.toHaveBeenCalled()
  })

  it("only this organization's contracts are read", async () => {
    await list()
    expect(db.contract.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: "org-1" })
  })

  it("search: part of a name, part of a VÖEN, or a whole FİN through the blind index", async () => {
    expect((await list("xəzər")).data.counterparties).toHaveLength(1)
    expect((await list("0000123")).data.counterparties).toHaveLength(1)
    vi.mocked(contactIdsWithFin).mockResolvedValue(["ct-1"])
    const byFin = (await list("5jk2p7q")).data.counterparties
    expect(byFin.map((l: { id: string }) => l.id)).toEqual(["ct-1"])
    expect(vi.mocked(contactIdsWithFin).mock.calls.at(-1)).toEqual(["org-1", "5JK2P7Q"])
    // part of a FİN finds nobody: it is never compared as text
    vi.mocked(contactIdsWithFin).mockClear()
    expect((await list("P7Q")).data.counterparties).toHaveLength(0)
    expect(contactIdsWithFin).not.toHaveBeenCalled()
  })
})

describe("a company's requisites", () => {
  beforeEach(() => db.company.findFirst.mockResolvedValue({ ...COMPANY_ROW }))

  it("only a company the organization has a contract with", async () => {
    db.company.findFirst.mockResolvedValue(null)
    const res = await COMPANY(new NextRequest("http://localhost:3000/x"), ctx("co-1"))
    expect(res.status).toBe(404)
    expect(db.company.findFirst.mock.calls[0][0].where).toMatchObject({ id: "co-1", organizationId: "org-1", contracts: { some: { organizationId: "org-1" } } })
  })

  it("a manager may change them; a salesperson reads them, every field closed", async () => {
    const manager = await (await COMPANY(new NextRequest("http://localhost:3000/x"), ctx("co-1"))).json()
    expect(manager.data).toMatchObject({ canEdit: true, locked: [], company: { name: "«Xəzər Logistika» MMC", director: "Rəna Məmmədova" } })
    signIn("sales")
    const sales = await (await COMPANY(new NextRequest("http://localhost:3000/x"), ctx("co-1"))).json()
    expect(sales.data.canEdit).toBe(false)
    expect(sales.data.locked).toContain("bankAccount")
  })

  it("a field closed to the role by field permissions is named as locked", async () => {
    db.fieldPermission.findMany.mockResolvedValue([{ fieldName: "bankAccount", access: "visible" }])
    const json = await (await COMPANY(new NextRequest("http://localhost:3000/x"), ctx("co-1"))).json()
    expect(json.data.locked).toEqual(["bankAccount"])
  })

  const patch = (body: unknown) => PATCH_COMPANY(new NextRequest("http://localhost:3000/x", { method: "PATCH", body: JSON.stringify(body) }), ctx("co-1"))

  it("writes only what changed, and the journal keeps what it was and what it became", async () => {
    db.company.updateMany.mockResolvedValue({ count: 1 })
    const res = await patch({ director: "Elnur Həsənov", name: "«Xəzər Logistika» MMC", bankAccount: "AZ00NUMU0000000000000000077" })
    expect(res.status).toBe(200)
    expect((await res.json()).data.changed).toEqual(["director", "bankAccount"])
    expect(db.company.updateMany.mock.calls[0][0]).toEqual({ where: { id: "co-1", organizationId: "org-1" }, data: { director: "Elnur Həsənov", bankAccount: "AZ00NUMU0000000000000000077" } })
    expect(vi.mocked(logAudit).mock.calls[0][5]).toMatchObject({
      oldValue: { director: "Rəna Məmmədova", bankAccount: "AZ00NUMU0000000000000000021" },
      newValue: { director: "Elnur Həsənov", bankAccount: "AZ00NUMU0000000000000000077" },
    })
  })

  it("refuses a field the role may not write by name, and writes nothing", async () => {
    db.fieldPermission.findMany.mockResolvedValue([{ fieldName: "bankAccount", access: "visible" }])
    const res = await patch({ director: "Elnur Həsənov", bankAccount: "AZ00NUMU0000000000000000077" })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: "FIELD_LOCKED", fields: ["bankAccount"] })
    expect(db.company.updateMany).not.toHaveBeenCalled()
  })

  it("a register outside the CRM owns a 1C company's name and address", async () => {
    db.company.findFirst.mockResolvedValue({ ...COMPANY_ROW, externalSource: "zeytun_1c" })
    const res = await patch({ address: "başqa ünvan" })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe("SOURCE_MANAGED")
    expect(db.company.updateMany).not.toHaveBeenCalled()
  })

  it("a VÖEN is ten digits; contracts write and companies write are both needed", async () => {
    expect((await (await patch({ voen: "12345" })).json()).code).toBe("INVALID_VOEN")
    expect(vi.mocked(requireAuth).mock.calls.at(-1)!.slice(1, 3)).toEqual(["contracts", "write"])
    signIn("support")
    expect((await patch({ director: "X" })).status).toBe(403)
  })
})

describe("a private person", () => {
  beforeEach(() => db.contact.findFirst.mockResolvedValue({ id: "ct-1", fullName: "Kamran Əliyev", phone: "+994501234567", email: null }))

  it("only a person the organization has a contract with as a private person", async () => {
    await PERSON(new NextRequest("http://localhost:3000/x"), ctx("ct-1"))
    expect(db.contact.findFirst.mock.calls[0][0].where).toMatchObject({ id: "ct-1", organizationId: "org-1", contracts: { some: { organizationId: "org-1", companyId: null } } })
  })

  it("the document whole to someone who may change contacts, «••••P7Q» to someone who only reads them", async () => {
    vi.mocked(loadPersonDocument).mockResolvedValue(DOC as never)
    const full = await (await IDENTITY(new NextRequest("http://localhost:3000/x"), ctx("ct-1"))).json()
    expect(full).toMatchObject({ canEdit: true, data: { masked: false, document: { fin: "5JK2P7Q" } } })
    signIn("viewer")
    const masked = await (await IDENTITY(new NextRequest("http://localhost:3000/x"), ctx("ct-1"))).json()
    expect(masked).toMatchObject({ canEdit: false, data: { masked: true, document: { fin: "••••P7Q" } } })
    expect(JSON.stringify(masked)).not.toContain("5JK2P7Q")
  })

  it("changing the document needs contacts write; a bad FİN is refused, nothing saved", async () => {
    const put = (document: unknown) => PUT_IDENTITY(new NextRequest("http://localhost:3000/x", { method: "PUT", body: JSON.stringify({ document }) }), ctx("ct-1"))
    expect((await put({ ...DOC, fin: "5JK2" })).status).toBe(400)
    expect(savePersonDocument).not.toHaveBeenCalled()
    expect((await put(DOC)).status).toBe(200)
    expect(vi.mocked(savePersonDocument).mock.calls[0].slice(0, 2)).toEqual(["org-1", "ct-1"])
    signIn("viewer")
    expect((await put(DOC)).status).toBe(403)
  })
})
