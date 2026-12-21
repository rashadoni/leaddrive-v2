/**
 * Standard fields of a contract template — the variables the contract wizard
 * fills by itself (owner 2026-11-25, mock «Мастер договора по ВÖEN»):
 *
 *   our_*           — our side, from «Settings → Invoices» (settings.invoice);
 *   counterparty_*  — the other side, from the tax registry by VÖEN and the
 *                     company card's bank requisites — or a private person
 *                     with their identity document (owner 2026-12-02,
 *                     src/lib/contacts/person-document.ts); `*_email` — the
 *                     address notices go to, from the cards (2026-12-09);
 *   *_intro         — how the opening names a side: «X MMC, səlahiyyətli
 *                     nümayəndəsi D şəxsində» for a company, «fiziki şəxs X
 *                     (FİN: …, şəxsiyyət vəsiqəsi: …)» for a person. A
 *                     template that writes its opening with it fits both; the
 *                     ready-made ones do since 2026-12-03 («X MMC, səlahiyyətli
 *                     nümayəndəsi D şəxsində (bundan sonra — «Sifarişçi»)»).
 *                     From 2026-12-02 to 2026-12-03 they put the role between
 *                     its two parts (`*_named`, `*_represented`); copies saved
 *                     then still do, until the template page saves them again
 *                     (src/lib/clm/template-model.ts, `upgradeOpenings`);
 *   contract_*      — number, date, end date, amount and currency: what the
 *                     wizard asks on its «Şərtlər» step (the deal's money when
 *                     opened from one); and whether the contract renews by
 *                     itself, for how many months and with how many days to
 *                     object (contract_auto_renew*, owner 2026-12-01).
 *
 * A template uses them like any variable — `{{counterparty_voen}}` — and
 * declares them in its variables list. The wizard asks a person only for the
 * variables that are not standard and have no default.
 *
 * The names are ASCII because the substituter reads `{{[A-Za-z_][A-Za-z0-9_]*}}`
 * (src/lib/contract-lifecycle/clause-substituter.ts).
 */
import type { TemplateClause, TemplateVariable } from "@/lib/contract-lifecycle/types"
import type { BankRequisites } from "@/lib/companies/bank-requisites"
import { personIntro, personRequisiteLines, type PersonDocument } from "@/lib/contacts/person-document"

export type FieldLang = "az" | "ru" | "en"

export interface ContractParty {
  /** A company's name, or a person's legal name. */
  name: string
  voen: string | null
  /** A company's address, or a person's registration address. */
  address: string | null
  /** Who signs for a company; for a person, the person. */
  director: string | null
  bank: BankRequisites
  /**
   * The address notices go to (owner 2026-12-09: «почту клиента CRM брала из карточки компании сама»): ours from
   * «Bizim rekvizitlər», the other side's from its company or contact card.
   */
  email?: string | null
  /** The side is a private person: their document, and the phone the requisites name. */
  person?: { document: PersonDocument; phone: string | null } | null
}

/**
 * The two parts of `*_intro`, for a text that puts something between them — the ready-made templates' role
 * («bundan sonra — …») from 2026-12-02 to 2026-12-03. Not offered in the template editor's list: a template takes
 * `*_intro` whole. `*_represented` is empty for a person (src/lib/clm/contract-wizard.ts lets an empty standard value
 * stand); a company the CRM names no signer for has none, so the wizard asks who signs under this name — the
 * ready-made templates declare it for that alone.
 */
export const OPENING_PART_FIELDS: readonly string[] = ["our_named", "our_represented", "counterparty_named", "counterparty_represented"]

