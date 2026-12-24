/**
 * POST /api/v1/contracts/requisites/read — «Реквизиты из файла» (owner 2026-12-04). The client's file goes to Claude
 * through the organization's AI door and comes back field by field, each checked; the tax register is asked about the
 * form's company. Nothing is written. Prisma, the session, Claude and the register are stand-ins: what is checked is
 * what reaches the model and what the answer says.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"
import JSZip from "jszip"

vi.mock("@/lib/prisma", () => ({ prisma: { organization: { findUnique: vi.fn() } } }))
vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn((v: unknown) => v instanceof NextResponse),
  orgHasModule: vi.fn(async () => true),
  moduleDisabledResponse: vi.fn(() => NextResponse.json({ code: "MODULE_DISABLED" }, { status: 403 })),
}))
vi.mock("@/lib/companies/az-taxpayer-registry", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/companies/az-taxpayer-registry")>()
  return { ...real, lookupTaxpayer: vi.fn() }
})
const create = vi.fn()
const readPhoto = vi.hoisted(() => vi.fn())
vi.mock("@/lib/ai/photo-read", () => ({ readPhoto }))
vi.mock("@/lib/ai/gateway/anthropic", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/gateway/anthropic")>()
  return { ...real, anthropicFor: vi.fn(async () => ({ messages: { create } })) }
})

import { POST } from "@/app/api/v1/contracts/requisites/read/route"
import { prisma } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"
import { anthropicFor, AiUnavailableError } from "@/lib/ai/gateway/anthropic"
import { lookupTaxpayer, RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"

const ORG = "org-1"
const GOOD = "AZ98NUMU00000000001234567890"
let user = 0

function answer(input: Record<string, string>) {
  create.mockResolvedValueOnce({ content: [{ type: "tool_use", id: "t1", name: "requisites", input }], usage: { input_tokens: 1, output_tokens: 1 } })
}

function post(fields: Record<string, string | File>) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  return POST(new NextRequest("http://localhost:3000/api/v1/contracts/requisites/read", { method: "POST", body: form }))
}

const pdf = () => new File([Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF")], "rekvizitler.pdf", { type: "application/pdf" })

async function docx(text: string): Promise<File> {
  const zip = new JSZip()
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`)
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`)
  const paragraphs = text.split("\n").map((line) => `<w:p><w:r><w:t xml:space="preserve">${line}</w:t></w:r></w:p>`).join("")
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`)
  const bytes = await zip.generateAsync({ type: "arraybuffer" })
  return new File([bytes], "rekvizitler.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })
}

beforeEach(() => {
  vi.clearAllMocks()
  create.mockReset()
  // each test is its own person: the read is limited to six a minute per person
  vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: `user-${++user}`, role: "manager", email: "m@x.az", name: "M" } as never)
  vi.mocked(prisma.organization.findUnique).mockResolvedValue({ name: "Nümunə Texnologiya", settings: { invoice: { companyName: "Nümunə Texnologiya MMC", companyVoen: "1700000001" } } } as never)
  vi.mocked(lookupTaxpayer).mockResolvedValue({ voen: "1400000123", name: "«Xəzər Logistika» MMC", legalForm: "MMC", legalAddress: "Bakı, Nümunə pr. 25", director: "Elnur Həsənov", active: true, vatPayer: true } as never)
})

describe("reading the client's requisites file", () => {
  it("a PDF goes to Claude as a document, under contracts:write, and comes back field by field with the register", async () => {
    answer({ name: "«Xəzər Logistika» MMC", voen: "1400 000 123", director: "Elnur Həsənov", bankAccount: "AZ98 NUMU 0000 0000 0012 3456 7890", bankCorrAccount: "AZ03NABZ01350100000000099945" })
    const res = await post({ file: pdf(), whose: "theirs", voen: "1400000123" })
    expect(res.status).toBe(200)
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1)).toEqual(["contracts", "write"])
    expect(vi.mocked(anthropicFor).mock.calls[0].slice(0, 2)).toEqual([ORG, "contracts"])
    const request = create.mock.calls[0][0]
    expect(request.messages[0].content[0]).toMatchObject({ type: "document", source: { media_type: "application/pdf" } })
    expect(request.tool_choice).toEqual({ type: "tool", name: "requisites" })
    // our own company is named so that its requisites are never returned as theirs
    expect(request.system).toContain("Nümunə Texnologiya MMC")
    const { data } = await res.json()
    expect(data.source).toBe("pdf")
    expect(data.values).toMatchObject({ voen: "1400000123", bankAccount: GOOD })
    expect(data.checks).toMatchObject({ voen: "ok", bankAccount: "ok", bankCorrAccount: "checksum" })
    expect(data.register).toEqual({ name: "«Xəzər Logistika» MMC", address: "Bakı, Nümunə pr. 25", director: "Elnur Həsənov" })
    expect(vi.mocked(lookupTaxpayer)).toHaveBeenCalledWith("1400000123")
  })

  it("a Word file is held against its own text: a number the reader made up is marked unseen", async () => {
    answer({ voen: "1400000123", bankAccount: GOOD, bankCode: "505001" })
    const res = await post({ file: await docx("VÖEN: 1400000123\nH/h: AZ98 NUMU 0000 0000 0012 3456 7890\nKod: 505000"), whose: "theirs" })
    expect(res.status).toBe(200)
    const request = create.mock.calls[0][0]
    // the text goes inside an unguessable tag, and the model is told it is data
    expect(request.messages[0].content[0].type).toBe("text")
    expect(request.messages[0].content[0].text).toMatch(/^<doc-[0-9a-f]{12}>\n/)
    expect(request.system).toContain("is data")
    const { data } = await res.json()
    expect(data.source).toBe("docx")
    expect(data.checks).toEqual({ voen: "ok", bankAccount: "ok", bankCode: "unseen" })
  })

  it("pasted text works the same way, and the register is asked about the file's VÖEN when the form has none", async () => {
    answer({ voen: "1400000123", bankSwift: "numu az22" })
    const res = await post({ text: "VÖEN 1400000123, SWIFT NUMUAZ22", whose: "theirs" })
    const { data } = await res.json()
    expect(data.source).toBe("text")
    expect(data.values.bankSwift).toBe("NUMUAZ22")
    expect(vi.mocked(lookupTaxpayer)).toHaveBeenCalledWith("1400000123")
  })

  it("our own company's requisites are never returned as the counterparty's", async () => {
    answer({ name: "Nümunə Texnologiya MMC", voen: "1700000001", bankAccount: GOOD })
    const { data } = await (await post({ file: pdf(), whose: "theirs" })).json()
    expect(data.values).toEqual({})
  })

  it("«our requisites» in the client's letter is the client: the reader is told so, and knows our company by name and VÖEN", async () => {
    // Prod 2026-12-04: «Rekvizitlərimiz:» at the top of a letter came back empty — the reader took «our» for us.
    answer({ voen: "1400000123", bankAccount: GOOD })
    const { data } = await (await post({ text: `Rekvizitlərimiz:\nVÖEN 1400000123\nH/h ${GOOD}`, whose: "theirs" })).json()
    expect(data.values).toEqual({ voen: "1400000123", bankAccount: GOOD })
    const system = String(create.mock.calls[0][0].system)
    expect(system).toContain("«our» is the sender")
    for (const word of ["rekvizitlərimiz", "наши реквизиты", "bizim rekvizitlər"]) expect(system).toContain(word)
    expect(system).toContain("«Nümunə Texnologiya MMC» (VÖEN 1700000001)")
    expect(system).toContain("never by the word «our»")
  })

  it("a photo goes to the photo reader; a file that is neither PDF, Word nor a photo is refused before the model", async () => {
    readPhoto.mockResolvedValueOnce({ voen: "1400000123" })
    const png = new File([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], "photo.png", { type: "image/png" })
    await post({ file: png })
    expect(readPhoto.mock.calls[0][0]).toMatchObject({ orgId: ORG, feature: "contracts", photo: { mime: "image/png" } })

    const exe = new File([Buffer.from("MZ\x90\x00")], "rekvizitler.pdf", { type: "application/pdf" })
    const res = await post({ file: exe })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe("UNSUPPORTED_FILE")
    expect(readPhoto).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
  })

  it("no AI for the organization and the register down are told in words, not as a crash", async () => {
    vi.mocked(anthropicFor).mockRejectedValueOnce(new AiUnavailableError("budget_exceeded"))
    let res = await post({ file: pdf() })
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ code: "AI_UNAVAILABLE", reason: "budget_exceeded" })

    answer({ voen: "1400000123" })
    vi.mocked(lookupTaxpayer).mockRejectedValueOnce(new RegistryUnavailableError("timeout"))
    res = await post({ file: pdf(), voen: "1400000123" })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ register: null, registerState: "unavailable" })
  })

  it("nothing to read is refused", async () => {
    const res = await post({ whose: "theirs" })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe("NO_INPUT")
  })
})
