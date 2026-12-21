/**
 * The pure rules of «клиент видит баллы» (owner 2026-12-04): the card link's signature, how movements become
 * messages, the setting as stored, and the three WhatsApp texts as Meta takes them. What the job does with a real
 * database is `loyalty-whatsapp-postgres.test.ts`.
 */
import { describe, expect, it } from "vitest"
import { cardToken, cardUrl, maskedMemberNumber, memberNumber, readCardToken, sampleCardToken } from "@/lib/loyalty/card-link"
import { batchIsDue, NOTICE_GAP_MS, NOTICE_QUIET_MS, noticeRuns, readLoyaltyWhatsAppSetting, sendIsRetryable } from "@/lib/loyalty/whatsapp-notices"
import {
  LOYALTY_TEMPLATE_KINDS,
  loyaltyMessagePreview,
  loyaltyTemplateDefinition,
  loyaltyTemplateWording,
} from "@/lib/loyalty/whatsapp-templates"
import { isWhatsAppOptIn, isWhatsAppOptOut } from "@/lib/inbox/whatsapp-opt-out"
import { tierProgress } from "@/lib/loyalty/member-card"
import { locales } from "@/i18n/routing"

const env = { NEXTAUTH_SECRET: "card-link-unit-secret", NEXT_PUBLIC_APP_URL: "https://app.leaddrivecrm.org" }

describe("the card link", () => {
  it("names one account at one version, and nothing else opens it", () => {
    const token = cardToken("acc-aynur", 1, env)!
    expect(token.length).toBeGreaterThanOrEqual(32)
    expect(readCardToken(token, env)).toEqual({ kind: "member", accountId: "acc-aynur", version: 1 })
    expect(cardUrl(token, env)).toBe(`https://app.leaddrivecrm.org/k/${token}`)

    // «Новая ссылка» is the next version: a different token, the old one still names version 1.
    const next = cardToken("acc-aynur", 2, env)!
    expect(next).not.toBe(token)
    expect(readCardToken(next, env)).toEqual({ kind: "member", accountId: "acc-aynur", version: 2 })

    // Forged: another account's id under this signature, another key, a cut signature, junk.
    const [, version, mac] = token.split(".")
    expect(readCardToken(`acc-other.${version}.${mac}`, env)).toBeNull()
    expect(readCardToken(token, { ...env, NEXTAUTH_SECRET: "another-secret-0123456789" })).toBeNull()
    expect(readCardToken(token.slice(0, -2), env)).toBeNull()
    for (const junk of ["", "x", "a.b.c", `${"a".repeat(200)}.1.${mac}`, null, 42]) expect(readCardToken(junk, env)).toBeNull()
  })

  it("has a sample link per organization that is not any member's", () => {
    const sample = sampleCardToken("org-kofe", env)!
    expect(readCardToken(sample, env)).toEqual({ kind: "sample", organizationId: "org-kofe" })
    expect(readCardToken(sample.replace("org-kofe", "org-other"), env)).toBeNull()
  })

  it("makes no link without a secret", () => {
    expect(cardToken("acc-aynur", 1, {})).toBeNull()
  })

  it("prints the member number the way the card shows it", () => {
    expect(memberNumber("cm7q4kd2xa9z")).toMatch(/^[0-9A-Z]{4} [0-9A-Z]{4}$/)
    expect(memberNumber("cm7q4kd2xa9z")).toBe(memberNumber("cm7q4kd2xa9z"))
    // The card shows only the last four: the whole number is what the till takes typed, and it never changes.
    expect(maskedMemberNumber("cm7q4kd2xa9z")).toBe("•••• XA9Z")
  })
})

