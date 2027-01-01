/**
 * Who gets to see the program before buying it (owner, 2026-12-27; mockup — docs/mockups/demo-gate).
 *
 * «без VÖEN они не могли запрашивать демо… мне должно прийти на почту, я подтвержу, и после
 * подтверждения ему придёт письмо»: a demo or a trial is asked for in a real company's name — its
 * VÖEN is checked at the tax registry while the form is filled — and opens only when the owner has
 * said «allow». Of the registry's answer the company's name is kept and nothing else («его налоговые
 * данные мне не нужны, я просто хочу, чтоб реальный клиент был»).
 *
 * This file is what the forms and the server agree on; nothing of the server is in it.
 */

export const VOEN_LENGTH = 10
export const COMPANY_CHECK_ENDPOINT = "/api/v1/public/company-check"
/** Where Cloudflare writes the country of a visitor (./abroad.ts). */
export const CLOUDFLARE_COUNTRY_HEADER = "cf-ipcountry"

/** What a typed VÖEN is, letter noise dropped: at most its ten digits. */
export const voenDigits = (typed: string): string => typed.replace(/\D/g, "").slice(0, VOEN_LENGTH)

/**
 * The registry's word on a company:
 *  - `active` — it is there and works; the request goes in its name;
 *  - `closed` / `missing` — no request;
 *  - `unchecked` — the registry did not answer. The request is taken with the name as typed: the
 *    owner decides on every one anyway, and is told that this one was not checked.
 */
export type CompanyState = "active" | "closed" | "missing" | "unchecked"
export type CompanyAnswer = { state: CompanyState; name: string | null }

/** What the stored row says of the check: only these two ever become a request. */
export type StoredRegistryState = "active" | "unchecked"

/** The refusals a form may get for its company, by the code the routes answer with. */
export const COMPANY_REFUSALS = ["VOEN_REQUIRED", "VOEN_NOT_FOUND", "COMPANY_CLOSED", "COMPANY_REQUIRED"] as const
export type CompanyRefusal = (typeof COMPANY_REFUSALS)[number]

export type AskKind = "demo" | "trial"
/** `opened`: the trial's company is made, so there is nothing left to decide here. */
export type AskState = "waiting" | "allowed" | "refused" | "opened"
export type AskDecision = "allow" | "refuse" | "close"

/** One ask as the owner's page shows it: who asks, from which company, and how to reach them. */
export type AskView = {
  kind: AskKind
  state: AskState
  company: string
  /** The registry confirmed the company; false — it did not answer that day. */
  checked: boolean
  /** The country, in Russian, of a company abroad: it has no VÖEN, so none was asked. */
  abroad: string | null
  person: string
  jobTitle: string | null
  email: string
  /** The address is at a mail service (gmail, mail.ru…), not at the company's own domain. */
  freeMail: boolean
  phone: string | null
  /** The number was confirmed by a code in WhatsApp. */
  phoneProven: boolean
  wants: string[]
  message: string | null
  /** The site the form sits on, when it is not our own. */
  site: string | null
  askedAt: string
  decidedAt: string | null
  /** What else this company has asked for: how many times, and whether something is open now. */
  earlier: { count: number; openNow: boolean }
}

/** What a button may do in each state; anything else is answered with how things stand. */
export const DECISIONS_OF: Record<AskState, readonly AskDecision[]> = {
  waiting: ["allow", "refuse"],
  allowed: ["close"],
  refused: ["allow"],
  opened: [],
}

/** What the owner is told at a glance; his letter and his page say the same. */
export function askTags(view: AskView): Array<{ text: string; good: boolean }> {
  return [
    view.abroad ? { text: `Из-за рубежа: ${view.abroad}. VÖEN нет, компания не проверена`, good: false }
      : view.checked ? { text: "Есть в налоговой, работает", good: true } : { text: "Налоговая не ответила, компания не проверена", good: false },
    view.freeMail ? { text: "Почта личная, не компании", good: false } : { text: "Почта компании", good: true },
    ...(view.phoneProven ? [{ text: "Номер подтверждён кодом", good: true }] : []),
    ...(view.earlier.count ? [{ text: view.earlier.openNow ? "У этой компании доступ уже открыт" : `Компания уже просила: ${view.earlier.count}`, good: false }] : []),
  ]
}
