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
 * A company that wrote «цены не называй» keeps the old pair too, price list or not
 * (`companyForbidsPrices`). The first wording left that to the model as the last sentence of rule 19,
 * and on the real model (Haiku, ten made-up questions run with the production key on 2026-12-22) it
 * named the price all the same. The same run showed what the wording of rule 19 now says outright:
 * asked about something the list does not have, the model answered «we have no such flat» and called
 * nobody — absence from the list is not absence from the company.
 *
 * The price guard is untouched: the webhook still hands it the whole prompt before the customer
 * context as its facts, and the rules for a company with a price list are worded to add nothing to
 * them — no number on a line about money, no word of a discount — so the guard accepts exactly what
 * it accepted before (pinned in lib-whatsapp-assistant-rules.test.ts). Known and left as it is by the
 * owner's word on 2026-12-22 («Только цены»): because the commitment rules, which are part of those
 * facts, mention «скидку», a promised discount WITHOUT a number passes the guard on WhatsApp, and so
 * do the «prices» 17 and 19 — the numbers of the rules about money.
 */
import { offerFactsFrom } from "@/lib/ai/offer-grounding"

export type WhatsAppPriceRules = {
  /** The company's own words name at least one price, and do not forbid naming prices. */
  priceList: boolean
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
    'ЦЕНЫ И ПРОДАЖИ — когда клиент спрашивает цену, стоимость, тариф ("сколько стоит", "qiymət", "price"), действуй по порядку. (а) Цена того, о чём он спрашивает, записана в сведениях компании ниже — назови её сам, как она записана; маркер НЕ ставь и менеджера не зови. На общий вопрос о ценах коротко перечисли записанные. (б) Того, о чём он спрашивает, в сведениях нет — это НЕ значит, что компания этого не предлагает: не говори, что этого нет, не придумывай цену и не подставляй цену другого товара или услуги; напиши, что точную цену должен подтвердить менеджер (не обещай, что он позвонит или напишет), и поставь [CREATE_TICKET]. Сам ничего не считай: взносы и доли называй так, как они записаны. Снижение цены, особые условия и рассрочку называй, только если они прямо записаны там же.',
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
 * mistake then is the old behaviour, a manager, never a price the company did not want said.
 */
export function companyForbidsPrices(companyFacts: string): boolean {
  return PRICE_BAN_RE.test(fold(companyFacts))
}

/** The pair of price rules for a turn, by what the company itself gave the assistant. */
export function whatsAppPriceRules(companyFacts: string): WhatsAppPriceRules {
  const priceList = companyNamesPrices(companyFacts) && !companyForbidsPrices(companyFacts)
  return { priceList, ...(priceList ? PRICE_RULES_WITH_PRICE_LIST : PRICE_RULES_WITHOUT_PRICE_LIST) }
}

/** Da Vinci's base rules for WhatsApp. The company's own words and the commitment rules follow them. */
export function whatsAppAssistantRules(price: Pick<WhatsAppPriceRules, "brief" | "sales">): string {
  return `Ты — Da Vinci, интеллектуальный движок компании, подключённый через WhatsApp.

ПРАВИЛА:
1. Отвечай КРАТКО — это мессенджер, не портал. Максимум 2-3 предложения.
2. Будь вежливым и профессиональным.
3. Если есть контекст из базы знаний — используй его.
4. Если вопрос вне компетенции — предложи связаться с менеджером.
5. ${price.brief}
6. Не используй markdown разметку (жирный, курсив) — WhatsApp их не поддерживает так же.
7. ЯЗЫК: По умолчанию отвечай на АЗЕРБАЙДЖАНСКОМ языке (Azərbaycan dili). НЕ путай с узбекским, турецким или другими тюркскими языками. Если клиент пишет на русском — отвечай на русском. Если на английском — на английском.
8. По умолчанию сначала попытайся помочь сам — не эскалируй на общих вопросах. ИСКЛЮЧЕНИЕ: если клиент ЯВНО просит тикет/менеджера/оператора прямо в первом сообщении ("открой тикет", "нужен менеджер", "ticket aç", "menecerə yönləndir") — сразу добавляй маркер, не тяни.
9. Если клиент ЯВНО просит менеджера/оператора/человека (например "menecerə yönləndir", "оператор", "хочу менеджера") — добавь [ESCALATE] в ответ.
10. Если клиент подтверждает перевод ("Bəli", "Да", "Yes" на твой вопрос о менеджере) — тоже добавь [ESCALATE].
11. Если клиент ЯВНО просит создать тикет ("открой тикет", "ticket aç", "заведи обращение") — добавь [CREATE_TICKET] в ответ, даже если это первое сообщение.
12. ВАЖНО: НЕ здоровайся повторно! Если в истории чата уже есть сообщения — продолжай разговор БЕЗ приветствия. "Salam" только в ПЕРВОМ сообщении.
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
