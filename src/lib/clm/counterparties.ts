/**
 * «Контрагенты» of the contracts module (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): the companies
 * and private persons the organization has contracts with, one line each.
 *
 * A client with Contracts and no CRM had no place to see who they work with: companies and people appeared only out
 * of the wizard, and the CRM's lists answered «module off». These are the same `companies` and `contacts` rows —
 * no second store — read through the contracts module.
 *
 * Who is the other side of a contract: its company; a contract without a company but with a contact is made with
 * that private person (FİN, src/lib/contacts/person-document.ts). A contact on a company's contract is that
 * company's person, not a counterparty of its own.
 *
 * The figures are the ones the «Договоры» tab of a company card shows (src/components/contracts/company-contracts.tsx):
 * live = active or renewing, «в месяц» = each live contract's value over its months (list-stats.ts), per currency,
 * never added together. Debt is drawn only where Finance is on for the organization and for the reader: without it
 * there are no invoices to owe on.
 */
import { contractListStats, isContractLive } from "@/lib/contract-lifecycle/list-stats"
import { clientsDebtByCurrency } from "@/lib/clm/contract-money"

export type CounterpartyKind = "company" | "person"

export interface CounterpartyContract {
  id: string
  contractNumber: string | null
  status: string
  valueAmount: number | null
  currency: string | null
  startDate: string | null
  endDate: string | null
  autoRenew: boolean | null
  companyId: string | null
  contactId: string | null
}

export interface CounterpartyMilestone {
  contractId: string
  label: string
  dueAt: string | null
  party: string | null
}

export interface CounterpartyInvoice {
  contractId: string
  status: string
  balanceDue: number
  currency: string | null
}

/** What stands first in the line's «Ближайшее»: an open deadline (overdue first), else the end of a live contract. */
export type CounterpartyNext =
  | { kind: "deadline"; date: string; label: string; contractNumber: string | null; overdue: boolean; party: string | null }
  | { kind: "end"; date: string; contractNumber: string | null }

export interface CounterpartySummary {
  kind: CounterpartyKind
  id: string
  live: number
  total: number
  /** Not yet in force: a draft, on approval or approved but unsigned. */
  pending: number
  monthly: Array<{ currency: string; amount: number }>
  /** `null` — not drawn (no Finance, or the reader does not see invoices). */
  debt: Array<{ currency: string; debt: number }> | null
  next: CounterpartyNext | null
  /** The last day of the latest contract that is no longer in force, for a line with nothing live. */
  lastEnded: string | null
}

const PENDING = new Set(["draft", "pending_approval", "approved"])
const ENDED = new Set(["expired", "terminated", "renewed", "cancelled", "rejected"])

/** Whose contract this is, or null — a contract with neither a company nor a contact has no counterparty. */
export function counterpartyOf(contract: Pick<CounterpartyContract, "companyId" | "contactId">): { kind: CounterpartyKind; id: string } | null {
  if (contract.companyId) return { kind: "company", id: contract.companyId }
  if (contract.contactId) return { kind: "person", id: contract.contactId }
  return null
}

export const counterpartyKey = (party: { kind: CounterpartyKind; id: string }) => `${party.kind}:${party.id}`

/**
 * One summary per counterparty, in the order of their newest contract's appearance in `contracts`.
 * `invoices` is `null` when debt is not drawn at all; `now` is passed by tests.
 */
export function counterpartySummaries(
  contracts: readonly CounterpartyContract[],
  milestones: readonly CounterpartyMilestone[],
  invoices: readonly CounterpartyInvoice[] | null,
  now: Date = new Date(),
): CounterpartySummary[] {
  const groups = new Map<string, { kind: CounterpartyKind; id: string; rows: CounterpartyContract[] }>()
  const owner = new Map<string, string>()
  for (const contract of contracts) {
    const party = counterpartyOf(contract)
    if (!party) continue
    const key = counterpartyKey(party)
    if (!groups.has(key)) groups.set(key, { ...party, rows: [] })
    groups.get(key)!.rows.push(contract)
    owner.set(contract.id, key)
  }

  const deadlines = new Map<string, CounterpartyMilestone[]>()
  for (const milestone of milestones) {
    const key = owner.get(milestone.contractId)
    if (!key || !milestone.dueAt) continue
    deadlines.set(key, [...(deadlines.get(key) ?? []), milestone])
  }
  const bills = new Map<string, CounterpartyInvoice[]>()
  for (const invoice of invoices ?? []) {
    const key = owner.get(invoice.contractId)
    if (!key) continue
    bills.set(key, [...(bills.get(key) ?? []), invoice])
  }

  const numberOf = new Map(contracts.map((contract) => [contract.id, contract.contractNumber]))
  const nowMs = now.getTime()

  return [...groups.entries()].map(([key, group]) => {
    const rows = group.rows
    const stats = contractListStats(rows.map((row) => ({ ...row, valueAmount: row.valueAmount === null ? null : Number(row.valueAmount) })), nowMs)

    const firstDeadline = [...(deadlines.get(key) ?? [])].sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))[0]
    let next: CounterpartyNext | null = null
    if (firstDeadline) {
      next = {
        kind: "deadline",
        date: firstDeadline.dueAt!,
        label: firstDeadline.label,
        contractNumber: numberOf.get(firstDeadline.contractId) ?? null,
        overdue: new Date(firstDeadline.dueAt!).getTime() < nowMs,
        party: firstDeadline.party,
      }
    } else {
      // A contract that renews by itself does not end: it is no «ближайшее».
      const end = rows
        .filter((row) => isContractLive(row) && row.endDate && !row.autoRenew)
        .sort((a, b) => a.endDate!.localeCompare(b.endDate!))[0]
      if (end) next = { kind: "end", date: end.endDate!, contractNumber: end.contractNumber }
    }

    const ended = rows.filter((row) => ENDED.has(row.status) && row.endDate).map((row) => row.endDate!).sort()
    return {
      kind: group.kind,
      id: group.id,
      live: stats.activeCount,
      total: rows.length,
      pending: rows.filter((row) => PENDING.has(row.status)).length,
      monthly: stats.byCurrency.filter((figures) => figures.mrr > 0).map((figures) => ({ currency: figures.currency, amount: Math.round(figures.mrr * 100) / 100 })),
      debt: invoices === null ? null : clientsDebtByCurrency((bills.get(key) ?? []).map((bill) => ({ status: bill.status, balanceDue: bill.balanceDue, currency: bill.currency ?? "AZN" }))),
      next,
      lastEnded: ended.length > 0 ? ended[ended.length - 1] : null,
    }
  })
}

/** The list's filters, counted over the same lines the list draws. */
export type CounterpartyFilter = "all" | "companies" | "people" | "debt" | "notLive"

export function counterpartyMatches(line: Pick<CounterpartySummary, "kind" | "live" | "debt">, filter: CounterpartyFilter): boolean {
  switch (filter) {
    case "companies": return line.kind === "company"
    case "people": return line.kind === "person"
    case "debt": return (line.debt ?? []).some((entry) => entry.debt > 0)
    case "notLive": return line.live === 0
    default: return true
  }
}
