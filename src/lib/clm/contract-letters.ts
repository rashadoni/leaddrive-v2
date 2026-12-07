/**
 * Letters to the other side of a contract — «Письмо клиенту» (owner 2026-12-02, mock «Договор после подписи»,
 * screen «Письмо контрагенту», «Давай»). Four kinds, each with the day it names worked out from the contract:
 *
 *   non_renewal           — the contract will not be extended past its last day. A contract that renews by
 *                           itself (contract-auto-renewal.ts) has a last day to say so: `noticeDays` before
 *                           the end; sending the letter also stops the auto-renewal (the route does that);
 *   termination_agreement — a proposal to end it by agreement from a day; both sides sign the letter;
 *   termination_notice    — ending it one-sidedly, N working days after the notice (10 by default);
 *   claim                 — what is wrong, and N days to put it right (10 by default).
 *
 * The CRM does not know the contract's clause numbers, so the letters name none. The texts are a sample a
 * person reads before sending — not a lawyer's wording. Pure: the route, the PDF and the screen read the same
 * words (src/app/api/v1/contracts/[id]/letters, contract-letter-pdf.ts, contract-letter-dialog.tsx).
 */
import { addDays, startOfDay } from "@/lib/clm/contract-deadlines"
import { noticeDeadline } from "@/lib/clm/contract-auto-renewal"

export const LETTER_KINDS = ["non_renewal", "termination_agreement", "termination_notice", "claim"] as const
export type LetterKind = (typeof LETTER_KINDS)[number]
export const LETTER_LANGS = ["az", "ru", "en"] as const
export type LetterLang = (typeof LETTER_LANGS)[number]

export const DEFAULT_NOTICE_WORKING_DAYS = 10
export const DEFAULT_FIX_DAYS = 10
export const MAX_LETTER_DAYS = 365
export const MAX_CLAIM_CHARS = 3000

/** What a letter reads from the contract. */
export interface LetterContract {
  contractNumber: string
  title: string
  /** The day it was signed, else made. */
  contractDate: Date
  endDate: Date | null
  autoRenew: boolean
  autoRenewNoticeDays: number | null
}

export interface LetterParties {
  /** `title`: the signer's position as «Настройки → Счета» names it; none — the word for a director. */
  our: { name: string; director: string | null; title?: string | null }
  /** `person`: the other side is a natural person (a contract by FİN) — a name, not a company in «quotes». */
  counterparty: { name: string; director: string | null; person?: boolean }
}

/** What a person chose. */
export interface LetterInput {
  kind: LetterKind
  letterDate: Date
  /** termination_notice: working days of notice; claim: days to put it right. */
  days?: number | null
  /** termination_agreement: the day it ends. */
  effectiveDate?: Date | null
  /** claim: what is wrong. */
  claimText?: string | null
}

/** The days a letter names, worked out from the contract and the choice. */
export interface LetterDates {
  /** The contract's last day (non_renewal), the day it ends (termination_*), the day to put it right by (claim). */
  effectiveDate: Date | null
  days: number | null
  /** non_renewal of a contract that renews by itself: the last day to say so. */
  deadline: Date | null
  /** The letter goes after that day: the contract may already have renewed — or will. */
  late: boolean
}

const DAY_MS = 86_400_000

/** The 1st of the month after `day`. */
function firstOfNextMonth(day: Date): Date {
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1))
}

export function letterDates(contract: LetterContract, input: LetterInput): LetterDates {
  const day = startOfDay(input.letterDate)
  switch (input.kind) {
    case "non_renewal": {
      const deadline = contract.autoRenew && contract.endDate ? noticeDeadline(contract.endDate, contract.autoRenewNoticeDays) : null
      return { effectiveDate: contract.endDate ? startOfDay(contract.endDate) : null, days: null, deadline, late: Boolean(deadline && day.getTime() > deadline.getTime()) }
    }
    case "termination_agreement":
      return { effectiveDate: input.effectiveDate ? startOfDay(input.effectiveDate) : firstOfNextMonth(day), days: null, deadline: null, late: false }
    case "termination_notice": {
      const days = input.days ?? DEFAULT_NOTICE_WORKING_DAYS
      return { effectiveDate: addDays(day, days, true), days, deadline: null, late: false }
    }
    case "claim": {
      const days = input.days ?? DEFAULT_FIX_DAYS
      return { effectiveDate: addDays(day, days, false), days, deadline: null, late: false }
    }
  }
}

