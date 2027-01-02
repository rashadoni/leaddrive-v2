/**
 * «Месячный лимит ИИ исчерпан» — what the administrators are told, where the row
 * leads, and who may see it (owner, 2026-12-01: the AI limit is a month's now, and a
 * month's limit that stops the AI in silence leaves it stopped for weeks).
 *
 * Who is told and that they are told once — on a real Postgres, in
 * ai-gateway-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import {
  AI_BUDGET_NOTIFICATION_ENTITY,
  AI_BUDGET_NOTIFICATION_URL,
  aiBudgetNotificationText,
} from "@/lib/ai/budget-exhausted-notification"
import { ENTITY_TO_MODULE, NOTIFICATION_KINDS } from "@/lib/notifications/taxonomy"
import { canNotifyEntityType } from "@/lib/notifications/access"
import { aiRefusalText } from "@/lib/ai/gateway/refusal-text"

const EXHAUSTED = { resetsAt: "2027-01-01T00:00:00.000Z" }

describe("the notice that the monthly AI limit is used up", () => {
  it("names what stopped, until when and who raises the limit, with no amount — in the reader's language", () => {
    const ru = aiBudgetNotificationText("ru", EXHAUSTED)
    expect(ru.title).toBe("Месячный лимит ИИ исчерпан")
    expect(ru.message).toContain("1 января")
    expect(ru.message).toContain("бот записи")
    expect(ru.message).toContain("LeadDrive")
    // No amount: the client does not see what the AI cost (owner, 2027-01-02).
    for (const lang of ["ru", "az", "en"]) expect(aiBudgetNotificationText(lang, EXHAUSTED).message, lang).not.toMatch(/[$₼]/)

    const az = aiBudgetNotificationText("az", EXHAUSTED)
    expect(az.title).toBe("Aylıq AI limiti bitib")
    expect(az.message).toMatch(/1 yanvar/i)

    const en = aiBudgetNotificationText("en", EXHAUSTED)
    expect(en.title).toBe("The monthly AI limit is used up")
    expect(en.message).toContain("January 1")
  })

  it("an unknown or missing language reads as the default one, never as nothing", () => {
    for (const language of [null, undefined, "", "de"]) {
      expect(aiBudgetNotificationText(language, EXHAUSTED).title).toBe("Месячный лимит ИИ исчерпан")
    }
  })

  // The month turns over at UTC midnight: the day named is the UTC one, whatever clock the server is on.
  it("names the first day of the next month, also for a month that ends a year or has 28 days", () => {
    expect(aiBudgetNotificationText("ru", { resetsAt: "2027-03-01T00:00:00.000Z" }).message).toContain("1 марта")
    expect(aiBudgetNotificationText("ru", { resetsAt: "2026-12-01T00:00:00.000Z" }).message).toContain("1 декабря")
    expect(aiBudgetNotificationText("ru", { resetsAt: "2027-01-01T00:00:00.000Z" }).message).toContain("1 января")
  })

  it("leads to the page that says the AI is stopped, and is not a notice anyone switches off", () => {
    expect(AI_BUDGET_NOTIFICATION_URL).toBe("/settings/ai-automation")
    // Settings is always on: no organization lacks the module the row is filed under.
    expect(ENTITY_TO_MODULE[AI_BUDGET_NOTIFICATION_ENTITY]).toBe("settings")
    // No kind: it adds no switch, and no section, to anyone's notification preferences.
    expect(NOTIFICATION_KINDS.some((kind) => kind.entityType === AI_BUDGET_NOTIFICATION_ENTITY)).toBe(false)
  })

  // The limit stops the booking agent and the inbox AI of an organization that never bought the
  // Da Vinci module: its administrator must see the row all the same.
  it("is shown to the administrator of an organization with Meetings alone", () => {
    const records: Record<string, boolean>[] = [{ booking: true }, { omnichannel: true }, { sales: true }, { ai: true }]
    for (const modules of records) {
      expect(canNotifyEntityType({ role: "admin", plan: "", modules }, AI_BUDGET_NOTIFICATION_ENTITY), JSON.stringify(modules)).toBe(true)
    }
  })
})

describe("what a person reads when the limit stops their AI", () => {
  it("says the limit is the month's and where it is raised — never «today» or «tomorrow»", () => {
    for (const locale of ["ru", "az", "en"]) {
      const text = aiRefusalText("budget_exceeded", locale)
      expect(text, locale).not.toMatch(/дневн|сутк|завтра|daily|tomorrow|gündəlik|günlük|sabah/i)
    }
    expect(aiRefusalText("budget_exceeded", "ru")).toBe("Месячный лимит ИИ исчерпан. Напишите в LeadDrive, чтобы его поднять.")
    expect(aiRefusalText("budget_exceeded", "en")).toContain("monthly")
    expect(aiRefusalText("budget_exceeded", "az")).toContain("aylıq")
  })
})
