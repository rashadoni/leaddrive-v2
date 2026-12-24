/**
 * POST /api/finance/payables/read-file — «Счёт поставщика из файла» (owner 2026-12-21). The supplier's file goes to
 * Claude through the organization's AI door and comes back field by field, each checked. Nothing is written. Prisma,
 * the session and Claude are stand-ins: what is checked is what reaches the model and what the answer says.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const db = vi.hoisted(() => ({
  organization: { findUnique: vi.fn() },
  company: { findMany: vi.fn() },
  bill: { create: vi.fn(), update: vi.fn() },
  billFile: { create: vi.fn() },
}))
vi.mock("@/lib/prisma", () => ({ prisma: db, logAudit: vi.fn() }))
vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn((v: unknown) => v instanceof NextResponse),
}))
/** The organization's own levels for its roles («Настройки → Роли»); null — the built-in matrix. */
const roleAccess = vi.hoisted(() => ({ map: null as Record<string, Record<string, string>> | null }))
vi.mock("@/lib/role-access-server", () => ({ orgRoleAccess: () => roleAccess.map }))
const create = vi.fn()
const readPhoto = vi.hoisted(() => vi.fn())
vi.mock("@/lib/ai/photo-read", () => ({ readPhoto }))
vi.mock("@/lib/ai/gateway/anthropic", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/gateway/anthropic")>()
  return { ...real, anthropicFor: vi.fn(async () => ({ messages: { create } })) }
})

import { POST } from "@/app/api/finance/payables/read-file/route"
import { requireAuth } from "@/lib/api-auth"
import { anthropicFor, AiUnavailableError } from "@/lib/ai/gateway/anthropic"
import { aiRefusalText } from "@/lib/ai/gateway/refusal-text"

const ORG = "org-1"
let user = 0

function answer(input: Record<string, unknown>) {
  create.mockResolvedValueOnce({ content: [{ type: "tool_use", id: "t1", name: "bill", input }], usage: { input_tokens: 1, output_tokens: 1 } })
}
function post(file?: File, headers: Record<string, string> = {}) {
  const form = new FormData()
  if (file) form.set("file", file)
  return POST(new NextRequest("http://localhost:3000/api/finance/payables/read-file", { method: "POST", body: form, headers }), undefined as never)
}
const pdf = (name = "hesab.pdf") => new File([Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF")], name, { type: "application/pdf" })
const photo = (bytes = 64) => new File([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(bytes)])], "hesab.jpg", { type: "image/jpeg" })
const BILL = {
  vendorName: "«Nümunə Təchizat» MMC", vendorVoen: "1234567890", billNumber: "NT-2026/118", issueDate: "2026-12-18",
  totalAmount: "2360.00", vatAmount: "360.00", currency: "AZN", title: "Ofis ləvazimatları",
}

beforeEach(() => {
  vi.clearAllMocks()
  create.mockReset()
  readPhoto.mockReset()
  // each test is its own person: the read is limited to six a minute per person
  vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: `user-${++user}`, role: "manager", email: "m@x.az", name: "M" } as never)
  db.organization.findUnique.mockResolvedValue({ name: "Nümunə Texnologiya", settings: { invoice: { companyName: "Nümunə Texnologiya MMC", companyVoen: "1700000001" } } })
  db.company.findMany.mockReset()
  db.company.findMany.mockResolvedValue([])
  roleAccess.map = null
})

