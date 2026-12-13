"use client"

import { useCallback, useEffect, useState } from "react"
import { formatDate } from "@/lib/format-date"
import { whatsappDigits, type ClientLocale, type ClientQuoteBlock, type ClientQuoteLine, type ClientQuoteView } from "@/lib/cpq/client-quote"

/**
 * The quote as its customer sees it, behind `/q/<token>` (owner 2026-12-06, mock «КП клиенту по ссылке» —
 * «Давай»). No login and no CRM around it: who offers, what and until when; the blocks «every month»,
 * «one time», «optional»; the total; one loud button — «Согласен» — which asks who confirms; and three
 * quiet ones: ask the manager, download the PDF, «it does not suit us».
 *
 * It reads nothing by itself: everything on the screen is what `GET /api/v1/public/quotes/[token]` told
 * it, so one route decides what a person with no login is shown. The words are its own, in three
 * languages — the page is read by somebody who has never seen the CRM and may not read its language.
 */

type Step = "open" | "naming" | "asking" | "asked" | "rejecting"
type Load = { state: "loading" } | { state: "invalid" } | { state: "error" } | { state: "ok"; view: ClientQuoteView }

const DATE_LOCALE: Record<ClientLocale, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }
const LANGUAGE_NAME: Record<ClientLocale, string> = { az: "AZ", ru: "RU", en: "EN" }

