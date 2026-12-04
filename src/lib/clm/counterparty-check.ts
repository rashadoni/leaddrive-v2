/**
 * What the counterparty check says (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): six rows from
 * the tax registry's facts, each good / to look at / bad / for information / not learned, and how many questions
 * there are before signing. The wizard, the counterparty card and the server ask the same rules.
 *
 * A question is a warning, not a ban: the contract can go on.
 *
 * Pure and client-safe: only types come from the registry module, which talks to the station.
 */
import type { HistoryField, TaxpayerFacts } from "@/lib/companies/az-taxpayer-check"

export const CHECK_KEYS = ["activity", "vat", "risky", "representative", "changes", "debt"] as const
export type CheckKey = (typeof CHECK_KEYS)[number]
export type CheckState = "good" | "info" | "warn" | "bad" | "unknown"

export interface CheckRow {
  key: CheckKey
  state: CheckState
  /** What the row's words are filled with: a name, a date, an amount, the changed fields. */
  name?: string
  date?: string | null
  amount?: number
  changes?: Array<{ field: HistoryField; date: string }>
  /** The registry's director is not the contract's signer: offer to make them the signer. */
  fix?: "make_signer"
}

/** «Rəna Məmmədova» and «RƏNA MƏMMƏDOVA» are one person: letters only, in one case. */
export function samePerson(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (value: string | null | undefined) => (value ?? "").toLocaleLowerCase("az").replace(/[^\p{L}]/gu, "")
  return norm(a) !== "" && norm(a) === norm(b)
}

/**
 * The six rows. `signer` is the contract's signer for the other side: given — the representative row compares;
 * undefined (the counterparty card, no contract) — it only names the director.
 */
export function checkRows(facts: TaxpayerFacts, signer?: string | null): CheckRow[] {
  const { card } = facts
  const rows: CheckRow[] = []
  rows.push({ key: "activity", state: card.active === null ? "unknown" : card.active ? "good" : "bad" })
  rows.push({ key: "vat", state: card.vatPayer === null ? "unknown" : "info" })
  rows.push(
    facts.risky === null
      ? { key: "risky", state: "unknown" }
      : facts.risky.listed
        ? { key: "risky", state: "bad", date: facts.risky.since }
        : { key: "risky", state: "good" },
  )
  if (!card.director) rows.push({ key: "representative", state: "unknown" })
  else if (signer === undefined) rows.push({ key: "representative", state: "info", name: card.director })
  else if (samePerson(card.director, signer)) rows.push({ key: "representative", state: "good", name: card.director })
  else rows.push({ key: "representative", state: "warn", name: card.director, fix: "make_signer" })
  rows.push(
    facts.changes === null
      ? { key: "changes", state: "unknown" }
      : facts.changes.length === 0
        ? { key: "changes", state: "good" }
        : { key: "changes", state: "warn", changes: facts.changes },
  )
  rows.push(
    facts.debt === null
      ? { key: "debt", state: "unknown" }
      : facts.debt.amount > 0
        ? { key: "debt", state: "bad", amount: facts.debt.amount, date: facts.debt.asOf }
        : { key: "debt", state: "good", date: facts.debt.asOf },
  )
  return rows
}

/** Rows to look at before signing. */
export function questionsOf(rows: readonly CheckRow[]): number {
  return rows.filter((row) => row.state === "warn" || row.state === "bad").length
}

/** Rows the registry did not answer. */
export function unknownOf(rows: readonly CheckRow[]): number {
  return rows.filter((row) => row.state === "unknown").length
}

/** The company's own questions, without a contract's signer — what the counterparty list and card show. */
export function companyQuestions(facts: TaxpayerFacts): number {
  return questionsOf(checkRows(facts))
}

/** A check older than this is shown as old, with «Проверить снова» first. */
export const CHECK_FRESH_DAYS = 30

export function checkIsOld(checkedAt: string | Date, now: Date = new Date()): boolean {
  return now.getTime() - new Date(checkedAt).getTime() > CHECK_FRESH_DAYS * 24 * 60 * 60 * 1000
}
