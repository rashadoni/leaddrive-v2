/**
 * POST /api/v1/contract-templates/import-docx — a template page's text from the company's own Word contract
 * (owner 2026-12-03, mock «Шаблон из Word» — «Давай»).
 *
 * The file is a real .docx (fixtures/docx-builder.ts) read by the real mammoth; only the session and the two reads
 * of «Наши реквизиты» are stood in. What is checked: the same refusals as a contract's Word import, our own
 * requisites in a filled contract becoming our side's fields, and that the route writes nothing — the template
 * is saved only by «Сохранить шаблон».
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"
import { docx, para, run, table } from "./fixtures/docx-builder"

const mockOrgFind = vi.fn()
const mockAccounts = vi.fn()
const mockOrgHasModule = vi.fn()
const mockCheckRateLimit = vi.fn()
const writes = vi.fn()

vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy(
    {
      organization: { findUnique: (...a: unknown[]) => mockOrgFind(...a) },
      bankAccount: { findMany: (...a: unknown[]) => mockAccounts(...a) },
    } as Record<string, unknown>,
    {
      // Any other table touched is caught here: a read answers nothing, a write — a template created — is recorded.
      get: (target, key: string) =>
        target[key] ??
        new Proxy({}, {
          get: (_t, op: string) => async (...a: unknown[]) => {
            // the organisation's data key is made on its first request by the tenant context, not by this route
            if (/^(create|update|upsert|delete)/u.test(op) && key !== "tenantDataKey") writes(key, op, ...a)
            return op === "findMany" ? [] : null
          },
        }),
    },
  ),
}))

vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: (r: unknown) => r instanceof NextResponse,
  orgHasModule: (...a: unknown[]) => mockOrgHasModule(...a),
  moduleDisabledResponse: vi.fn((m: string) => NextResponse.json({ error: `Module ${m} is not enabled` }, { status: 403 })),
}))

vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => mockCheckRateLimit(...a) }))

import { POST } from "@/app/api/v1/contract-templates/import-docx/route"
import { requireAuth } from "@/lib/api-auth"

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

function request(bytes: Uint8Array | Buffer, name = "Xidmət müqaviləsi.docx", type = DOCX_MIME, column?: string) {
  const form = new FormData()
  form.append("file", new File([bytes as BlobPart], name, { type }))
  if (column !== undefined) form.append("column", column)
  return new NextRequest("http://localhost/api/v1/contract-templates/import-docx", { method: "POST", body: form })
}

const FILLED = () =>
  docx({
    body: [
      para([run("XİDMƏT MÜQAVİLƏSİ № 7/2026", { bold: true })], { align: "center" }),
      para("Bakı şəhəri\t\t\t«___» ________ 2026-cı il"),
      para("«Nümunə Texnologiya» MMC (VÖEN 1234567891), direktor ____________ şəxsində, bundan sonra — «İcraçı», bir tərəfdən, və ____________, bundan sonra — «Sifarişçi», digər tərəfdən, bu müqaviləni bağladılar."),
      para([run("1. Müqavilənin predmeti", { bold: true })]),
      para("1.1. İcraçı xidməti ____ iş günü ərzində göstərir."),
    ],
  })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1", userId: "user-1", role: "manager", email: "m@e.com", name: "M" } as never)
  mockOrgHasModule.mockResolvedValue(true)
  mockCheckRateLimit.mockReturnValue(true)
  mockOrgFind.mockResolvedValue({
    name: "Nümunə",
    settings: { invoice: { companyName: "«Nümunə Texnologiya» MMC", companyVoen: "1234567891", bankAccount: "AZ21NABZ00000000137010001944" } },
  })
  mockAccounts.mockResolvedValue([])
})

describe("POST /api/v1/contract-templates/import-docx", () => {
  it("answers the draft of the page and writes nothing", async () => {
    const res = await POST(request(await FILLED()))
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.fileName).toBe("Xidmət müqaviləsi.docx")
    expect(data.name).toBe("Xidmət müqaviləsi")
    expect(data.contractType).toBe("service_agreement")
    expect(data.roles).toEqual(["İcraçı", "Sifarişçi"])
    // our name and VÖEN as «Наши реквизиты» write them: we are the first party, and the page says by what
    expect(data.role).toBe("a")
    expect(data.roleBy).toBe("«Nümunə Texnologiya» MMC")
    // a manager reads with the requisites but may not change them: the page sends him to the administrator
    expect(data.requisites).toEqual({ filled: true, editable: false })
    const parts = data.places.map((p: { text: string; choice: unknown }) => [p.text, p.choice])
    expect(parts).toContainEqual(["«Nümunə Texnologiya» MMC", { kind: "side", side: "a", part: "name" }])
    expect(parts).toContainEqual(["1234567891", { kind: "side", side: "a", part: "voen" }])
    expect(parts).toContainEqual(["7/2026", { kind: "field", field: "contract_number" }])
    expect(data.clauses[0].body).toMatch(/^№ \{\{__w\d+\}\}\n\nBakı şəhəri, \{\{__w\d+\}\}\n\n/u)
    expect(mockOrgFind).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "org-1" } }))
    expect(writes).not.toHaveBeenCalled()
  })

  it("an ordinary contract carries no warning", async () => {
    const { data } = await (await POST(request(await FILLED()))).json()
    expect([data.columns, data.extraParties, data.unnamed]).toEqual([null, [], []])
  })

  it("a contract typed in two columns: the left one is read and the answer says so; `column` reads the other, or both together (2026-12-08)", async () => {
    const file = await docx({
      body: [
        table([
          ["XİDMƏT MÜQAVİLƏSİ № ______", "SERVICE AGREEMENT No. ______"],
          ["Bakı şəhəri, «___» ________ 2026-cı il", "Baku, «___» ________ 2026"],
          [
            "«Nümunə Texnologiya» MMC (bundan sonra — «İcraçı»), direktor ______ şəxsində, bir tərəfdən, və ______ (bundan sonra — «Sifarişçi»), digər tərəfdən, bu müqaviləni bağladılar:",
            "Numune Technology LLC, hereinafter referred to as the “Contractor”, represented by its director ______, on the one part, and ______, hereinafter referred to as the “Customer”, on the other part, have concluded this agreement:",
          ],
          ["1. Müqavilənin predmeti", "1. Subject of the agreement"],
          ["1.1. İcraçı Sifarişçiyə məsləhət xidmətləri göstərir.", "1.1. The Contractor renders consulting services to the Customer."],
          ["2. Qiymət", "2. Price"],
          ["2.1. Xidmətlərin dəyəri ______ manatdır.", "2.1. The price of the services is ______ manats."],
        ]),
      ],
    })
    const left = (await (await POST(request(file))).json()).data
    expect(left.columns).toEqual({ samples: ["XİDMƏT MÜQAVİLƏSİ № ______", "SERVICE AGREEMENT No. ______"], taken: 0 })
    expect(left.clauses.map((c: { title: string }) => c.title)).toEqual(["XİDMƏT MÜQAVİLƏSİ", "1. Müqavilənin predmeti", "2. Qiymət"])
    expect((await (await POST(request(file, "Xidmət müqaviləsi.docx", DOCX_MIME, "0"))).json()).data).toEqual(left)
    // our name as «Наши реквизиты» write it is found in the column that has it
    expect(left.roleBy).toBe("«Nümunə Texnologiya» MMC")

    const right = (await (await POST(request(file, "Müqavilə.docx", DOCX_MIME, "1"))).json()).data
    expect(right.columns.taken).toBe(1)
    expect(right.name).toBe("Service agreement")
    expect(right.clauses.map((c: { body: string }) => c.body).join("\n")).not.toMatch(/bundan sonra|Xidmətlərin/u)

    // both together, at the person's word: one text of both languages, and the answer says so
    const whole = (await (await POST(request(file, "Müqavilə.docx", DOCX_MIME, "whole"))).json()).data
    expect(whole.columns.taken).toBeNull()
    expect(whole.clauses.map((c: { body: string }) => c.body).join("\n")).toContain("— 1.1. The Contractor renders")

    // anything else in `column` is nothing asked
    const odd = (await (await POST(request(file, "Müqavilə.docx", DOCX_MIME, "2"))).json()).data
    expect(odd.columns.taken).toBe(0)
    expect(writes).not.toHaveBeenCalled()
  })

  it("without «Наши реквизиты» the side is a guess, and the answer says the admin may fill them", async () => {
    vi.mocked(requireAuth).mockResolvedValueOnce({ orgId: "org-1", userId: "user-1", role: "admin", email: "a@e.com", name: "A" } as never)
    // the organization's name in the CRM is not in the file either
    mockOrgFind.mockResolvedValueOnce({ name: "Kaspi Group", settings: {} })
    const res = await POST(request(await FILLED()))
    const { data } = await res.json()
    expect(data.roleBy).toBeNull()
    expect(data.role).toBe("a")
    expect(data.requisites).toEqual({ filled: false, editable: true })
  })

  it("refuses what is not a .docx, a file over 10 MB, a damaged one and an empty one in its own words", async () => {
    const notWord = await POST(request(Buffer.from("PDF"), "contract.pdf", "application/pdf"))
    expect(notWord.status).toBe(400)
    expect((await notWord.json()).code).toBe("UNSUPPORTED_FILE")

    const big = await POST(request(new Uint8Array(10 * 1024 * 1024 + 1)))
    expect(big.status).toBe(413)
    expect((await big.json()).code).toBe("FILE_TOO_LARGE")

    const damaged = await POST(request(Buffer.from("PK\u0003\u0004 not really a zip")))
    expect(damaged.status).toBe(400)
    expect((await damaged.json()).code).toBe("PARSE_FAILED")

    const empty = await POST(request(await docx({ body: [para("   ")] })))
    expect(empty.status).toBe(400)
    expect((await empty.json()).code).toBe("EMPTY_DOCUMENT")
  })

  it("a person without contracts, a company without the module, too many files in a minute", async () => {
    vi.mocked(requireAuth).mockResolvedValueOnce(NextResponse.json({ error: "Forbidden" }, { status: 403 }) as never)
    expect((await POST(request(await FILLED()))).status).toBe(403)

    mockOrgHasModule.mockResolvedValueOnce(false)
    expect((await POST(request(await FILLED()))).status).toBe(403)

    mockCheckRateLimit.mockReturnValueOnce(false)
    const limited = await POST(request(await FILLED()))
    expect(limited.status).toBe(429)
    expect((await limited.json()).code).toBe("RATE_LIMITED")
    expect(mockCheckRateLimit).toHaveBeenCalledWith("template-docx-import:org-1:user-1", { maxRequests: 5, windowMs: 60_000 })
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1, 3)).toEqual(["contracts", "write"])
  })
})