export type LetterProblem =
  | "NO_END_DATE"
  | "DAYS_INVALID"
  | "CLAIM_REQUIRED"
  | "CLAIM_TOO_LONG"
  | "EFFECTIVE_BEFORE_LETTER"
  | "EFFECTIVE_AFTER_END"

/** What keeps the letter from going, or null. */
export function letterProblem(contract: LetterContract, input: LetterInput): LetterProblem | null {
  const days = input.days
  const daysBad = days !== undefined && days !== null && (!Number.isInteger(days) || days < 1 || days > MAX_LETTER_DAYS)
  switch (input.kind) {
    case "non_renewal":
      return contract.endDate ? null : "NO_END_DATE"
    case "termination_agreement": {
      const { effectiveDate } = letterDates(contract, input)
      if (effectiveDate && effectiveDate.getTime() < startOfDay(input.letterDate).getTime()) return "EFFECTIVE_BEFORE_LETTER"
      if (effectiveDate && contract.endDate && effectiveDate.getTime() > startOfDay(contract.endDate).getTime() + DAY_MS) return "EFFECTIVE_AFTER_END"
      return null
    }
    case "termination_notice":
      return daysBad ? "DAYS_INVALID" : null
    case "claim": {
      const text = input.claimText?.trim() ?? ""
      if (!text) return "CLAIM_REQUIRED"
      if (text.length > MAX_CLAIM_CHARS) return "CLAIM_TOO_LONG"
      return daysBad ? "DAYS_INVALID" : null
    }
  }
}

/** `XS/2026-0042-B1` — the contract's number and the letter's own. */
export function letterNumber(contractNumber: string, n: number): string {
  return `${contractNumber}-B${n}`
}

/** `05.01.2027`. */
export function letterDay(date: Date): string {
  return date.toISOString().slice(0, 10).split("-").reverse().join(".")
}

