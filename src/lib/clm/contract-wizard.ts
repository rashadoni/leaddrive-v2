/**
 * The contract wizard (owner 2026-11-25, mock «Мастер договора по ВÖEN»):
 * template → parties → terms → check. Our side comes from «Settings →
 * Invoices», the other side from the tax registry by VÖEN plus its company
 * card's bank. The contract's own terms — number, date, end date, amount and
 * currency — are asked on step 3 (owner 2026-11-30); the deal's money is what
 * that step starts from. The text is the template with its standard fields
 * filled (src/lib/clm/standard-fields.ts) and the parties' requisites as the
 * closing section.
 *
 * The other side is a company or, since 2026-12-02 (mock «Договор с физлицом
 * по FİN»), a private person with their identity document
 * (src/lib/contacts/person-document.ts): then the opening and the requisites
 * name them as a person, and the person signs for themselves.
 *
 * Pure: the route loads the rows and writes; this decides the text and what a
 * company card gains.
 */
import { substituteClauses } from "@/lib/contract-lifecycle/clause-substituter"
import { companySigner } from "@/lib/company-signer"
import type { TemplateClause, TemplateVariable } from "@/lib/contract-lifecycle/types"
import { BANK_FIELDS, emptyBank, hasBank, readBank, type BankField, type BankRequisites } from "@/lib/companies/bank-requisites"
import type { PersonDocument } from "@/lib/contacts/person-document"
import {
  fillTemplate,
  partyIntro,
  requisitesBlock,
  standardValues,
  templateNamesCounterparty,
  type ContractParty,
  type FieldLang,
} from "@/lib/clm/standard-fields"

export const OUR_BANK_FROM_SETTINGS = "settings"

export interface OurBankChoice {
  /** `settings` for the bank in «Settings → Invoices», else a BankAccount id. */
  id: string
  label: string
  bank: BankRequisites
}

/** Our side as «Settings → Invoices» describes it, and the banks it may name. */
export function ourSide(
  invoiceSettings: Record<string, unknown> | null | undefined,
  organizationName: string,
  bankAccounts: Array<{
    id: string
    accountName: string
    accountNumber: string | null
    bankName: string
    bankCode: string | null
    swiftCode: string | null
    currency: string
    /** Absent on a row read before these columns (2026-12-20). */
    corrAccount?: string | null
    bankVoen?: string | null
  }>,
): { party: Omit<ContractParty, "bank">; banks: OurBankChoice[] } {
  const s = invoiceSettings ?? {}
  const text = (key: string) => (typeof s[key] === "string" && (s[key] as string).trim() ? (s[key] as string).trim() : null)
  const banks: OurBankChoice[] = []
  const settingsBank = readBank(s as Partial<Record<BankField, unknown>>)
  if (hasBank(settingsBank)) {
    banks.push({ id: OUR_BANK_FROM_SETTINGS, label: [settingsBank.bankName, settingsBank.bankAccount].filter(Boolean).join(" · "), bank: settingsBank })
  }
  for (const account of bankAccounts) {
    if (!account.accountNumber) continue
    // The same account as in the settings is not offered twice.
    if (account.accountNumber.replace(/\s/g, "") === settingsBank.bankAccount?.replace(/\s/g, "")) continue
    banks.push({
      id: account.id,
      label: `${account.bankName} · ${account.accountNumber} · ${account.currency}`,
      bank: {
        ...emptyBank(),
        bankName: account.bankName,
        bankCode: account.bankCode,
        bankSwift: account.swiftCode,
        bankAccount: account.accountNumber,
        bankCorrAccount: account.corrAccount ?? null,
        bankVoen: account.bankVoen ?? null,
      },
    })
  }
  return {
    party: {
      name: text("companyName") ?? organizationName,
      voen: text("companyVoen"),
      address: text("companyAddress"),
      director: companySigner(s).name,
      email: text("companyEmail"),
    },
    banks,
  }
}

