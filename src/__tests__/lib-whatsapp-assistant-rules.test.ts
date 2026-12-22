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
  companyForbidsPrices,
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
    // What the real model did with the first wording (2026-12-22): asked about a flat the list does not
    // have, it answered «we have no such flat» and called nobody. Absence from the list is not absence
    // from the company — the rule now says so in as many words.
    expect(PRICE_RULES_WITH_PRICE_LIST.sales).toMatch(/в сведениях нет — это НЕ значит, что компания этого не предлагает/)
    expect(PRICE_RULES_WITH_PRICE_LIST.sales).toMatch(/не говори, что этого нет, не придумывай цену/)
    expect(PRICE_RULES_WITH_PRICE_LIST.sales).toMatch(/Сам ничего не считай/)
    expect(PRICE_RULES_WITH_PRICE_LIST.sales).toContain("[CREATE_TICKET]")
  })

  // The same run: beside «цены не называй» in the company's own instructions the model named the price
  // all the same. So the company's ban is read in code, and such a company keeps the old pair of rules.
  it.each([
    ["Цены клиентам не называй, приглашай в офис.", "ru, the verb after the price"],
    ["Не называй цены в переписке — только на встрече.", "ru, the verb before the price"],
    ["О ценах не говори. Зови менеджера.", "ru, «о ценах не говори»"],
    ["Стоимость не озвучивать до осмотра объекта.", "ru, «стоимость не озвучивать»"],
    ["Прайс клиентам не отправляй.", "ru, the price list is not to be sent"],
    ["Qiymətləri müştəriyə demə, ofisə dəvət et.", "az, «demə»"],
    ["Qiymət barədə məlumat verməyin.", "az, «verməyin»"],
    ["Biz qiymətləri yazışmada demirik.", "az, «we do not say them»"],
    ["AI qiymət deməsin.", "az, «let it not say»"],
    ["Never quote prices in chat; invite the customer to the office.", "en, «never quote»"],
    ["Do not share our pricing.", "en, «do not share»"],
    ["Prices are not to be disclosed before a viewing.", "en, the passive"],
  ])("a company that forbids naming prices keeps the old rules beside its own price list: %s (%s)", (ban) => {
    const facts = `\n\nДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ:\n${ban}\n\nФАКТЫ КОМПАНИИ (утверждены компанией; цены и условия называй только отсюда):\n- 2 otaqlı mənzil: 145 000 AZN-dən`
    expect(companyNamesPrices(facts)).toBe(true)
    expect(companyForbidsPrices(facts)).toBe(true)
    expect(whatsAppPriceRules(facts)).toEqual({ priceList: false, ...PRICE_RULES_WITHOUT_PRICE_LIST })
    expect(promptFor(facts)).toBe(promptFor(""))
  })

  it.each([
    // The fixed words the CRM itself puts around a company's facts — none of them is the company's ban.
    ["ФАКТЫ КОМПАНИИ (утверждены компанией; цены и условия называй только отсюда):\n- Paket: 100 AZN", "the heading of the facts"],
    ["О цене и длительности отвечай только по этому списку. Свободное время тебе неизвестно: если клиент хочет записаться, скажи, что предложишь подходящее время.\n- Saç kəsimi: 25 ₼", "the services' rule, ru"],
    ["Qiymət və müddət barədə yalnız bu siyahıdan cavab ver. Boş vaxtı sən bilmirsən: müştəri yazılmaq istəsə, uyğun vaxtları təklif edəcəyini de.\n- Saç kəsimi: 25 ₼", "the services' rule, az"],
    ["Answer about price and duration only from this list. You do not know the free times.\n- Haircut: 25 AZN", "the services' rule, en"],
    ["ответь текстом этого ответа почти дословно: те же факты, цены, пункты, их порядок и формулировки. Не пересказывай, не сокращай и ничего не добавляй от себя.\n- Paket: 100 AZN", "the rule of the approved answers"],
    // And what a company writes about its prices without forbidding them.
    ["Не говори о конкурентах, цены у нас ниже: пакет 100 AZN.", "the verb belongs to another clause"],
    ["Не давай скидку без согласования, цена фиксированная: 100 AZN.", "a ban on a discount, not on the price"],
    ["Цены не включают доставку. Пакет: 100 AZN.", "what the price does not include"],
    ["Qiymətə çatdırılma daxil deyil. Paket: 100 AZN.", "az, what the price does not include"],
    ["Qiyməti menecer verir, paket 100 AZN-dən başlayır.", "az, «verir» is «gives»"],
    ["Qiymət demək üçün əvvəlcə sahəni soruş. Paket: 100 AZN.", "az, «demək» is the plain verb"],
    ["We never share your data. Prices: package 100 AZN.", "en, another sentence"],
    ["Prices do not include delivery. Package: 100 AZN.", "en, what the price does not include"],
  ])("does not take for a ban: %s (%s)", (facts) => {
    expect(companyNamesPrices(facts)).toBe(true)
    expect(companyForbidsPrices(facts)).toBe(false)
    expect(whatsAppPriceRules(facts).priceList).toBe(true)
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
