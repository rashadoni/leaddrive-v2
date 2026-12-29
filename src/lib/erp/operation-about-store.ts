/**
 * The analytics of «Операция» (ERP card 027, rule D-4.2): what may stand under an account — from the program's own lists,
 * or the words written there before — and the names of what already stands. Nothing is written here.
 */
import { prisma } from "@/lib/prisma"
import { bankAccountNames } from "@/lib/erp/bank-accounts-store"
import { readContracts } from "@/lib/erp/contracts-store"
import { RETURN_KINDS, type BookKind } from "@/lib/erp/documents"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { VAT_RATES } from "@/lib/erp/nomenclature"
import { MONEY_KINDS } from "@/lib/erp/money-documents"
import { BUDGET_KIND_NAMES } from "@/lib/erp/opening-balances"
import { isListed, type AboutValue, type ListedAbout } from "@/lib/erp/operations"
import { foldForSearch } from "@/lib/products/picker-groups"

export interface AboutDocument { id: string; kind: BookKind; number: string; date: string }
/** One value to choose or one that stands: `document` — when it is a document of the books. */
export interface AboutChoice { id?: string; text: string; document?: AboutDocument }

/** Which documents a kind of analytics is about. */
const DOCUMENTS: Partial<Record<ListedAbout, readonly BookKind[]>> = {
  batches: ["receipt", "surplus", "opening", "production", "asset_out", "expense_report"], settlementDocuments: ["receipt", "sale", "customer_return", "receipt_correction", "settlement", "expense_report", "landed_cost", ...MONEY_KINDS], issuedInvoices: ["sale"], receivedInvoices: ["receipt"], salesDocuments: ["sale"],
}
/**
 * «Банковские счета» and «Статьи движения денежных средств» have a list since card 031, and the payments name them by it. A
 * person may still write a word of their own, as before: a value without an id stays the word it is.
 */
const OWN_LISTS = ["bankAccounts", "cashFlowItems", "fixedAssets", "employees"] as const
type OwnList = (typeof OWN_LISTS)[number]
const isOwnList = (kind: string): kind is OwnList => (OWN_LISTS as readonly string[]).includes(kind)
async function ownListOf(orgId: string, kind: OwnList, ids?: readonly string[], legalEntityId?: string): Promise<AboutChoice[]> {
  const where = { organizationId: orgId, ...(ids ? { id: { in: [...ids] } } : {}) }
  if (kind === "cashFlowItems") return ((await prisma.erpCashFlowItem.findMany({ where, ...byName })) as Named[]).map(({ id, name }) => ({ id, text: name }))
  // The things the company works with (card 047h).
  if (kind === "fixedAssets") return ((await prisma.erpAsset.findMany({ where: { ...where, ...(legalEntityId && !ids ? { legalEntityId } : {}) }, ...byName })) as Named[]).map(({ id, name }) => ({ id, text: name }))
  // Who may be given money of the company (card 047i).
  if (kind === "employees") return ((await prisma.erpPerson.findMany({ where, ...byName })) as Named[]).map(({ id, name }) => ({ id, text: name }))
  return bankAccountNames(orgId, { ids, legalEntityId, most: MOST })
}
const SHOWN = 30
const MOST = 20_000

interface Named { id: string; name: string }
interface Asked { search?: string; legalEntityId?: string; /** Chosen beside it: the contracts and the invoices are of this counterparty. */ counterpartyId?: string }
const byName = { select: { id: true, name: true }, orderBy: { name: "asc" }, take: MOST } as const

async function listOf(orgId: string, kind: ListedAbout, ids?: readonly string[], asked: Asked = {}): Promise<AboutChoice[]> {
  const where = { organizationId: orgId, ...(ids ? { id: { in: [...ids] } } : {}) }
  const names = (rows: Named[]) => rows.map(({ id, name }) => ({ id, text: name }))
  switch (kind) {
    case "vatRates": return VAT_RATES.filter((rate) => !ids || ids.includes(rate)).map((rate) => ({ id: rate, text: rate }))
    case "items": return names(await prisma.product.findMany({ where: { ...where, ...(ids ? {} : { isActive: true }) }, ...byName }))
    case "itemGroups": return names(await prisma.erpNomenclatureGroup.findMany({ where, ...byName }))
    case "counterparties": return names(await prisma.company.findMany({ where, ...byName }))
    case "costItems": return names(await prisma.erpCostItem.findMany({ where, ...byName }))
    case "otherIncomeExpenses": return names(await prisma.erpOtherIncomeExpense.findMany({ where, ...byName }))
    case "warehouses": return names(await prisma.erpWarehouse.findMany({ where, ...byName }))
    case "contracts": return names(await readContracts(orgId, ids ? { ids } : { legalEntityId: asked.legalEntityId, counterpartyId: asked.counterpartyId }))
    default: {
      const rows: { id: string; kind: string; number: string; date: Date }[] = await prisma.erpDocument.findMany({
        where: {
          // The VAT of an advance waits under the payment itself: it is named there, and not offered as an invoice (rule C-06). So is the VAT of
          // goods a buyer brought back: under his invoice or under the return (rule V-01b).
          ...where, kind: { in: [...new Set([...(DOCUMENTS[kind] ?? []), ...(ids ? [...MONEY_KINDS, ...RETURN_KINDS, "sale" as const, "settlement" as const] : [])])] },
          ...(ids ? {} : { state: "posted", ...(asked.legalEntityId ? { legalEntityId: asked.legalEntityId } : {}), ...(asked.counterpartyId && kind !== "batches" ? { counterpartyId: asked.counterpartyId } : {}) }),
        },
        select: { id: true, kind: true, number: true, date: true }, orderBy: [{ date: "desc" }, { number: "desc" }], take: MOST,
      })
      return rows.map((row) => ({ id: row.id, text: row.number, document: { id: row.id, kind: row.kind as BookKind, number: row.number, date: row.date.toISOString().slice(0, 19) } }))
    }
  }
}

