/**
 * The language Da Vinci answers in: the language of the question, not of the interface.
 *
 * Owner, 2026-12-14: he asked «Satışlarda vəziyyət necədi» with the CRM switched to English and was answered in
 * English — the prompt ordered exactly that. The choice is made here, in code and before the model is called, because
 * the answers CRM writes itself (verified reports, «which period?», refusals) need it as much as the prompt does.
 *
 * A question too short to tell («Acme», «KPI») keeps the language of the conversation, and an opening one — the
 * language of the screen.
 */
export type ReplyLocale = "az" | "ru" | "en"

const CYRILLIC = /\p{Script=Cyrillic}/u
const AZERBAIJANI_LETTER = /[əğışçöü]/iu

/** Words of a question. Typed without Azerbaijani letters they are the only sign of the language. No CRM nouns that
 *  people say in every language («deal», «lead», «status», «plan»). */
const AZERBAIJANI_WORDS = new Set((
  "salam nece necedi necedir necedirler nece hansi hansilar kim kimdi kimdir kimin kime ne nedi nedir niye nedir nece var varmi yox yoxdu "
  + "yoxdur bu o men mene menim biz bize bizim sen siz sizin ay ayda ayin hefte heftede heftenin gun gunun bugun bu-gun dunen sabah indi "
  + "goster gosterin ver verin yaz yazin elave et edin ucun ile olan olub oldu olacaq edilib qeder sonra evvel hamisi butun cox az en yaxsi pis "
  + "satis satislar satislarda musteri musteriler musterinin muqavile muqavileler tapsiriq tapsiriqlar sovdelesme sovdelesmeler hesab hesabat "
  + "borc borclu borcu odenis odenilmeyib gecikir geciken veziyyet isci isciler gelir xerc zeng gorus gorusler teklif cemi"
).split(" "))
const ENGLISH_WORDS = new Set((
  "the a an is are was were be been do does did have has had what which who whom whose when where why how many much show list give tell find "
  + "create add make send write my our your their this that these those of for with from about in on at to and or not any all last next today "
  + "yesterday tomorrow week month year please can could should would will me us it there most best top need needs attention overdue"
).split(" "))

/** The language a text is written in, or null when it does not say. */
export function languageOf(text: string): ReplyLocale | null {
  const words = text.match(/[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu) ?? []
  const found: Record<ReplyLocale, number> = { az: 0, ru: 0, en: 0 }
  words.forEach((word, index) => {
    if (CYRILLIC.test(word)) { found.ru++; return }
    const plain = word.toLowerCase()
    // «Əliyev» inside an English question is a name, not a sign of the language.
    const name = index > 0 && word[0] !== word[0].toLowerCase()
    if (AZERBAIJANI_WORDS.has(plain) || (!name && AZERBAIJANI_LETTER.test(word))) found.az++
    else if (ENGLISH_WORDS.has(plain)) found.en++
  })
  // A Russian company's name in a Latin-letter question does not outvote the question; on a tie the Latin words win
  // only because they are words of a sentence, while the Cyrillic one may be the name.
  const latin: ReplyLocale = found.az >= found.en ? "az" : "en"
  if (found.ru > found[latin]) return "ru"
  if (found[latin] === 0) return null
  return found.az === found.en ? null : latin
}

export function replyLocale(message: unknown, history: unknown, screen: unknown): ReplyLocale {
  const asked = languageOf(String(message ?? ""))
  if (asked) return asked
  const before = Array.isArray(history) ? history : []
  for (let index = before.length - 1; index >= 0; index--) {
    const entry = before[index] as { role?: unknown; content?: unknown } | null
    if (entry?.role !== "user" || typeof entry.content !== "string") continue
    const said = languageOf(entry.content)
    if (said) return said
  }
  return screen === "az" || screen === "en" ? screen : "ru"
}