export interface WizardTemplate {
  id: string
  name: string
  version: number
  defaultContractType: string
  defaultDurationMonths: number | null
  clauses: TemplateClause[]
  variables: TemplateVariable[]
}

export interface WizardText {
  renderedBody: string
  /** Template variables still empty and required: creating refuses until they are filled. */
  missing: string[]
  /** The variables a person fills on step 3, with what the template says about each. */
  asked: TemplateVariable[]
  /** Standard fields filled by the wizard. */
  standard: string[]
}

/** Shown in the preview where a person still has to write something. */
export const BLANK = "________"

/**
 * The contract's text. With `preview`, a required field nobody filled reads
 * as a blank line instead of failing, so step 4 can show the whole document.
 */
export function wizardText(input: {
  template: WizardTemplate | null
  our: ContractParty
  counterparty: ContractParty
  date: Date
  /** The last day of the term; absent or null for a contract without one. */
  endDate?: Date | null
  /** The number the contract is saved under. */
  number?: string | null
  amount: number | null
  currency: string | null
  /** The contract renews by itself (src/lib/clm/contract-auto-renewal.ts); a template with the clause prints it. */
  autoRenew?: { months: number; noticeDays: number } | null
  typed: Record<string, string | number | boolean>
  lang: FieldLang
  preview: boolean
}): WizardText | { error: "substitution"; details: unknown } {
  // Who signs, typed on step 3 for a side whose card names nobody, is the one the opening names too — asked as
  // `*_director` by an own template, as `*_represented` by a ready-made one, whose `*_intro` then carries it
  // (standard-fields.ts, starter-templates.ts).
  const signer = (party: ContractParty, side: "our" | "counterparty"): ContractParty => {
    if (party.director || party.person) return party
    const typed = [input.typed[`${side}_director`], input.typed[`${side}_represented`]].find((v) => typeof v === "string" && v.trim())
    return typeof typed === "string" ? { ...party, director: typed.trim() } : party
  }
  const our = signer(input.our, "our")
  const counterparty = signer(input.counterparty, "counterparty")
  const block = requisitesBlock(our, counterparty, input.lang)
  if (!input.template) return { renderedBody: block, missing: [], asked: [], standard: [] }

  const standard = standardValues({
    our,
    counterparty,
    date: input.date,
    endDate: input.endDate ?? null,
    number: input.number ?? null,
    amount: input.amount,
    currency: input.currency,
    autoRenew: input.autoRenew ?? null,
    lang: input.lang,
  })
  const fill = fillTemplate(input.template.variables, standard, input.typed, { date: input.date, amount: input.amount, endDate: input.endDate ?? null })
  const standardNames = fill.filled.filter((f) => f.source === "standard").map((f) => f.name)
  // An empty required field is the person's to fill, not a broken template:
  // for the contract itself, say which before the substituter would refuse.
  if (!input.preview && fill.missing.length > 0) {
    return { renderedBody: "", missing: fill.missing, asked: fill.asked, standard: standardNames }
  }
  const values = { ...fill.values }
  // A standard value that is empty on purpose — nobody «in the person of» a private person — is the text, not a gap.
  let variables = input.template.variables.map((v) => (fill.values[v.name] === "" ? { ...v, required: false } : v))
  if (input.preview && fill.missing.length > 0) {
    // A blank in the preview is text, whatever type the template declares.
    variables = variables.map((v) => (fill.missing.includes(v.name) ? { ...v, type: "string" as const, required: false } : v))
    for (const name of fill.missing) values[name] = BLANK
    // Who signs for a company is asked under `*_represented` and written into `*_intro`: the preview shows the
    // place it goes, «…, səlahiyyətli nümayəndəsi ________ şəxsində».
    for (const [side, party] of [["our", our], ["counterparty", counterparty]] as const) {
      if (fill.missing.includes(`${side}_represented`) && typeof values[`${side}_intro`] === "string") {
        values[`${side}_intro`] = partyIntro({ ...party, director: BLANK }, input.lang)
      }
    }
  }
  const result = substituteClauses({ clauses: input.template.clauses, variables, values })
  if (!result.ok) {
    return { error: "substitution", details: { missingVars: result.missingVars, unknownVars: result.unknownVars, typeMismatches: result.typeMismatches } }
  }
  const body = templateNamesCounterparty(input.template.clauses) ? result.renderedBody : `${result.renderedBody.trimEnd()}\n\n${block}`
  return {
    renderedBody: body,
    missing: fill.missing,
    asked: fill.asked,
    standard: standardNames,
  }
}

