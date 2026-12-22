/**
 * What WhatsApp's assistant is told about prices (lib/inbox/whatsapp-assistant-rules): a company whose
 * own words name a price has it named to the customer; a company that gave none keeps, word for word,
 * the rules every company had until 2026-12-22. What the webhook then does with the answer is read off
 * a real Postgres in whatsapp-ticket-path-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import { offerFactsFrom, UNGROUNDED_OFFER_FALLBACK } from "@/lib/ai/offer-grounding"
import { guardOmnichannelCommitments } from "@/lib/inbox/omnichannel-commitment-rules"
import {
  companyNamesPrices,
  PRICE_RULES_WITH_PRICE_LIST,
  PRICE_RULES_WITHOUT_PRICE_LIST,
  whatsAppAssistantRules,
  whatsAppPriceRules,
} from "@/lib/inbox/whatsapp-assistant-rules"

/** The two rules as they stood in the webhook's prompt until 2026-12-22. */
const AS_IT_WAS = {
  brief: "5. О ценах не говори — направь к менеджеру.",
  sales:
    '19. ЦЕНЫ И ПРОДАЖИ: если клиент спрашивает цену, стоимость, тариф, "сколько стоит", "qiymət", "price" — НЕ отвечай сам, ставь [CREATE_TICKET] — пусть менеджер свяжется и предложит персонализированно.',
}

const promptFor = (companyFacts: string) => whatsAppAssistantRules(whatsAppPriceRules(companyFacts))

describe("what WhatsApp's assistant is told about prices", () => {
  it.each([
    ["nothing at all", ""],
    ["instructions that say nothing of money", "\n\nДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ:\nОтвечай вежливо. Работаем с 9 до 18, офис на Низами 28."],
    ["a price word without a single figure", "\n\nФАКТЫ КОМПАНИИ (утверждены компанией; цены и условия называй только отсюда):\n- Qiymətlər: hər layihə üçün fərdi hesablanır"],
    ["a service without a price", "\n\nŞİRKƏTİN XİDMƏTLƏRİ (yalnız fakt — vaxt təyin etmə):\n- Konsultasiya: 30 dəq, ofisdə\nQiymət və müddət barədə yalnız bu siyahıdan cavab ver."],
  ])("keeps the old rules, word for word, for a company that gave %s", (_what, companyFacts) => {
    expect(companyNamesPrices(companyFacts)).toBe(false)
    const prompt = promptFor(companyFacts)
    expect(prompt).toContain(`\n${AS_IT_WAS.brief}\n`)
    expect(prompt).toContain(`\n${AS_IT_WAS.sales}\n`)
    expect(prompt).not.toContain(PRICE_RULES_WITH_PRICE_LIST.brief)
    expect(prompt).not.toContain(PRICE_RULES_WITH_PRICE_LIST.sales)
  })

  it.each([
    ["the number's AI agent knowledge", "\n\nФАКТЫ КОМПАНИИ (утверждены компанией; цены и условия называй только отсюда):\n- 2 otaqlı mənzil: 145 000 AZN-dən"],
    ["the support agent's own instructions", "\n\nДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ:\nКонсультация стоит 50 манат, первая встреча бесплатно."],
    ["a «Встречи» service", "\n\nŞİRKƏTİN XİDMƏTLƏRİ (yalnız fakt — vaxt təyin etmə):\n- Saç kəsimi: 30 dəq, 25 ₼, ofisdə"],
    ["a knowledge-base article", "\n\nБАЗА ЗНАНИЙ:\n## Тарифы\nБазовый тариф — $29 в месяц"],
  ])("lets the assistant answer when a price is in %s", (_where, companyFacts) => {
    expect(companyNamesPrices(companyFacts)).toBe(true)
    const prompt = promptFor(companyFacts)
    expect(prompt).toContain(`\n5. ${PRICE_RULES_WITH_PRICE_LIST.brief}\n`)
    expect(prompt).toContain(`\n19. ${PRICE_RULES_WITH_PRICE_LIST.sales}\n`)
    // The ban it replaces is gone: the two would contradict each other in one prompt, as they did.
    expect(prompt).not.toContain("О ценах не говори")
    expect(prompt).not.toContain("НЕ отвечай сам")
  })

  it("changes nothing in the prompt but those two rules", () => {
    const without = promptFor("").split("\n")
    const withList = promptFor("- Paket: 100 AZN").split("\n")
    expect(withList).toHaveLength(without.length)
    const changed = without.flatMap((line, index) => (line === withList[index] ? [] : [line.slice(0, 3)]))
    expect(changed).toEqual(["5. ", "19."])
  })

  it("still tells the assistant not to invent a price, and to hand a missing one to a manager with the marker", () => {
    expect(PRICE_RULES_WITH_PRICE_LIST.brief).toMatch(/только то, что записано в сведениях компании/)
    expect(PRICE_RULES_WITH_PRICE_LIST.sales).toMatch(/нужной цены в сведениях нет — не придумывай/)
    expect(PRICE_RULES_WITH_PRICE_LIST.sales).toContain("[CREATE_TICKET]")
    // The company's own «do not name prices» outranks the price list it also wrote.
    expect(PRICE_RULES_WITH_PRICE_LIST.sales).toMatch(/запрещают называть цены — не называй/)
  })

  it.each(["ru", "az", "en"] as const)("steers a missing price to words the commitment guard lets through (%s)", (locale) => {
    // «Точную цену должен подтвердить менеджер» — not «менеджер свяжется», which the guard removes as a promise.
    const said = guardOmnichannelCommitments(UNGROUNDED_OFFER_FALLBACK[locale], { locale, facts: "- Paket: 100 AZN" })
    expect(said).toMatchObject({ text: UNGROUNDED_OFFER_FALLBACK[locale], violations: [], forceHandoff: false })
  })

  it("gives the price guard nothing it did not accept before", () => {
    // The webhook hands the guard the whole prompt as the company's facts, these rules included. The
    // rules for a company with a price list must not widen that: no new number on a line about money,
    // no word of a discount. (17 and 19 — the numbers of the two rules about money — were there before.)
    const before = offerFactsFrom(whatsAppAssistantRules(PRICE_RULES_WITHOUT_PRICE_LIST))
    const after = offerFactsFrom(whatsAppAssistantRules(PRICE_RULES_WITH_PRICE_LIST))
    expect([...after.numbers].sort()).toEqual([...before.numbers].sort())
    expect([...before.numbers].sort()).toEqual(["17", "19"])
    expect(after.hasOfferWords).toBe(before.hasOfferWords)
    expect(after.hasOfferWords).toBe(false)
  })
})
