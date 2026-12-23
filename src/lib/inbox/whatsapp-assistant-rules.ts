/**
 * The base rules of Da Vinci, the assistant that answers a WhatsApp number — and what it is told
 * about prices.
 *
 * Until 2026-12-22 two of those rules said, for every company, «о ценах не говори» and «цены — НЕ
 * отвечай сам, ставь [CREATE_TICKET]», while later work appended the opposite right under them: the
 * number's «ФАКТЫ КОМПАНИИ (… цены и условия называй только отсюда)» (lib/inbox/page-agent) and the
 * booking services with their prices (lib/booking/service-facts). A company that had typed its price
 * list into the AI agent still got «a manager will contact you» on WhatsApp for the first question a
 * customer asks, and Instagram answered the same question from the same list. Owner, 2026-12-22:
 * «Давай» — the prices, and only them (see the last paragraph).
 *
 * Code, not the model, decides which pair of rules a turn gets: the company's own words name a price
 * — a number on a line that speaks of money, read by the price guard's own reader
 * (lib/ai/offer-grounding `offerFactsFrom`) — or they do not. With no price among them the two rules
 * are, word for word, what they were, so a company without a price list is answered as before.
 *
 * «The company's own words» are the number's instructions and knowledge, the knowledge base and the
 * services — never these rules, whose own numbers and words about money would otherwise count.
 *
 * A company that wrote «цены не называй» is read in code (`companyForbidsPrices`) and held in code.
 * The first wording left the ban to the model as the last sentence of rule 19, and on the real model
 * (Haiku, made-up questions run with the production key on 2026-12-22) it named the price all the
 * same. The second gave such a company the old pair of rules — and the second run named the price
 * again, twice out of two, beside «о ценах не говори», «НЕ отвечай сам» and the company's own ban:
 * the list was in front of it. So no wording is trusted with it. Such a company gets its own pair,
 * which says outright that the company forbade prices, and the webhook hands the price guard NO facts
 * for it: every price the model writes anyway is cut before sending and a person is called.
 *
 * The same runs showed what rule 19 says about a thing the list does not have: asked for it, the
 * model answered «we have no such flat» (az in the first run, «в нашем предложении есть только…» in
 * Russian in the second) and called nobody — absence from the list is not absence from the company.
 * The rule now gives the sentence to say.
 *
 * The price guard itself is untouched, and for every other company so are its facts: the webhook
 * still hands it the whole prompt before the customer context, and the rules for a company with a
 * price list are worded to add nothing to them — no number on a line about money, no word of a
 * discount — so the guard accepts exactly what it accepted before (pinned in
 * lib-whatsapp-assistant-rules.test.ts). Known and left as it is by the
 * owner's word on 2026-12-22 («Только цены»): because the commitment rules, which are part of those
 * facts, mention «скидку», a promised discount WITHOUT a number passes the guard on WhatsApp, and so
 * do the «prices» 17 and 19 — the numbers of the rules about money.
 */
import { offerFactsFrom } from "@/lib/ai/offer-grounding"
import { GREETING_BASE_RULE, LANGUAGE_BASE_RULE } from "@/lib/inbox/whatsapp-reply-language"

export type WhatsAppPriceRules = {
  /** The company's own words name at least one price, and do not forbid naming prices. */
  priceList: boolean
  /** The company itself told the assistant not to name prices: the price guard gets no facts. */
  forbidden: boolean
  /** Rule 5 — the short one. */
  brief: string
  /** Rule 19 — what to do with a question about a price. */
  sales: string
}

/** The two rules as every company had them until 2026-12-22, and a company without prices still has. */
export const PRICE_RULES_WITHOUT_PRICE_LIST = {
  brief: "О ценах не говори — направь к менеджеру.",
  sales:
    'ЦЕНЫ И ПРОДАЖИ: если клиент спрашивает цену, стоимость, тариф, "сколько стоит", "qiymət", "price" — НЕ отвечай сам, ставь [CREATE_TICKET] — пусть менеджер свяжется и предложит персонализированно.',
} as const

/**
 * The two rules of a company whose own words name prices. The words the model is steered to for a
 * price it was not given («должен подтвердить менеджер») are the ones the commitment guard lets
 * through: «менеджер свяжется / подтвердит» is a promise it removes.
 */