const WORDS: Record<ClientLocale, {
  loading: string
  invalidTitle: string
  invalidBody: string
  errorTitle: string
  errorBody: string
  retry: string
  kicker: (number: string) => string
  titleFor: (what: string, customer: string) => string
  validUntil: (date: string) => string
  daysLeft: (days: number) => string
  lastDay: string
  block: Record<"month" | "year" | "once", string>
  optional: string
  notInTotal: string
  onRequest: string
  step: (from: string, price: string, firstPrice: string) => string
  lineDiscount: string
  discount: string
  /** Beside the optional block's discount: it has no sum of its own, the lines above already carry it. */
  inPrices: string
  vat: (pct: string) => string
  /** A quote without VAT — a private person (2026-12-13). */
  noVat: string
  /** What a block costs as paid, VAT included — never a sum over months (owner 2026-12-11: «годовая сумма пугает»). */
  blockTotal: (block: string, withVat: boolean) => string
  totalOver: (months: number, withVat: boolean) => string
  total: (withVat: boolean) => string
  accept: string
  ask: string
  pdf: string
  decline: string
  whoConfirms: string
  name: string
  position: string
  confirm: string
  back: string
  acceptNote: string
  nameProblem: string
  yourQuestion: string
  sendQuestion: string
  questionProblem: string
  askedTitle: string
  askedBody: (manager: string | null) => string
  /** The customer's questions and the manager's answers, on the page (2026-12-11). */
  questions: string
  waitingAnswer: string
  answeredBy: (manager: string | null) => string
  backToQuote: string
  whyNot: string
  declineConfirm: string
  thanksTitle: string
  thanksBody: (manager: string | null) => string
  acceptedTitle: string
  acceptedBy: (who: string | null, date: string) => string
  rejectedTitle: string
  rejectedBody: (manager: string | null) => string
  expiredTitle: string
  expiredBody: string
  supersededTitle: string
  supersededBody: string
  notOpen: string
  tooMany: string
  failed: string
  manager: string
  call: string
  whatsapp: string
  term: (months: number) => string
  trial: (days: number) => string
  language: string
}> = {
  az: {
    loading: "Yüklənir…",
    invalidTitle: "Bu keçid açılmır",
    invalidBody: "Keçid köhnəlib və ya səhv köçürülüb. Menecerinizdən təklifi yenidən göndərməsini xahiş edin.",
    errorTitle: "Təklifi açmaq alınmadı",
    errorBody: "Bir az sonra yenidən cəhd edin.",
    retry: "Yenidən cəhd et",
    kicker: (number) => `Kommersiya təklifi ${number}`,
    titleFor: (what, customer) => `${customer} üçün ${what}`,
    validUntil: (date) => `${date} tarixinədək etibarlıdır`,
    daysLeft: (days) => `hələ ${days} gün`,
    lastDay: "bu gün son gündür",
    block: { month: "Hər ay", year: "Hər il", once: "Bir dəfə" },
    optional: "İstəyə görə",
    notInTotal: "yekuna daxil deyil",
    onRequest: "razılaşma ilə",
    step: (from, price, firstPrice) => `${from} ədəddən — ${firstPrice} əvəzinə ${price}`,
    lineDiscount: "endirimlə",
    discount: "Endirim",
    inPrices: "qiymətlərdə nəzərə alınıb",
    vat: (pct) => `ƏDV ${pct} %`,
    noVat: "ƏDV tətbiq edilmir",
    blockTotal: (block, withVat) => `${block}${withVat ? ", ƏDV ilə" : ""}`,
    totalOver: (months, withVat) => `${months} ay üçün cəmi${withVat ? ", ƏDV ilə" : ""}`,
    total: (withVat) => `Cəmi${withVat ? ", ƏDV ilə" : ""}`,
    accept: "Təkliflə razıyam",
    ask: "Menecerə sual ver",
    pdf: "PDF yüklə",
    decline: "Bizə uyğun deyil",
    whoConfirms: "Kim təsdiqləyir?",
    name: "Ad və soyad",
    position: "Vəzifə (istəyə görə)",
    confirm: "Razılığı təsdiqlə",
    back: "Geri",
    acceptNote: "Bu, təklifin qiymət və şərtləri ilə razılıqdır. Müqaviləni menecer ayrıca göndərəcək.",
    nameProblem: "Adınızı və soyadınızı yazın.",
    yourQuestion: "Sualınız",
    sendQuestion: "Sualı göndər",
    questionProblem: "Sualınızı yazın.",
    askedTitle: "Sual göndərildi",
    askedBody: (manager) => `${manager ?? "Menecer"} cavab verəndə cavab bu səhifədə, sualınızın altında görünəcək.`,
    questions: "Suallarınız",
    waitingAnswer: "Cavab gözlənilir",
    answeredBy: (manager) => `${manager ?? "Menecer"} cavab verdi`,
    backToQuote: "Təklifə qayıt",
    whyNot: "Nə uyğun gəlmədi? (istəyə görə)",
    declineConfirm: "Təklifdən imtina et",
    thanksTitle: "Təşəkkür edirik, razılığınız alındı",
    thanksBody: (manager) => `${manager ?? "Menecer"} artıq bilir və müqaviləni göndərəcək. Təklif bu keçiddə qalır.`,
    acceptedTitle: "Təklif qəbul edilib",
    acceptedBy: (who, date) => (who ? `${who} · ${date}` : date),
    rejectedTitle: "İmtina qeyd olundu",
    rejectedBody: (manager) => `Cavab verdiyiniz üçün təşəkkür edirik. Fikrinizi dəyişsəniz, ${manager ?? "menecerə"} yazın.`,
    expiredTitle: "Təklifin müddəti bitib",
    expiredBody: "Menecerə yazın — o, yeni təklif göndərəcək.",
    supersededTitle: "Bu təklifin daha yeni versiyası var",
    supersededBody: "Menecerdən onu göndərməsini xahiş edin.",
    notOpen: "Bu təklifə artıq cavab verilib.",
    tooMany: "Bu gün çox sual göndərilib. Menecerə birbaşa yazın və ya zəng edin.",
    failed: "Göndərmək alınmadı. Yenidən cəhd edin.",
    manager: "Sizin meneceriniz",
    call: "Zəng et",
    whatsapp: "WhatsApp",
    term: (months) => `Müqavilə müddəti — ${months} ay.`,
    trial: (days) => `İlk ${days} gün pulsuzdur: abunə üçün ilk hesab ondan sonra gələcək.`,
    language: "Dil",
  },
  ru: {
    loading: "Загрузка…",
    invalidTitle: "Эта ссылка не открывается",
    invalidBody: "Она устарела или скопирована с ошибкой. Попросите менеджера прислать предложение ещё раз.",
    errorTitle: "Не удалось открыть предложение",
    errorBody: "Попробуйте ещё раз чуть позже.",
    retry: "Попробовать ещё раз",
    kicker: (number) => `Коммерческое предложение ${number}`,
    titleFor: (what, customer) => `${what} для ${customer}`,
    validUntil: (date) => `Действует до ${date}`,
    daysLeft: (days) => `ещё ${days} дн.`,
    lastDay: "сегодня последний день",
    block: { month: "Каждый месяц", year: "Каждый год", once: "Один раз" },
    optional: "По желанию",
    notInTotal: "в итог не входит",
    onRequest: "по договорённости",
    step: (from, price, firstPrice) => `от ${from} — ${price} вместо ${firstPrice}`,
    lineDiscount: "со скидкой",
    discount: "Скидка",
    inPrices: "учтена в ценах",
    vat: (pct) => `НДС ${pct} %`,
    noVat: "НДС не начисляется",
    blockTotal: (block, withVat) => `${block}${withVat ? ", с НДС" : ""}`,
    totalOver: (months, withVat) => `Всего за ${months} мес.${withVat ? ", с НДС" : ""}`,
    total: (withVat) => `Итого${withVat ? ", с НДС" : ""}`,
    accept: "Согласен с предложением",
    ask: "Задать вопрос менеджеру",
    pdf: "Скачать PDF",
    decline: "Нам не подходит",
    whoConfirms: "Кто подтверждает?",
    name: "Имя и фамилия",
    position: "Должность (необязательно)",
    confirm: "Подтвердить согласие",
    back: "Назад",
    acceptNote: "Это согласие с ценами и условиями предложения. Договор менеджер пришлёт отдельно.",
    nameProblem: "Напишите имя и фамилию.",
    yourQuestion: "Ваш вопрос",
    sendQuestion: "Отправить вопрос",
    questionProblem: "Напишите вопрос.",
    askedTitle: "Вопрос отправлен",
    askedBody: (manager) => `Когда ${manager ?? "менеджер"} ответит, ответ появится на этой странице, под вашим вопросом.`,
    questions: "Ваши вопросы",
    waitingAnswer: "Ждём ответа",
    answeredBy: (manager) => `Отвечает ${manager ?? "менеджер"}`,
    backToQuote: "Вернуться к предложению",
    whyNot: "Что не подошло? (необязательно)",
    declineConfirm: "Отказаться от предложения",
    thanksTitle: "Спасибо, согласие получено",
    thanksBody: (manager) => `${manager ?? "Менеджер"} уже знает и пришлёт договор. Предложение остаётся доступным по этой ссылке.`,
    acceptedTitle: "Предложение принято",
    acceptedBy: (who, date) => (who ? `${who} · ${date}` : date),
    rejectedTitle: "Отказ записан",
    rejectedBody: (manager) => `Спасибо, что ответили. Если передумаете — напишите ${manager ? `${manager}` : "менеджеру"}.`,
    expiredTitle: "Срок действия предложения прошёл",
    expiredBody: "Напишите менеджеру — он пришлёт актуальное.",
    supersededTitle: "У этого предложения есть более новая версия",
    supersededBody: "Попросите менеджера прислать её.",
    notOpen: "На это предложение уже ответили.",
    tooMany: "Сегодня отправлено слишком много вопросов. Напишите или позвоните менеджеру напрямую.",
    failed: "Не удалось отправить. Попробуйте ещё раз.",
    manager: "Ваш менеджер",
    call: "Позвонить",
    whatsapp: "WhatsApp",
    term: (months) => `Срок договора — ${months} мес.`,
    trial: (days) => `Первые ${days} дн. бесплатно: первый счёт за подписку придёт после них.`,
    language: "Язык",
  },
  en: {
    loading: "Loading…",
    invalidTitle: "This link does not open",
    invalidBody: "It is out of date or was copied with a mistake. Ask your manager to send the quote again.",
    errorTitle: "The quote could not be opened",
    errorBody: "Please try again a little later.",
    retry: "Try again",
    kicker: (number) => `Quote ${number}`,
    titleFor: (what, customer) => `${what} for ${customer}`,
    validUntil: (date) => `Valid until ${date}`,
    daysLeft: (days) => `${days} more day${days === 1 ? "" : "s"}`,
    lastDay: "today is the last day",
    block: { month: "Every month", year: "Every year", once: "One time" },
    optional: "Optional",
    notInTotal: "not in the total",
    onRequest: "by agreement",
    step: (from, price, firstPrice) => `from ${from} — ${price} instead of ${firstPrice}`,
    lineDiscount: "discounted",
    discount: "Discount",
    inPrices: "included in the prices",
    vat: (pct) => `VAT ${pct}%`,
    noVat: "VAT is not charged",
    blockTotal: (block, withVat) => `${block}${withVat ? ", VAT included" : ""}`,
    totalOver: (months, withVat) => `Total for ${months} months${withVat ? ", VAT included" : ""}`,
    total: (withVat) => `Total${withVat ? ", VAT included" : ""}`,
    accept: "I accept the quote",
    ask: "Ask the manager",
    pdf: "Download PDF",
    decline: "It does not suit us",
    whoConfirms: "Who confirms?",
    name: "Full name",
    position: "Position (optional)",
    confirm: "Confirm acceptance",
    back: "Back",
    acceptNote: "This accepts the quote's prices and terms. The manager will send the contract separately.",
    nameProblem: "Please write your full name.",
    yourQuestion: "Your question",
    sendQuestion: "Send the question",
    questionProblem: "Please write your question.",
    askedTitle: "The question was sent",
    askedBody: (manager) => `When ${manager ?? "the manager"} answers, the answer will appear on this page, under your question.`,
    questions: "Your questions",
    waitingAnswer: "Waiting for the answer",
    answeredBy: (manager) => `${manager ?? "The manager"} answered`,
    backToQuote: "Back to the quote",
    whyNot: "What did not suit you? (optional)",
    declineConfirm: "Decline the quote",
    thanksTitle: "Thank you, your acceptance is received",
    thanksBody: (manager) => `${manager ?? "The manager"} already knows and will send the contract. The quote stays available at this link.`,
    acceptedTitle: "The quote is accepted",
    acceptedBy: (who, date) => (who ? `${who} · ${date}` : date),
    rejectedTitle: "Your refusal is recorded",
    rejectedBody: (manager) => `Thank you for answering. If you change your mind, write to ${manager ?? "the manager"}.`,
    expiredTitle: "This quote is past its last day",
    expiredBody: "Write to the manager — they will send a current one.",
    supersededTitle: "There is a newer version of this quote",
    supersededBody: "Ask the manager to send it.",
    notOpen: "This quote has already been answered.",
    tooMany: "Too many questions were sent today. Write to or call the manager directly.",
    failed: "It could not be sent. Please try again.",
    manager: "Your manager",
    call: "Call",
    whatsapp: "WhatsApp",
    term: (months) => `Contract term — ${months} months.`,
    trial: (days) => `The first ${days} days are free: the first subscription invoice comes after them.`,
    language: "Language",
  },
}

