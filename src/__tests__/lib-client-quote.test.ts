import { describe, expect, it } from "vitest"
import {
  buildClientQuoteView,
  clientQuoteState,
  dayIn,
  daysLeft,
  lastDayOf,
  quoteClientPath,
  quoteLetterHtml,
  quoteLetterText,
  quoteSendRefusal,
  readClientAnswer,
  sellerOf,
  whatsappDigits,
  LETTER_WORDS,
  QUOTE_TOKEN_SHAPE,
} from "@/lib/cpq/client-quote"

/**
 * The quote a customer opens by a link (owner 2026-12-06, mock «КП клиенту по ссылке» — «Давай»): what
 * the page is allowed to show and to take, decided by pure functions the server and the screens share.
 * The routes, the one contract under two presses and the other organization are in
 * `quote-client-link-postgres.test.ts`.
 */

describe("the day a quote is good through", () => {
  it("is the calendar day the manager picked, and the organization's own today decides whether it has passed", () => {
    expect(lastDayOf(new Date("2026-12-20T00:00:00Z"))).toBe("2026-12-20")
    expect(lastDayOf("2026-12-20T00:00:00.000Z")).toBe("2026-12-20")
    expect(lastDayOf(null)).toBeNull()
    expect(lastDayOf("not a date")).toBeNull()
    // 20:30 UTC on the 20th is already the 21st in Baku.
    expect(dayIn(new Date("2026-12-20T20:30:00Z"), "Asia/Baku")).toBe("2026-12-21")
    expect(dayIn(new Date("2026-12-20T20:30:00Z"), null)).toBe("2026-12-20")
    expect(dayIn(new Date("2026-12-20T20:30:00Z"), "No/Such_Zone")).toBe("2026-12-20")
    expect(daysLeft("2026-12-20", "2026-12-06")).toBe(14)
    expect(daysLeft("2026-12-20", "2026-12-20")).toBe(0)
    expect(daysLeft("2026-12-20", "2026-12-21")).toBe(-1)
    expect(daysLeft(null, "2026-12-21")).toBeNull()
  })

  it("the last day itself is still open; the day after is expired", () => {
    const of = (today: string, status = "sent", newerVersionExists = false) =>
      clientQuoteState({ status, validUntil: new Date("2026-12-20T00:00:00Z"), newerVersionExists, today })
    expect(of("2026-12-20")).toBe("open")
    expect(of("2026-12-21")).toBe("expired")
    expect(of("2026-12-06", "viewed")).toBe("open")
    expect(clientQuoteState({ status: "sent", validUntil: null, newerVersionExists: false, today: "2030-01-01" })).toBe("open")
  })

  it("a draft is not a page, an answer outlives the date, and a newer version closes the old link", () => {
    const of = (status: string, newerVersionExists = false) =>
      clientQuoteState({ status, validUntil: new Date("2026-12-20T00:00:00Z"), newerVersionExists, today: "2026-12-25" })
    expect(of("draft")).toBe("unsent")
    expect(of("accepted")).toBe("accepted")
    expect(of("accepted", true)).toBe("accepted")
    expect(of("rejected")).toBe("rejected")
    expect(of("expired")).toBe("expired")
    expect(clientQuoteState({ status: "sent", validUntil: new Date("2026-12-20T00:00:00Z"), newerVersionExists: true, today: "2026-12-06" })).toBe("superseded")
  })
})

