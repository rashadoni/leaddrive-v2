/**
 * «Номенклатура» of the books (ERP card 012): the CRM's own catalog of products with the book's fields, its
 * directories and the blank it is loaded from. Read by the screen and the server alike.
 */
import { z } from "zod"
import { BANK_ACCOUNT_KINDS, bankAccountProblem, tidyBankAccount, type BankAccountKind } from "@/lib/erp/bank-accounts"
import { WAREHOUSE_KINDS_NOW, WAREHOUSE_LIMITS, type WarehouseKind } from "@/lib/erp/warehouses"

/** «Виды номенклатуры». The first version works with goods and services; materials are shown and not used. */
/** «Məhsul» — what the workshop makes (card 047a): it stands on 204.01, and a report of production gives the kind to an item by itself. */
export const ITEM_KINDS = ["goods", "materials", "services", "product", "equipment"] as const
export type ItemKind = (typeof ITEM_KINDS)[number]
export const USED_KINDS: readonly ItemKind[] = ["goods", "services", "product", "equipment"]

/** «% НДС»: 18 %, 0 % and «Без НДС»; Russia's 20 % does not come along. */
export const VAT_RATES = ["18", "0", "none"] as const
export type VatRate = (typeof VAT_RATES)[number]

/** What a new item is given, as the program gives it: goods, a piece, 18 %. */
export const NEW_ITEM = { erpKind: "goods" as ItemKind, unit: "ədəd", vatRate: "18" as VatRate }

/** «Классификатор единиц измерения» as it comes with the program: the short name, the international code, the full name. */
export const SUPPLIED_UNITS: readonly { code: string; name: string; fullName: string }[] = [
  { code: "796", name: "ədəd", fullName: "Ədəd" },
  { code: "166", name: "kq", fullName: "Kiloqram" },
  { code: "163", name: "q", fullName: "Qram" },
  { code: "168", name: "t", fullName: "Ton" },
  { code: "112", name: "l", fullName: "Litr" },
  { code: "111", name: "ml", fullName: "Millilitr" },
  { code: "006", name: "m", fullName: "Metr" },
  { code: "004", name: "sm", fullName: "Santimetr" },
  { code: "003", name: "mm", fullName: "Millimetr" },
  { code: "008", name: "km", fullName: "Kilometr" },
  { code: "055", name: "m²", fullName: "Kvadrat metr" },
  { code: "113", name: "m³", fullName: "Kub metr" },
  { code: "778", name: "qab.", fullName: "Qablaşdırma" },
  { code: "812", name: "qutu", fullName: "Qutu" },
  { code: "839", name: "dəst", fullName: "Dəst" },
  { code: "356", name: "saat", fullName: "Saat" },
  { code: "359", name: "gün", fullName: "Gün" },
  { code: "362", name: "ay", fullName: "Ay" },
]

/** Letters as a person compares them: the case and the Azerbaijani letters do not make another word. */
export const fold = (text: string) => text.trim().toLocaleLowerCase("az").replace(/\s+/g, " ")

/** How each kind and rate is written in a file: as 1C names them and in the three languages of the screen. */
const KIND_WORDS: Record<ItemKind, readonly string[]> = {
  goods: ["Mallar", "Mal", "Товары", "Товар", "Goods"],
  materials: ["Materiallar", "Material", "Материалы", "Материал", "Materials"],
  services: ["Xidmətlər", "Xidmət", "Услуги", "Услуга", "Services", "Service"],
  product: ["Məhsul", "Hazır məhsul", "Məhsullar", "Продукция", "Готовая продукция", "Finished goods", "Products"],
  equipment: ["Avadanlıq", "Avadanlıqlar", "Оборудование", "Equipment"],
}
const RATE_WORDS: Record<VatRate, readonly string[]> = {
  "18": ["18%", "18", "18 %", "0.18"],
  "0": ["0%", "0", "0 %"],
  none: ["ƏDV-siz", "ƏDV-siz.", "Без НДС", "Без НДС.", "Without VAT", "No VAT", "Exempt"],
}
const byWord = <T extends string>(words: Record<T, readonly string[]>, text: string): T | null => {
  const wanted = fold(text)
  return (Object.keys(words) as T[]).find((key) => words[key].some((word) => fold(word) === wanted)) ?? null
}
export const kindOfWord = (text: string) => byWord(KIND_WORDS, text)
export const rateOfWord = (text: string) => byWord(RATE_WORDS, text)

const LIMITS = { name: 150, fullName: 1000, sku: 64, vatCode: 30, comment: 1000, folder: 100, group: 100 }

export interface ItemFields {
  erpKind: ItemKind
  /** «Наименование»: the CRM's `name`. */
  name: string
  fullName: string
  /** «Артикул»: the CRM's `sku`. */
  sku: string
  folderId: string
  /** The short name of a unit of the classifier: the CRM's `unit`. */
  unit: string
  vatCode: string
  nomenclatureGroupId: string
  comment: string
}

