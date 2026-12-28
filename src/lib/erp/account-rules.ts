/**
 * Which account takes what (ERP card 023, rules A-36–A-47): the program puts the accounts into the documents by itself —
 * from three tables of rules, and by its own defaults where no row fits. Read by the screen, the documents and the server
 * alike. What stands here is the program's own (reports/exec, card 023); the choice of an account for a cell is narrowed
 * to the ones that suit it.
 */
import { z } from "zod"
import { areaOf, type ChartAccount } from "@/lib/erp/chart"
import type { ItemKind } from "@/lib/erp/nomenclature"

/** What an account is for: the columns of the three tables. */
export const RULE_TABLES = {
  items: ["stock", "inputVat", "income", "expense", "saleVat"],
  settlements: ["supplier", "advanceOut", "customer", "advanceIn"],
  money: ["money"],
} as const
export type RuleTable = keyof typeof RULE_TABLES
export type RuleRole = (typeof RULE_TABLES)[RuleTable][number]
export const RULE_ROLES: readonly RuleRole[] = Object.values(RULE_TABLES).flat()

/** «Вид номенклатуры» of a row (rules A-44, A-45): the three an item's card offers, and the ones the program keeps ready. */
export const RULE_KINDS = [
  "goods", "materials", "services", "product", "inventory", "semifinished", "equipment", "mounting", "workwear", "tools",
  "customerProduct", "commission", "safekeeping", "tare",
] as const
export type RuleKind = (typeof RULE_KINDS)[number]