describe("what the customer page shows", () => {
  const view = (over: Partial<Parameters<typeof buildClientQuoteView>[0]["quote"]> = {}) =>
    buildClientQuoteView({
      state: "open",
      locale: "ru",
      today: "2026-12-06",
      quote: {
        quoteNumber: "KP-2026-014",
        version: 2,
        currency: "AZN",
        customerName: "  ",
        validUntil: new Date("2026-12-20T00:00:00Z"),
        sentAt: new Date("2026-12-06T09:15:00Z"),
        notes: "  Монтаж в январе.  ",
        discountAmount: 0,
        discountPct: 10,
        monthlyDiscountPct: 0,
        yearlyDiscountPct: 0,
        vatPct: 18,
        termMonths: 12,
        trialDays: 14,
        deal: { company: { name: "Nümunə MMC" } },
        lineItems: [
          { productName: "Подписка", description: "за камеру", quantity: 10, unitPrice: 20, lineTotal: 200, unit: "камера", billingPeriod: "month", priceTiers: [{ from: 1, price: 25 }, { from: 10, price: 20 }] },
          { productName: "Установка", description: null, quantity: 1, unitPrice: 1000, lineTotal: 1000, billingPeriod: "once" },
          { productName: "Настройка", description: "", quantity: 2, unitPrice: 300, lineTotal: 500, billingPeriod: null },
          { productName: "Обучение", description: null, quantity: 1, unitPrice: 400, lineTotal: 400, billingPeriod: "once", optional: true },
          { productName: "Интеграция с 1С", description: null, quantity: 1, unitPrice: 0, lineTotal: 0, billingPeriod: "once", priceOnRequest: true },
        ],
        ...over,
      },
      organization: { name: "Org row", settings: { invoice: { companyName: "LeadDrive MMC", companyVoen: "1234567890", companyPhone: " +994 12 000 00 00 " } } },
      manager: { name: " Aynur ", email: "aynur@example.com", phone: null },
      answer: null,
    })

  it("puts each line in its block, and the total is the one the quote card counts", () => {
    const v = view()
    expect(v.blocks.map((block) => [block.key, block.lines.map((line) => line.name)])).toEqual([
      ["month", ["Подписка"]],
      ["once", ["Установка", "Настройка"]],
    ])
    expect(v.optional.map((line) => line.name)).toEqual(["Обучение", "Интеграция с 1С"])
    const [month, once] = v.blocks
    // 200 a month + 18 % = 236; one-time 1 500 − 10 % = 1 350, + 18 % = 1 593.
    expect([month.net, month.vat, month.total]).toEqual([200, 36, 236])
    expect([once.gross, once.discount, once.discountPct, once.net, once.vat, once.total]).toEqual([1500, 150, 10, 1350, 243, 1593])
    // 12 months of 236 and the one-time block; what is optional or «by agreement» is in no total.
    expect(v.total).toBe(236 * 12 + 1593)
    expect(v.countedMonths).toBe(12)
    expect(v.hasRecurring).toBe(true)
    expect(v.vatPct).toBe(18)
    expect(v.trialDays).toBe(14)
  })

  it("says what a line's price is made of: a step reached, a discount on the line, or no price at all", () => {
    const v = view()
    const subscription = v.blocks[0].lines[0]
    expect(subscription.step).toEqual({ from: 10, price: 20, firstPrice: 25 })
    expect(subscription.unit).toBe("камера")
    expect(subscription.discounted).toBe(false)
    const setup = v.blocks[1].lines[1]
    // 2 × 300 is 600 and the line says 500.
    expect(setup.discounted).toBe(true)
    expect(setup.description).toBeNull()
    const byAgreement = v.optional[1]
    expect(byAgreement.onRequest).toBe(true)
    expect(byAgreement.step).toBeNull()
    expect(byAgreement.discounted).toBe(false)
  })

  it("the optional block's discount: each option shows its price before and after it, the totals do not move (2026-12-07)", () => {
    const before = view()
    expect(before.optionalDiscountPct).toBeNull()
    expect(before.optional[0]).toMatchObject({ total: 400, fullTotal: null, discounted: false })
    const v = view({ optionalDiscountPct: "12.5" })
    expect(v.optionalDiscountPct).toBe(12.5)
    // 400 − 12.5 % = 350; the price per unit stays as written, the line says it is discounted.
    expect(v.optional[0]).toMatchObject({ name: "Обучение", unitPrice: 400, total: 350, fullTotal: 400, discounted: true })
    // «By agreement» has no price to take a discount from.
    expect(v.optional[1]).toMatchObject({ onRequest: true, total: 0, fullTotal: null, discounted: false })
    // Options are in no total, and the paid blocks are not touched.
    expect(v.total).toBe(before.total)
    expect(v.blocks).toEqual(before.blocks)
    // Only «by agreement» among the options: a saved percent changes nothing, and the page does not mention it.
    const onlyAgreement = view({ optionalDiscountPct: 10, lineItems: [{ productName: "Интеграция с 1С", description: null, quantity: 1, unitPrice: 0, lineTotal: 0, billingPeriod: "once", priceOnRequest: true }] })
    expect(onlyAgreement.optionalDiscountPct).toBeNull()
  })

  it("names the customer, the seller and the manager from what the organization keeps — never an empty string", () => {
    const v = view()
    expect(v.customer).toBe("Nümunə MMC")
    expect(v.seller).toEqual({ name: "LeadDrive MMC", voen: "1234567890", address: null, phone: "+994 12 000 00 00", email: null })
    expect(v.manager).toEqual({ name: "Aynur", email: "aynur@example.com", phone: null })
    expect(v.note).toBe("Монтаж в январе.")
    expect(v.lastDay).toBe("2026-12-20")
    expect(v.daysLeft).toBe(14)
    expect(v.sentAt).toBe("2026-12-06T09:15:00.000Z")
    expect(sellerOf({ name: "Org row", settings: null })).toEqual({ name: "Org row", voen: null, address: null, phone: null, email: null })
    expect(sellerOf({ name: "Org row", settings: ["not", "an", "object"] }).name).toBe("Org row")
  })

  it("a quote of one-time lines has no months to count, and no trial of zero days", () => {
    const v = view({
      termMonths: null,
      trialDays: 0,
      lineItems: [{ productName: "Установка", description: null, quantity: 1, unitPrice: 1000, lineTotal: 1000, billingPeriod: "once" }],
    })
    expect(v.blocks.map((block) => block.key)).toEqual(["once"])
    expect(v.hasRecurring).toBe(false)
    expect(v.trialDays).toBeNull()
    expect(v.total).toBe(1062)
  })
})