export type ItemProblem = "required" | "tooLong" | "kindNotUsed" | "unknownUnit"
export type ItemProblems = Partial<Record<keyof ItemFields | "vatRate" | "price" | "purchasePrice", ItemProblem>>

/** One check for the screen and the server. «Код НДС» is not required, neither on writing nor on posting. */
export function itemProblems(fields: ItemFields, units: readonly string[]): ItemProblems {
  const problems: ItemProblems = {}
  if (!fields.name.trim()) problems.name = "required"
  else if (fields.name.trim().length > LIMITS.name) problems.name = "tooLong"
  if (!USED_KINDS.includes(fields.erpKind)) problems.erpKind = "kindNotUsed"
  if (!fields.unit.trim()) problems.unit = "required"
  else if (!units.some((unit) => fold(unit) === fold(fields.unit))) problems.unit = "unknownUnit"
  for (const field of ["fullName", "sku", "vatCode", "comment"] as const) {
    if (fields[field].trim().length > LIMITS[field]) problems[field] = "tooLong"
  }
  return problems
}

const text = (max: number) => z.string().max(max)
const fields = {
  erpKind: z.enum(ITEM_KINDS),
  name: text(400),
  fullName: text(LIMITS.fullName + 100),
  sku: text(LIMITS.sku + 20),
  folderId: text(64),
  unit: text(40),
  vatCode: text(LIMITS.vatCode + 20),
  nomenclatureGroupId: text(64),
  comment: text(LIMITS.comment + 100),
}
const money = z.number().finite().nonnegative().max(999_999_999)
/** A new item: its rate applies from the beginning; prices are the CRM's sale price and the purchase price. */
export const itemCreateSchema = z.object({ ...fields, vatRate: z.enum(VAT_RATES), price: money, purchasePrice: money.nullable() }).strict()
/** A change of the card. The rate is changed through its history; the purchase price only by who sees it. */
export const itemPatchSchema = z.object({ ...fields, price: money.optional(), purchasePrice: money.nullable().optional(), updatedAt: z.string().datetime() }).strict()
export const vatRateSchema = z.object({
  rate: z.enum(VAT_RATES),
  /** YYYY-MM-DD; null — from the beginning. */
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((day) => !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day).nullable(),
}).strict()
export const nameSchema = z.object({ name: z.string().trim().min(1).max(LIMITS.group), parentId: z.string().max(64).nullable().optional() }).strict()
export const unitSchema = z.object({ code: z.string().trim().regex(/^(\d{3})?$/), name: z.string().trim().min(1).max(20), fullName: z.string().trim().max(100) }).strict()

/** The rate an item has on a day: the latest record not later than it; the one without a day is the earliest. */
export function rateOn(history: readonly { validFrom: string | null; rate: VatRate }[], day: string): VatRate | null {
  const found = history
    .filter((record) => record.validFrom === null || record.validFrom <= day)
    .sort((a, b) => (a.validFrom ?? "") < (b.validFrom ?? "") ? 1 : -1)[0]
  return found?.rate ?? null
}

// «Загрузка данных из файла»

/** The directories the wizard loads in the first version; warehouses come with card 013, bank accounts with 031. */
export const LOADABLE = ["nomenclature", "nomenclatureGroups", "units", "warehouses", "bankAccounts"] as const
export type Loadable = (typeof LOADABLE)[number]
export const LOADABLE_NOW: readonly Loadable[] = LOADABLE

export interface BlankColumn {
  /** The header as 1C writes it. */
  key: string
  /** Headers in the other languages of the screen that mean the same. */
  also: readonly string[]
  field?: string
  required: boolean
  /** The first version reads it; the other columns of 1C's blank are shown without a tick. */
  read: boolean
  max?: number
}
export const column = (key: string, also: readonly string[], field: string | undefined, required = false, max?: number): BlankColumn =>
  ({ key, also, field, required, read: Boolean(field), max })