type Accounts = Partial<Record<RuleRole, string>>
/** The eleven rows that come with the program (rule A-44). */
export const SUPPLIED_RULES: Partial<Record<RuleKind, Accounts>> = {
  equipment: { stock: "113.02.3.1", income: "611.10", expense: "731.10", inputVat: "241.01", saleVat: "731.10" },
  mounting: { stock: "113.01", income: "611.10", expense: "731.10", inputVat: "241.01", saleVat: "731.10" },
  workwear: { stock: "207.03", income: "611.10", expense: "731.10", inputVat: "241.03", saleVat: "731.10" },
  tools: { stock: "207.03", income: "611.10", expense: "731.10", inputVat: "241.03", saleVat: "731.10" },
  inventory: { stock: "201.02.7", income: "611.10", expense: "731.10", inputVat: "241.03", saleVat: "731.10" },
  semifinished: { stock: "209", income: "611.10", expense: "731.10", saleVat: "731.10" },
  product: { stock: "204.01", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" },
  customerProduct: { stock: "202.03.2", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" },
  commission: { stock: "004.01", inputVat: "241.03", saleVat: "701.05.1" },
  safekeeping: { stock: "002" },
  tare: { stock: "205.03" },
}
/**
 * What the program puts by itself when no row fits (rules A-43, A-44): goods, materials and services have no row of
 * theirs. The accounts of a sale of materials are not known yet and are not made up.
 */
export const PROGRAM_ITEM_ACCOUNTS: Record<ItemKind, Accounts> = {
  goods: { stock: "205.01", inputVat: "241.03", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" },
  materials: { stock: "201.01", inputVat: "241.03" },
  services: { inputVat: "241.04", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" },
  product: { stock: "204.01", inputVat: "241.03", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" },
  /** What is bought to work with (card 047h): the row that comes with the program says the same. */
  equipment: { stock: "113.02.3.1", inputVat: "241.01", income: "611.10", expense: "731.10", saleVat: "731.10" },
}
/**
 * «Счета учёта денежных средств» (rules A-39, A-60, A-60a): one account of the chart for every bank account, whatever its
 * kind — the deposit account of VAT as well — and one for the cash desk. The key of the desk is never an id of a row.
 */
export const CASH_DESK = "cash"
export const PROGRAM_MONEY_ACCOUNTS = { bank: "223.01", cash: "221.01" } as const
export const PROGRAM_SETTLEMENT_ACCOUNTS: Accounts = { supplier: "531.01", advanceOut: "243.01", customer: "211.01", advanceIn: "543.01" }
/** «Счёт затрат» of a new «Требование-накладная» and its cost item (rule A-46a). */
export const REQUISITION_COST = { account: "721.05", item: "Materialların silinməsi" } as const
/** «Счёт расходов» a new «Списание» starts with (rule B-453a until it is looked at). */
export const WRITEOFF_COST = "731.09"
/** «Gəlirlər hesabı (MU)» a new «Оприходование» starts with (rule B-444a); the accountant changes it in the document. */
export const SURPLUS_INCOME = "611.10"
/** The documents that name the other side of their entry themselves (rules B-443, B-453, B-463). */
export const NAMING_KINDS = ["requisition", "writeoff", "surplus"] as const
export type NamingKind = (typeof NAMING_KINDS)[number]
export const namesAccount = (kind: string): kind is NamingKind => (NAMING_KINDS as readonly string[]).includes(kind)

/** The day the rules that came with the program stand from: before any document. */
export const BEGINNING = "1900-01-01"

/** One edition of a rule. `accountCode: null` takes the rule away. */
export interface AccountRule {
  role: RuleRole; legalEntityId: string; groupKey: string; validFrom: string; revision: number
  accountCode: string | null; supplied: boolean
}
const keyOf = (rule: Pick<AccountRule, "role" | "legalEntityId" | "groupKey" | "validFrom">) => [rule.role, rule.legalEntityId, rule.groupKey, rule.validFrom].join("|")

/** Of every rule its last edition; a rule taken away is not there. */
export function rulesInForce<R extends AccountRule>(rules: readonly R[]): R[] {
  const last = new Map<string, R>()
  for (const rule of rules) {
    const before = last.get(keyOf(rule))
    if (!before || before.revision < rule.revision) last.set(keyOf(rule), rule)
  }
  return [...last.values()].filter((rule) => rule.accountCode !== null)
}

export interface AccountQuestion { role: RuleRole; legalEntityId: string; /** The kind of the item, the bank account or the cash desk; "" — settlements. */ groupKey: string; /** YYYY-MM-DD */ day: string }
export interface AccountAnswer<R extends AccountRule = AccountRule> { code: string | null; /** The rule it comes from; null — the program itself. */ rule: R | null }

/**
 * The account a document of this day takes (rule A-42): an empty condition means «for all», the most particular row that
 * fits wins — the kind first, then the organization — and of equals the one that starts last, not after the day.
 * `inForce` — what `rulesInForce` gave.
 */
export function accountFor<R extends AccountRule>(inForce: readonly R[], asked: AccountQuestion): AccountAnswer<R> {
  const fits = inForce.filter((rule) => rule.role === asked.role && rule.validFrom <= asked.day
    && (rule.legalEntityId === "" || rule.legalEntityId === asked.legalEntityId) && (rule.groupKey === "" || rule.groupKey === asked.groupKey))
  const rank = (rule: R) => (rule.groupKey ? 2 : 0) + (rule.legalEntityId ? 1 : 0)
  const best = fits.reduce<R | null>((kept, rule) => (!kept || rank(rule) > rank(kept) || (rank(rule) === rank(kept) && rule.validFrom > kept.validFrom) ? rule : kept), null)
  return best ? { code: best.accountCode, rule: best } : { code: programAccount(asked.role, asked.groupKey), rule: null }
}

/** The program's own account; null — it has none, and the document waits for a rule. An item without a kind is goods. */
export function programAccount(role: RuleRole, groupKey: string): string | null {
  if ((RULE_TABLES.settlements as readonly RuleRole[]).includes(role)) return PROGRAM_SETTLEMENT_ACCOUNTS[role] ?? null
  if (role === "money") return groupKey === CASH_DESK ? PROGRAM_MONEY_ACCOUNTS.cash : PROGRAM_MONEY_ACCOUNTS.bank
  return PROGRAM_ITEM_ACCOUNTS[(groupKey || "goods") as ItemKind]?.[role] ?? null
}

/** An account other accounts stand under is a group: nothing is written to it. */
export const groupCodes = (accounts: readonly Pick<ChartAccount, "parentCode">[]): ReadonlySet<string> => new Set(accounts.map((account) => account.parentCode).filter(Boolean))

/**
 * Whether an account may stand in a cell (rules A-36, A-37). The part of the books is the database's to hold as well
 * (`erp_account_rule_check`); the side — a debt is an active account, a payable a passive one — is narrowed here.
 */
export function suits(role: RuleRole, account: Pick<ChartAccount, "code" | "kind">, groups: ReadonlySet<string>): boolean {
  if (groups.has(account.code)) return false
  const area = areaOf(account.code)
  switch (role) {
    case "stock": return account.kind !== "P" && (area === "goods" || /^(113|002|004)(\.|$)/.test(account.code))
    case "income": return area === "income_expense" && account.kind !== "A"
    case "expense": return area === "income_expense" && account.kind !== "P"
    case "inputVat": return area === "vat" && /^241(\.|$)/.test(account.code)
    case "saleVat": return (area === "vat" && /^(701\.05|521\.02)(\.|$)/.test(account.code)) || /^731\.10(\.|$)/.test(account.code)
    case "supplier": case "advanceIn": return area === "settlements" && account.kind !== "A"
    case "customer": case "advanceOut": return area === "settlements" && account.kind !== "P"
    case "money": return area === "money"
  }
}
/** «Счёт затрат» a person chooses in the document itself: where a cost may go — not the stock, the money, a debt or VAT. */
export function takesCosts(account: Pick<ChartAccount, "code" | "kind" | "offBalance">, groups: ReadonlySet<string>): boolean {
  if (groups.has(account.code) || account.offBalance || account.kind === "P" || /^\d{1,2}$/.test(account.code)) return false
  const area = areaOf(account.code)
  return area === "income_expense" || area === "" || (area === "goods" && /^20[23](\.|$)/.test(account.code))
}

/** «Счёт доходов» of «Оприходование»: where the goods found may stand. */
export const takesIncome = (account: Pick<ChartAccount, "code" | "kind" | "offBalance">, groups: ReadonlySet<string>): boolean => /^6\d\d(\.|$)/.test(account.code) && !account.offBalance && suits("income", account, groups)

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((text) => { const at = new Date(`${text}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text })
/** A change of an account: which cell, from which day, to what. `accountCode: null` — the rule of this day is taken back. */
export const accountRuleSchema = z.object({
  role: z.enum(RULE_ROLES as [RuleRole, ...RuleRole[]]),
  legalEntityId: z.string().trim().max(64),
  groupKey: z.string().trim().max(64),
  validFrom: day.refine((text) => text >= BEGINNING && text < "2100-01-01"),
  accountCode: z.string().trim().min(1).max(40).nullable(),
  reason: z.string().trim().max(300).optional(),
}).strict()
export type AccountRuleInput = z.infer<typeof accountRuleSchema>