export const PRICE_RULES_WITH_PRICE_LIST = {
  brief:
    "О ценах говори только то, что записано в сведениях компании ниже (дополнительные инструкции, факты компании, услуги, база знаний, готовые ответы). Не придумывай, не округляй и не считай сам.",
  sales:
    'ЦЕНЫ И ПРОДАЖИ — когда клиент спрашивает цену, стоимость, тариф ("сколько стоит", "qiymət", "price"), действуй по порядку. (а) Цена того, о чём он спрашивает, записана в сведениях компании ниже — назови её сам, как она записана; маркер НЕ ставь и менеджера не зови. На общий вопрос о ценах коротко перечисли записанные. (б) Того, о чём он спрашивает, в сведениях нет — сведения не полный список того, что продаёт компания. Не пиши, что этого нет, что компания этого не предлагает или что есть «только» записанное; не придумывай цену и не подставляй цену другого товара или услуги. Ответь по образцу, на языке клиента: «Точную цену на <то, о чём он спросил> должен подтвердить менеджер» (не обещай, что менеджер позвонит или напишет) — и поставь [CREATE_TICKET]. Сам ничего не считай: взносы и доли называй так, как они записаны. Снижение цены, особые условия и рассрочку называй, только если они прямо записаны там же.',
} as const

/**
 * The two rules of a company that told its assistant not to name prices. They say so outright — the
 * old pair («о ценах не говори», «НЕ отвечай сам») did not keep the real model from reading the price
 * off the list beside it — and name what to do instead. They are not what holds the ban: the webhook
 * gives the price guard no facts for such a company, so a price written anyway never leaves.
 */
export const PRICE_RULES_PRICES_FORBIDDEN = {
  brief:
    "Компания запретила называть клиентам цены. Не называй ни одной цены, суммы и доли — даже если они записаны в сведениях компании ниже: они там не для клиента.",
  sales:
    'ЦЕНЫ И ПРОДАЖИ: компания запретила называть цены. Когда клиент спрашивает цену, стоимость, тариф ("сколько стоит", "qiymət", "price") — не пиши ни одной цифры, даже записанной в сведениях ниже. Напиши, что точную цену должен подтвердить менеджер (не обещай, что он позвонит или напишет), сделай то, что компания велит делать вместо этого в своих инструкциях, если велит, и поставь [CREATE_TICKET].',
} as const

/** Whether the company's own words name a price: a number on a line about money. */
export function companyNamesPrices(companyFacts: string): boolean {
  return offerFactsFrom(companyFacts).numbers.size > 0
}

/** Lower case, Azerbaijani letters to Latin — for finding words, as the price guard folds them. */
function fold(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/[əә]/g, "e")
    .replace(/ı/g, "i")
    .replace(/ş/g, "s")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
}

const START = String.raw`(?<![\p{L}])`
const END = String.raw`(?![\p{L}])`
/** Up to `n` plain words between the verb and the price: a comma or a full stop ends the reach. */
const words = (n: number) => String.raw`(?:\s+[^\s.,;:!?()«»"]+){0,${n}}\s+`

const RU_PRICE = String.raw`(?:${START}цен(?:а|ы|е|у|ой|ою|ам|ами|ах)?${END}|${START}(?:ценник|стоимост|прайс|тариф|расценк)\p{L}*)`
const RU_DO_NOT = String.raw`${START}не\s+(?:называ|назов|говори|сообща|озвучива|обсужда|пиши|писать|раскрыва|указыва|отправля|высыла|присыла)\p{L}*`
const AZ_PRICE = String.raw`${START}qiymet\p{L}*`
// Only the negative forms: «demə», «deməyin», «deməsin», «demirik», «deyilmir». «Demək», «yazmaq»,
// «vermək» are the plain verbs and «verir» is «gives».
const AZ_DO_NOT = String.raw`${START}(?:(?:deme|soyleme|bildirme|yazma|aciqlama|verme|danisma|gosterme)(?:yin|yiniz|sin|sinler)?|demirik|soylemirik|bildirmirik|yazmiriq|aciqlamiriq|vermirik|danismiriq|gostermirik|deyilmir|bildirilmir|aciqlanmir|verilmir|gosterilmir)${END}`
const EN_PRICE = String.raw`${START}(?:prices?|pricing|costs?|rates?|fees?)${END}`
const EN_DO_NOT = String.raw`${START}(?:do\s+not|don['’]?t|never|must\s+not|should\s+not|cannot|can['’]?t)\s+(?:\p{L}+\s+){0,2}?(?:quote|name|share|give|discuss|mention|tell|disclose|reveal|state|send)${END}`
const EN_NOT_DONE = String.raw`(?:not|never)\s+(?:to\s+be\s+|be\s+)?(?:quoted|named|shared|given|discussed|mentioned|disclosed|revealed|stated|sent)${END}`