/** The 20 columns of 1C's blank for «Nomenklatura», in its order. */
export const BLANKS: Record<Loadable, readonly BlankColumn[]> = {
  nomenclature: [
    column("Adı", ["Наименование", "Name"], "name", true, LIMITS.name),
    column("Qrupa daxildir", ["Входит в группу", "Folder"], "folder", false, LIMITS.folder),
    column("Artikul", ["Артикул", "Article"], "sku", false, LIMITS.sku),
    column("Nomenklaturanın növü", ["Вид номенклатуры", "Item kind"], "erpKind", true),
    column("Vahid", ["Единица", "Unit"], "unit", true),
    column("Tam ad", ["Полное наименование", "Full name"], "fullName", false, LIMITS.fullName),
    column("Şərh", ["Комментарий", "Comment"], "comment", false, LIMITS.comment),
    column("Xidmət", ["Услуга"], undefined),
    column("Nomenklatura qrupu", ["Номенклатурная группа", "Item group"], "group", false, LIMITS.group),
    column("İstehsal olunduğu yer", ["Страна происхождения"], undefined),
    column("YGB nömrəsi", ["Номер ГТД"], undefined),
    column("Xərclər maddəsi", ["Статья затрат"], undefined),
    column("Spesifikasiya", ["Спецификация"], undefined),
    column("İstehsalçı", ["Производитель"], undefined),
    column("İdxalatçı", ["Импортёр"], undefined),
    column("ƏDV-nin %", ["% НДС", "VAT %"], "vatRate"),
    column("Xidmətin dövriliyi", ["Периодичность услуги"], undefined),
    column("ƏDV üzrə bəyannamənin 7-ci bölməsi üçün əməliyyat kodu", ["Код операции для раздела 7 декларации по НДС"], undefined),
    column("ƏDV kodu", ["Код НДС", "VAT code"], "vatCode", false, LIMITS.vatCode),
    column("ƏDV dərəcəsi növü", ["Вид ставки НДС"], undefined),
  ],
  nomenclatureGroups: [column("Adı", ["Наименование", "Name"], "name", true, LIMITS.group)],
  units: [
    column("Kod", ["Код", "Code"], "code"),
    column("Adı", ["Наименование", "Name"], "name", true, 20),
    column("Tam ad", ["Полное наименование", "Full name"], "fullName", false, 100),
  ],
  // «Anbar (saxlanma yerləri)» (ERP card 013): the fields of the warehouse's card in its order. The columns of the
  // program's own blank for it were not seen; «Məsul şəxs» is not one — it has its history and is set on the card.
  warehouses: [
    column("Qrup", ["Группа", "Group"], undefined),
    column("Adı", ["Наименование", "Name"], "name", true, WAREHOUSE_LIMITS.name),
    column("Anbarın növü", ["Тип склада", "Warehouse kind"], "kind"),
    column("Qiymətlərin növü", ["Тип цен", "Price kind"], undefined),
    column("Şərh", ["Комментарий", "Comment"], "comment", false, WAREHOUSE_LIMITS.comment),
  ],
  // «Bank hesabları» (ERP card 031): the fields of the account's card in its order; the program's own blank for it was not seen.
  bankAccounts: [
    column("Təşkilat", ["Организация", "Organization"], "organization"),
    column("Bank", ["Банк"], "bankName", true, 200),
    column("Hesabın nömrəsi", ["Номер счёта", "Номер счета", "Account number"], "accountNumber", true, 40),
    column("Bankın kodu", ["Код банка", "Bank code"], "bankCode", false, 20),
    column("SWIFT", ["BIC", "S.W.I.F.T."], "swiftCode", false, 11),
    column("Hesabın valyutası", ["Валюта счёта", "Валюта счета", "Currency"], "currency"),
    column("Hesab növü", ["Вид счёта", "Вид счета", "Account kind"], "kind"),
    column("Açılış tarixi", ["Дата открытия", "Opened on"], "openedOn"),
  ],
}

const BANK_KIND_WORDS: Record<BankAccountKind, readonly string[]> = {
  settlement: ["Hesablaşma", "Расчётный", "Расчетный", "Settlement"], deposit: ["Depozit", "Депозитный", "Deposit"], loan: ["Borc", "Ссудный", "Loan"], other: ["Digər", "Иной", "Other"],
  vat_deposit: ["Depozit (ƏDV)", "Депозитный (НДС)", "Deposit (VAT)"],
}
/** «Вид счёта» a table names, in any of the screen's languages; empty — «Расчётный». */
export const bankKindOfWord = (word: string): BankAccountKind | null =>
  !word.trim() ? "settlement" : BANK_ACCOUNT_KINDS.find((kind) => BANK_KIND_WORDS[kind].some((one) => fold(one) === fold(word))) ?? null