describe("what the page may send back", () => {
  it("«Согласен» is somebody's: a name with a letter in it, two characters at least", () => {
    expect(readClientAnswer({ action: "accept", name: "  Aynur   Məmmədova ", title: " Direktor " })).toEqual({ ok: true, answer: { action: "accept", name: "Aynur Məmmədova", title: "Direktor" } })
    expect(readClientAnswer({ action: "accept", name: "Ли", title: "" })).toEqual({ ok: true, answer: { action: "accept", name: "Ли", title: null } })
    for (const name of ["", " ", "A", "12345", "—", undefined, 42]) {
      expect(readClientAnswer({ action: "accept", name }), String(name)).toEqual({ ok: false, problem: "NAME_REQUIRED" })
    }
    expect(readClientAnswer({ action: "accept", name: "A".repeat(121) })).toEqual({ ok: false, problem: "NAME_LONG" })
    expect(readClientAnswer({ action: "accept", name: "Aynur", title: "D".repeat(121) })).toEqual({ ok: false, problem: "NAME_LONG" })
  })

  it("a refusal needs no reason and no name; a question needs words", () => {
    expect(readClientAnswer({ action: "reject" })).toEqual({ ok: true, answer: { action: "reject", reason: null, name: null } })
    expect(readClientAnswer({ action: "reject", text: " Дорого. \r\nВернёмся весной.  ", name: "Aynur" })).toEqual({ ok: true, answer: { action: "reject", reason: "Дорого.\nВернёмся весной.", name: "Aynur" } })
    expect(readClientAnswer({ action: "reject", text: "x".repeat(2001) })).toEqual({ ok: false, problem: "TEXT_LONG" })
    expect(readClientAnswer({ action: "question", text: "Можно ли в рассрочку?" })).toEqual({ ok: true, answer: { action: "question", text: "Можно ли в рассрочку?", name: null } })
    expect(readClientAnswer({ action: "question", text: " ? " })).toEqual({ ok: false, problem: "TEXT_REQUIRED" })
    expect(readClientAnswer({ action: "question", text: "x".repeat(2001) })).toEqual({ ok: false, problem: "TEXT_LONG" })
  })

  it("anything else is not an answer", () => {
    for (const body of [null, undefined, "accept", [], { action: "sent" }, { action: "viewed" }, { status: "accepted" }]) {
      expect(readClientAnswer(body)).toEqual({ ok: false, problem: "ACTION" })
    }
  })
})

