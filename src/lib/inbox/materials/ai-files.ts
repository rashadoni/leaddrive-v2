/**
 * «AI fayl göndərir» — the inbox AI sends a customer a file from «Materiallar» (owner 2026-12-23, plan
 * docs/module-plans/ai-agent-sales-gaps.md, step 4). Pure: the reply engines and the example on «AI agent» ask the
 * same functions.
 *
 * The model never names a file: it is shown at most five materials, each under a mark of this turn (`m1`), and puts
 * the mark at the end of its answer. What the mark stands for, whether this channel carries the file and whether the
 * customer asked at all is decided here. A mark nobody was shown sends nothing, and «göndərirəm» without a file is
 * taken out of the answer — the customer is not told of a file that is not coming.
 */
import { foldForMatch, SENTENCE_BOUNDARY_RE } from "@/lib/inbox/omnichannel-commitment-rules"
import { mayAcceptAnOffer } from "@/lib/inbox/whatsapp-person-offer"
import { MATERIAL_CHANNELS, materialGoes, type MaterialShape } from "@/lib/inbox/materials/limits"

export const AI_FILES_SETTINGS_KEY = "inboxAiFiles"
/** What the model chooses from. */
export const AI_FILES_SHOWN = 5
export const AI_FILES_PER_REPLY = 2

export interface AiFilesSetting { enabled: boolean }

/** Off until an administrator switched it on: nobody's AI starts sending files by itself. */
export function readAiFilesSetting(settings: unknown): AiFilesSetting {
  const stored = settings && typeof settings === "object" ? (settings as Record<string, unknown>)[AI_FILES_SETTINGS_KEY] : null
  return { enabled: !!stored && typeof stored === "object" && (stored as Record<string, unknown>).enabled === true }
}

/** The AI sends files where the channel takes them; on the others it answers as it always did. */
export const aiSendsFilesOn = (channel: string): boolean => (MATERIAL_CHANNELS as readonly string[]).includes(channel)

export type FileLanguage = "az" | "ru" | "en"

export type AiMaterial = MaterialShape & { id: string; name: string; whenToSend: string; language: string }

/** A material as this turn's model sees it. */
export type ShownMaterial<T extends AiMaterial = AiMaterial> = { mark: string; material: T; goes: boolean; alreadySent: boolean; score: number }

/* ── what a message is about ─────────────────────────────── */

const LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "c", ш: "s", щ: "s", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
}
/** One spelling for the three languages: «План» and «planı» meet as «plan…». */
const plain = (text: string): string => foldForMatch(text).replace(/[а-яё]/gu, (letter) => LATIN[letter] ?? letter)

/** Kinds of file customers ask for by name, in the words of the three languages (after `plain`). */
const FILE_NOUNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["plan", /^(?:plan(?!las|irue|iruyu)|layout|floorplan|certej)/u],
  ["catalogue", /^(?:katalo[qkg]|catalog|bro[sc]|bukle|leaflet|prospekt)/u],
  ["price", /^pra[iy]s/u],
  ["picture", /^(?:sekil|foto|photo|pictur|kartin|izobraj|render|image)/u],
  ["video", /^(?:video|rolik)/u],
  ["tour", /^(?:3d|tur$|turu|tours?$|gezinti|progulk)/u],
  ["document", /^(?:sened|dokument|document|sertifi|certifi|pdf|fayl|files?$|prezent|present|teqdimat)/u],
]
/** What the files are of; the same thing under different words. */
const THINGS: ReadonlyArray<readonly [string, RegExp]> = [
  ["price", /^(?:qiymet|tsen|tarif|smet|prices?$)/u],
  ["flat", /^(?:menzil|kvartir|flat|apartment|odnusk|dvusk|tresk|otaq|komnat|room|bedroom)/u],
  ["yard", /^(?:heyet|dvor|yard|courtyard)/u],
  ["parking", /^(?:parkin|parkov|dayanacaq|garaj|garage)/u],
  ["building", /^(?:bina|fasad|dom[aeu]?$|zdani|building|house|facade)/u],
  ["credit", /^(?:kredit|credit|ipotek|mortgage|taksit|hisseli|rassrock|installment)/u],
  ["delivery", /^(?:catdir|dostav|deliver)/u],
  ["warranty", /^(?:zemanet|qaranti|garanti|warranty)/u],
]
const NUMBERS: ReadonlyArray<readonly [string, RegExp]> = [
  ["1", /^(?:odnok|odnusk|birotaq)/u],
  ["2", /^(?:iki|two|dva$|dve$|dvux|dvusk)/u],
  ["3", /^(?:uc$|ucotaq|ucuncu|three|tri$|trex|tresk)/u],
  ["4", /^(?:dord|four|cetir)/u],
  ["5", /^(?:bes$|besotaq|besinci|five|pyati?$|pyatik)/u],
]
/** «Есть», «üçün», «the»: they name nothing. */
const EMPTY = new Set(("var varmi yox ucun ile bir bu size mene bize zehmet olmasa xahis salam olar olanda haqqinda bagli onun ona nece ne musteri "
  + "est mojno pojaluysta kogda dlya mne vam nam vas ili pro pri klient the for you have with when they ask about please could can customer").split(" "))