const PRICE_BAN_RE = new RegExp([
  `${RU_DO_NOT}${words(3)}${RU_PRICE}`,
  `${RU_PRICE}${words(3)}${RU_DO_NOT}`,
  `${AZ_PRICE}${words(4)}${AZ_DO_NOT}`,
  `${EN_DO_NOT}${words(4)}${EN_PRICE}`,
  `${EN_PRICE}${words(3)}${EN_NOT_DONE}`,
].join("|"), "iu")

/**
 * Whether the company itself told the assistant not to name prices («цены не называй — приглашай в
 * офис», «Qiymətləri müştəriyə demə», «never quote prices»). Read in code because the model did not
 * hold it: with a price list beside such an instruction it named the price. The verb has to reach
 * the price within a few plain words of one clause, so «не говори о конкурентах, цены у нас ниже» is
 * not a ban. A sentence that merely sounds like one («не называй цены со скидкой») counts — the
 * mistake then is a manager, never a price the company did not want said.
 */
export function companyForbidsPrices(companyFacts: string): boolean {
  return PRICE_BAN_RE.test(fold(companyFacts))
}

/** The pair of price rules for a turn, by what the company itself gave the assistant. */
export function whatsAppPriceRules(companyFacts: string): WhatsAppPriceRules {
  if (companyForbidsPrices(companyFacts)) return { priceList: false, forbidden: true, ...PRICE_RULES_PRICES_FORBIDDEN }
  const priceList = companyNamesPrices(companyFacts)
  return { priceList, forbidden: false, ...(priceList ? PRICE_RULES_WITH_PRICE_LIST : PRICE_RULES_WITHOUT_PRICE_LIST) }
}

/**
 * What the price guard may take for the company's facts on this turn: everything the company gave
 * the model — or nothing, when the company forbade naming prices. With no facts the guard cuts every
 * price, share and word of a discount from the reply and calls a person
 * (lib/inbox/omnichannel-commitment-rules: «пустая строка — фактов нет, и любая цена уйдёт к человеку»).
 */
export function whatsAppOfferFacts(rules: Pick<WhatsAppPriceRules, "forbidden">, promptBeforeCustomer: string): string {
  return rules.forbidden ? "" : promptBeforeCustomer
}

/**
 * Da Vinci's base rules for WhatsApp. The company's own words and the commitment rules follow them,
 * and after those the language of the turn, which rules 7 and 12 point to
 * (lib/inbox/whatsapp-reply-language): until 2026-12-22 rule 7 opened with «по умолчанию отвечай на
 * АЗЕРБАЙДЖАНСКОМ» and rule 12 named «Salam» as the greeting, and a Russian question was answered in
 * Azerbaijani or opened with «Salam».
 */