const PARTY_FIELDS = [
  ["name", (p: ContractParty) => p.name],
  ["voen", (p: ContractParty) => p.voen],
  ["address", (p: ContractParty) => p.address],
  ["director", (p: ContractParty) => p.director],
  ["bank_name", (p: ContractParty) => p.bank.bankName],
  ["bank_code", (p: ContractParty) => p.bank.bankCode],
  ["bank_swift", (p: ContractParty) => p.bank.bankSwift],
  ["iban", (p: ContractParty) => p.bank.bankAccount],
  ["bank_voen", (p: ContractParty) => p.bank.bankVoen],
  ["corr_account", (p: ContractParty) => p.bank.bankCorrAccount],
  ["email", (p: ContractParty) => p.email?.trim() || null],
] as const

export const STANDARD_FIELD_NAMES: readonly string[] = [
  ...PARTY_FIELDS.map(([key]) => `our_${key}`),
  ...PARTY_FIELDS.map(([key]) => `counterparty_${key}`),
  "our_intro",
  "counterparty_intro",
  ...OPENING_PART_FIELDS,
  // A private person's FİN (src/lib/contacts/person-document.ts); a company has none.
  "counterparty_fin",
  "contract_number",
  "contract_date",
  "contract_end_date",
  "contract_amount",
  "contract_currency",
  // Auto-renewal (src/lib/clm/contract-auto-renewal.ts): a template's clause
  // renders under `contract_auto_renew` and names the other two.
  "contract_auto_renew",
  "contract_auto_renew_months",
  "contract_auto_renew_notice_days",
]

/**
 * The contract's own terms — number, date, end date, amount, currency. The
 * wizard asks for them in one block on step 3 (owner 2026-11-30: «три вопроса
 * в мастере»), so they are never listed among a template's fields to type.
 */
export const TERM_FIELD_NAMES: readonly string[] = STANDARD_FIELD_NAMES.filter((name) => name.startsWith("contract_"))

export function isTermField(name: string): boolean {
  return TERM_FIELD_NAMES.includes(name)
}

export function isStandardField(name: string): boolean {
  return STANDARD_FIELD_NAMES.includes(name)
}

/**
 * Standard fields a contract cannot stand without when the card has nothing: the wizard asks the manager and
 * will not make the contract with the place empty. An address notices go to, written as a hole, is a clause
 * nobody can keep; an empty bank line is not (the requisites at the end name the bank anyway).
 */
export const ASKED_WHEN_EMPTY: readonly string[] = ["our_email", "counterparty_email"]

export interface StandardInput {
  our: ContractParty
  counterparty: ContractParty
  /** The contract's date — the day it is made, and the day its term starts. */
  date: Date
  /** The last day of the term; null for a contract without one. */
  endDate?: Date | null
  /** The contract's number as it will be saved. */
  number?: string | null
  amount: number | null
  currency: string | null
  /** The contract renews by itself: for how many months, and how many days before the end a party may object. */
  autoRenew?: { months: number; noticeDays: number } | null
  /** The language the opening writes a side in; Azerbaijani unless said. */
  lang?: FieldLang
}

const REPRESENTED: Record<FieldLang, (director: string) => string> = {
  az: (director) => `, səlahiyyətli nümayəndəsi ${director} şəxsində`,
  ru: (director) => `, в лице ${director}`,
  en: (director) => `, represented by ${director}`,
}

/** The opening's first part: a company's name, or «fiziki şəxs X (FİN: …, şəxsiyyət vəsiqəsi: …)». */
export function partyNamed(party: ContractParty, lang: FieldLang = "az"): string {
  return party.person ? personIntro({ ...party.person.document, legalName: party.name }, lang) : party.name
}

/** The opening's second part: «, səlahiyyətli nümayəndəsi D şəxsində» for a company that names who signs; nothing for a person. */
export function partyRepresented(party: ContractParty, lang: FieldLang = "az"): string {
  return !party.person && party.director ? REPRESENTED[lang](party.director) : ""
}

/**
 * How the opening names a side: a company with who signs for it (just its name when nobody is named yet),
 * a person as a private person with their FİN and document.
 */
