/**
 * «Склады», «Контрагенты», «Прочие доходы и расходы», «Статьи затрат» and «Проведение документов» of «Склад»
 * (ERP card 013, scripts/erp/README.md): what the screen and the server check the same way. The rules are named by
 * number only; their text is not kept in the repository.
 */
import { z } from "zod"

// «Склады» (rules B-208, B-209, B-210)

/** The three kinds of a warehouse of the program; the first version keeps the wholesale one only (rule B-209). */
export const WAREHOUSE_KINDS = ["wholesale", "retail", "unautomated"] as const
export type WarehouseKind = (typeof WAREHOUSE_KINDS)[number]
export const WAREHOUSE_KINDS_NOW: readonly WarehouseKind[] = ["wholesale"]

export const WAREHOUSE_LIMITS = { name: 100, comment: 1000, responsible: 150 } as const

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const warehouseSchema = z.object({
  name: z.string().trim().min(1).max(WAREHOUSE_LIMITS.name),
  comment: z.string().max(WAREHOUSE_LIMITS.comment).default(""),
  /** «Məsul şəxs» from today (from the beginning, on a new warehouse); empty — nobody. */
  responsible: z.string().trim().max(WAREHOUSE_LIMITS.responsible).default(""),
}).strict()
export const warehousePatchSchema = z.object({
  name: z.string().trim().min(1).max(WAREHOUSE_LIMITS.name).optional(),
  comment: z.string().max(WAREHOUSE_LIMITS.comment).optional(),
  responsible: z.string().trim().max(WAREHOUSE_LIMITS.responsible).optional(),
  updatedAt: z.string().min(1),
}).strict()
export const responsibleSchema = z.object({
  /** null — from the beginning. */
  validFrom: isoDay.nullable(),
  fullName: z.string().trim().min(1).max(WAREHOUSE_LIMITS.responsible),
}).strict()

export interface ResponsibleRecord { id: string; validFrom: string | null; fullName: string }

/** The person in charge of a warehouse on a day: the latest record not later than it; the one without a day is the earliest. */
export function responsibleOn(history: readonly { validFrom: string | null; fullName: string }[], day: string): string | null {
  const found = history
    .filter((record) => record.validFrom === null || record.validFrom <= day)
    .sort((a, b) => ((a.validFrom ?? "") < (b.validFrom ?? "") ? 1 : -1))[0]
  return found?.fullName ?? null
}

/** «Kod» of a warehouse: 00-000001, 00-000002 … in the order they are made. */
export function nextWarehouseCode(codes: readonly string[]): string {
  const last = codes.reduce((max, code) => {
    const match = /^00-(\d{6})$/.exec(code)
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `00-${String(last + 1).padStart(6, "0")}`
}

/** The warehouse a new company starts with (rule B-208a, before it is seen how the program does it): in its language. */
export const MAIN_WAREHOUSE_NAME: Record<"az" | "ru" | "en", string> = { az: "Əsas anbar", ru: "Основной склад", en: "Main warehouse" }

// «Контрагенты» (rule A-57)

/** «Kontragentin növü». */
export const COUNTERPARTY_KINDS = ["legal", "individual"] as const
export type CounterpartyKind = (typeof COUNTERPARTY_KINDS)[number]
/** «Qeydiyyatda olduğu ölkə» of a new counterparty, as the program puts it. */
export const HOME_COUNTRY = "Azərbaycan"

export const COUNTERPARTY_LIMITS = { name: 200, fullName: 500, country: 100, bankName: 200, bankAccount: 60, address: 500, phone: 50, comment: 2000 } as const
const text = (max: number) => z.string().max(max)

const counterpartyFields = {
  erpKind: z.enum(COUNTERPARTY_KINDS),
  name: z.string().trim().min(1).max(COUNTERPARTY_LIMITS.name),
  fullName: text(COUNTERPARTY_LIMITS.fullName),
  folderId: z.string().min(1).nullable(),
  country: text(COUNTERPARTY_LIMITS.country),
  voen: text(40),
  bankName: text(COUNTERPARTY_LIMITS.bankName),
  bankAccount: text(COUNTERPARTY_LIMITS.bankAccount),
  address: text(COUNTERPARTY_LIMITS.address),
  phone: text(COUNTERPARTY_LIMITS.phone),
  contactPersonId: z.string().min(1).nullable(),
  comment: text(COUNTERPARTY_LIMITS.comment),
}
export const counterpartySchema = z.object({
  ...counterpartyFields,
  erpKind: counterpartyFields.erpKind.default("legal"),
  fullName: counterpartyFields.fullName.default(""),
  folderId: counterpartyFields.folderId.default(null),
  country: counterpartyFields.country.default(HOME_COUNTRY),
  voen: counterpartyFields.voen.default(""),
  bankName: counterpartyFields.bankName.default(""),
  bankAccount: counterpartyFields.bankAccount.default(""),
  address: counterpartyFields.address.default(""),
  phone: counterpartyFields.phone.default(""),
  contactPersonId: counterpartyFields.contactPersonId.default(null),
  comment: counterpartyFields.comment.default(""),
}).strict()
export const counterpartyPatchSchema = z.object({
  ...Object.fromEntries(Object.entries(counterpartyFields).map(([key, schema]) => [key, schema.optional()])) as { [K in keyof typeof counterpartyFields]: z.ZodOptional<(typeof counterpartyFields)[K]> },
  updatedAt: z.string().min(1),
}).strict()
export const contactPersonSchema = z.object({ fullName: z.string().trim().min(1).max(200), phone: z.string().trim().max(50).default("") }).strict()

export type CounterpartyFields = z.infer<typeof counterpartySchema>
export type CounterpartyField = keyof CounterpartyFields

/** The company's column each field of the card is kept in: a counterparty is the CRM's company. */
export const COUNTERPARTY_COLUMNS: Record<CounterpartyField, string> = {
  erpKind: "erpKind", name: "name", fullName: "fullName", folderId: "folderId", country: "country", voen: "voen",
  bankName: "bankName", bankAccount: "bankAccount", address: "address", phone: "phone", contactPersonId: "erpContactPersonId",
  comment: "description",
}

/** «Наименование для документов» follows the name until it is written apart, as the program fills it. */
export const documentName = (fields: { name: string; fullName: string }) => (fields.fullName.trim() ? fields.fullName.trim() : fields.name.trim())

/** A counterparty without VÖEN cannot be put on an e-qaimə: the card says it before the first invoice. */
export const voenMissingForInvoice = (fields: { voen: string | null | undefined }) => !(fields.voen ?? "").trim()

// «Прочие доходы и расходы» and «Статьи затрат» (rule B-212)

export const STATEMENT_ITEM_KINDS = ["otherIncomeExpenses", "costItems"] as const
export type StatementItemKind = (typeof STATEMENT_ITEM_KINDS)[number]
export const statementItemSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict()

// «Проведение документов» (rules A-29, A-30)

export interface PostingSettings {
  /** «Разрешить списание запасов при отсутствии остатков»: off, and it is not switched on before rule B-314 is seen. */
  allowNegativeStock: boolean
  /** Whether a person may switch it on now. */
  allowNegativeStockOpen: boolean
}
export const POSTING_DEFAULTS: PostingSettings = { allowNegativeStock: false, allowNegativeStockOpen: false }