export interface CounterpartyInput {
  voen: string | null
  name: string
  address: string | null
  director: string | null
  bank: BankRequisites
  saveBank: boolean
  /** The other side is a private person: their document and the phone the requisites name. */
  person?: { document: PersonDocument; phone: string | null } | null
  /**
   * The address notices go to: the company or contact card's (2026-12-09). A company card without one gains the
   * address the manager typed for the template's question — `cardEmail`, not this: the text takes the answer as
   * typed, and step 3 keeps asking while the card has none.
   */
  email?: string | null
  cardEmail?: string | null
}

export interface CompanyRow {
  id: string
  name: string
  voen: string | null
  address: string | null
  director: string | null
  email?: string | null
  externalSource: string | null
  bankName: string | null
  bankCode: string | null
  bankSwift: string | null
  bankAccount: string | null
  bankVoen: string | null
  bankCorrAccount: string | null
}

/**
 * What the wizard writes to an existing company card: only what the card has
 * empty — VÖEN, director, address (never a 1C pharmacy's address), the e-mail
 * the manager typed for the template — and the bank when the person ticked
 * «save on the card». The name is never changed:
 * a card's name is how people find it.
 */
export function companyChanges(company: CompanyRow, input: CounterpartyInput): Record<string, string | null> {
  const changes: Record<string, string | null> = {}
  if (!company.voen && input.voen) changes.voen = input.voen
  if (!company.director && input.director) changes.director = input.director
  if (!company.address && input.address && !company.externalSource) changes.address = input.address
  if (!company.email && input.cardEmail) changes.email = input.cardEmail
  if (input.saveBank && hasBank(input.bank)) {
    for (const field of BANK_FIELDS) {
      if ((company[field] ?? null) !== (input.bank[field] ?? null)) changes[field] = input.bank[field]
    }
  }
  return changes
}

/** The party as the contract names it: what the person confirmed on step 2. */
export function counterpartyParty(input: CounterpartyInput): ContractParty {
  if (input.person) {
    const document = input.person.document
    // A person signs for themselves; their address is the registration address on the document.
    return { name: document.legalName, voen: null, address: document.address, director: document.legalName, bank: document.bank, email: input.email ?? null, person: input.person }
  }
  return { name: input.name, voen: input.voen, address: input.address, director: input.director, bank: input.bank, email: input.email ?? null }
}

/**
 * A template written for a company names who signs for the other side
 * («səlahiyyətli nümayəndəsi {{counterparty_director}} şəxsində»): for a person
 * that line says nothing true. The wizard warns; `{{counterparty_intro}}` fits both.
 */
export function namesCompanySigner(clauses: readonly Pick<TemplateClause, "body">[]): boolean {
  return clauses.some((clause) => /\{\{\s*counterparty_(director|voen)\s*\}\}/.test(clause.body))
}

/** A calendar day sent as `YYYY-MM-DD`, at UTC midnight; null when it is not a real day. */
export function parseDay(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const day = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value ? day : null
}

/** End date from the template's default duration, counted from the start. */
export function defaultEndDate(start: Date, months: number | null): Date | undefined {
  if (!months || months <= 0) return undefined
  const end = new Date(start)
  end.setUTCMonth(end.getUTCMonth() + months)
  end.setUTCDate(end.getUTCDate() - 1)
  return end
}