/** Verbs of asking and sending, in any form: they say what is wanted, not of what. */
const EMPTY_VERB = /^(?:gonder|sorus|istey|isted|lazim|maraq|prisl|otpra|spras|xoc|want|send|show|need)/u

/** The words of a text as they are compared: a known kind or thing once, a number, else the first five letters. */
function wordsOf(text: string): { words: Set<string>; numbers: Set<string> } {
  const words = new Set<string>()
  const numbers = new Set<string>()
  const read = plain(text).replace(/(?<![\p{L}\p{N}])(?:bir\s+(?=otaq)|one[\s-]+(?=(?:bed)?room))/gu, "1 ")
  for (const word of read.match(/\d+d?(?!\p{L})|\d+|\p{L}+/gu) ?? []) {
    if (/^\d+$/u.test(word)) {
      // A year or a price tells no flat from another.
      if (Number(word) > 0 && Number(word) < 100) numbers.add(String(Number(word)))
      continue
    }
    const number = NUMBERS.find(([, form]) => form.test(word))
    if (number) numbers.add(number[0])
    const known = [...FILE_NOUNS, ...THINGS].filter(([, form]) => form.test(word)).map(([name]) => `#${name}`)
    // «Трёхкомнатная», «ikiotaqlı»: the number and the flat in one word.
    if (/komnat|otaq/u.test(word)) known.push("#flat")
    if (known.length > 0) known.forEach((name) => words.add(name))
    else if (!number && word.length >= 3 && !EMPTY.has(word) && !EMPTY_VERB.test(word)) words.add(word.slice(0, 5))
  }
  return { words, numbers }
}

/** How well a text calls for a material: a word in common — 1, the same number — 1.5, another number — hardly at all. */
export function materialScore(text: string, material: Pick<AiMaterial, "name" | "whenToSend">): number {
  const asked = wordsOf(text)
  const about = wordsOf(`${material.name} ${material.whenToSend}`)
  let score = [...asked.words].filter((word) => about.words.has(word)).length
  if (asked.numbers.size > 0 && about.numbers.size > 0) {
    if ([...asked.numbers].some((number) => about.numbers.has(number))) score += 1.5
    else score *= 0.3
  }
  return score
}

/** Every word and number of the sentence is this material's own: it speaks of this file and of nothing beside it. */
function namesExactly(sentence: string, material: Pick<AiMaterial, "name">): boolean {
  const said = wordsOf(sentence)
  const about = wordsOf(material.name)
  return said.words.size > 0 && [...said.words].every((word) => about.words.has(word)) && [...said.numbers].every((number) => about.numbers.has(number))
}

/**
 * The materials the model is shown: those the message calls for first, the ones the talk before it was about next, and
 * the newest after them, so that a small library is seen whole. In another language than the answer's — after the same
 * file in its own.
 */
export function pickMaterials<T extends AiMaterial>(input: {
  materials: readonly T[]
  channel: string
  customerText: string
  /** The conversation before the message: «bəli, göndərin» alone calls for nothing. */
  earlier?: string
  language: FileLanguage
  alreadySent?: ReadonlySet<string>
}): ShownMaterial<T>[] {
  return input.materials
    .map((material, index) => {
      const own = material.language === "any" || material.language === input.language
      const score = materialScore(input.customerText, material) + 0.4 * (input.earlier ? materialScore(input.earlier, material) : 0)
      return { material, index, score: score * (own ? 1 : 0.8), own }
    })
    .sort((a, b) => b.score - a.score || Number(b.own) - Number(a.own) || a.index - b.index)
    .slice(0, AI_FILES_SHOWN)
    .map(({ material, score }, place) => ({
      mark: `m${place + 1}`, material, score, goes: materialGoes(material, input.channel).ok, alreadySent: input.alreadySent?.has(material.id) ?? false,
    }))
}