/** The values offered under an account: of the list, or what was written there before; an organization's own bank account first. */
export async function aboutChoices(orgId: string, kind: string, asked: Asked): Promise<{ choices: AboutChoice[]; more: boolean; listed: boolean }> {
  const words = foldForSearch((asked.search ?? "").trim())
  const fits = (one: AboutChoice) => !words || foldForSearch(one.text).includes(words)
  const listed = isListed(kind)
  const own = isOwnList(kind) ? await ownListOf(orgId, kind, undefined, asked.legalEntityId) : []
  const before = listed ? await listOf(orgId, kind, undefined, asked) : await wordsBefore(orgId, kind, asked.legalEntityId)
  const found = [...own, ...before.filter((one) => !own.some((each) => each.text === one.text))].filter(fits)
  return { choices: found.slice(0, SHOWN), more: found.length > SHOWN, listed }
}

async function wordsBefore(orgId: string, kind: string, legalEntityId?: string): Promise<AboutChoice[]> {
  const [rows, own] = await Promise.all([
    prisma.$queryRaw`
      SELECT a.value ->> 'text' AS "text" FROM "erp_operation_lines" l, jsonb_array_elements(l."debitAbout" || l."creditAbout") a
       WHERE l."organizationId" = ${orgId} AND a.value ->> 'kind' = ${kind} AND a.value ->> 'text' <> ''
       GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 500` as Promise<{ text: string }[]>,
    kind === "bankAccounts" && legalEntityId
      ? prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: legalEntityId }, select: { bankName: true, bankAccount: true } }) as Promise<{ bankName: string; bankAccount: string } | null>
      : null,
  ])
  const card = own?.bankAccount ? [own.bankAccount, own.bankName].filter(Boolean).join(", ") : ""
  return [...new Set([...(card ? [card] : []), ...rows.map((row) => row.text)])].map((text) => ({ text }))
}

/** What stands under accounts, each with the name it has now; one that is gone keeps the name it had. */
export async function nameAbouts(orgId: string, values: readonly AboutValue[]): Promise<(value: AboutValue) => AboutChoice> {
  const ids = new Map<ListedAbout, Set<string>>()
  const own = new Map<OwnList, Set<string>>()
  for (const { kind, id } of values) if (id && isOwnList(kind)) own.set(kind, (own.get(kind) ?? new Set<string>()).add(id))
  for (const { kind, id } of values) if (id && isListed(kind)) ids.set(kind, (ids.get(kind) ?? new Set<string>()).add(id))
  const known = new Map<string, AboutChoice>()
  await Promise.all([
    ...[...ids].map(async ([kind, some]) => { for (const one of await listOf(orgId, kind, [...some])) known.set(`${kind}|${one.id}`, one) }),
    ...[...own].map(async ([kind, some]) => { for (const one of await ownListOf(orgId, kind, [...some])) known.set(`${kind}|${one.id}`, one) }),
  ])
  return ({ kind, id, text }) => (id && known.get(`${kind}|${id}`)) || { ...(id ? { id } : {}), text: kind === "budgetPaymentKinds" && id ? BUDGET_KIND_NAMES[id] ?? text : text }
}

/** The values a person wrote, checked: one of a list is really there, and its name is the list's. */
export async function checkAbouts<L extends { debitAbout: AboutValue[]; creditAbout: AboutValue[] }>(orgId: string, lines: readonly L[]): Promise<L[]> {
  const all = lines.flatMap((line) => [...line.debitAbout, ...line.creditAbout])
  const nameOf = await nameAbouts(orgId, all.map((one) => ({ ...one, text: "" })))
  const said = (values: AboutValue[], line: number, field: "debit" | "credit") => values.map((value): AboutValue => {
    // Of a list a value is chosen, not typed.
    if (isListed(value.kind) && !value.id) throw new ErpRefusal("LINE_PROBLEM", 400, { line, field, problem: "unknown", about: value.kind })
    if (!value.id || !isListed(value.kind) && !isOwnList(value.kind)) return { kind: value.kind, text: value.text }
    const { text } = nameOf({ ...value, text: "" })
    if (!text) throw new ErpRefusal("LINE_PROBLEM", 400, { line, field, problem: "unknown", about: value.kind })
    return { kind: value.kind, id: value.id, text }
  })
  return lines.map((line, index) => ({ ...line, debitAbout: said(line.debitAbout, index + 1, "debit"), creditAbout: said(line.creditAbout, index + 1, "credit") }))
}