describe("movements into messages", () => {
  const t = (minute: number) => new Date(Date.UTC(2026, 11, 4, 10, minute))

  it("sums one direction and cuts where it changes, in time order", () => {
    expect(noticeRuns([
      { delta: 8, createdAt: t(2) },
      { delta: 12, createdAt: t(1) },
      { delta: 0, createdAt: t(3) },
      { delta: -150, createdAt: t(4) },
      { delta: -10, createdAt: t(5) },
      { delta: 30, createdAt: t(6) },
    ])).toEqual([
      { kind: "earned", points: 20, through: t(2) },
      { kind: "spent", points: 160, through: t(5) },
      { kind: "earned", points: 30, through: t(6) },
    ])
    expect(noticeRuns([])).toEqual([])
  })

  it("waits a minute of quiet, and ten minutes after the member's last message", () => {
    const now = t(30)
    expect(batchIsDue(new Date(now.getTime() - NOTICE_QUIET_MS + 1), null, now)).toBe(false)
    expect(batchIsDue(new Date(now.getTime() - NOTICE_QUIET_MS), null, now)).toBe(true)
    expect(batchIsDue(t(20), new Date(now.getTime() - NOTICE_GAP_MS + 1), now)).toBe(false)
    expect(batchIsDue(t(20), new Date(now.getTime() - NOTICE_GAP_MS), now)).toBe(true)
  })

  it("reads the setting as stored, and nothing else as «on»", () => {
    expect(readLoyaltyWhatsAppSetting({ loyaltyWhatsApp: { enabled: true, channelConfigId: "cc-1", enabledAt: "2026-12-04T09:00:00.000Z" } }))
      .toEqual({ enabled: true, channelConfigId: "cc-1", enabledAt: new Date("2026-12-04T09:00:00.000Z") })
    for (const settings of [null, {}, { loyaltyWhatsApp: { enabled: "true" } }, { loyaltyWhatsApp: [] }]) {
      expect(readLoyaltyWhatsAppSetting(settings)).toEqual({ enabled: false, channelConfigId: null, enabledAt: null })
    }
    expect(readLoyaltyWhatsAppSetting({ loyaltyWhatsApp: { enabled: true, enabledAt: "not a date" } }).enabledAt).toBeNull()
  })
})

describe("a second try", () => {
  it("only when Meta plainly did not take the message", () => {
    for (const reason of ["connect", "http_429", "http_500", "http_503", "meta_130429", "meta_131016"]) expect(sendIsRetryable(reason), reason).toBe(true)
    // A timeout or a broken connection may have gone: a second try could make it two. Meta's «no» is final.
    for (const reason of ["timeout", "network", "http_400", "http_401", "meta_131026", "meta_131047", "meta_132001"]) expect(sendIsRetryable(reason), reason).toBe(false)
  })
})

describe("STOP and START", () => {
  it("recognises the words alone, in the three languages", () => {
    for (const word of ["START", "start", "Başla", "старт", "Start!"]) expect(isWhatsAppOptIn(word)).toBe(true)
    for (const text of ["start the order", "please start", "STOP", ""]) expect(isWhatsAppOptIn(text)).toBe(false)
    expect(isWhatsAppOptOut("STOP")).toBe(true)
  })
})

describe("the tier on the card", () => {
  const tiers = [{ name: "Gümüş", minLifetimePoints: 0 }, { name: "Qızıl", minLifetimePoints: 1000 }, { name: "Platin", minLifetimePoints: 3000 }]
  it("names the tier and the way to the next", () => {
    expect(tierProgress(tiers, 400)).toEqual({ tier: "Gümüş", next: { name: "Qızıl", pointsToGo: 600, progressPct: 40 } })
    expect(tierProgress(tiers, 3000)).toEqual({ tier: "Platin", next: null })
    expect(tierProgress([], 10)).toEqual({ tier: null, next: null })
    expect(tierProgress(tiers, 999).next!.progressPct).toBe(99)
  })
})

describe("the three texts as Meta takes them", () => {
  it("is utility, one line per value, no variable at either end of the body, the button ending in the token", () => {
    for (const locale of locales) {
      for (const kind of LOYALTY_TEMPLATE_KINDS) {
        const definition = loyaltyTemplateDefinition(kind, locale, "https://app.leaddrivecrm.org")
        expect(definition.category).toBe("UTILITY")
        expect(definition.language).toBe(locale)
        const [body, footer, buttons] = definition.components as Array<Record<string, unknown>>
        const text = String(body.text)
        expect(text).not.toMatch(/^\{\{/)
        expect(text).not.toMatch(/\}\}[.!]?$/)
        expect(text).not.toContain("\n")
        const variables = [...text.matchAll(/\{\{(\d)\}\}/g)].map((match) => Number(match[1]))
        expect(variables).toEqual(kind === "card" ? [1, 2] : [1, 2, 3])
        expect((body.example as { body_text: string[][] }).body_text[0]).toHaveLength(variables.length)
        expect(String(footer.text)).toContain("STOP")
        const button = (buttons.buttons as Array<{ type: string; url: string; text: string }>)[0]
        expect(button).toMatchObject({ type: "URL", url: "https://app.leaddrivecrm.org/k/{{1}}" })
        expect(button.text.length).toBeLessThanOrEqual(25)
        expect(definition.name).toMatch(/^[a-z0-9_]+$/)
      }
    }
  })

  it("previews what a member reads", () => {
    expect(loyaltyMessagePreview("ru", "earned", ["Kofe Bağı", "12", "320"])).toBe(
      "Здравствуйте! Бонусная программа «Kofe Bağı»: начислено баллов — 12, на счёте сейчас — 320. Карта и подарки — по кнопке ниже.",
    )
    expect(loyaltyTemplateWording("az").button).toBe("Kartımı aç")
  })
})