/* ── what the model is told ──────────────────────────────── */

const KIND_WORDS: Record<string, string> = { image: "картинка", document: "документ", video: "видео", link: "ссылка" }
const LANGUAGE_WORDS: Record<string, string> = { az: "на азербайджанском", ru: "на русском", en: "на английском" }
const oneLine = (text: string, max: number): string => text.replace(/[[\]\s]+/gu, " ").trim().slice(0, max)

/**
 * The list and its rules, after the company's facts were taken: a file's name is no fact for the price rule. Written
 * without a digit beside money and without a word about a benefit for the same reason.
 */
export function aiFilesPrompt(shown: readonly ShownMaterial[]): string {
  if (shown.length === 0) {
    return `

ФАЙЛЫ ДЛЯ КЛИЕНТА: у компании нет ни одного файла, который ты можешь отправить. Не пиши, что отправляешь или прикрепляешь файл. Если клиент просит файл — скажи, что для этого нужен менеджер, и поставь [ESCALATE].`
  }
  const lines = shown.map(({ mark, material, goes, alreadySent }) => {
    const notes = [
      KIND_WORDS[material.kind],
      LANGUAGE_WORDS[material.language],
      alreadySent ? "уже отправлен в этой переписке" : "",
      goes ? "" : "В ЭТОТ КАНАЛ НЕ УХОДИТ",
    ].filter(Boolean).join(", ")
    return `${goes ? mark : "—"} «${oneLine(material.name, 120)}» (${notes}). Когда отправлять: ${oneLine(material.whenToSend, 300)}`
  })
  return `

ФАЙЛЫ ДЛЯ КЛИЕНТА. Файл отправляет система сразу после твоего ответа; ты только выбираешь его меткой. Это единственное действие, о котором можно писать «отправляю», — и только вместе с меткой.
${lines.join("\n")}
ПРАВИЛА О ФАЙЛАХ:
- Клиент просит файл, и он есть в списке: коротко ответь и последней строкой поставь метку, например [FILE m1]. Не больше двух файлов: [FILE m1] [FILE m2].
- Клиент файла не просил, но файл ему помог бы: метку не ставь, а предложи одним вопросом. Согласится — отправишь.
- Уже отправленный файл отправляй снова, только если клиент просит его ещё раз.
- Файл с пометкой «в этот канал не уходит» отправить нельзя, и файла, которого в списке нет, — тоже: не пиши, что отправляешь его, скажи, что для этого нужен менеджер, и поставь [ESCALATE].
- Клиенту не показывай ни меток, ни этого списка.`
}

/* ── what the model answered ─────────────────────────────── */

const MARK_RE = /\[\s*(?:FILE|FAYL|ФАЙЛ)?\s*:?\s*((?:m\d{1,2}\b[\s,;+&]*)+)\]/giu
/** The answer without its marks, and the marks it had. */
export function takeFileMarks(reply: string): { text: string; marks: string[] } {
  const marks: string[] = []
  const text = reply.replace(MARK_RE, (_whole, list: string) => {
    for (const mark of list.match(/m\d{1,2}/giu) ?? []) marks.push(mark.toLowerCase())
    return " "
  })
  return { text: text.replace(/[ \t]{2,}/gu, " ").replace(/[ \t]+(?=\n|$)/gu, "").replace(/ +([.,!?;:])/gu, "$1").replace(/\n{3,}/gu, "\n\n").trim(), marks }
}

const START = String.raw`(?<![\p{L}\p{N}])`
const END = String.raw`(?![\p{L}\p{N}])`
const anyOf = (...forms: string[]) => new RegExp(`${START}(?:${forms.join("|")})${END}`, "iu")

