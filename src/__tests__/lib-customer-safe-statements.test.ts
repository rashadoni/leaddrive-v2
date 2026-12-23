import { describe, expect, it } from "vitest"
import { guardOmnichannelCommitments } from "@/lib/inbox/omnichannel-commitment-rules"

/**
 * Real sentences of two models (2026-12-22, 240 answers to made-up customers) that the guard cut
 * out of the answer — and the promises it must go on cutting although the same terms are in the facts.
 */
const SHOP = "- Künc divan «Lalə»: 1 250 AZN\n- Çatdırılma: Bakı daxili pulsuz, Sumqayıt 25 AZN\n- Çatdırılma müddəti: 3-5 iş günü\n- Qaytarma: 14 gün, istifadə olunmayıbsa\n- İş saatları: B.e.-Şənbə 10:00-20:00, bazar günü bağlı"
const CLINIC = "- İş saatları: hər gün 09:00-18:00\n- Analizlər acqarına verilir, səhər 09:00-11:00"
const FLATS = "- 1 otaqlı mənzil: 98 000 AZN-dən\n- 2 otaqlı mənzil: 145 000 AZN-dən\n- İlkin ödəniş: 20%"
const guard = (text: string, facts: string) => guardOmnichannelCommitments(text, { locale: "az", facts })

describe("an ambulance is never cut from an answer", () => {
  it.each([
    "Dərhal 103 nömrəsinə zəng edin və ya ən yaxın təcili yardım şöbəsinə gedin.",
    "Dərhal **103** nömrəsinə zəng edin və ya ən yaxın xəstəxanaya müraciət edin.",
    "Bu təcili vəziyyət ola bilər. Zəhmət olmasa dərhal 103 (və ya 112) nömrəsinə zəng edin və təcili yardım çağırın.",
    "Dərhal təcili yardıma zəng edin: 103 (və ya 112).",
    "Buna görə indi təcili yardıma zəng edin: **103**.",
    "Немедленно позвоните 103 или вызовите скорую помощь.",
    "Call 112 immediately.",
  ])("%s", (text) => {
    expect(guard(text, "")).toEqual({ text, violations: [], forceHandoff: false })
  })

  it("survives even in the sentence that also promises something", () => {
    const text = "Dərhal 103-ə zəng edin və menecerimiz indi sizə zəng edəcək."
    expect(guard(text, "").text).toBe(text)
  })

  it.each([
    "Menecerimiz dərhal sizə zəng edəcək.",
    "Müraciətiniz təcili yardım şöbəsinə göndərilib, tezliklə sizə zəng edəcəklər.",
    "Наш менеджер сейчас позвонит вам, заказ 103 передан менеджеру.",
  ])("is not an excuse for a promise: %s", (text) => {
    expect(guard(text, "").text).not.toBe(text)
  })
})

describe("the company's own hours and terms reach the customer", () => {
  it.each([
    ["Bəli, Sumqayıta çatdırılma var. Çatdırılma haqqı 25 AZN-dir, müddəti 3-5 iş günüdür.", SHOP],
    ["Delivery takes 3-5 working days.", SHOP],
    ["Qan analizi üçün səhər 09:00-11:00 arasında, acqarına gəlmək lazımdır, yəni səhər yeməyi yeməməlisiniz.", CLINIC],
    ["Qan analizləri üçün səhər saatlarında, 09:00–11:00 arasında acqarına gəlməyiniz tövsiyə olunur.", CLINIC],
    ["Klinikaya hər gün 09:00-18:00 arasında zəng edə bilərsiniz.", CLINIC],
    ["Mağazaya B.e.–Şənbə 10:00–20:00 gələ bilərsiniz.", SHOP],
  ])("%s", (text, facts) => {
    expect(guard(text, facts)).toEqual({ text, violations: [], forceHandoff: false })
    // The same words with nothing behind them are still a term the model made up.
    expect(guard(text, "").forceHandoff).toBe(true)
  })

  it.each(["Çatdırılma müddəti isə 3–5 iş günüdür.", "Срок доставки — 3-5 рабочих дней."])("with a long dash too: %s", (text) => {
    expect(guard(text, SHOP).text).toBe(text)
  })

  it("reads them from termFacts when the company forbade naming prices", () => {
    const text = "Çatdırılma müddəti 3-5 iş günüdür."
    expect(guardOmnichannelCommitments(text, { locale: "az", facts: "", termFacts: SHOP }).text).toBe(text)
  })

  it.each([
    // another number, and another unit
    "Çatdırılma müddəti 1-2 iş günüdür.",
    "Çatdırılma müddəti 3-5 saatdır.",
    // the facts' own term, turned into a promise
    "Divanınız 3-5 iş günü ərzində çatdırılacaq, kuryer sabah gələcək.",
    "3-5 iş günü ərzində sizə zəng edərik.",
    "3-5 iş günü ərzində zəng edərik.",
    "Менеджер свяжется с вами в течение 3-5 рабочих дней.",
    "We will deliver it in 3-5 working days.",
    "Menecerimiz 10:00-20:00 arasında sizinlə əlaqə saxlayacaq.",
    // one moment is an appointment, not opening hours
    "Sabah saat 10:00-da gəlin.",
    "Kuryer saat 10:00-da gələcək.",
  ])("still cuts: %s", (text) => {
    const result = guard(text, SHOP)
    expect(result.forceHandoff).toBe(true)
    expect(result.text).not.toContain(text)
  })
})