/** «25.12.2026» or «2026-12-25» as a day; null — neither. */
export function dayOfWord(word: string): string | null {
  const text = word.trim()
  const match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text)
  const iso = match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}` : text
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const at = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : null
}

const WAREHOUSE_KIND_WORDS: Record<WarehouseKind, readonly string[]> = {
  wholesale: ["Topdan anbar", "Оптовый склад", "Wholesale warehouse"],
  retail: ["Pərakəndə mağaza", "Розничный магазин", "Retail store"],
  unautomated: ["Avtolaşdırılmamış satış nöqtəsi", "Неавтоматизированная торговая точка", "Non-automated outlet"],
}
/** The kind of a warehouse a table names, in any of the screen's languages; empty — the wholesale one. */
export const warehouseKindOfWord = (word: string): WarehouseKind | null =>
  !word.trim() ? "wholesale" : (Object.keys(WAREHOUSE_KIND_WORDS) as WarehouseKind[]).find((kind) => WAREHOUSE_KIND_WORDS[kind].some((one) => fold(one) === fold(word))) ?? null

export type RowProblem = { column: string; problem: "required" | "tooLong" | "unknownKind" | "kindNotUsed" | "unknownUnit" | "unknownRate" | "badCode" | "exists" | "duplicate" | "ambiguous" | "unknownItem" | "service" | "unknownWarehouse" | "badNumber" | "unknownAccountKind" | "unknownOrganization" | "whichOrganization" | "badAccount" | "badDate" | "onlyManats" | "badBankCode" | "badSwift" | "unknownParty" | "unknownDebtKind" | "yesOrNo" | "unknownCurrency" | "buyerInManats" }
export interface ReadRow { row: number; values: Record<string, string>; problems: RowProblem[] }

/** Finds the column a header stands for: its 1C name or the same name in Russian or English. */
export function columnOf(blank: readonly BlankColumn[], header: string): BlankColumn | undefined {
  const wanted = fold(header)
  return blank.find((one) => [one.key, ...one.also].some((name) => fold(name) === wanted))
}

/**
 * Checks one row of a loaded table, as the wizard shows it before anything is written. `units` — the short names of
 * the classifier; a unit the same file adds counts too.
 */
export function readRow(catalog: keyof typeof BLANKS, row: number, raw: Record<string, string>, units: readonly string[]): ReadRow {
  const values: Record<string, string> = {}
  const problems: RowProblem[] = []
  for (const one of BLANKS[catalog]) {
    if (!one.field) continue
    const value = (raw[one.field] ?? "").trim()
    values[one.field] = value
    if (one.required && !value) problems.push({ column: one.key, problem: "required" })
    else if (one.max && value.length > one.max) problems.push({ column: one.key, problem: "tooLong" })
  }
  if (catalog === "nomenclature") {
    const kind = values.erpKind ? kindOfWord(values.erpKind) : null
    if (values.erpKind && !kind) problems.push({ column: "Nomenklaturanın növü", problem: "unknownKind" })
    else if (kind && !USED_KINDS.includes(kind)) problems.push({ column: "Nomenklaturanın növü", problem: "kindNotUsed" })
    if (kind) values.erpKind = kind
    if (values.unit && !units.some((unit) => fold(unit) === fold(values.unit))) problems.push({ column: "Vahid", problem: "unknownUnit" })
    const rate = values.vatRate ? rateOfWord(values.vatRate) : NEW_ITEM.vatRate
    if (!rate) problems.push({ column: "ƏDV-nin %", problem: "unknownRate" })
    else values.vatRate = rate
  }
  if (catalog === "warehouses") {
    const kind = warehouseKindOfWord(values.kind ?? "")
    if (!kind) problems.push({ column: "Anbarın növü", problem: "unknownKind" })
    else if (!WAREHOUSE_KINDS_NOW.includes(kind)) problems.push({ column: "Anbarın növü", problem: "kindNotUsed" })
    else values.kind = kind
  }
  if (catalog === "bankAccounts") {
    Object.assign(values, tidyBankAccount({ bankName: values.bankName ?? "", bankCode: values.bankCode ?? "", swiftCode: values.swiftCode ?? "", accountNumber: values.accountNumber ?? "" }))
    const kind = bankKindOfWord(values.kind ?? "")
    if (kind) values.kind = kind
    else problems.push({ column: "Hesab növü", problem: "unknownAccountKind" })
    if (values.currency && !/^(azn|₼|manat|манат)$/i.test(values.currency)) problems.push({ column: "Hesabın valyutası", problem: "onlyManats" })
    const opened = values.openedOn ? dayOfWord(values.openedOn) : ""
    if (opened === null) problems.push({ column: "Açılış tarixi", problem: "badDate" })
    else values.openedOn = opened
    const wrong = problems.length ? null : bankAccountProblem({ bankName: values.bankName, bankCode: values.bankCode, swiftCode: values.swiftCode, accountNumber: values.accountNumber, openedOn: null, closedOn: null })
    if (wrong) problems.push(wrong.field === "bankCode" ? { column: "Bankın kodu", problem: "badBankCode" } : wrong.field === "swiftCode" ? { column: "SWIFT", problem: "badSwift" } : { column: "Hesabın nömrəsi", problem: "badAccount" })
  }
  if (catalog === "units" && values.code && !/^\d{3}$/.test(values.code)) problems.push({ column: "Kod", problem: "badCode" })
  return { row, values, problems }
}

/** At most this many rows a file: a catalog bigger than that is loaded in parts. */
export const MAX_ROWS = 5000