/** «10 450,08» in az and ru, «10,450.08» in en — as the CRM screens and the PDF write numbers. */
function amount(value: number, locale: ClientLocale, fraction = 2): string {
  const en = value.toLocaleString("en-US", { minimumFractionDigits: fraction, maximumFractionDigits: Math.max(fraction, 2) })
  return locale === "en" ? en : en.replace(/[,.]/g, (mark) => (mark === "," ? " " : ","))
}
const sign = (currency: string) => (currency === "AZN" ? "₼" : currency)
const money = (value: number, currency: string, locale: ClientLocale) => `${amount(value, locale)} ${sign(currency)}`
const count = (value: number, locale: ClientLocale) => (Number.isInteger(value) ? String(value) : amount(value, locale, 0))

function longDate(day: string, locale: ClientLocale): string {
  // Through the CRM's own formatter: Chromium has no Azerbaijani data and wrote «2026 M12 31».
  return formatDate(new Date(`${day.slice(0, 10)}T00:00:00Z`), DATE_LOCALE[locale], { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
}

const CARD = "rounded-2xl border border-[#E4E6EB] bg-white"
const FIELD = "h-12 w-full rounded-[10px] border border-[#D5D9E0] bg-white px-3 text-base text-[#1A2332] outline-none focus:border-[#1A2332]"
const AREA = "w-full rounded-[10px] border border-[#D5D9E0] bg-white px-3 py-2.5 text-base leading-normal text-[#1A2332] outline-none focus:border-[#1A2332]"
const QUIET = "h-11 text-sm text-[#5F6B7A] hover:text-[#1A2332]"

function Line({ line, currency, locale }: { line: ClientQuoteLine; currency: string; locale: ClientLocale }) {
  const w = WORDS[locale]
  const detail = line.onRequest
    ? null
    : [
        `${count(line.quantity, locale)}${line.unit ? ` ${line.unit}` : ""} × ${money(line.unitPrice, currency, locale)}`,
        line.step ? w.step(count(line.step.from, locale), amount(line.step.price, locale), amount(line.step.firstPrice, locale)) : null,
        line.discounted ? w.lineDiscount : null,
      ].filter(Boolean).join(" · ")
  return (
    <div className="flex items-start justify-between gap-4 border-t border-[#EEF0F3] py-3.5 first:border-t-0" data-quote-line="">
      <div className="min-w-0">
        <div className="break-words text-[15px] font-semibold">{line.name}</div>
        {detail && <div className="mt-0.5 text-[13px] leading-normal text-[#5F6B7A]">{detail}</div>}
        {line.description && <div className="mt-0.5 break-words text-[13px] leading-normal text-[#5F6B7A]">{line.description}</div>}
      </div>
      <div className="shrink-0 whitespace-nowrap text-right text-[15px] tabular-nums">
        {line.onRequest ? <span className="text-sm text-[#5F6B7A]">{w.onRequest}</span> : (
          <>
            {line.fullTotal !== null && <s className="block text-[13px] text-[#5F6B7A]" data-quote-line-full="">{money(line.fullTotal, currency, locale)}</s>}
            {money(line.total, currency, locale)}
          </>
        )}
      </div>
    </div>
  )
}

function Block({ block, currency, locale }: { block: ClientQuoteBlock; currency: string; locale: ClientLocale }) {
  const w = WORDS[locale]
  return (
    <section className={`${CARD} px-5 py-5 sm:px-7`} data-quote-block={block.key}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-[17px] font-bold">{w.block[block.key]}</h2>
        <span className="whitespace-nowrap text-[17px] font-bold tabular-nums">{money(block.net, currency, locale)}</span>
      </div>
      <div className="mt-3 border-t border-[#EEF0F3]">
        {block.lines.map((line, index) => <Line key={index} line={line} currency={currency} locale={locale} />)}
      </div>
      {block.discount > 0 && (
        <div className="flex justify-between gap-4 border-t border-[#EEF0F3] pt-3 text-sm text-[#5F6B7A]">
          <span>{w.discount}{block.discountPct ? ` ${count(block.discountPct, locale)} %` : ""}</span>
          <span className="whitespace-nowrap tabular-nums">−{money(block.discount, currency, locale)}</span>
        </div>
      )}
    </section>
  )
}

export function QuoteClientView({ token, initialLang = null }: { token: string; initialLang?: ClientLocale | null }) {
  const [load, setLoad] = useState<Load>({ state: "loading" })
  // The link of the letter carries the letter's language (?lang=); without it, the organization's.
  const [lang, setLang] = useState<ClientLocale | null>(initialLang)
  const [step, setStep] = useState<Step>("open")
  const [name, setName] = useState("")
  const [title, setTitle] = useState("")
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** The answer was given on this screen, a moment ago — the page thanks instead of only stating. */
  const [fresh, setFresh] = useState(false)

  const read = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/public/quotes/${encodeURIComponent(token)}`, { cache: "no-store" })
      const body = await res.json().catch(() => null)
      if (res.ok && body?.data) setLoad({ state: "ok", view: body.data as ClientQuoteView })
      else setLoad({ state: res.status === 404 ? "invalid" : "error" })
    } catch {
      setLoad({ state: "error" })
    }
  }, [token])

  useEffect(() => {
    void read()
  }, [read])

  const locale: ClientLocale = lang ?? (load.state === "ok" ? load.view.locale : "az")
  const w = WORDS[locale]

  const languages = (
    <div className="flex items-center gap-1 rounded-[10px] bg-[#E9EBF0] p-1" role="group" aria-label={w.language}>
      {(Object.keys(LANGUAGE_NAME) as ClientLocale[]).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLang(code)}
          aria-pressed={locale === code}
          className={`h-8 min-w-11 rounded-lg text-[13px] font-bold ${locale === code ? "bg-white text-[#1A2332]" : "text-[#5F6B7A]"}`}
        >
          {LANGUAGE_NAME[code]}
        </button>
      ))}
    </div>
  )

  if (load.state !== "ok") {
    return (
      <div className="flex min-h-dvh flex-col bg-[#F3F4F7] text-[#1A2332]" lang={locale}>
        <div className="flex justify-end p-4">{languages}</div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-6 pb-24 text-center" data-testid={`quote-client-${load.state}`}>
          {load.state === "loading" ? (
            <p className="text-[15px] text-[#5F6B7A]">{w.loading}</p>
          ) : (
            <>
              <h1 className="text-[22px] font-bold">{load.state === "invalid" ? w.invalidTitle : w.errorTitle}</h1>
              <p className="mt-2 text-[15px] leading-relaxed text-[#5F6B7A]">{load.state === "invalid" ? w.invalidBody : w.errorBody}</p>
              {load.state === "error" && (
                <button type="button" onClick={() => { setLoad({ state: "loading" }); void read() }} className="mt-5 h-12 rounded-xl border border-[#D5D9E0] bg-white px-5 text-[15px] font-semibold">
                  {w.retry}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    )
  }

  const view = load.view
  const managerName = view.manager?.name ?? null
  const withVat = view.vatPct > 0
  const taken = view.blocks.flatMap((block) => block.lines.map((line) => line.name))
  const what = [...new Set(taken)].slice(0, 2).join(", ") + (new Set(taken).size > 2 ? ` +${new Set(taken).size - 2}` : "")
  const heading = what && view.customer ? w.titleFor(what, view.customer) : what || view.customer || w.kicker(view.number)
  const pdfHref = `/api/v1/public/quotes/${encodeURIComponent(token)}/pdf?lang=${locale}`
  const managerDigits = view.manager?.phone ? whatsappDigits(view.manager.phone) : null

  async function answer(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true)
    setProblem(null)
    try {
      const res = await fetch(`/api/v1/public/quotes/${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const data = await res.json().catch(() => null)
      if (res.ok && data?.success) return true
      if (data?.code === "NOT_OPEN") {
        // Somebody answered meanwhile (a colleague, the manager): show the quote as it stands now.
        setStep("open")
        await read()
        setProblem(w.notOpen)
      } else if (data?.code === "TOO_MANY") setProblem(w.tooMany)
      else if (data?.code === "NAME_REQUIRED") setProblem(w.nameProblem)
      else if (data?.code === "TEXT_REQUIRED") setProblem(w.questionProblem)
      else setProblem(w.failed)
      return false
    } catch {
      setProblem(w.failed)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function accept() {
    if (name.trim().length < 2) {
      setProblem(w.nameProblem)
      return
    }
    if (!(await answer({ action: "accept", name, title }))) return
    setFresh(true)
    setStep("open")
    setLoad({ state: "ok", view: { ...view, state: "accepted", answer: { name: name.trim(), title: title.trim() || null, at: new Date().toISOString() } } })
  }

  async function ask() {
    if (text.trim().length < 3) {
      setProblem(w.questionProblem)
      return
    }
    if (!(await answer({ action: "question", text }))) return
    setText("")
    setStep("asked")
    // The question stands on the page at once, waiting for its answer.
    void read()
  }

  async function decline() {
    if (!(await answer({ action: "reject", text }))) return
    setFresh(true)
    setStep("open")
    setLoad({ state: "ok", view: { ...view, state: "rejected", answer: { name: null, title: null, at: new Date().toISOString() } } })
  }

  const go = (next: Step) => () => { setProblem(null); setText(""); setStep(next) }
  const answeredOn = view.answer ? longDate(view.answer.at, locale) : ""
  const answeredBy = view.answer ? [view.answer.name, view.answer.title].filter(Boolean).join(", ") || null : null

  return (
    <div className="min-h-dvh bg-[#F3F4F7] text-[#1A2332]" lang={locale} data-testid="quote-client-page" data-quote-state={view.state}>
      <div className="mx-auto flex w-full max-w-[1144px] flex-col gap-4 p-4 sm:gap-5 sm:p-8">
        <header className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#1A2332] text-lg font-bold text-white">{view.seller.name.trim().charAt(0).toUpperCase()}</span>
            <div className="min-w-0">
              <div className="truncate text-base font-bold">{view.seller.name}</div>
              {(view.seller.voen || view.seller.address) && (
                <div className="truncate text-xs text-[#5F6B7A]">{[view.seller.voen ? `VÖEN ${view.seller.voen}` : null, view.seller.address].filter(Boolean).join(" · ")}</div>
              )}
            </div>
          </div>
          {languages}
        </header>

        <div className="flex flex-col gap-4 sm:gap-5 lg:flex-row lg:items-start">
          <div className="contents min-w-0 lg:flex lg:flex-1 lg:flex-col lg:gap-5">
            <section className={`${CARD} order-1 flex flex-col gap-2 p-5 sm:p-7 lg:order-none`}>
              <span className="text-xs font-semibold uppercase tracking-wider text-[#5F6B7A] sm:text-[13px]">{w.kicker(view.number)}{view.version > 1 ? ` · v${view.version}` : ""}</span>
              <h1 className="break-words text-[23px] font-bold leading-tight sm:text-[30px]" data-testid="quote-client-heading">{heading}</h1>
              {view.lastDay && (
                <span className="text-sm text-[#5F6B7A] sm:text-[15px]" data-testid="quote-client-valid">
                  {w.validUntil(longDate(view.lastDay, locale))}
                  {view.state === "open" && view.daysLeft !== null && view.daysLeft >= 0 ? ` — ${view.daysLeft === 0 ? w.lastDay : w.daysLeft(view.daysLeft)}` : ""}
                </span>
              )}
              {view.note && <p className="mt-1 whitespace-pre-line break-words text-[15px] leading-relaxed">{view.note}</p>}
            </section>

            <div className="order-3 flex flex-col gap-4 sm:gap-5 lg:order-none">
              {view.blocks.map((block) => <Block key={block.key} block={block} currency={view.currency} locale={locale} />)}
              {view.optional.length > 0 && (
                <section className="rounded-2xl border border-dashed border-[#D5D9E0] bg-white px-5 py-5 sm:px-7" data-quote-block="optional">
                  <div className="flex items-baseline justify-between gap-4">
                    <h2 className="text-[17px] font-bold">{w.optional}</h2>
                    <span className="text-[13px] text-[#5F6B7A]">{w.notInTotal}</span>
                  </div>
                  <div className="mt-3 border-t border-[#EEF0F3]">
                    {view.optional.map((line, index) => <Line key={index} line={line} currency={view.currency} locale={locale} />)}
                  </div>
                  {view.optionalDiscountPct ? (
                    <div className="flex justify-between gap-4 border-t border-[#EEF0F3] pt-3 text-sm text-[#5F6B7A]" data-quote-optional-discount="">
                      <span>{w.discount} {count(view.optionalDiscountPct, locale)} %</span>
                      <span>{w.inPrices}</span>
                    </div>
                  ) : null}
                </section>
              )}
            </div>
          </div>

          <div className="contents lg:flex lg:w-[340px] lg:shrink-0 lg:flex-col lg:gap-5">
            <section className={`${CARD} order-2 flex flex-col gap-3.5 p-5 shadow-[0_12px_32px_rgba(26,35,50,0.08)] sm:p-6 lg:order-none`} data-testid="quote-client-summary">
              <div className="flex flex-col gap-2">
                {/* Each way of paying, and its VAT in money (owner 2026-12-11: «чтоб клиент видел сколько ндс составляет»). */}
                {view.blocks.map((block) => (
                  <div key={block.key} className="flex flex-col gap-2" data-quote-client-block-net={block.key}>
                    <div className="flex justify-between gap-4 text-sm sm:text-[15px]">
                      <span className="text-[#5F6B7A]">{w.block[block.key]}</span>
                      <span className="whitespace-nowrap font-semibold tabular-nums">{money(block.net, view.currency, locale)}</span>
                    </div>
                    {withVat && (
                      <div className="flex justify-between gap-4 text-sm sm:text-[15px]" data-quote-client-vat={block.key}>
                        <span className="text-[#5F6B7A]">{w.vat(count(view.vatPct, locale))}</span>
                        <span className="whitespace-nowrap font-semibold tabular-nums">{money(block.vat, view.currency, locale)}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {/* Each way of paying as it is paid, VAT included: «every month» stays a month's price; the sum over the
                  term is not shown anywhere (owner 2026-12-11: «в КП нигде не указывай годовую сумму, это пугает»). */}
              <div className="flex flex-col gap-2.5 border-t border-[#EEF0F3] pt-3.5">
                {view.blocks.map((block, index) => (
                  <div key={block.key} className="flex flex-col gap-0.5" data-quote-client-block-total={block.key}>
                    <span className="text-[13px] text-[#5F6B7A]">{view.blocks.length === 1 && block.key === "once" ? w.total(withVat) : w.blockTotal(w.block[block.key], withVat)}</span>
                    <span
                      className={index === 0 ? "text-[28px] font-bold leading-tight tabular-nums sm:text-[30px]" : "text-xl font-bold leading-tight tabular-nums"}
                      data-testid={index === 0 ? "quote-client-total" : undefined}
                    >
                      {money(block.total, view.currency, locale)}
                    </span>
                  </div>
                ))}
                {view.showTotal && view.hasRecurring && (
                  <div className="flex flex-col gap-0.5 border-t border-[#EEF0F3] pt-2.5" data-testid="quote-client-term-total">
                    <span className="text-[13px] text-[#5F6B7A]">{w.totalOver(view.countedMonths, withVat)}</span>
                    <span className="text-xl font-bold leading-tight tabular-nums">{money(view.total, view.currency, locale)}</span>
                  </div>
                )}
                {!withVat && view.blocks.length > 0 && (
                  <span className="text-[13px] text-[#5F6B7A]" data-testid="quote-client-no-vat">{w.noVat}</span>
                )}
              </div>

              {problem && <p className="rounded-[10px] bg-[#FEF2F2] px-3 py-2 text-sm text-[#991B1B]" role="alert" data-testid="quote-client-problem">{problem}</p>}

              {view.state === "open" && step === "open" && (
                <div className="flex flex-col gap-2.5">
                  <button type="button" onClick={go("naming")} className="h-[52px] rounded-xl bg-[#15803D] text-base font-bold text-white hover:bg-[#166534]" data-testid="quote-client-accept">{w.accept}</button>
                  <button type="button" onClick={go("asking")} className="h-12 rounded-xl border border-[#D5D9E0] bg-white text-[15px] font-semibold hover:bg-[#F7F8FA]" data-testid="quote-client-ask">{w.ask}</button>
                  <div className="flex items-center justify-between gap-3">
                    <a href={pdfHref} target="_blank" rel="noopener noreferrer" className="py-3 text-[15px] font-semibold text-[#C2410C] hover:text-[#9A3412]">{w.pdf}</a>
                    <button type="button" onClick={go("rejecting")} className={QUIET} data-testid="quote-client-decline">{w.decline}</button>
                  </div>
                </div>
              )}

              {view.state === "open" && step === "naming" && (
                <form className="flex flex-col gap-2.5" onSubmit={(event) => { event.preventDefault(); void accept() }}>
                  <span className="text-base font-bold">{w.whoConfirms}</span>
                  <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
                    {w.name}
                    <input className={FIELD} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoComplete="name" autoFocus data-testid="quote-client-name" />
                  </label>
                  <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
                    {w.position}
                    <input className={FIELD} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} autoComplete="organization-title" data-testid="quote-client-title" />
                  </label>
                  <button type="submit" disabled={busy} className="h-[52px] rounded-xl bg-[#15803D] text-base font-bold text-white hover:bg-[#166534] disabled:opacity-60" data-testid="quote-client-confirm">{w.confirm}</button>
                  <button type="button" onClick={go("open")} disabled={busy} className={QUIET}>{w.back}</button>
                  <span className="text-xs leading-normal text-[#5F6B7A]">{w.acceptNote}</span>
                </form>
              )}

              {view.state === "open" && step === "asking" && (
                <form className="flex flex-col gap-2.5" onSubmit={(event) => { event.preventDefault(); void ask() }}>
                  <label className="flex flex-col gap-1.5 text-base font-bold">
                    {w.yourQuestion}
                    <textarea className={`${AREA} font-normal`} rows={4} value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} autoFocus data-testid="quote-client-question" />
                  </label>
                  <button type="submit" disabled={busy} className="h-12 rounded-xl bg-[#1A2332] text-[15px] font-bold text-white disabled:opacity-60" data-testid="quote-client-send-question">{w.sendQuestion}</button>
                  <button type="button" onClick={go("open")} disabled={busy} className={QUIET}>{w.back}</button>
                </form>
              )}

              {view.state === "open" && step === "asked" && (
                <div className="flex flex-col gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4" data-testid="quote-client-asked">
                  <span className="text-base font-bold text-[#1E3A8A]">{w.askedTitle}</span>
                  <span className="text-sm leading-normal text-[#1E3A8A]">{w.askedBody(managerName)}</span>
                  <button type="button" onClick={go("open")} className="mt-1 h-11 rounded-[10px] border border-[#BFDBFE] bg-white text-sm font-semibold text-[#1E3A8A]">{w.backToQuote}</button>
                </div>
              )}

              {view.state === "open" && step === "rejecting" && (
                <form className="flex flex-col gap-2.5" onSubmit={(event) => { event.preventDefault(); void decline() }}>
                  <label className="flex flex-col gap-1.5 text-base font-bold">
                    {w.whyNot}
                    <textarea className={`${AREA} font-normal`} rows={3} value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} data-testid="quote-client-reason" />
                  </label>
                  <button type="submit" disabled={busy} className="h-12 rounded-xl border border-[#D5D9E0] bg-white text-[15px] font-bold disabled:opacity-60" data-testid="quote-client-decline-confirm">{w.declineConfirm}</button>
                  <button type="button" onClick={go("open")} disabled={busy} className={QUIET}>{w.back}</button>
                </form>
              )}

              {view.state === "accepted" && (
                <div className="flex flex-col gap-1.5 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-4" data-testid="quote-client-accepted">
                  <span className="text-base font-bold text-[#166534]">{fresh ? w.thanksTitle : w.acceptedTitle}</span>
                  <span className="text-sm leading-normal text-[#166534]">{fresh ? w.thanksBody(managerName) : w.acceptedBy(answeredBy, answeredOn)}</span>
                  <a href={pdfHref} target="_blank" rel="noopener noreferrer" className="mt-1 text-[15px] font-semibold text-[#C2410C] hover:text-[#9A3412]">{w.pdf}</a>
                </div>
              )}

              {view.state === "rejected" && (
                <div className="flex flex-col gap-1.5 rounded-xl border border-[#E4E6EB] bg-[#F7F8FA] p-4" data-testid="quote-client-rejected">
                  <span className="text-base font-bold">{w.rejectedTitle}</span>
                  <span className="text-sm leading-normal text-[#5F6B7A]">{w.rejectedBody(managerName)}</span>
                </div>
              )}

              {(view.state === "expired" || view.state === "superseded") && (
                <div className="flex flex-col gap-1.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4" data-testid={`quote-client-${view.state}`}>
                  <span className="text-base font-bold text-[#92400E]">{view.state === "expired" ? w.expiredTitle : w.supersededTitle}</span>
                  <span className="text-sm leading-normal text-[#92400E]">{view.state === "expired" ? w.expiredBody : w.supersededBody}</span>
                  <a href={pdfHref} target="_blank" rel="noopener noreferrer" className="mt-1 text-[15px] font-semibold text-[#C2410C] hover:text-[#9A3412]">{w.pdf}</a>
                </div>
              )}
            </section>

            <div className="order-4 flex flex-col gap-4 lg:order-none">
              {view.questions.length > 0 && (
                <section className={`${CARD} flex flex-col gap-3 px-5 py-5 sm:px-6`} data-testid="quote-client-questions">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#5F6B7A]">{w.questions}</span>
                  {view.questions.map((question) => (
                    <div key={question.id} className="flex flex-col gap-2 border-t border-[#EEF0F3] pt-3 first-of-type:border-t-0 first-of-type:pt-0" data-quote-client-question={question.id}>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs text-[#5F6B7A]">{longDate(question.at, locale)}</span>
                        <span className="whitespace-pre-line break-words text-[15px]">{question.text}</span>
                      </div>
                      {question.answer ? (
                        <div className="flex flex-col gap-1 rounded-[10px] bg-[#F0FDF4] px-3 py-2.5" data-quote-client-answer="">
                          <span className="text-xs font-semibold text-[#166534]">{w.answeredBy(question.answer.by)} · {longDate(question.answer.at, locale)}</span>
                          <span className="whitespace-pre-line break-words text-[15px] text-[#14532D]">{question.answer.text}</span>
                        </div>
                      ) : (
                        <span className="text-[13px] font-semibold text-[#92400E]">{w.waitingAnswer}</span>
                      )}
                    </div>
                  ))}
                </section>
              )}
              {view.manager && (
                <section className={`${CARD} flex flex-col gap-2.5 px-5 py-5 sm:px-6`} data-testid="quote-client-manager">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#5F6B7A]">{w.manager}</span>
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FFEDD5] font-bold text-[#9A3412]">
                      {view.manager.name.split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join("")}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-bold">{view.manager.name}</div>
                      <div className="truncate text-[13px] text-[#5F6B7A]">{view.seller.name}</div>
                    </div>
                  </div>
                  {view.manager.phone && (
                    <div className="flex gap-2.5">
                      <a href={`tel:${view.manager.phone.replace(/[^\d+]/g, "")}`} className="flex h-[46px] flex-1 items-center justify-center rounded-[10px] border border-[#D5D9E0] text-[15px] font-semibold text-[#1A2332] hover:bg-[#F7F8FA]">{w.call}</a>
                      {managerDigits && (
                        <a href={`https://wa.me/${managerDigits}`} target="_blank" rel="noopener noreferrer" className="flex h-[46px] flex-1 items-center justify-center rounded-[10px] border border-[#D5D9E0] text-[15px] font-semibold text-[#1A2332] hover:bg-[#F7F8FA]">{w.whatsapp}</a>
                      )}
                    </div>
                  )}
                  {view.manager.email && <a href={`mailto:${view.manager.email}`} className="break-all text-sm font-semibold text-[#C2410C] hover:text-[#9A3412]">{view.manager.email}</a>}
                </section>
              )}
              {(view.termMonths || (view.trialDays && view.hasRecurring)) && (
                <p className="px-1 text-[13px] leading-normal text-[#5F6B7A]" data-testid="quote-client-terms">
                  {[view.termMonths ? w.term(view.termMonths) : null, view.trialDays && view.hasRecurring ? w.trial(view.trialDays) : null].filter(Boolean).join(" ")}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