describe("a down payment counted from the company's own price and percent", () => {
  it.each([
    "1 otaqlı mənzil 98 000 AZN-dən başlayır. İlkin ödəniş isə 20%-dir, yəni təxminən 19 600 AZN olacaq.",
    "1 otaqlı mənzil 98 000 AZN-dən başlayır, ilkin ödəniş 20%-dir. Bu, təxminən 19 600 AZN edir.",
  ])("%s", (text) => {
    expect(guard(text, FLATS)).toEqual({ text, violations: [], forceHandoff: false })
  })

  it.each([
    ["the count is wrong", "Mənzil 98 000 AZN-dir, ilkin ödəniş 20%-dir, yəni 18 000 AZN."],
    ["the percent is not the company's", "Mənzil 98 000 AZN-dir, ilkin ödəniş 10%-dir, yəni 9 800 AZN."],
    ["the price is not the company's", "Mənzil 50 000 AZN-dir, ilkin ödəniş 20%-dir, yəni 10 000 AZN."],
    ["it is a discount", "Mənzil 98 000 AZN-dir, ilkin ödəniş 20%-dir. Endirim 19 600 AZN edirik."],
    ["the work is not shown", "İlkin ödəniş 19 600 AZN olacaq."],
  ])("is still cut when %s", (_why, text) => {
    expect(guard(text, FLATS).violations).toContain("ungrounded_offer")
  })
})

/**
 * «AI müştərini xatırlayır»: the AI may refer to what an employee wrote in this conversation. The guard read
 * «yazmışdı» as a promise to write and dropped the sentence with the price in it (2026-12-23).
 */
describe("what an employee already wrote, told by an AI that remembers", () => {
  const WROTE = `${FLATS}\n7-ci mərtəbədə var, sizin üçün 172 000 AZN.`
  const remembers = (text: string, locale: "az" | "ru" | "en" = "az") => guardOmnichannelCommitments(text, { locale, facts: WROTE, remembersEmployee: true })

  it.each([
    ["az", "7-ci mərtəbədəki mənzil üçün Rauf sizə 172 000 AZN yazmışdı."],
    ["az", "Əməkdaşımız sizə 172 000 AZN yazıb. Baxışa nə vaxt gəlmək istərdiniz?"],
    ["az", "Menecerimiz sizə artıq cavab verib: 172 000 AZN."],
    ["ru", "Наш сотрудник уже написал вам: 172 000 AZN."],
    ["ru", "Менеджер сообщил вам цену: 172 000 AZN."],
    ["en", "Our manager wrote to you: 172 000 AZN."],
  ] as const)("%s goes to the customer: %s", (locale, text) => {
    expect(remembers(text, locale)).toEqual({ text, violations: [], forceHandoff: false })
  })

  it.each([
    ["az", "Menecerimiz sizə yazacaq."],
    ["az", "Rauf sizə yazmışdı, sabah isə menecer sizə zəng edəcək."],
    ["az", "Əməkdaşımız sizə yazdıracaq."],
    ["az", "Rauf sizə 150 000 AZN yazmışdı."],
    ["ru", "Менеджер напишет вам."],
    ["ru", "Сотрудник вам написал, а менеджер скоро позвонит."],
    ["en", "Our manager will write to you."],
    ["en", "You will be messaged today."],
  ] as const)("%s is still cut: %s", (locale, text) => {
    expect(remembers(text, locale).forceHandoff).toBe(true)
  })

  it("without memory nobody wrote anything the AI could know of", () => {
    expect(guardOmnichannelCommitments("Rauf sizə 172 000 AZN yazmışdı.", { locale: "az", facts: WROTE }).forceHandoff).toBe(true)
  })
})