export function partyIntro(party: ContractParty, lang: FieldLang = "az"): string {
  return `${partyNamed(party, lang)}${partyRepresented(party, lang)}`
}

/** `25.11.2026` — how a date reads in an Azerbaijani, Russian or English contract alike. */
export function contractDateText(date: Date): string {
  return date.toISOString().slice(0, 10).split("-").reverse().join(".")
}

/** `48 000,00` — grouped by spaces, two decimals after a comma, as AZ and RU documents write sums. */
export function contractAmountText(amount: number): string {
  const [whole, cents] = amount.toFixed(2).split(".")
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${cents}`
}

/** Every standard field that has a value, as text. A field without a value is absent, not "". */
export function standardValues(input: StandardInput): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [key, read] of PARTY_FIELDS) {
    const ours = read(input.our)
    const theirs = read(input.counterparty)
    if (ours) values[`our_${key}`] = ours
    if (theirs) values[`counterparty_${key}`] = theirs
  }
  const lang = input.lang ?? "az"
  for (const [side, party] of [["our", input.our], ["counterparty", input.counterparty]] as const) {
    if (!party.name) continue
    values[`${side}_intro`] = partyIntro(party, lang)
    values[`${side}_named`] = partyNamed(party, lang)
    // empty for a person — nobody signs «in the person of» them; absent for a company that names no signer,
    // so a template that writes the phrase asks who signs
    if (party.person || party.director) values[`${side}_represented`] = partyRepresented(party, lang)
  }
  if (input.counterparty.person?.document.fin) values.counterparty_fin = input.counterparty.person.document.fin
  values.contract_date = contractDateText(input.date)
  if (input.endDate) values.contract_end_date = contractDateText(input.endDate)
  if (input.number?.trim()) values.contract_number = input.number.trim()
  if (input.amount !== null && Number.isFinite(input.amount)) values.contract_amount = contractAmountText(input.amount)
  if (input.currency) values.contract_currency = input.currency
  // Always present, so a template's clause «if it renews by itself» has an
  // answer either way; the numbers matter only when the answer is yes.
  values.contract_auto_renew = input.autoRenew ? "true" : "false"
  values.contract_auto_renew_months = String(input.autoRenew?.months ?? 12)
  values.contract_auto_renew_notice_days = String(input.autoRenew?.noticeDays ?? 30)
  return values
}

export interface TemplateFill {
  /** What goes to the substituter, typed as each variable declares. */
  values: Record<string, string | number | boolean>
  /** Variables filled by the wizard, and where from. */
  filled: Array<{ name: string; source: "standard" | "default" | "typed" }>
  /** Required variables nobody filled yet — the wizard's step 3 asks for these. */
  missing: string[]
  /** Variables a person fills: not standard, or standard with no value here. */
  asked: TemplateVariable[]
}

/**
 * The values for a template's variables: standard ones from the parties and
 * the deal, then what a person typed, then the template's defaults. What a
 * person typed wins over a default; a standard value wins over what was typed,
 * because it is the card's and the registry's, and the preview shows it.
 */
export function fillTemplate(
  variables: readonly TemplateVariable[],
  standard: Record<string, string>,
  typed: Record<string, string | number | boolean>,
  input: Pick<StandardInput, "date" | "amount" | "endDate">,
): TemplateFill {
  const values: TemplateFill["values"] = {}
  const filled: TemplateFill["filled"] = []
  const missing: string[] = []
  const asked: TemplateVariable[] = []
  for (const variable of variables) {
    const name = variable.name
    const standardValue = typedStandard(variable, standard[name], input)
    if (standardValue !== undefined) {
      values[name] = standardValue
      filled.push({ name, source: "standard" })
      continue
    }
    asked.push(variable)
    const own = typed[name]
    if (own !== undefined && own !== "") {
      values[name] = own
      filled.push({ name, source: "typed" })
    } else if (variable.default !== undefined) {
      filled.push({ name, source: "default" })
    } else if (variable.required) {
      missing.push(name)
    }
  }
  return { values, filled, missing, asked }
}

/** A standard value in the type its variable declares; undefined when it cannot be one. */
function typedStandard(
  variable: TemplateVariable,
  text: string | undefined,
  input: Pick<StandardInput, "date" | "amount" | "endDate">,
): string | number | boolean | undefined {
  if (text === undefined) return undefined
  if (variable.type === "string") return text
  if (variable.type === "number" && variable.name === "contract_amount" && input.amount !== null) return input.amount
  if (variable.type === "date" && variable.name === "contract_date") return input.date.toISOString().slice(0, 10)
  if (variable.type === "date" && variable.name === "contract_end_date" && input.endDate) return input.endDate.toISOString().slice(0, 10)
  if (variable.type === "boolean" && variable.name === "contract_auto_renew") return text === "true"
  return undefined
}

/** Does any clause already name the other side's requisites? Then no block is added. */
export function templateNamesCounterparty(clauses: readonly Pick<TemplateClause, "body">[]): boolean {
  return clauses.some((clause) => /\{\{\s*counterparty_(voen|fin|iban|bank_name|address)\s*\}\}/.test(clause.body))
}

const BLOCK_WORDS: Record<FieldLang, Record<string, string>> = {
  az: { title: "TƏRƏFLƏRİN REKVİZİTLƏRİ", voen: "VÖEN", address: "Ünvan", director: "Direktor", bank: "Bank", code: "Kod", swift: "SWIFT", iban: "H/h", bankVoen: "Bankın VÖEN-i", corr: "M/h" },
  ru: { title: "РЕКВИЗИТЫ СТОРОН", voen: "VÖEN", address: "Адрес", director: "Директор", bank: "Банк", code: "Код", swift: "SWIFT", iban: "Р/с", bankVoen: "VÖEN банка", corr: "К/с" },
  en: { title: "DETAILS OF THE PARTIES", voen: "Tax ID (VÖEN)", address: "Address", director: "Director", bank: "Bank", code: "Code", swift: "SWIFT", iban: "Account (IBAN)", bankVoen: "Bank tax ID", corr: "Corr. account" },
}

function partyLines(party: ContractParty, w: Record<string, string>, lang: FieldLang): string[] {
  if (party.person) {
    // A person: their FİN, document, registration address and phone, then their bank when they gave one.
    const bank: Array<[string, string | null]> = [
      [w.bank, party.bank.bankName],
      [w.code, party.bank.bankCode],
      [w.swift, party.bank.bankSwift],
      [w.iban, party.bank.bankAccount],
    ]
    return [
      party.name,
      ...personRequisiteLines({ ...party.person.document, legalName: party.name }, party.person.phone, lang),
      ...bank.filter(([, value]) => Boolean(value)).map(([label, value]) => `${label}: ${value}`),
    ]
  }
  const rows: Array<[string, string | null]> = [
    [w.voen, party.voen],
    [w.address, party.address],
    [w.director, party.director],
    [w.bank, party.bank.bankName],
    [w.code, party.bank.bankCode],
    [w.swift, party.bank.bankSwift],
    [w.iban, party.bank.bankAccount],
    [w.bankVoen, party.bank.bankVoen],
    [w.corr, party.bank.bankCorrAccount],
  ]
  return [party.name, ...rows.filter(([, value]) => Boolean(value)).map(([label, value]) => `${label}: ${value}`)]
}

/**
 * «Tərəflərin rekvizitləri» — the closing section every contract here carries,
 * written once instead of in every template. Plain text, one party after the
 * other, so the PDF and the editor show it the same way.
 */
export function requisitesBlock(our: ContractParty, counterparty: ContractParty, lang: FieldLang): string {
  const w = BLOCK_WORDS[lang]
  return [w.title, partyLines(our, w, lang).join("\n"), partyLines(counterparty, w, lang).join("\n")].join("\n\n")
}
