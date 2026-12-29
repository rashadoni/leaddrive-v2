/**
 * A contract's own events in the bell speak the reader's language (owner 2026-12-02: «Contract
 * fully signed» came in English to an Azerbaijani team). The words are in
 * src/lib/contract-lifecycle/notification-text.ts, the reader's language is read by
 * src/lib/contract-lifecycle/recipient-locales.ts — their own, else the organization's.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({
  organization: { findUnique: vi.fn() },
  user: { findMany: vi.fn() },
}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))

import { contractEventNotice, type ContractEvent } from "@/lib/contract-lifecycle/notification-text"
import { recipientLocales } from "@/lib/contract-lifecycle/recipient-locales"

const EVENTS: ContractEvent[] = ["signed", "document_signed", "declined", "approval_requested", "approved", "rejected"]
const input = { contract: "Xidmət müqaviləsi", subject: "Əlavə № 1", signer: "Fərid Kaspiyev" }

describe("what a contract's event says", () => {
  it("in Azerbaijani and Russian there is no English left, and each names what it is about", () => {
    for (const locale of ["az", "ru"] as const) {
      for (const event of EVENTS) {
        const notice = contractEventNotice(locale, event, input)
        const text = `${notice.title} ${notice.message}`
        expect(text, `${locale} ${event}`).not.toMatch(/\b(Contract|Document|signed|approved|rejected|declined|Approval)\b/)
        expect(text, `${locale} ${event}`).toContain(event === "document_signed" ? "Əlavə № 1" : "Xidmət müqaviləsi")
      }
    }
    expect(contractEventNotice("az", "signed", input)).toEqual({
      title: "Müqavilə imzalandı: Xidmət müqaviləsi",
      message: "Bütün tərəflər imzaladı. «Xidmət müqaviləsi» müqaviləsi qüvvəyə mindi.",
    })
    expect(contractEventNotice("ru", "declined", input).message).toBe("Подписант Fərid Kaspiyev отказывается подписывать договор «Xidmət müqaviləsi».")
    expect(contractEventNotice("en", "approval_requested", input).title).toBe("Approval requested: Xidmət müqaviləsi")
  })

  it("the routes that write these events no longer carry English words of their own", () => {
    const routes = [
      "src/app/api/v1/sign/[token]/route.ts",
      "src/app/api/v1/sign/[token]/decline/route.ts",
      "src/app/api/v1/contracts/[id]/approvals/[order]/route.ts",
      "src/app/api/v1/contracts/[id]/submit-for-approval/route.ts",
    ]
    for (const route of routes) {
      const code = readFileSync(path.join(process.cwd(), route), "utf8")
      // the words a person reads, not the comments: a string or template literal
      expect(code, route).not.toMatch(/[`"'](?:Document fully signed|Contract fully signed|Approval requested|Contract approved|Contract rejected|Contract declined)[:`"']|has declined the e-signature/)
    }
    // Where the words come from: the signing routes and DocuSign share one place to say them.
    for (const writer of ["src/lib/esign/contract-completion.ts", ...routes.slice(2)]) {
      expect(readFileSync(path.join(process.cwd(), writer), "utf8"), writer).toContain("contractEventNotice(")
    }
  })
})

describe("the reader's language", () => {
  beforeEach(() => {
    db.organization.findUnique.mockReset()
    db.user.findMany.mockReset()
  })

  it("is the person's own, else the organization's — also for somebody not found", async () => {
    db.organization.findUnique.mockResolvedValue({ settings: { language: "az" } })
    db.user.findMany.mockResolvedValue([{ id: "u-en", preferredLanguage: "en" }, { id: "u-none", preferredLanguage: null }])
    const localeOf = await recipientLocales("org-1", ["u-en", "u-none", "u-en"])
    expect([localeOf("u-en"), localeOf("u-none"), localeOf("u-gone")]).toEqual(["en", "az", "az"])
    // one read for all the readers, inside the organization
    expect(db.user.findMany).toHaveBeenCalledTimes(1)
    expect(db.user.findMany.mock.calls[0][0].where).toEqual({ organizationId: "org-1", id: { in: ["u-en", "u-none"] } })
  })

  it("never fails the route: a failed read falls back to the organization's language, then to the default", async () => {
    db.organization.findUnique.mockResolvedValue({ settings: { language: "az" } })
    db.user.findMany.mockRejectedValue(new Error("down"))
    expect((await recipientLocales("org-1", ["u-1"]))("u-1")).toBe("az")

    db.organization.findUnique.mockImplementation(() => { throw new TypeError("no table") })
    db.user.findMany.mockResolvedValue([{ id: "u-1", preferredLanguage: null }])
    expect((await recipientLocales("org-1", ["u-1"]))("u-1")).toBe("ru")
  })
})