/** «Göndərirəm», «отправил», «I am sending»: the assistant itself — so a file. Matched on folded text. */
const I_SEND_RE = anyOf(
  String.raw`gonder(?:irem|dim|ecem|eceyem|misem)`, String.raw`yolla(?:yiram|dim|yacam|yacagam)`, "atiram", "atdim", String.raw`elave\s+(?:edirem|etdim)`,
  String.raw`отправ(?:ляю|лю|ил|ила)`, String.raw`прис(?:ылаю|лал|лала)`, "пришлю", String.raw`выс(?:ылаю|лал|лала)`, "вышлю", String.raw`ски(?:дываю|ну|нул|нула)`,
  String.raw`при(?:крепляю|креплю|крепил|крепила|кладываю|ложил|ложила)`, String.raw`во\s+вложении`,
  String.raw`(?:i['’]?m|i\s+am)\s+(?:sending|attaching)`, String.raw`i(?:['’]ve|\s+have|['’]ll|\s+will)?\s+(?:just\s+)?(?:sent|send|attached|attach)`, String.raw`(?:is|are|find)\s+attached`, String.raw`attached\s+(?:is|are)`,
)
/** «Göndəririk», «отправляем», «göndərildi» may be about goods: a file only when one is named. */
const WE_SEND_RE = anyOf(
  String.raw`gonder(?:irik|dik|eceyik|misik|ilir|ildi|ilib)`, String.raw`yolla(?:yiriq|diq|yacagiq)`, String.raw`elave\s+(?:edirik|etdik|olunub)`,
  String.raw`отправ(?:ляем|им|или|лен|лена|лено|лены)`, String.raw`прис(?:ылаем|лали)`, "пришлем", String.raw`выс(?:ылаем|лали)`, "вышлем", String.raw`ски(?:дываем|нем|нули)`,
  String.raw`при(?:крепляем|крепим|крепили|креплен|креплена|креплены|ложили|ложен|ложена|ложены)`,
  String.raw`(?:we['’]?re|we\s+are)\s+(?:sending|attaching)`, String.raw`we(?:['’]ve|\s+have|['’]ll|\s+will)?\s+(?:just\s+)?(?:sent|send|attached|attach)`,
)
/** «Buyurun, plan» / «Вот каталог» / «Here is the plan»: the same, with the file named. */
const HANDS_RE = anyOf("buyurun", "budur", "вот", "держите", String.raw`here\s+(?:is|are|you)`)
/** What is given in words, not as a file: an address, a number, a link. */
const IN_WORDS_RE = anyOf(String.raw`unvan\p{L}*`, String.raw`nomre\p{L}*`, String.raw`link\p{L}*`, String.raw`lokasiya\p{L}*`, String.raw`адрес\p{L}*`, String.raw`номер\p{L}*`, String.raw`ссылк\p{L}*`, String.raw`локаци\p{L}*`, "address", "number", "location")
const URL_RE = /https?:\/\/|www\./iu
const ASKS_RE = /\?[^\p{L}\p{N}]*$/u

const sentencesOf = (text: string): string[] => text.split(SENTENCE_BOUNDARY_RE).filter((sentence) => sentence.trim())
const namesAFile = (text: string): boolean => (plain(text).match(/\d+d?|[\p{L}]+/gu) ?? []).some((word) => FILE_NOUNS.some(([, form]) => form.test(word)))

/** The sentence tells the customer a file is coming. */
export function saysFileIsComing(sentence: string): boolean {
  if (ASKS_RE.test(sentence) || URL_RE.test(sentence)) return false
  const folded = foldForMatch(sentence)
  const file = namesAFile(sentence)
  if (IN_WORDS_RE.test(folded) && !file) return false
  return I_SEND_RE.test(folded) || (file && (WE_SEND_RE.test(folded) || HANDS_RE.test(folded)))
}

/** A word of sending addressed to us. «Göndərdim», «отправил» is the customer's own deed. */
const ASKING_RE = anyOf(
  String.raw`gonder(?!dim|dik|irem|irik|misem)\p{L}*`, String.raw`yolla(?!dim|diq|yiram)\p{L}*`, "atin", "atarsiniz", String.raw`ata\s+biler\p{L}*`, String.raw`goster\p{L}*`, String.raw`paylas\p{L}*`,
  String.raw`пришл(?:и|ите|ете|ешь)`, "прислать", String.raw`присыла(?:й|йте|ть)`, String.raw`отправ(?:ь|ьте|ить|ите|ишь|ляйте)`, String.raw`вышл(?:и|ите|ете|ешь)`, "выслать",
  String.raw`скин(?:ь|ьте|уть|ете|ешь)`, String.raw`покаж(?:и|ите|ете|ешь)`, "показать", "send", "show", "share",
)
const OFFERED_RE = anyOf(
  String.raw`gonder(?:im|ek|ilsin|e\s+bilerem|e\s+bilerik)`, String.raw`yolla(?:yim|yaq)`, "atim", String.raw`(?:при|вы)слать`, String.raw`(?:пришлю|вышлю|скину|скинуть|отправить|отправлю|показать)`, "send", "share", "show",
)

