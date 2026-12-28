/**
 * The rules of WhatsApp payment reminders without a database (src/lib/invoices/whatsapp): the texts keep Meta's rules and say
 * what the invoice says, who gets a letter instead and why, how a person's word moves the plan, and what it costs.
 */
import { describe, expect, it } from "vitest"
import { duePlanDay, heldByAnswer, nextPlanDay, putOff, readReminderPlan } from "@/lib/invoices/reminder-plan"
import { costWords } from "@/lib/invoices/whatsapp/price"
import { letterReason, readWhatsappSetting, readyLocales, wayOf, whatsappState, type ReminderSender, type TextRow, type WrittenInvoice } from "@/lib/invoices/whatsapp/sender"
import { kindOf, reminderSentence, REMINDER_LOCALES, TEXT_KINDS, textBody, textDefinition } from "@/lib/invoices/whatsapp/texts"
import { GET as go } from "@/app/portal/invoice/go/route"
import { NextRequest } from "next/server"

const FACTS = { number: "INV-2026-00131", balance: 2360, currency: "AZN", dueDate: "2026-12-16", late: true }

describe("the texts", () => {
  it("keep Meta's rules: four values once each, none at an edge, no run of spaces, the button's value last", () => {
    for (const locale of REMINDER_LOCALES) for (const kind of TEXT_KINDS) {
      const body = textBody(kind, locale)
      expect([...body.matchAll(/\{\{(\d)\}\}/g)].map((match) => match[1]).sort(), `${kind} ${locale}`).toEqual(["1", "2", "3", "4"])
      expect(body).not.toMatch(/^[^\p{L}]*\{\{|\}\}[^\p{L}]*$/u)
      expect(body).not.toMatch(/\n| {2}/)
      const [text, , buttons] = textDefinition(kind, locale, "https://crm.example.az").components
      expect(text.example?.body_text[0]).toHaveLength(4)
      expect(buttons.buttons?.[0].url).toMatch(/^https:\/\/crm\.example\.az\/portal\/invoice\/go\?lang=(az|ru|en)&t=\{\{1\}\}$/)
    }
  })

  it("say what is left and whether the day has passed; a word of an offer would make them dearer", () => {
    expect(reminderSentence("«Nümunə Servis» MMC", FACTS, "az")).toBe("Salam! «Nümunə Servis» MMC xatırladır: INV-2026-00131 nömrəli hesab üzrə 2 360,00 AZN qalıb, son ödəniş günü 16 dekabr idi. Artıq ödəmisinizsə, bu mesajı nəzərə almayın.")
    expect(reminderSentence("Nümunə", { ...FACTS, late: false }, "ru")).toContain("нужно оплатить 2 360,00 AZN до 16 декабря")
    expect(kindOf({ dueDate: null, late: false })).toBeNull()
    for (const locale of REMINDER_LOCALES) for (const kind of TEXT_KINDS) expect(textBody(kind, locale)).not.toMatch(/endirim|скидк|discount|%/i)
  })

  it("the button's address opens the invoice in the language of its text, and nothing else", () => {
    const at = (query: string) => go(new NextRequest(`http://localhost/portal/invoice/go${query}`)).headers.get("location")
    expect(at("?lang=ru&t=abc-1")).toBe("/portal/invoice/abc-1?lang=ru")
    expect(at("?lang=//evil&t=../../x")).toBe("/portal/invoice/..%2F..%2Fx?lang=az")
    expect(at("")).toBe("/portal/invoice/none?lang=az")
  })
})

describe("how it stands", () => {
  const texts = (state: (locale: string) => TextRow["state"]): TextRow[] => REMINDER_LOCALES.flatMap((locale) => TEXT_KINDS.map((kind) => ({ kind, locale, state: state(locale), category: null, seenAt: null })))
  const on = { on: true, channelConfigId: "wa-1", by: null, readyAt: null }
  const config = {} as never
  it("off until switched on; one approved language is enough to work, all refused is said", () => {
    expect(readWhatsappSetting({ invoice: {} })).toEqual({ on: false, channelConfigId: null, by: null, readyAt: null })
    expect(whatsappState({ ...on, on: false }, config, [])).toBe("off")
    expect(whatsappState(on, null, [])).toBe("no_number")
    expect(whatsappState(on, config, texts(() => "pending"))).toBe("waiting")
    expect(whatsappState(on, config, texts(() => "refused"))).toBe("refused")
    expect(whatsappState(on, config, texts((locale) => (locale === "az" ? "approved" : "pending")))).toBe("working")
    // Half of a language is none: an invoice not yet due is late a week after.
    expect(readyLocales(texts(() => "approved").map((row) => (row.locale === "ru" && row.kind === "late" ? { ...row, state: "pending" } : row)))).toEqual(["az", "en"])
  })
})