describe("whether a quote may go to the customer", () => {
  const of = (over: Partial<Parameters<typeof quoteSendRefusal>[0]>) =>
    quoteSendRefusal({ status: "draft", validUntil: new Date("2026-12-20T00:00:00Z"), lineCount: 2, newerVersionExists: false, today: "2026-12-06", ...over })

  it("a draft and one already on its way may; an answered, expired, replaced or empty one may not", () => {
    expect(of({})).toBeNull()
    expect(of({ status: "sent" })).toBeNull()
    expect(of({ status: "viewed" })).toBeNull()
    expect(of({ validUntil: null })).toBeNull()
    expect(of({ today: "2026-12-20" })).toBeNull()
    expect(of({ status: "accepted" })).toBe("QUOTE_ANSWERED")
    expect(of({ status: "rejected" })).toBe("QUOTE_ANSWERED")
    expect(of({ status: "expired" })).toBe("QUOTE_EXPIRED")
    expect(of({ today: "2026-12-21" })).toBe("QUOTE_EXPIRED")
    expect(of({ newerVersionExists: true })).toBe("QUOTE_SUPERSEDED")
    expect(of({ lineCount: 0 })).toBe("QUOTE_EMPTY")
  })
})

describe("the letter and the WhatsApp message", () => {
  const link = "https://app.leaddrivecrm.org/q/0b7f6c1e-2a34-4d56-8e9f-0123456789ab"

  it("the link is the page of one quote, and its token has one shape", () => {
    expect(quoteClientPath("0b7f6c1e-2a34-4d56-8e9f-0123456789ab")).toBe("/q/0b7f6c1e-2a34-4d56-8e9f-0123456789ab")
    expect(QUOTE_TOKEN_SHAPE.test("0b7f6c1e-2a34-4d56-8e9f-0123456789ab")).toBe(true)
    for (const forged of ["", "1", "../../etc/passwd", "0b7f6c1e2a344d568e9f0123456789ab", "0b7f6c1e-2a34-4d56-8e9f-0123456789ab/extra"]) {
      expect(QUOTE_TOKEN_SHAPE.test(forged), forged).toBe(false)
    }
  })

  it("the manager's words go into the letter as text — markup they typed stays markup on the screen, not in the page", () => {
    const html = quoteLetterHtml({ locale: "ru", message: `Здравствуйте!\n<img src=x onerror="alert(1)"> & 'до встречи'`, link: `${link}?a=1&b="2"`, seller: "<b>LeadDrive</b>", manager: "Aynur" })
    expect(html).not.toContain("<img")
    expect(html).not.toContain("<b>LeadDrive")
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;до встречи&#39;")
    expect(html).toContain("Здравствуйте!<br>")
    expect(html).toContain(`href="${link}?a=1&amp;b=&quot;2&quot;"`)
    expect(html).toContain(LETTER_WORDS.ru.button)
    expect(html).toContain("Aynur<br>&lt;b&gt;LeadDrive&lt;/b&gt;")
  })

  it("the plain letter carries the same link, and the words exist in the three languages with and without a name", () => {
    expect(quoteLetterText({ locale: "en", message: "Hello!", link, seller: "LeadDrive", manager: null })).toBe(`Hello!\n\nOpen the quote: ${link}\n\nLeadDrive`)
    for (const locale of ["az", "ru", "en"] as const) {
      const words = LETTER_WORDS[locale]
      expect(words.subject("KP-2026-014", "LeadDrive")).toContain("KP-2026-014")
      expect(words.message("KP-2026-014", "Aynur")).toContain(", Aynur!")
      expect(words.message("KP-2026-014", null)).not.toContain(", !")
      expect(words.whatsapp("KP-2026-014", "LeadDrive", null, link)).toContain(link)
      expect(words.button.length).toBeGreaterThan(3)
    }
  })

  it("WhatsApp opens only a number with its country code", () => {
    expect(whatsappDigits("+994 50 123 45 67")).toBe("994501234567")
    expect(whatsappDigits("00994 (50) 123-45-67")).toBe("994501234567")
    expect(whatsappDigits("994501234567")).toBe("994501234567")
    // A local number: another country's WhatsApp would open somebody else.
    expect(whatsappDigits("050 123 45 67")).toBeNull()
    expect(whatsappDigits("12345")).toBeNull()
    expect(whatsappDigits("+9945012345678901")).toBeNull()
    expect(whatsappDigits("no number")).toBeNull()
  })
})