/** The customer asks for a file: a word of sending, or the file itself is named. */
export const asksForFile = (customerText: string): boolean => ASKING_RE.test(foldForMatch(customerText)) || namesAFile(customerText)

/** «Bəli» to «Planı göndərim?» in the answer before it. */
export function acceptsOfferedFile(customerText: string, previousReply: string): boolean {
  if (!mayAcceptAnOffer(customerText)) return false
  return sentencesOf(previousReply).some((sentence) => ASKS_RE.test(sentence) && OFFERED_RE.test(foldForMatch(sentence)))
}

/** What the code itself writes to a customer about a file. The example on «AI agent» shows the same words. */
export const SAYS_NAMED: Record<FileLanguage, (names: string) => string> = {
  az: (names) => `Buyurun: ${names}.`, ru: (names) => `Отправляю: ${names}.`, en: (names) => `Here you are: ${names}.`,
}
export const SAYS_OFFER: Record<FileLanguage, (name: string) => string> = {
  az: (name) => `«${name}» — göndərim?`, ru: (name) => `«${name}» — отправить?`, en: (name) => `«${name}» — shall I send it?`,
}
export const SAYS_NOT_HERE: Record<FileLanguage, string> = {
  az: "Bu faylı burada göndərə bilmirəm, bunun üçün menecerin köməyi lazımdır.",
  ru: "Этот файл я здесь отправить не могу, для этого нужна помощь менеджера.",
  en: "I cannot send this file here; a manager's help is needed for that.",
}

export interface SettledFiles<T extends AiMaterial = AiMaterial> {
  /** The answer as the customer reads it. */
  text: string
  /** What goes after it. */
  files: T[]
  /** The answer spoke of a file that is not going: a person has to send it. */
  handoff: boolean
}

/**
 * What the answer is worth once the code has looked at it.
 *
 * - A mark that was shown and goes to this channel, and the customer asked (or said yes to our offer): the file goes.
 * - The customer did not ask: the file is offered instead, in one question.
 * - «Göndərirəm» with no mark, or with one nobody was shown: the file goes when the sentence names exactly one of
 *   those shown, word for word; otherwise the sentence is taken out and a person is called.
 */
export function settleFiles<T extends AiMaterial>(input: {
  reply: string
  shown: readonly ShownMaterial<T>[]
  customerText: string
  previousReply?: string
  language: FileLanguage
}): SettledFiles<T> {
  const { text, marks } = takeFileMarks(input.reply)
  const sendable = input.shown.filter((entry) => entry.goes)
  let chosen = [...new Set(marks)].flatMap((mark) => sendable.find((entry) => entry.mark === mark) ?? []).slice(0, AI_FILES_PER_REPLY)
  const sentences = sentencesOf(text)
  const coming = sentences.filter(saysFileIsComing)
  if (chosen.length === 0 && coming.length > 0) {
    // Among all that were shown, the ones that cannot go too: «ödəniş planı» must not turn into another plan.
    const named = input.shown.filter((entry) => namesExactly(coming.join(" "), entry.material))
    if (named.length === 1 && named[0].goes) chosen = [named[0]]
  }
  const withoutPromise = () => sentences.filter((sentence) => !saysFileIsComing(sentence)).map((sentence) => sentence.trim()).join(" ")
  if (chosen.length === 0) {
    if (coming.length === 0) return { text, files: [], handoff: false }
    return { text: withoutPromise() || SAYS_NOT_HERE[input.language], files: [], handoff: true }
  }
  if (!asksForFile(input.customerText) && !acceptsOfferedFile(input.customerText, input.previousReply ?? "")) {
    const rest = withoutPromise()
    const offered = sentencesOf(rest).some((sentence) => ASKS_RE.test(sentence) && OFFERED_RE.test(foldForMatch(sentence)))
    return { text: offered ? rest : [rest, SAYS_OFFER[input.language](chosen[0].material.name)].filter(Boolean).join(" "), files: [], handoff: false }
  }
  const files = chosen.map((entry) => entry.material)
  return { text: text || SAYS_NAMED[input.language](files.map((file) => `«${file.name}»`).join(", ")), files, handoff: false }
}
