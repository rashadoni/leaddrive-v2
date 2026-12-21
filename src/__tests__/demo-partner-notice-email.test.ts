import { beforeEach, describe, expect, it, vi } from "vitest"

const sendEmail = vi.hoisted(() => vi.fn())
vi.mock("@/lib/email", () => ({ sendEmail }))

import { sendDemoRequestPartnerNotification } from "@/lib/demo-center/email"
import { sanitizeEmailHtml } from "@/lib/sanitize"

const request = {
  to: "partner@example.az",
  site: "biznesdoktoru.az",
  company: "Acme <MMC>",
  name: "Leyla <b>Həsənova</b>",
  email: "leyla@narklinika.example",
  phone: "+994 50 111 22 33",
  at: new Date("2026-11-25T08:05:00Z"),
}

/** The words a person reads, after the sanitizer every letter goes through. */
function letterText(html: string) {
  return sanitizeEmailHtml(html)
    .replace(/<[^>]+>/gu, " ")
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
    .replace(/\s+/gu, " ")
}

beforeEach(() => {
  sendEmail.mockReset()
  sendEmail.mockResolvedValue({ success: true })
})

describe("partner letter for a demo request from her site", () => {
  it("says which site, which company, when, and how to reach the person", async () => {
    await sendDemoRequestPartnerNotification(request)

    expect(sendEmail).toHaveBeenCalledTimes(1)
    const mail = sendEmail.mock.calls[0][0]
    expect(mail.to).toBe("partner@example.az")
    // the person is not named where a locked phone would show it
    expect(mail.subject).toBe("biznesdoktoru.az — yeni demo sorğusu")
    const text = letterText(mail.html)
    // 08:05 UTC is 12:05 in Baku
    expect(text).toContain("biznesdoktoru.az saytındakı formadan Acme <MMC> şirkəti demo istədi — 25.11.2026")
    expect(text).toContain("12:05")
    expect(text).toContain("Ad Leyla <b>Həsənova</b> Telefon +994 50 111 22 33 E-poçt leyla@narklinika.example")
  })

  it("does not answer the person by itself, and says so", async () => {
    await sendDemoRequestPartnerNotification(request)

    const mail = sendEmail.mock.calls[0][0]
    expect(mail).not.toHaveProperty("replyTo")
    expect(letterText(mail.html)).toContain("E-poçt hələ təsdiqlənməyib. Bu məktuba cavab müştəriyə çatmır")
  })

  it("says that the phone was not given, when it was not", async () => {
    await sendDemoRequestPartnerNotification({ ...request, phone: null })
    expect(letterText(sendEmail.mock.calls[0][0].html)).toContain("Telefon yazılmayıb E-poçt")
  })
})
