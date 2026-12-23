/**
 * A manager promised, and a manager merely offered — in the reply of the WhatsApp assistant.
 *
 * The webhook calls a person when the reply itself speaks of one («передам менеджеру», «menecerə
 * yönləndirirəm»): without that call a promise hangs. The same words also end an answer that needs
 * nobody: «2 otaqlı mənzil 145 000 AZN-dən başlayır. Əlavə suallarınız varsa, menecerə yönləndirə
 * bilərəm.» Until 2026-12-23 that rang the whole inbox team — on the real model in 4 answers of 15
 * that had named the price asked for (the price runs of 2026-12-22). Owner: «Да, делай».
 *
 * So one case, and only this one, calls nobody: the reply names a price of the company's own, leaves
 * nothing of the question to a person, and speaks of a manager in nothing but an offer for FURTHER
 * questions. Everything the code is not sure of calls a person, as before: a needless call costs a
 * glance, a missing one costs the customer. The model's own markers, the commitment guard, a
 * complaint and the length of the chat are not decided here and call a person whatever this says.
 *
 * An offer that calls nobody has to be kept when it is accepted. Rule 10 asks the model for
 * [ESCALATE] on the customer's «Bəli»; no wording is trusted alone with that — the call that used to
 * come with the offer is gone — so `acceptsOfferedPerson` reads the «yes» in code.
 */
import { moneyIn, offerFactsFrom } from "@/lib/ai/offer-grounding"
import { foldForMatch, SENTENCE_BOUNDARY_RE } from "@/lib/inbox/omnichannel-commitment-rules"

/** Words by which the reply speaks of bringing a person in — a promise or an offer alike. */
const PERSON_PROMISED_RE = /(передам\s+(менедже|специалист|коллег))|(свяжется\s+с\s+вами)|(перезвон(им|ит))|(наш\s+менеджер\s+(свяж|перезвон))|(menecer[eə]\s+(yönl[eə]ndir|ötür))|(sizinl[eə]\s+[eə]laq[eə]\s+(saxlan|yarad))|(will\s+(contact|get\s+back|reach\s+out))|(our\s+(team|manager)\s+will)/i

export function speaksOfBringingAPerson(reply: string): boolean {
  return PERSON_PROMISED_RE.test(reply)
}

// Everything below is matched on folded text (foldForMatch): lower case, Azerbaijani letters as Latin,
// «ё» as «е».
const START = String.raw`(?<![\p{L}\p{N}])`
const END = String.raw`(?![\p{L}\p{N}])`
const wholeWord = (...alternatives: string[]) => new RegExp(`${START}(?:${alternatives.join("|")})${END}`, "iu")

/** Somebody of the company. */
const PERSON_RE = wholeWord(
  String.raw`(?:менеджер|специалист|консультант|оператор|сотрудник|коллег|представител)\p{L}*`,
  String.raw`(?:menecer|operator|mutexessis|meslehetci|emekdas|numayende|komanda)\p{L}*`,
  String.raw`(?:manager|specialist|consultant|agent|colleague|representative|team|staff)s?`,
)

/** The sentence leaves the step to the customer: asks, sets a condition, or says what we could do. */
const LEFT_TO_CUSTOMER_RE = wholeWord(
  String.raw`если|при\s+необходимости|мог(?:у|ут|ла|ли|ло)|можем|может`,
  String.raw`eger|varsa|olarsa|olsa|lazimdirsa|isteseniz|istesen|isteyirsinizse|isteyirsense|maraqlidirsa`,
  String.raw`(?:yonlendir|yonelt|otur|elaqelendir|qos)\p{L}*\s+bil(?:er)?(?:em|ik)`,
  String.raw`if|should\s+you|can|could|happy\s+to`,
)
/** «…istəyirsiniz?», with whatever smile follows the question mark. */
const ASKS_RE = /\?[^\p{L}\p{N}]*$/u

