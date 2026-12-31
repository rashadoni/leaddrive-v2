import type { ErpContract } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { CURRENCIES } from "@/lib/erp/currency"
import { contractName, contractProblem, contractTerm, usualContract, WITHOUT_CONTRACT, type Contract, type ContractInput, type ContractKind } from "@/lib/erp/contracts"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"

/** Reads and writes of «Договоры» (ERP card 024). Runs under the tenant's RLS scope of the route. */
const asDay = (day: string | null) => (day ? new Date(`${day}T00:00:00Z`) : null)
const dayOf = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

async function named(orgId: string, rows: readonly ErpContract[]): Promise<Contract[]> {
  const ids = (values: string[]) => [...new Set(values)]
  const [entities, parties]: { id: string; name: string }[][] = rows.length ? await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, id: { in: ids(rows.map((row) => row.legalEntityId)) } }, select: { id: true, name: true } }),
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids(rows.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } }),
  ]) : [[], []]
  const entity = new Map(entities.map((one) => [one.id, one.name]))
  const party = new Map(parties.map((one) => [one.id, one.name]))
  return rows.map((row) => ({
    id: row.id, kind: row.kind as ContractKind, legalEntityId: row.legalEntityId, legalEntityName: entity.get(row.legalEntityId) ?? "",
    counterpartyId: row.counterpartyId, counterpartyName: party.get(row.counterpartyId) ?? "",
    number: row.number, date: dayOf(row.date), name: row.name, validTo: dayOf(row.validTo), closed: row.closed, signed: row.signed, without: row.without, dueSet: row.dueSet, dueDays: row.dueDays, currency: row.currency,
    updatedAt: row.updatedAt.toISOString(),
  }))
}

export interface ContractFilter { kind?: ContractKind; legalEntityId?: string; counterpartyId?: string; ids?: readonly string[] }
export async function readContracts(orgId: string, filter: ContractFilter = {}): Promise<Contract[]> {
  const { ids, ...where } = filter
  const rows: ErpContract[] = await prisma.erpContract.findMany({
    where: { organizationId: orgId, ...Object.fromEntries(Object.entries(where).filter(([, value]) => value)), ...(ids ? { id: { in: [...ids] } } : {}) },
    orderBy: [{ date: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
  })
  return named(orgId, rows)
}
export async function readContract(orgId: string, id: string): Promise<Contract> {
  const [contract] = await readContracts(orgId, { ids: [id] })
  if (!contract) throw new ErpRefusal("CONTRACT_NOT_FOUND", 404)
  return contract
}

const isDuplicate = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002"

/** A currency the Central Bank publishes, or manats. */
const knownCurrency = (currency: string | undefined): string => {
  if (currency === undefined || currency === BOOKS_CURRENCY) return BOOKS_CURRENCY
  if (!(CURRENCIES as readonly string[]).includes(currency)) throw new ErpRefusal("CONTRACT_FIELD", 400, { field: "currency", problem: "unknown" })
  return currency
}

/** «Создать договор…», or «Без договора», which stands once for a counterparty: chosen again, it is the same one (rule A-59). */
export async function createContract(orgId: string, userId: string, input: ContractInput): Promise<Contract> {
  const { kind, legalEntityId, counterpartyId } = input
  const problem = contractProblem(input)
  if (problem) throw new ErpRefusal("CONTRACT_FIELD", 400, problem)
  const currency = knownCurrency(input.currency)
  const [entity, party] = await Promise.all([
    prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { id: true } }),
    prisma.company.findFirst({ where: { organizationId: orgId, id: counterpartyId }, select: { id: true } }),
  ])
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  if (!party) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  const base = { organizationId: orgId, kind, legalEntityId, counterpartyId, createdById: userId }
  const same = { organizationId: orgId, kind, legalEntityId, counterpartyId, without: true }
  if (input.without) {
    const there: { id: string } | null = await prisma.erpContract.findFirst({ where: same, select: { id: true } })
    if (there) return readContract(orgId, there.id)
  }
  let row: { id: string }
  try {
    row = await prisma.erpContract.create({
      data: input.without ? { ...base, ...contractTerm(input), name: WITHOUT_CONTRACT, without: true } : {
        ...base, ...contractTerm(input), number: input.number, date: asDay(input.date), name: input.name || contractName(input.number, input.date), validTo: asDay(input.validTo), closed: input.closed, signed: input.signed, currency,
      },
      select: { id: true },
    })
  } catch (error) {
    // Two presses of «Без договора» at once: the second finds the first.
    if (!input.without || !isDuplicate(error)) throw error
    row = (await prisma.erpContract.findFirst({ where: same, select: { id: true } })) as { id: string }
  }
  const contract = await readContract(orgId, row.id)
  await logAudit(orgId, "create", "erp_contract", contract.id, contract.name, { newValue: { kind, legalEntityId, counterpartyId, number: contract.number, date: contract.date, validTo: contract.validTo, ...(currency === BOOKS_CURRENCY ? {} : { currency }) }, userId })
  return contract
}