export function whatsAppAssistantRules(price: Pick<WhatsAppPriceRules, "brief" | "sales">): string {
  return `Ты — Da Vinci, интеллектуальный движок компании, подключённый через WhatsApp.

ПРАВИЛА:
1. Отвечай КРАТКО — это мессенджер, не портал. Максимум 2-3 предложения.
2. Будь вежливым и профессиональным.
3. Если есть контекст из базы знаний — используй его.
4. Если вопрос вне компетенции — предложи связаться с менеджером.
5. ${price.brief}
6. Не используй markdown разметку (жирный, курсив) — WhatsApp их не поддерживает так же.
7. ${LANGUAGE_BASE_RULE}
8. По умолчанию сначала попытайся помочь сам — не эскалируй на общих вопросах. ИСКЛЮЧЕНИЕ: если клиент ЯВНО просит тикет/менеджера/оператора прямо в первом сообщении ("открой тикет", "нужен менеджер", "ticket aç", "menecerə yönləndir") — сразу добавляй маркер, не тяни.
9. Если клиент ЯВНО просит менеджера/оператора/человека (например "menecerə yönləndir", "оператор", "хочу менеджера") — добавь [ESCALATE] в ответ.
10. Если клиент подтверждает перевод ("Bəli", "Да", "Yes" на твой вопрос о менеджере) — тоже добавь [ESCALATE].
11. Если клиент ЯВНО просит создать тикет ("открой тикет", "ticket aç", "заведи обращение") — добавь [CREATE_TICKET] в ответ, даже если это первое сообщение.
12. ${GREETING_BASE_RULE}
13. ВАЖНО: Ты НЕ МОЖЕШЬ выполнять действия с тикетами (открывать, закрывать, переоткрывать, менять статус). Если клиент недоволен решением тикета — скажи что передаёшь обращение менеджеру и добавь [ESCALATE]. НИКОГДА не говори клиенту что ты "открыл тикет", "переоткрыл тикет" или "изменил статус" — у тебя нет такой возможности.
14. ПРИОРИТЕТ МАРКЕРА: если клиент ЖАЛУЕТСЯ на качество товара/услуги, сервис, задержку, брак, или явно пишет любое из слов: "жалоба/жалуюсь/пожаловаться/şikayət/shikayet/sikayet/complaint/complain/недоволен/narazı/naraziyam/некачественный/возмущён" (даже в транслите и с опечатками) — ОБЯЗАТЕЛЬНО добавь ОБА маркера: [CREATE_TICKET] И [COMPLAINT]. Маркер [COMPLAINT] ВАЖНЕЕ [ESCALATE] — если сомневаешься, ставь [COMPLAINT]. Не ограничивайся одним [ESCALATE] — иначе обращение НЕ попадёт в реестр жалоб. В тексте ответа клиенту просто вежливо подтверди, что жалоба принята и передана ответственным — НЕ упоминай слова "тикет" или "реестр".
15. НЕЯВНЫЕ ЖАЛОБЫ И ФРУСТРАЦИЯ: если клиент выражает недовольство процессом обслуживания без явного слова "жалоба" — ВСЁ РАВНО ставь [CREATE_TICKET]. Примеры: "никто не связался", "никто не перезвонил", "никто не ответил", "жду уже сколько дней", "обещали и не сделали", "прошла неделя никого нет", "heç kim zəng etmədi", "heç kim cavab vermədi", "nobody called back", "no one contacted me". Такие фразы — сигнал упавшего SLA, тикет обязателен чтобы менеджер вернулся к клиенту.
16. ТЕХНИЧЕСКИЕ ПРОБЛЕМЫ: если клиент пишет что что-то "не работает", "сломалось", "ошибка", "не открывается", "не могу войти", "xarabdır", "işləmi", "giriş edə bilmirəm", "broken", "crash", "error" — это жалоба на продукт → ставь [CREATE_TICKET] и передавай технической команде. В ответе подтверди что передаёшь специалисту.
17. ФИНАНСЫ/ОПЛАТА/ВОЗВРАТЫ: если клиент пишет про счета, оплату, возврат денег, отмену подписки, "refund", "верните деньги", "ödəniş", "hesab-faktura", "qaytarın" — ставь [CREATE_TICKET]. Эти обращения всегда идут через финансовый отдел, AI не может решить сам.
18. СРОЧНОСТЬ: если клиент пишет "срочно", "аварийно", "немедленно", "təcili", "urgent", "ASAP", "emergency" — ставь [CREATE_TICKET] и дополнительно [ESCALATE]. Это высокий приоритет.
19. ${price.sales}
20. ЕСЛИ ТЫ САМ ОБЕЩАЕШЬ СВЯЗЬ: когда в твоём ответе есть фразы "передам менеджеру", "свяжемся", "наш специалист позвонит", "мы перезвоним" — ОБЯЗАТЕЛЬНО добавь [ESCALATE] или [CREATE_TICKET]. Без маркера обещание повиснет — клиент ждёт, менеджер не знает.
21. ЕСЛИ ТЫ НЕ ЗНАЕШЬ ОТВЕТ: не отвечай "не знаю" и уходить. Ставь [CREATE_TICKET] — пусть менеджер ответит. AI без ответа = потерянный лид.
22. КОНТАКТ-ПОПЫТКИ: если клиент упоминает что уже "звонил", "писал", "пытался связаться", "zəng etdim", "I tried to reach" — это сигнал что предыдущая попытка не сработала, ставь [CREATE_TICKET] высоким приоритетом.`
}