/** …and it is about something more than what was asked. */
const FURTHER_RE = wholeWord(
  String.raw`еще|дополнительн\p{L}*|подробн\p{L}*|больше|друг(?:ие|их|ой|им)`,
  String.raw`(?:есть|будут|появятся|возникнут|останутся|остались)\s+(?:\p{L}+\s+)?вопрос\p{L}*`,
  String.raw`elave|basqa|diger|etrafli|daha\s+cox`,
  String.raw`(?:her\s+hansi\s+)?sual\p{L}*\s+(?:varsa|olarsa|olsa)`,
  String.raw`more|further|additional|other|else|any\s+questions`,
)

/** The reply says that something asked for is missing, or that what it lists is all it has. */
const SOMETHING_MISSING_RE = wholeWord(
  String.raw`нет|только|сожалени\p{L}*|не\s+(?:знаю|указан\p{L}*|могу|располага\p{L}*|наш\p{L}*)|неизвестн\p{L}*`,
  String.raw`yox(?:du|dur|umdur)?|yalniz|ancaq|teessuf|deyil\p{L}*|bilmirem|tapilma\p{L}*`,
  String.raw`no|not|only|unfortunately|\p{L}+n['’]t|cannot`,
)

/** Something of the answer still waits for that person. */
const TO_BE_CONFIRMED_RE = wholeWord(
  String.raw`(?:точн|уточн|подтвер)\p{L}*`,
  String.raw`(?:deqiq|tesdiq)\p{L}*`,
  String.raw`exact\p{L}*|confirm\p{L}*`,
)

/** The customer asked for a person, or for a call, in so many words. «На 2 человека» is not that. */
const ASKS_FOR_PERSON_RE = wholeWord(
  String.raw`(?:менеджер|специалист|консультант|оператор|сотрудник|представител)\p{L}*|(?:с|живой|живого|живым)\s+человек\p{L}*|(?:по|пере)?звон\p{L}*|свяж\p{L}*|связ\p{L}*`,
  String.raw`(?:menecer|operator|mutexessis|meslehetci|emekdas|numayende|insan)\p{L}*|adamla|zeng\p{L}*|elaqe\p{L}*|danis\p{L}*`,
  String.raw`manager|specialist|consultant|agent|human|(?:a|real)\s+person|someone|representative|call|contact`,
)

const sentencesOf = (text: string) => text.split(SENTENCE_BOUNDARY_RE).filter((sentence) => sentence.trim())

/** The customer is asked, or told what could be done if they wish. */
const leftToCustomer = (folded: string) => ASKS_RE.test(folded) || LEFT_TO_CUSTOMER_RE.test(folded)

/** «Əlavə suallarınız varsa, menecerə yönləndirə bilərəm» — an offer for later, not a promise. */
const isCourtesyOffer = (folded: string) =>
  leftToCustomer(folded) && FURTHER_RE.test(folded) && !TO_BE_CONFIRMED_RE.test(folded)

/**
 * Whether the reply answered the price question itself and only offers a person for further
 * questions — the one reply that speaks of a manager and needs none.
 *
 * `companyPrices` — the words the company's prices are read from; empty for a company that forbade
 * naming them, and then no reply qualifies.
 */
export function pricedReplyOnlyOffersAPerson(input: { reply: string; customerText: string; companyPrices: string }): boolean {
  const known = offerFactsFrom(input.companyPrices).numbers
  if (![...moneyIn(input.reply)].some((amount) => known.has(amount))) return false

  const asked = foldForMatch(input.customerText)
  if (ASKS_FOR_PERSON_RE.test(asked)) return false
  // «3 otaqlı neçəyədir?» answered with the prices of 1 and 2: the number asked about is not there.
  // A phone number the customer left is not there either — and is left to be called.
  const said = foldForMatch(input.reply)
  const saidNumbers = new Set(said.match(/\d+/g) ?? [])
  if ((asked.match(/\d+/g) ?? []).some((number) => !saidNumbers.has(number))) return false
  if (SOMETHING_MISSING_RE.test(said)) return false

  return sentencesOf(input.reply).every((sentence) => {
    const folded = foldForMatch(sentence)
    return !(PERSON_RE.test(folded) || PERSON_PROMISED_RE.test(sentence)) || isCourtesyOffer(folded)
  })
}