/** `10 рабочих дней`, `1 рабочий день`, `3 рабочих дня`. */
function ruPlural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return `${n} ${one}`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} ${few}`
  return `${n} ${many}`
}

/** A company name in quotes — unless it carries its own («Kaspi Logistika» MMC). */
function quoted(name: string): string {
  return /[«»"“”„]/.test(name) ? name : `«${name}»`
}

/** Who the letter is to: a company's name in «quotes», a person's name as it is («Kimə: Kənan İsmayılov»). */
function addressee(cp: LetterParties["counterparty"]): string {
  return cp.person ? cp.name : quoted(cp.name)
}

export interface LetterText {
  /** Who it is to: the other side's name and its director. */
  to: string[]
  /** `№ … · date`. */
  numberLine: string
  subject: string
  paragraphs: string[]
  regards: string
  /** Our side: the name, then the director's line to sign. */
  signer: string[]
  /** That line in parts, for the PDF to put the signature and the stamp on it. */
  sign: { role: string; name: string }
  /** termination_agreement: the other side signs that it agrees. */
  agreed: string[] | null
}

export function letterText(contract: LetterContract, parties: LetterParties, input: LetterInput, n: number, lang: LetterLang): LetterText {
  const dates = letterDates(contract, input)
  const cn = contract.contractNumber
  const cd = letterDay(contract.contractDate)
  const title = contract.title
  const eff = dates.effectiveDate ? letterDay(dates.effectiveDate) : "…"
  const days = dates.days ?? 0
  const claim = input.claimText?.trim() || "…"
  const cp = parties.counterparty
  const our = parties.our
  const number = `№ ${letterNumber(cn, n)} · ${letterDay(input.letterDate)}`

  if (lang === "ru") {
    const ref = `договор № ${cn} «${title}» от ${cd}`
    const settle = "Обязательства, возникшие до этой даты, в том числе платежи, исполняются в полном объёме."
    const words: Record<LetterKind, { subject: string; paragraphs: string[] }> = {
      non_renewal: {
        subject: "Уведомление об отказе от продления договора",
        paragraphs: [`Уведомляем, что ${ref} не будет продлён и прекращает действие ${eff}.`, "Обязательства, возникшие в период действия договора, исполняются в полном объёме."],
      },
      termination_agreement: {
        subject: "О расторжении договора по соглашению сторон",
        paragraphs: [`Предлагаем расторгнуть ${ref} по соглашению сторон с ${eff}.`, settle, "Просим подтвердить согласие, подписав это письмо."],
      },
      termination_notice: {
        subject: "Уведомление о расторжении договора",
        paragraphs: [
          `Уведомляем о расторжении в одностороннем порядке: ${ref}. Договор прекращает действие через ${ruPlural(days, "рабочий день", "рабочих дня", "рабочих дней")} после этого уведомления — ${eff}.`,
          settle,
        ],
      },
      claim: {
        subject: "Претензия",
        paragraphs: [
          `По ${ref.replace(/^договор/, "договору")} сообщаем о следующем:`,
          claim,
          `Просим устранить это до ${eff} (в течение ${ruPlural(days, "дня", "дней", "дней")}) и сообщить нам об этом письменно.`,
        ],
      },
    }
    return {
      to: [`Кому: ${addressee(cp)}`, ...(cp.director ? [`Директору: ${cp.director}`] : [])],
      numberLine: number,
      subject: words[input.kind].subject,
      paragraphs: words[input.kind].paragraphs,
      regards: "С уважением,",
      signer: [our.name, `${our.title?.trim() || "Директор"} ____________ ${our.director ?? ""}`.trimEnd()],
      sign: { role: our.title?.trim() || "Директор", name: our.director ?? "" },
      agreed: input.kind === "termination_agreement" ? ["Согласны:", cp.name, `Директор ____________ ${cp.director ?? ""}`.trimEnd()] : null,
    }
  }

  if (lang === "en") {
    const ref = `agreement No. ${cn} «${title}» dated ${cd}`
    const settle = "Obligations that arose before that date, payments included, are to be performed in full."
    const words: Record<LetterKind, { subject: string; paragraphs: string[] }> = {
      non_renewal: {
        subject: "Notice of non-renewal",
        paragraphs: [`We hereby notify you that ${ref} will not be renewed and expires on ${eff}.`, "Obligations that arose while the agreement was in force are to be performed in full."],
      },
      termination_agreement: {
        subject: "Termination by mutual agreement",
        paragraphs: [`We propose to terminate ${ref} by mutual agreement as of ${eff}.`, settle, "Please confirm your consent by signing this letter."],
      },
      termination_notice: {
        subject: "Notice of termination",
        paragraphs: [
          `We hereby give notice of termination of ${ref}. The agreement terminates ${days} working day${days === 1 ? "" : "s"} after this notice, on ${eff}.`,
          settle,
        ],
      },
      claim: {
        subject: "Claim",
        paragraphs: [`Under ${ref}, we notify you of the following:`, claim, `Please remedy this by ${eff} (within ${days} day${days === 1 ? "" : "s"}) and confirm it to us in writing.`],
      },
    }
    return {
      to: [`To: ${addressee(cp)}`, ...(cp.director ? [`Attn.: ${cp.director}, Director`] : [])],
      numberLine: number,
      subject: words[input.kind].subject,
      paragraphs: words[input.kind].paragraphs,
      regards: "Sincerely,",
      signer: [our.name, `${our.title?.trim() || "Director"} ____________ ${our.director ?? ""}`.trimEnd()],
      sign: { role: our.title?.trim() || "Director", name: our.director ?? "" },
      agreed: input.kind === "termination_agreement" ? ["Agreed:", cp.name, `Director ____________ ${cp.director ?? ""}`.trimEnd()] : null,
    }
  }

  const ref = `${cd} tarixli ${cn} nömrəli «${title}» müqaviləsi`
  const settle = "Həmin tarixədək yaranmış öhdəliklər, o cümlədən ödənişlər, tam həcmdə icra olunur."
  const words: Record<LetterKind, { subject: string; paragraphs: string[] }> = {
    non_renewal: {
      subject: "Müqavilənin uzadılmaması barədə bildiriş",
      paragraphs: [`Bildiririk ki, ${ref} ${eff} tarixində başa çatdıqdan sonra uzadılmayacaq.`, "Müqavilə qüvvədə olduğu müddətdə yaranmış öhdəliklər tam həcmdə icra olunur."],
    },
    termination_agreement: {
      subject: "Müqaviləyə Tərəflərin razılığı ilə xitam verilməsi haqqında",
      paragraphs: [`${ref.replace(/müqaviləsi$/, "müqaviləsinə")} ${eff} tarixindən Tərəflərin razılığı ilə xitam verilməsini təklif edirik.`, settle, "Razılığınızı bu məktubu imzalamaqla təsdiq etməyinizi xahiş edirik."],
    },
    termination_notice: {
      subject: "Müqaviləyə birtərəfli xitam verilməsi barədə bildiriş",
      paragraphs: [`Bildiririk ki, ${ref.replace(/müqaviləsi$/, "müqaviləsinə")} birtərəfli qaydada xitam verilir. Müqavilə bu bildirişdən ${days} iş günü sonra — ${eff} tarixində xitam olunur.`, settle],
    },
    claim: {
      subject: "İrad (pretenziya)",
      paragraphs: [
        `${ref} üzrə aşağıdakıları bildiririk:`,
        claim,
        `Xahiş edirik, bunu ${eff} tarixinədək (${days} gün ərzində) aradan qaldırasınız və bu barədə bizə yazılı məlumat verəsiniz.`,
      ],
    },
  }
  return {
    to: [`Kimə: ${addressee(cp)}`, ...(cp.director ? [`Direktor: ${cp.director}`] : [])],
    numberLine: number,
    subject: words[input.kind].subject,
    paragraphs: words[input.kind].paragraphs,
    regards: "Hörmətlə,",
    signer: [our.name, `${our.title?.trim() || "Direktor"} ____________ ${our.director ?? ""}`.trimEnd()],
    sign: { role: our.title?.trim() || "Direktor", name: our.director ?? "" },
    agreed: input.kind === "termination_agreement" ? ["Razıyıq:", cp.name, `Direktor ____________ ${cp.director ?? ""}`.trimEnd()] : null,
  }
}

/** A claim's words about a deadline the other side missed — what «Напомнить клиенту» starts the letter with. */
export function claimFromDeadline(label: string, due: Date, lang: LetterLang): string {
  const what = label.trim()
  const day = letterDay(due)
  if (lang === "ru") return `Не выполнено обязательство «${what}» со сроком ${day}.`
  if (lang === "en") return `The obligation «${what}» due on ${day} has not been performed.`
  return `${day} tarixinədək icra edilməli olan «${what}» öhdəliyi icra olunmayıb.`
}

/**
 * The claim's opening sentence about an invoice the client has not paid — «Напомнить клиенту» on a row «из договора»
 * of the deadlines page. The number is the invoice's own; the person reads and edits the text before it goes.
 */
export function claimFromInvoice(number: string, due: Date, lang: LetterLang): string {
  const no = number.trim()
  const day = letterDay(due)
  if (lang === "ru") return `Не оплачен счёт № ${no} со сроком оплаты ${day}.`
  if (lang === "en") return `Invoice No. ${no}, due on ${day}, has not been paid.`
  return `${day} tarixinədək ödənilməli olan № ${no} hesab ödənilməyib.`
}

/** The letter as one text: what is frozen when it is sent, and what the PDF says. */
export function letterPlainText(text: LetterText): string {
  return [
    text.to.join("\n"),
    text.numberLine,
    text.subject,
    ...text.paragraphs,
    [text.regards, ...text.signer].join("\n"),
    ...(text.agreed ? [text.agreed.join("\n")] : []),
  ].join("\n\n")
}
