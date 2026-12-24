/**
 * «Tax risks» of the e-qaimə tab (owner 2026-12-24): everybody the company had invoices with in the last twelve months,
 * and the company itself, with what the tax registry said of them — and for how much was bought and sold. Pure.
 *
 * The rows and their meaning are the counterparty check's own (src/lib/clm/counterparty-check.ts): a figure here cannot
 * disagree with the check beside a contract. A question is a reason to look, never an accusation, and a company nobody
 * asked about is «not checked», never «clean».
 */
import { checkIsOld, checkRows, type CheckKey } from "@/lib/clm/counterparty-check"
import type { StoredTaxCheck } from "@/lib/clm/counterparty-check-store"
import { DEAD_E_QAIME_STATUSES, WAITING_E_QAIME_STATUSES, sideOf, type AnalysisInvoice } from "@/lib/finance/e-qaime-analysis"

export type RiskInvoice = Omit<AnalysisInvoice, "items" | "id" | "serialNumber">
/** `bad` — on the risky list, not active, in debt; `warn` — changed lately; `partly` — the registry did not say everything. */
export type RiskState = "bad" | "warn" | "partly" | "good" | "unchecked"
export interface RiskParty {
  voen: string
  name: string
  bought: number
  boughtVat: number
  sold: number
  state: RiskState
  /** The check is older than 30 days: worth asking again. */
  old: boolean
  reasons: CheckKey[]
  check: StoredTaxCheck | null
}
export interface EQaimeRisks {
  own: RiskParty[]
  parties: RiskParty[]
  counts: Record<RiskState, number>
  /** Bought from those with a `bad` state, and the VAT in it. */
  badBought: number
  badVat: number
  /** Incoming invoices waiting for our answer on the portal. */
  waiting: { count: number; oldest: string | null; sum: number }
  /** Counterparties written without a VÖEN (a person, a foreign company): the registry cannot be asked. */
  withoutVoen: number
  /** Whom «Check the next» asks, in order: never checked first, then old; the biggest sums first. */
  next: string[]
}

export const VOEN = /^\d{10}$/
/** One press asks about this many, one after another: the registry is a public site and is not loaded with lists. */
export const CHECKS_PER_PRESS = 10

export function stateOf(check: StoredTaxCheck | null): { state: RiskState; reasons: CheckKey[] } {
  if (!check) return { state: "unchecked", reasons: [] }
  const rows = checkRows(check.facts)
  const of = (state: string) => rows.filter((row) => row.state === state).map((row) => row.key)
  if (of("bad").length > 0) return { state: "bad", reasons: [...of("bad"), ...of("warn")] }
  if (of("warn").length > 0) return { state: "warn", reasons: of("warn") }
  return of("unknown").length > 0 ? { state: "partly", reasons: of("unknown") } : { state: "good", reasons: [] }
}

const ORDER: Record<RiskState, number> = { bad: 0, warn: 1, unchecked: 2, partly: 3, good: 4 }
const cents = (value: string) => Math.round(Number(value) * 100)

export function eQaimeRisks(invoices: readonly RiskInvoice[], own: ReadonlyArray<{ voen: string; name: string }>, checks: ReadonlyMap<string, StoredTaxCheck>, now: Date): EQaimeRisks {
  const party = (voen: string, name: string): RiskParty => {
    const check = checks.get(voen) ?? null
    return { voen, name, bought: 0, boughtVat: 0, sold: 0, ...stateOf(check), old: check ? checkIsOld(check.checkedAt, now) : false, check }
  }
  const parties = new Map<string, RiskParty>()
  const nameless = new Set<string>()
  const waiting = { count: 0, oldest: null as string | null, sum: 0 }
  for (const invoice of [...invoices].sort((a, b) => a.day.localeCompare(b.day))) {
    if (DEAD_E_QAIME_STATUSES.includes(invoice.status)) continue
    if (invoice.direction === "inbox" && WAITING_E_QAIME_STATUSES.includes(invoice.status)) {
      waiting.count += 1
      waiting.oldest ??= invoice.day
      waiting.sum += cents(invoice.net) + cents(invoice.vat)
    }
    if (!invoice.counterpartyVoen || !VOEN.test(invoice.counterpartyVoen)) {
      nameless.add(invoice.counterpartyName.trim().toLocaleLowerCase("az"))
      continue
    }
    const one = parties.get(invoice.counterpartyVoen) ?? party(invoice.counterpartyVoen, invoice.counterpartyName)
    one.name = invoice.counterpartyName
    parties.set(one.voen, one)
    const place = sideOf(invoice)
    if (!place) continue
    if (place.side === "sold") one.sold += cents(invoice.net) * place.sign
    else {
      one.bought += cents(invoice.net) * place.sign
      one.boughtVat += cents(invoice.vat) * place.sign
    }
  }

  const size = (one: RiskParty) => Math.max(one.bought, 0) + Math.max(one.sold, 0)
  const list = [...parties.values()].sort((a, b) => ORDER[a.state] - ORDER[b.state] || size(b) - size(a) || a.voen.localeCompare(b.voen))
  const counts: Record<RiskState, number> = { bad: 0, warn: 0, partly: 0, good: 0, unchecked: 0 }
  for (const one of list) counts[one.state] += 1
  const bad = list.filter((one) => one.state === "bad")
  const total = (of: (one: RiskParty) => number) => bad.reduce((sum, one) => sum + Math.max(of(one), 0), 0) / 100
  const bySize = [...list].sort((a, b) => size(b) - size(a) || a.voen.localeCompare(b.voen))
  const inMoney = (one: RiskParty): RiskParty => ({ ...one, bought: one.bought / 100, boughtVat: one.boughtVat / 100, sold: one.sold / 100 })
  return {
    own: own.filter((company) => VOEN.test(company.voen)).map((company) => party(company.voen, company.name)),
    parties: list.map(inMoney),
    counts,
    badBought: total((one) => one.bought),
    badVat: total((one) => one.boughtVat),
    waiting: { ...waiting, sum: waiting.sum / 100 },
    withoutVoen: nameless.size,
    next: [...bySize.filter((one) => one.state === "unchecked"), ...bySize.filter((one) => one.state !== "unchecked" && one.old)].map((one) => one.voen).slice(0, CHECKS_PER_PRESS),
  }
}