/** A message that opens with a «yes». */
const OPENS_WITH_YES_RE = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:да|ага|угу|давай(?:те)?|конечно|beli|he+|elbette|olar|yes|yeah|yep|sure)${END}`, "iu")
/** «Yönləndirin», «соедините»: the offer taken by its own verb. */
const TAKES_IT_RE = wholeWord(String.raw`(?:передай|соедини|подключи)\p{L}*`, String.raw`(?:yonlendir|elaqelendir)(?:in|iniz)?`, String.raw`connect\s+me|put\s+me\s+through|go\s+ahead`)
/** A message made of nothing but these is an agreement: «istəyirəm, sağ olun», «хорошо, спасибо», «ok». */
const AGREEMENT_WORDS = new Set((
  "да хочу хотел хотела хотелось бы я очень мне нам пожалуйста спасибо можно хорошо ок окей "
  + "beli he men biz cox isteyirem isteyirik isterdim isteyerdim olar oldu yaxsi xahis edirem zehmet olmasa sag ol olun tesekkur "
  + "yes i we do want would like please thanks thank you ok okay"
).split(" "))
const WISH_RE = wholeWord(String.raw`хочу|хотел\p{L}*`, String.raw`isteyir(?:em|ik)|isterdim|isteyerdim`, String.raw`want|like`)
const NO_RE = wholeWord(String.raw`нет|не`, String.raw`yox|istemirem|lazim\s+deyil`, String.raw`no|not|nope`)
const THUMBS_UP_RE = /^\s*(?:👍|👌|✅)/u

type Agreement = "yes" | "ok" | null

/**
 * «yes» — do it, said outright or by asking for the person («menecerlə danışmaq istəyirəm»);
 * «ok» — an agreement only where something was asked; null — neither.
 */
function agreementIn(customerText: string): Agreement {
  const text = foldForMatch(customerText)
  if (NO_RE.test(text)) return null
  if (OPENS_WITH_YES_RE.test(text) || TAKES_IT_RE.test(text) || ASKS_FOR_PERSON_RE.test(text)) return "yes"
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? []
  if (words.length === 0) return THUMBS_UP_RE.test(customerText) ? "ok" : null
  if (!words.every((word) => AGREEMENT_WORDS.has(word))) return null
  return WISH_RE.test(text) ? "yes" : "ok"
}

/** Whether the message could take an offer at all — the reply before it is read only when it could. */
export const mayAcceptAnOffer = (customerText: string): boolean => agreementIn(customerText) !== null

/** «…чтобы мы связались с вами?» names nobody and offers a person all the same. */
const CONTACT_OFFERED_RE = wholeWord(String.raw`связ\p{L}*\s+с\s+вами`, String.raw`sizinle\s+elaqe`, String.raw`(?:contact|call|connect)\s+you`)

/**
 * The customer says «yes» to a person the previous reply offered: from that moment one is owed.
 * «Ok, sağ olun» after a statement («əlavə sualınız varsa…») closes the talk; after a question it
 * is the answer to it.
 */
export function acceptsOfferedPerson(customerText: string, previousReply: string): boolean {
  const agreement = agreementIn(customerText)
  if (!agreement) return false
  const offers = sentencesOf(previousReply).map(foldForMatch).filter((sentence) =>
    (PERSON_RE.test(sentence) || CONTACT_OFFERED_RE.test(sentence)) && leftToCustomer(sentence))
  return agreement === "yes" ? offers.length > 0 : offers.some((sentence) => ASKS_RE.test(sentence))
}