describe("who is written to", () => {
  const sender = { orgId: "o", company: "Nümunə", today: new Date("2026-12-28T00:00:00.000Z"), state: "working", config: {}, ready: new Set(["az"]), category: () => "UTILITY", country: "994", stopped: new Set(["994505550001", "p-stop"]), absent: new Set(["994505550002"]) } as unknown as ReminderSender
  const invoice = (over: Partial<WrittenInvoice> = {}): WrittenInvoice => ({ id: "i", invoiceNumber: "INV-1", balanceDue: 100, currency: "AZN", dueDate: new Date("2026-12-16T00:00:00.000Z"), documentLanguage: "az", company: { id: "c", name: "Sahil", phone: "050 555 01 22" }, contact: null, ...over })
  it("the customer's number, a local one too; else the letter says why", () => {
    expect(wayOf(sender, invoice())).toEqual({ way: "whatsapp", phone: "+994505550122", locale: "az", kind: "late" })
    const why = (over: Partial<WrittenInvoice>) => { const way = wayOf(sender, invoice(over)); return way.way === "email" ? way.why : "whatsapp" }
    expect(why({ company: { id: "c", name: "Sahil", phone: null } })).toBe("no_phone")
    expect(why({ company: { id: "c", name: "Sahil", phone: "+994505550001" } })).toBe("stopped")
    expect(why({ contact: { id: "p-stop", fullName: "Rəna", phone: "+994505550123" } })).toBe("stopped")
    expect(why({ company: { id: "c", name: "Sahil", phone: "+994505550002" } })).toBe("no_whatsapp")
    expect(why({ documentLanguage: "ru" })).toBe("text_waits")
    expect(why({ dueDate: null })).toBe("no_due")
    // Where the company does not write in WhatsApp there is nothing to explain.
    expect(wayOf({ ...sender, state: "waiting" }, invoice())).toEqual({ way: "email", why: null })
  })
  it("a kept reason is said in our words, Meta's codes too", () => {
    expect([null, "stopped", "meta_131026", "meta_131047", "timeout"].map(letterReason)).toEqual([null, "stopped", "no_whatsapp", "refused", "refused"])
  })
})

describe("a person's word moves the plan", () => {
  const plan = readReminderPlan({ on: true, days: [-3, 3, 14] })
  it("a day taken out is passed over; the next one stands", () => {
    expect(nextPlanDay(plan, "2026-12-15", "2026-12-16", [])).toEqual({ day: 3, on: "2026-12-18" })
    expect(nextPlanDay({ ...plan, skip: [3] }, "2026-12-15", "2026-12-16", [])).toEqual({ day: 14, on: "2026-12-29" })
    expect(duePlanDay({ ...plan, skip: [3] }, "2026-12-15", "2026-12-18", [])).toBeNull()
    expect(nextPlanDay(plan, "2026-12-15", "2026-12-29", [14])).toBeNull()
  })
  it("«in three days» stands instead of everything before it, even sixty days past the due day, and is written once", () => {
    const moved = { ...plan, again: "2026-12-20" }
    expect(duePlanDay(moved, "2026-12-15", "2026-12-18", [])).toBeNull()
    expect(duePlanDay(moved, "2026-12-15", "2026-12-20", [])).toBe(5)
    expect(duePlanDay(moved, "2026-12-15", "2026-12-20", [5])).toBeNull()
    expect(nextPlanDay(moved, "2026-12-15", "2026-12-21", [5])).toEqual({ day: 14, on: "2026-12-29" })
    expect(duePlanDay({ ...plan, again: "2026-12-31" }, "2026-10-20", "2026-12-31", [])).toBe(72)
  })
  it("an answer holds the plan until somebody decides after it", () => {
    expect(heldByAnswer(plan, null)).toBe(false)
    expect(heldByAnswer(plan, "2026-12-18T10:00:00.000Z")).toBe(true)
    expect(heldByAnswer({ ...plan, since: "2026-12-18T11:00:00.000Z" }, "2026-12-18T10:00:00.000Z")).toBe(false)
    expect(heldByAnswer({ ...plan, since: "2026-12-18T09:00:00.000Z" }, new Date("2026-12-18T10:00:00.000Z"))).toBe(true)
  })

  it("what a person said after the answer keeps the customer out of one press over all the late ones", () => {
    const [plan, replied, since] = [readReminderPlan({ on: true, days: [3] }), "2026-12-28T06:24:00.000Z", "2026-12-28T07:00:00.000Z"]
    expect(putOff({ ...plan, since, again: "2026-12-31" }, replied, "2026-12-28")).toBe("2026-12-31")
    // The day has come: they are written to as before.
    expect(putOff({ ...plan, since, again: "2026-12-31" }, replied, "2026-12-31")).toBeNull()
    expect(putOff({ ...plan, on: false, since }, replied, "2026-12-28")).toBe("never")
    // Answered again after that, or never answered: there is nothing said yet.
    expect(putOff({ ...plan, since, again: "2026-12-31" }, "2026-12-29T06:00:00.000Z", "2026-12-29")).toBeNull()
    expect(putOff({ ...plan, on: false }, null, "2026-12-28")).toBeNull()
  })
  it("what is stored and unreadable is dropped, not guessed", () => {
    expect(readReminderPlan({ on: true, days: [3], skip: ["3"], again: "soon", since: 5 })).toEqual({ on: true, days: [3] })
  })
})

it("the price is said in the money the company counts in", () => {
  expect([costWords(0.0212, "AZN", "az"), costWords(0.0212, "AZN", "ru"), costWords(0.086, "AZN", "ru")]).toEqual(["4\u00a0qəpik", "4\u00a0гяпика", "15\u00a0гяпиков"])
  expect([costWords(0.72, "AZN", "az"), costWords(0.0212, "USD", "ru")]).toEqual(["1,22\u00a0₼", "$0,021"])
})