describe("reading a supplier's bill from a file", () => {
  it("a PDF goes to Claude as a document, under finance:write, and comes back field by field", async () => {
    answer(BILL)
    const res = await post(pdf())
    expect(res.status).toBe(200)
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1, 3)).toEqual(["finance", "write"])
    expect(vi.mocked(anthropicFor).mock.calls[0].slice(0, 2)).toEqual([ORG, "finance-bills"])
    const request = create.mock.calls[0][0]
    expect(request.messages[0].content[0]).toMatchObject({ type: "document", source: { media_type: "application/pdf" } })
    expect(request.tool_choice).toEqual({ type: "tool", name: "bill" })
    // the buyer is named, so that its own name and VÖEN are never returned as the supplier's
    expect(request.system).toContain("Nümunə Texnologiya MMC")
    expect(request.system).toContain("1700000001")
    expect(await res.json()).toEqual({ data: { values: BILL, gaps: { dueDate: "absent" }, vendor: null } })
    // nothing is written by the reading
    expect(db.bill.create).not.toHaveBeenCalled()
    expect(db.billFile.create).not.toHaveBeenCalled()
  })

  it("a photo goes to the photo reader, and a refusal there is told as any other", async () => {
    readPhoto.mockResolvedValueOnce(BILL)
    const res = await post(photo())
    expect((await res.json()).data.values).toEqual(BILL)
    expect(readPhoto.mock.calls[0][0]).toMatchObject({ orgId: ORG, feature: "finance-bills", photo: { mime: "image/jpeg" } })
    expect(create).not.toHaveBeenCalled()
    readPhoto.mockRejectedValueOnce(new AiUnavailableError("budget_exceeded"))
    expect((await post(photo())).status).toBe(503)
    readPhoto.mockRejectedValueOnce(new Error("photo not read (OpenAI HTTP 500)"))
    expect((await post(photo())).status).toBe(502)
  })

  it("finds the supplier's card by the VÖEN the file names, and by nothing looser than the very same name", async () => {
    answer(BILL)
    db.company.findMany.mockResolvedValueOnce([{ id: "c-9", name: "Nümunə Təchizat MMC" }])
    expect((await (await post(pdf())).json()).data.vendor).toEqual({ id: "c-9", name: "Nümunə Təchizat MMC" })
    expect(db.company.findMany.mock.calls[0][0].where).toEqual({ organizationId: ORG, voen: "1234567890" })

    // no card with that VÖEN: the same name in other quotes and capitals is the same company; a longer name is not
    answer(BILL)
    db.company.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "c-1", name: "Nümunə Təchizat Plus MMC" }, { id: "c-2", name: "\"NÜMUNƏ TƏCHİZAT\" MMC" }])
    expect((await (await post(pdf())).json()).data.vendor).toEqual({ id: "c-2", name: "\"NÜMUNƏ TƏCHİZAT\" MMC" })

    // two cards with the VÖEN, or two of the same name: nobody is chosen for the person
    answer(BILL)
    db.company.findMany.mockResolvedValueOnce([{ id: "a", name: "A" }, { id: "b", name: "B" }]).mockResolvedValueOnce([{ id: "c-2", name: "Nümunə Təchizat MMC" }, { id: "c-3", name: "«Nümunə Təchizat» MMC" }])
    expect((await (await post(pdf())).json()).data.vendor).toBeNull()
  })

  it("a role the organization closed companies to gets the name only: no card is looked for", async () => {
    roleAccess.map = { manager: { companies: "none" } }
    answer(BILL)
    db.company.findMany.mockResolvedValue([{ id: "c-9", name: "Nümunə Təchizat MMC" }])
    const body = await (await post(pdf())).json()
    expect(body.data.values.vendorName).toBe("«Nümunə Təchizat» MMC")
    expect(body.data.vendor).toBeNull()
    expect(db.company.findMany).not.toHaveBeenCalled()
  })

  it("never returns the reader's own company as the supplier", async () => {
    answer({ ...BILL, vendorName: "Nümunə Texnologiya MMC", vendorVoen: "1700000001" })
    const body = await (await post(pdf())).json()
    expect(body.data.values.vendorName).toBeUndefined()
    expect(body.data.values.vendorVoen).toBeUndefined()
    expect(body.data.gaps.vendorName).toBe("absent")
  })

  it("says which values the file gave in a form that cannot be used, and leaves them out", async () => {
    answer({ vendorName: "«Nümunə Kağız» MMC", totalAmount: "min yüz səksən", issueDate: "31.02.2026", billNumber: "NK-441" })
    const body = await (await post(pdf())).json()
    expect(body.data.values).toEqual({ vendorName: "«Nümunə Kağız» MMC", billNumber: "NK-441" })
    expect(body.data.gaps).toMatchObject({ totalAmount: "unreadable", issueDate: "unreadable", dueDate: "absent" })
  })

  it("refuses what is not a bill's file before Claude is asked", async () => {
    const cases: Array<[File | undefined, number, string]> = [
      [undefined, 400, "NO_FILE"],
      [new File([], "hesab.pdf", { type: "application/pdf" }), 400, "FILE_EMPTY"],
      [new File([Buffer.from("PK\u0003\u0004 a Word file")], "hesab.pdf", { type: "application/pdf" }), 400, "FILE_TYPE"],
      [new File([Buffer.from("just words")], "hesab.pdf"), 400, "FILE_TYPE"],
      [photo(5 * 1024 * 1024), 413, "IMAGE_TOO_BIG"],
    ]
    for (const [file, status, code] of cases) {
      const res = await post(file)
      expect([res.status, (await res.json()).code]).toEqual([status, code])
    }
    expect(create).not.toHaveBeenCalled()
  })

  it("a file with no bill in it is said to be so", async () => {
    answer({})
    const res = await post(pdf())
    expect([res.status, (await res.json()).code]).toEqual([422, "NOTHING_READ"])
  })

  it("says in the reader's language why Da Vinci is not there, and that the file was not read when Claude fails", async () => {
    vi.mocked(anthropicFor).mockRejectedValueOnce(new AiUnavailableError("budget_exceeded"))
    const refused = await post(pdf(), { cookie: "NEXT_LOCALE=az" })
    const said = await refused.json()
    expect([refused.status, said.code]).toEqual([503, "AI_UNAVAILABLE"])
    expect(said.error).toBe(aiRefusalText("budget_exceeded", "az"))

    create.mockRejectedValueOnce(new Error("upstream"))
    const failed = await post(pdf())
    expect([failed.status, (await failed.json()).code]).toEqual([502, "READ_FAILED"])
  })

  it("takes six files a minute from one person", async () => {
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) {
      answer(BILL)
      statuses.push((await post(pdf())).status)
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429])
  })
})
