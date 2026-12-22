/**
 * What a visitor of a partner's site gets after the demo form carries the
 * partner's name (src/lib/demo-center/brand.ts; owner, 2026-12-21). The demo
 * itself is walked in demo-journey-walk.test.ts, the grant's live switches on
 * a real database in demo-center-db-constraints.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ sendEmail: vi.fn(), findDomain: vi.fn() }))
vi.mock("@/lib/email", () => ({ sendEmail: mocks.sendEmail }))
vi.mock("@/lib/prisma", () => ({ prisma: { orgMailDomain: { findFirst: mocks.findDomain } } }))
vi.mock("@/lib/rls-context", () => ({ runWithRlsBypass: (operation: () => unknown) => Promise.resolve().then(operation) }))

import { DEMO_BRAND_IDS, demoBrandOf, demoBrandText } from "@/lib/demo-center/brand"
import { sendDemoAccessEmail, sendDemoRequestPartnerNotification } from "@/lib/demo-center/email"
import { PROSPECT_TO_CLOSED_WON } from "@/lib/demo-center/journey"
import { DEMO_PARTNER_SITES } from "@/lib/demo-center/site-partner"

const brand = demoBrandOf("biznesdoktoru.az")!
const letter = {
  to: "leyla@narklinika.example",
  name: "Leyla <b>Həsənova</b>",
  company: "Nar Klinika",
  token: "t".repeat(43),
  moduleNames: [demoBrandText(PROSPECT_TO_CLOSED_WON.title, brand)],
  linkExpiresAt: new Date("2026-12-28T10:00:00Z"),
}
/** The words of a letter: the link's own address is not one of them. */
const words = (mail: { subject: string; html: string; text?: string }) =>
  `${mail.subject} ${mail.html} ${mail.text ?? ""}`.replace(/https?:\/\/[^\s"<]+/gu, "")

beforeEach(() => {
  vi.clearAllMocks()
  mocks.sendEmail.mockResolvedValue({ success: true })
  mocks.findDomain.mockResolvedValue(null)
})

describe("whose demo a request is", () => {
  it("is the partner's for every partner site, and LeadDrive's for anything else", () => {
    expect([...DEMO_BRAND_IDS].sort()).toEqual(Object.keys(DEMO_PARTNER_SITES).sort())
    for (const source of ["website", "instagram", "", null, undefined, "constructor", "BIZNESDOKTORU.AZ"]) expect(demoBrandOf(source)).toBeNull()
  })

  it.each([
    ["LeadDrive demosuna xoş gəlmisiniz.", "AI CRM demosuna xoş gəlmisiniz."],
    ["Nar Klinika, LeadDrive-a xoş gəlmisiniz.", "Nar Klinika, AI CRM-ə xoş gəlmisiniz."],
    ["Bu, LeadDrive-dır", "Bu, AI CRM-dir"],
    ["LeadDrive-ın öz AI agenti", "AI CRM-in öz AI agenti"],
    ["LeadDrive CRM-in bələdçili demosu", "AI CRM-in bələdçili demosu"],
    ["LeadDrive-da lidlər, LeadDrive-dan mesaj", "AI CRM-də lidlər, AI CRM-dən mesaj"],
    ["leaddrive.az / demo forması", "biznesdoktoru.az / demo forması"],
    ["Sayt: leaddrivecrm.org. Operatoru «FANUM» MMC-dir.", "Sayt: biznesdoktoru.az. Operatoru «Biznes Doktoru»-dir."],
  ])("says «%s» as «%s»", (own, partners) => {
    expect(demoBrandText(own, brand)).toBe(partners)
    expect(demoBrandText(partners, brand)).toBe(partners)
    expect(demoBrandText(own, null)).toBe(own)
  })
})

describe("the letter with the demo's link", () => {
  it("is from the partner and never names LeadDrive", async () => {
    await sendDemoAccessEmail({ ...letter, brand })

    const mail = mocks.sendEmail.mock.calls[0][0]
    expect(mail.fromName).toBe("Biznes Doktoru")
    expect(mail.subject).toBe("AI CRM demo — e-poçtunuzu təsdiqləyin")
    expect(mail.html).toContain(">Biznes Doktoru</div>")
    expect(mail.html).toContain("AI CRM demosunu istədiyiniz üçün təşəkkür edirik.")
    expect(mail.html).toContain("Leyla &lt;b&gt;Həsənova&lt;/b&gt;")
    expect(mail.html).toContain(`/demo-access/${letter.token}`)
    expect(words(mail)).not.toMatch(/lead\s?drive/iu)
    // No proven domain: from the shared address, for no organisation.
    expect(mail.organizationId).toBeUndefined()
  })

  it("leaves from the partner's own address once an organisation has proven the site's domain", async () => {
    mocks.findDomain.mockResolvedValue({ organizationId: "org-partner" })
    await sendDemoAccessEmail({ ...letter, brand })

    expect(mocks.findDomain.mock.calls[0][0].where).toEqual({ domain: "biznesdoktoru.az", status: "verified", organization: { isActive: true } })
    const mail = mocks.sendEmail.mock.calls[0][0]
    expect(mail.organizationId).toBe("org-partner")
    // That organisation's staff read its mail log: the link that opens the demo must not be in it.
    expect(mail.oneTimeLink).toBe(true)
  })

  it("still goes out when the domain could not be read", async () => {
    mocks.findDomain.mockRejectedValue(new Error("db down"))
    await sendDemoAccessEmail({ ...letter, brand })
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({ to: letter.to, fromName: "Biznes Doktoru" })
  })

  it("is LeadDrive's own letter, word for word, without a partner", async () => {
    await sendDemoAccessEmail(letter)
    const mail = mocks.sendEmail.mock.calls[0][0]
    expect(mail.subject).toBe("LeadDrive demo — e-poçtunuzu təsdiqləyin")
    expect(mail.html).toContain(">LeadDrive</div>")
    expect(mail.html).toContain("LeadDrive demosunu istədiyiniz üçün təşəkkür edirik.")
    expect(mail).not.toHaveProperty("fromName")
    expect(mocks.findDomain).not.toHaveBeenCalled()
  })
})

it("the partner's own notice of a request carries the partner's name too", async () => {
  await sendDemoRequestPartnerNotification({
    to: "partner@example.az", site: "biznesdoktoru.az", company: "Nar Klinika", name: "Leyla", email: letter.to, phone: null, at: new Date("2026-12-21T08:05:00Z"),
  })
  const mail = mocks.sendEmail.mock.calls[0][0]
  expect(mail.fromName).toBe("Biznes Doktoru")
  expect(words(mail)).not.toMatch(/lead\s?drive/iu)
})