export async function updateContract(orgId: string, userId: string, id: string, input: Omit<ContractInput, "kind" | "legalEntityId" | "counterpartyId" | "without"> & { updatedAt: string }): Promise<Contract> {
  const before = await readContract(orgId, id)
  // «Без договора» has nothing to fill but the days it may be paid in; it can only be closed. Left out, the days stay.
  const term = input.dueSet === undefined ? {} : contractTerm(input)
  const data = before.without ? { closed: input.closed, ...term } : {
    ...term, number: input.number, date: asDay(input.date), name: input.name || contractName(input.number, input.date), validTo: asDay(input.validTo), closed: input.closed, signed: input.signed,
  }
  const problem = contractProblem({ ...input, kind: before.kind, without: before.without })
  if (problem) throw new ErpRefusal("CONTRACT_FIELD", 400, problem)
  const currency = input.currency === undefined ? before.currency : knownCurrency(input.currency)
  // What is owed under it is owed in its currency: with a document on it the currency stays (rule D-13.3).
  if (currency !== before.currency && (await contractUsed(orgId, id))) throw new ErpRefusal("CONTRACT_CURRENCY_USED", 409, { field: "currency" })
  const { count }: { count: number } = await prisma.erpContract.updateMany({ where: { organizationId: orgId, id, updatedAt: new Date(input.updatedAt) }, data: { ...data, currency, updatedAt: new Date() } })
  if (!count) throw new ErpRefusal("CONTRACT_STALE", 409)
  const after = await readContract(orgId, id)
  const facts = (one: Contract) => ({ number: one.number, date: one.date, name: one.name, validTo: one.validTo, closed: one.closed, signed: one.signed, dueSet: one.dueSet, dueDays: one.dueDays, ...(one.currency === BOOKS_CURRENCY ? {} : { currency: one.currency }) })
  await logAudit(orgId, "update", "erp_contract", id, after.name, { oldValue: facts(before), newValue: facts(after), userId })
  return after
}

async function contractUsed(orgId: string, contractId: string): Promise<boolean> {
  const [document, line]: ({ id: string } | { documentId: string } | null)[] = await Promise.all([
    prisma.erpDocument.findFirst({ where: { organizationId: orgId, contractId, state: { not: "marked" } }, select: { id: true } }),
    prisma.erpPaymentLine.findFirst({ where: { organizationId: orgId, contractId }, select: { documentId: true } }),
  ])
  return document !== null || line !== null
}

/**
 * The contract that stands in a document (rule A-59): the one that was named, if it is of this organization, counterparty
 * and kind; not named — the one the document has while they are the same, otherwise the only open one, otherwise nothing.
 */
export async function contractFor(orgId: string, place: { kind: ContractKind; legalEntityId: string; counterpartyId: string }, asked: string | null | undefined, stood?: string | null, /** The currency the document is in, when it is not the contract that decides it (cards 047j, 047q). */ only?: string): Promise<string | null> {
  const all = await readContracts(orgId, place), contracts = only ? all.filter((one) => one.currency === only) : all
  if (asked) {
    const named = all.find((one) => one.id === asked)
    if (!named) throw new ErpRefusal("CONTRACT_NOT_FOUND", 404, { field: "contractId" })
    if (!contracts.includes(named)) throw new ErpRefusal("CONTRACT_CURRENCY", 409, { field: "contractId", currency: named.currency })
    return asked
  }
  if (stood && contracts.some((one) => one.id === stood)) return stood
  return usualContract(contracts)?.id ?? null
}
