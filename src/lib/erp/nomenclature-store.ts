/**
 * «Номенклатура» in the database (ERP card 012). An item is the CRM's product: the sale price of «Цены по
 * умолчанию» is `products.price`, the purchase price is `product_costs.purchasePrice` — one field each, so a price
 * changed in the CRM is the price here and the other way round. Folders, groups, units and the history of the VAT
 * rate are the books' own tables.
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { organizationToday } from "@/lib/finance/today"
import {
  fold, itemProblems, kindOfWord, NEW_ITEM, rateOn, readRow, SUPPLIED_UNITS,
  type ItemFields, type ItemKind, type ReadRow, type VatRate,
} from "@/lib/erp/nomenclature"
import type { FileCatalog } from "@/lib/erp/nomenclature-file"
import { createBankAccountsIn } from "@/lib/erp/bank-accounts-store"
import type { BankAccountKind } from "@/lib/erp/bank-accounts"
import { createWarehousesIn, ensureWarehouse } from "@/lib/erp/warehouses-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { lastPrices } from "@/lib/erp/cost-store"
import type { DocumentKind } from "@/lib/erp/documents"
import type { WarehouseKind } from "@/lib/erp/warehouses"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export interface Folder { id: string; name: string; parentId: string | null }
export interface NamedRow { id: string; name: string }
export interface Unit { id: string; code: string; name: string; fullName: string; supplied: boolean }
export interface ItemRow {
  id: string
  name: string
  sku: string
  unit: string
  /** The rate today; null — nobody has said it yet (a product the CRM made). */
  vatRate: VatRate | null
  erpKind: ItemKind | null
  folderId: string | null
  active: boolean
}
export interface VatRecord { id: string; validFrom: string | null; rate: VatRate }
export interface Item extends ItemFields {
  id: string
  /** As the CRM keeps it: `erpKind` empty means nobody has said; the form starts from the program's default. */
  kindSaid: boolean
  price: number
  currency: string
  /** Set by the CRM's offer: a price by quantity or on request is changed in the catalog, not here. */
  priceFromOffer: boolean
  /** null — not given; undefined — not shown to this person. */
  purchasePrice?: number | null
  vatHistory: VatRecord[]
  vatRate: VatRate | null
  updatedAt: string
}

const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)
const textOrNull = (value: string) => (value.trim() ? value.trim() : null)

async function today(orgId: string): Promise<string> {
  const org = await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } })
  return day(organizationToday(org?.settings, new Date()).today) as string
}

// The classifier of units

export async function ensureUnits(orgId: string): Promise<void> {
  const there = await prisma.erpUnit.count({ where: { organizationId: orgId, supplied: true } })
  if (there >= SUPPLIED_UNITS.length) return
  await prisma.erpUnit.createMany({
    data: SUPPLIED_UNITS.map((unit) => ({ organizationId: orgId, id: `unit-${unit.code}`, ...unit, supplied: true })),
    skipDuplicates: true,
  })
}

export async function readUnits(orgId: string): Promise<Unit[]> {
  await ensureUnits(orgId)
  const rows: Unit[] = await prisma.erpUnit.findMany({ where: { organizationId: orgId }, select: { id: true, code: true, name: true, fullName: true, supplied: true } })
  return rows.sort((a, b) => Number(b.supplied) - Number(a.supplied) || a.name.localeCompare(b.name, "az"))
}

export async function addUnit(orgId: string, userId: string, input: { code: string; name: string; fullName: string }): Promise<Unit> {
  await ensureUnits(orgId)
  try {
    const row: Unit = await prisma.erpUnit.create({
      data: { organizationId: orgId, code: input.code, name: input.name, fullName: input.fullName, createdById: userId },
      select: { id: true, code: true, name: true, fullName: true, supplied: true },
    })
    await logAudit(orgId, "create", "erp_unit", row.id, row.name, { newValue: input, userId })
    return row
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ErpRefusal("UNIT_TAKEN", 409)
    throw error
  }
}

export async function removeUnit(orgId: string, userId: string, id: string): Promise<void> {
  const row: Unit | null = await prisma.erpUnit.findFirst({ where: { organizationId: orgId, id } })
  if (!row) throw new ErpRefusal("UNIT_NOT_FOUND", 404)
  if (row.supplied) throw new ErpRefusal("SUPPLIED_UNIT", 409)
  const used = await prisma.product.count({ where: { organizationId: orgId, unit: { equals: row.name, mode: "insensitive" } } })
  if (used > 0) throw new ErpRefusal("UNIT_IN_USE", 409, { count: used })
  await prisma.erpUnit.deleteMany({ where: { organizationId: orgId, id, supplied: false } })
  await logAudit(orgId, "delete", "erp_unit", id, row.name, { oldValue: { code: row.code, name: row.name }, userId })
}

// «Номенклатурные группы»

export async function readGroups(orgId: string): Promise<NamedRow[]> {
  const rows: NamedRow[] = await prisma.erpNomenclatureGroup.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } })
  return rows.sort((a, b) => a.name.localeCompare(b.name, "az"))
}

const taken = (error: unknown, code: string) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ErpRefusal(code, 409)
  throw error
}

export async function saveGroup(orgId: string, userId: string, name: string, id?: string): Promise<NamedRow> {
  try {
    if (!id) {
      const row: NamedRow = await prisma.erpNomenclatureGroup.create({ data: { organizationId: orgId, name, createdById: userId }, select: { id: true, name: true } })
      await logAudit(orgId, "create", "erp_nomenclature_group", row.id, name, { userId })
      return row
    }
    const before: NamedRow | null = await prisma.erpNomenclatureGroup.findFirst({ where: { organizationId: orgId, id } })
    if (!before) throw new ErpRefusal("GROUP_NOT_FOUND", 404)
    await prisma.erpNomenclatureGroup.updateMany({ where: { organizationId: orgId, id }, data: { name } })
    await logAudit(orgId, "update", "erp_nomenclature_group", id, name, { oldValue: { name: before.name }, newValue: { name }, userId })
    return { id, name }
  } catch (error) {
    return taken(error, "NAME_TAKEN")
  }
}

export async function removeGroup(orgId: string, userId: string, id: string): Promise<void> {
  const row: NamedRow | null = await prisma.erpNomenclatureGroup.findFirst({ where: { organizationId: orgId, id } })
  if (!row) throw new ErpRefusal("GROUP_NOT_FOUND", 404)
  const used = await prisma.product.count({ where: { organizationId: orgId, nomenclatureGroupId: id } })
  if (used > 0) throw new ErpRefusal("GROUP_IN_USE", 409, { count: used })
  await prisma.erpNomenclatureGroup.deleteMany({ where: { organizationId: orgId, id } })
  await logAudit(orgId, "delete", "erp_nomenclature_group", id, row.name, { userId })
}

// Folders of the list («Входит в группу»)

export async function readFolders(orgId: string): Promise<Folder[]> {
  const rows: Folder[] = await prisma.erpItemFolder.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, parentId: true } })
  return rows.sort((a, b) => a.name.localeCompare(b.name, "az"))
}

export async function saveFolder(orgId: string, userId: string, input: { name: string; parentId?: string | null }, id?: string): Promise<Folder> {
  const parentId = input.parentId ?? null
  if (parentId) {
    const folders = await readFolders(orgId)
    if (!folders.some((folder) => folder.id === parentId)) throw new ErpRefusal("FOLDER_NOT_FOUND", 404)
    // A folder is not put inside itself or inside a folder of its own.
    for (let at: string | null = parentId; at; at = folders.find((folder) => folder.id === at)?.parentId ?? null) {
      if (at === id) throw new ErpRefusal("FOLDER_INSIDE_ITSELF", 409)
    }
  }
  try {
    if (!id) {
      const row: Folder = await prisma.erpItemFolder.create({ data: { organizationId: orgId, name: input.name, parentId, createdById: userId }, select: { id: true, name: true, parentId: true } })
      await logAudit(orgId, "create", "erp_item_folder", row.id, row.name, { userId })
      return row
    }
    const before: Folder | null = await prisma.erpItemFolder.findFirst({ where: { organizationId: orgId, id } })
    if (!before) throw new ErpRefusal("FOLDER_NOT_FOUND", 404)
    await prisma.erpItemFolder.updateMany({ where: { organizationId: orgId, id }, data: { name: input.name, parentId } })
    await logAudit(orgId, "update", "erp_item_folder", id, input.name, { oldValue: { name: before.name, parentId: before.parentId }, newValue: { name: input.name, parentId }, userId })
    return { id, name: input.name, parentId }
  } catch (error) {
    return taken(error, "NAME_TAKEN")
  }
}

export async function removeFolder(orgId: string, userId: string, id: string): Promise<void> {
  const row: Folder | null = await prisma.erpItemFolder.findFirst({ where: { organizationId: orgId, id } })
  if (!row) throw new ErpRefusal("FOLDER_NOT_FOUND", 404)
  const [items, folders] = await Promise.all([
    prisma.product.count({ where: { organizationId: orgId, folderId: id } }),
    prisma.erpItemFolder.count({ where: { organizationId: orgId, parentId: id } }),
  ])
  if (items + folders > 0) throw new ErpRefusal("FOLDER_NOT_EMPTY", 409, { count: items + folders })
  await prisma.erpItemFolder.deleteMany({ where: { organizationId: orgId, id } })
  await logAudit(orgId, "delete", "erp_item_folder", id, row.name, { userId })
}

// The list and the card

const ITEM_SELECT = {
  id: true, name: true, sku: true, unit: true, erpKind: true, folderId: true, isActive: true, fullName: true, vatCode: true,
  nomenclatureGroupId: true, comment: true, price: true, currency: true, priceMode: true, updatedAt: true,
} as const

async function vatHistories(orgId: string, productIds: string[]): Promise<Map<string, VatRecord[]>> {
  const rows: { id: string; productId: string; validFrom: Date | null; rate: string }[] = await prisma.erpItemVatRate.findMany({
    where: { organizationId: orgId, ...(productIds.length <= 1000 ? { productId: { in: productIds } } : {}) },
    select: { id: true, productId: true, validFrom: true, rate: true },
  })
  const out = new Map<string, VatRecord[]>()
  for (const row of rows) {
    const list = out.get(row.productId) ?? []
    list.push({ id: row.id, validFrom: day(row.validFrom), rate: row.rate as VatRate })
    out.set(row.productId, list)
  }
  for (const list of out.values()) list.sort((a, b) => ((a.validFrom ?? "") < (b.validFrom ?? "") ? 1 : -1))
  return out
}

/** At most this many items a page of the list; a search across folders too. */
export const LIST_LIMIT = 1000

/** One level of the list: its folders and its items; a search looks through every folder. */
/** `kind` — every item of that kind, whatever folder it lies in. */
export async function readItems(orgId: string, options: { folderId: string | null; search: string; kind?: ItemKind }): Promise<{ folders: Folder[]; items: ItemRow[]; more: boolean }> {
  const search = options.search.trim()
  const where = search
    ? { organizationId: orgId, OR: [{ name: { contains: search, mode: "insensitive" as const } }, { sku: { contains: search, mode: "insensitive" as const } }] }
    : { organizationId: orgId, ...(options.kind ? {} : { folderId: options.folderId }) }
  if (options.kind) Object.assign(where, { erpKind: options.kind, isActive: true })
  const [rows, folders, on] = await Promise.all([
    prisma.product.findMany({ where, select: ITEM_SELECT, orderBy: { name: "asc" }, take: LIST_LIMIT + 1 }),
    readFolders(orgId),
    today(orgId),
  ]) as [{ id: string; name: string; sku: string | null; unit: string | null; erpKind: string | null; folderId: string | null; isActive: boolean }[], Folder[], string]
  const histories = await vatHistories(orgId, rows.map((row) => row.id))
  return {
    folders: search || options.kind ? [] : folders.filter((folder) => folder.parentId === options.folderId),
    items: rows.slice(0, LIST_LIMIT).map((row) => ({
      id: row.id, name: row.name, sku: row.sku ?? "", unit: row.unit ?? "", erpKind: (row.erpKind as ItemKind | null) ?? null,
      folderId: row.folderId, active: row.isActive, vatRate: rateOn(histories.get(row.id) ?? [], on),
    })),
    more: rows.length > LIST_LIMIT,
  }
}

export async function readItem(orgId: string, id: string, seesCost: boolean, seesPrice = true): Promise<Item> {
  const row = await prisma.product.findFirst({ where: { organizationId: orgId, id }, select: ITEM_SELECT })
  if (!row) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  const [history, on, cost] = await Promise.all([
    vatHistories(orgId, [id]).then((all) => all.get(id) ?? []),
    today(orgId),
    seesCost ? prisma.productCost.findFirst({ where: { organizationId: orgId, productId: id }, select: { purchasePrice: true } }) : null,
  ])
  return {
    id: row.id, name: row.name, sku: row.sku ?? "", unit: row.unit ?? "", folderId: row.folderId ?? "",
    erpKind: (row.erpKind as ItemKind | null) ?? NEW_ITEM.erpKind, kindSaid: row.erpKind !== null,
    fullName: row.fullName ?? "", vatCode: row.vatCode ?? "", nomenclatureGroupId: row.nomenclatureGroupId ?? "", comment: row.comment ?? "",
    price: seesPrice ? row.price : 0, currency: row.currency, priceFromOffer: row.priceMode !== "fixed",
    ...(seesCost ? { purchasePrice: cost?.purchasePrice == null ? null : Number(cost.purchasePrice) } : {}),
    vatHistory: history, vatRate: rateOn(history, on), updatedAt: row.updatedAt.toISOString(),
  }
}

/** The folder and the group an item names must be this company's. */
async function checkLinks(orgId: string, fields: ItemFields): Promise<void> {
  const [folder, group] = await Promise.all([
    fields.folderId ? prisma.erpItemFolder.count({ where: { organizationId: orgId, id: fields.folderId } }) : 1,
    fields.nomenclatureGroupId ? prisma.erpNomenclatureGroup.count({ where: { organizationId: orgId, id: fields.nomenclatureGroupId } }) : 1,
  ])
  if (folder === 0) throw new ErpRefusal("FOLDER_NOT_FOUND", 404)
  if (group === 0) throw new ErpRefusal("GROUP_NOT_FOUND", 404)
}

async function checked(orgId: string, fields: ItemFields): Promise<void> {
  const units = (await readUnits(orgId)).map((unit) => unit.name)
  const problems = itemProblems(fields, units)
  if (Object.keys(problems).length > 0) throw new ErpRefusal("ITEM_INVALID", 400, { problems })
  await checkLinks(orgId, fields)
}

/** The unit as the classifier writes it, whatever case it was typed in. */
const unitAsKept = (units: Unit[], typed: string) => units.find((unit) => fold(unit.name) === fold(typed))?.name ?? typed.trim()

/** What the CRM's own columns say about an item of the books: sold once, a service or a thing. */
const crmShape = (kind: ItemKind) => ({ billingPeriod: "once", productType: kind === "services" ? "service" : "other", category: kind === "services" ? "service" : "product" })

const bookColumns = (fields: ItemFields, units: Unit[]) => ({
  name: fields.name.trim(), sku: textOrNull(fields.sku), unit: unitAsKept(units, fields.unit), erpKind: fields.erpKind,
  fullName: textOrNull(fields.fullName), folderId: textOrNull(fields.folderId), vatCode: textOrNull(fields.vatCode),
  nomenclatureGroupId: textOrNull(fields.nomenclatureGroupId), comment: textOrNull(fields.comment),
})

export async function createItem(orgId: string, userId: string, input: ItemFields & { vatRate: VatRate; price: number; purchasePrice: number | null }, seesCost: boolean): Promise<string> {
  if (input.purchasePrice !== null && !seesCost) throw new ErpRefusal("COSTS_HIDDEN", 403)
  await checked(orgId, input)
  const [units, currency] = await Promise.all([readUnits(orgId), resolveOrgDefaultCurrency(orgId)])
  const id = randomUUID()
  await prisma.$transaction(async (tx: Tx) => {
    await tx.product.create({ data: { id, organizationId: orgId, ...bookColumns(input, units), ...crmShape(input.erpKind), price: input.price, currency } })
    await tx.erpItemVatRate.create({ data: { organizationId: orgId, productId: id, validFrom: null, rate: input.vatRate, createdById: userId } })
    if (input.purchasePrice !== null) {
      await tx.productCost.create({ data: { productId: id, organizationId: orgId, purchasePrice: new Prisma.Decimal(input.purchasePrice), currency, updatedBy: userId } })
    }
  })
  await logAudit(orgId, "create", "erp_item", id, input.name, { newValue: { ...bookColumns(input, units), vatRate: input.vatRate, price: input.price }, userId })
  return id
}

/** Changes the card over the version that was read; the rate goes through its history. */
export async function updateItem(orgId: string, userId: string, id: string, input: ItemFields & { price?: number; purchasePrice?: number | null; updatedAt: string }, seesCost: boolean): Promise<void> {
  if (input.purchasePrice !== undefined && !seesCost) throw new ErpRefusal("COSTS_HIDDEN", 403)
  await checked(orgId, input)
  const units = await readUnits(orgId)
  await prisma.$transaction(async (tx: Tx) => {
    const [row] = (await tx.$queryRaw`SELECT "updatedAt", "price", "priceMode", "currency", "erpKind" FROM "products" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR NO KEY UPDATE`) as { updatedAt: Date; price: number; priceMode: string; currency: string; erpKind: string | null }[]
    if (!row) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
    if (row.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("ITEM_STALE", 409)
    const priceChanged = input.price !== undefined && input.price !== row.price
    if (priceChanged && row.priceMode !== "fixed") throw new ErpRefusal("PRICE_BY_OFFER", 409)
    await tx.product.update({
      where: { id },
      data: {
        ...bookColumns(input, units),
        // The CRM's columns follow the kind the first time the books name it; later the CRM's own form owns them.
        ...(row.erpKind === null ? crmShape(input.erpKind) : {}),
        ...(priceChanged ? { price: input.price } : {}),
      },
    })
    if (input.purchasePrice !== undefined) {
      const cost = await tx.productCost.findFirst({ where: { organizationId: orgId, productId: id }, select: { currency: true } })
      const purchasePrice = input.purchasePrice === null ? null : new Prisma.Decimal(input.purchasePrice)
      if (cost) await tx.productCost.update({ where: { productId: id }, data: { purchasePrice, updatedBy: userId } })
      else if (purchasePrice !== null) await tx.productCost.create({ data: { productId: id, organizationId: orgId, purchasePrice, currency: row.currency, updatedBy: userId } })
    }
    // A product the CRM made has no rate yet: the card's first save gives it the program's own.
    const rates = await tx.erpItemVatRate.count({ where: { organizationId: orgId, productId: id } })
    if (rates === 0) await tx.erpItemVatRate.create({ data: { organizationId: orgId, productId: id, validFrom: null, rate: NEW_ITEM.vatRate, createdById: userId } })
  })
  await logAudit(orgId, "update", "erp_item", id, input.name, { newValue: { ...bookColumns(input, units), price: input.price }, userId })
}

/** «% НДС» from a day; a record of the same day is not written twice. */
export async function addVatRate(orgId: string, userId: string, productId: string, input: { rate: VatRate; validFrom: string | null }): Promise<VatRecord[]> {
  const product = await prisma.product.findFirst({ where: { organizationId: orgId, id: productId }, select: { name: true } })
  if (!product) throw new ErpRefusal("ITEM_NOT_FOUND", 404)
  try {
    await prisma.erpItemVatRate.create({ data: { organizationId: orgId, productId, validFrom: input.validFrom ? new Date(`${input.validFrom}T00:00:00Z`) : null, rate: input.rate, createdById: userId } })
  } catch (error) {
    taken(error, "RATE_DAY_TAKEN")
  }
  await logAudit(orgId, "create", "erp_item_vat_rate", productId, product.name, { newValue: input, userId })
  return (await vatHistories(orgId, [productId])).get(productId) ?? []
}

export async function removeVatRate(orgId: string, userId: string, productId: string, rateId: string): Promise<VatRecord[]> {
  const row = await prisma.erpItemVatRate.findFirst({ where: { organizationId: orgId, productId, id: rateId } })
  if (!row) throw new ErpRefusal("RATE_NOT_FOUND", 404)
  if (row.validFrom === null) throw new ErpRefusal("BASE_RATE", 409)
  await prisma.erpItemVatRate.deleteMany({ where: { organizationId: orgId, productId, id: rateId } })
  await logAudit(orgId, "delete", "erp_item_vat_rate", productId, undefined, { oldValue: { validFrom: day(row.validFrom), rate: row.rate }, userId })
  return (await vatHistories(orgId, [productId])).get(productId) ?? []
}

// «Загрузка данных из файла»

export interface LoadPlan {
  rows: ReadRow[]
  /** Rows that will be written. */
  good: number
  /** Folders and groups the file names and the company has not got: they are made with the rows. */
  newFolders: string[]
  newGroups: string[]
}

/**
 * What a table would do. Until it is seen how 1C finds an element that is already there (rule A-65a), every good
 * row makes a new element; a group or a unit whose name is taken is named as a problem, not matched.
 */
export async function planLoad(orgId: string, catalog: FileCatalog, raw: { row: number; values: Record<string, string> }[]): Promise<LoadPlan> {
  // A company loading its warehouses first keeps the one the program made for it (rule B-208a, before it is seen).
  if (catalog === "warehouses") await ensureWarehouse(orgId)
  const units = await readUnits(orgId)
  const names = units.map((unit) => unit.name)
  const rows = raw.map((one) => readRow(catalog, one.row, one.values, names))
  const newFolders = new Set<string>()
  const newGroups = new Set<string>()
  if (catalog === "nomenclature") {
    const [folders, groups] = await Promise.all([readFolders(orgId), readGroups(orgId)])
    for (const row of rows) {
      const folder = row.values.folder
      if (folder) {
        const found = folders.filter((one) => fold(one.name) === fold(folder))
        if (found.length > 1) row.problems.push({ column: "Qrupa daxildir", problem: "ambiguous" })
        else if (found.length === 0 && row.problems.length === 0) newFolders.add(folder)
      }
      const group = row.values.group
      if (group && !groups.some((one) => fold(one.name) === fold(group)) && row.problems.length === 0) newGroups.add(group)
    }
  } else if (catalog === "bankAccounts") {
    const [kept, entities]: [{ accountNumber: string | null }[], { id: string; name: string; shortName: string; voen: string }[]] = await Promise.all([
      prisma.bankAccount.findMany({ where: { organizationId: orgId, isActive: true }, select: { accountNumber: true } }),
      prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, shortName: true, voen: true } }),
    ])
    const plain = (number: string | null) => (number ?? "").replace(/\s+/g, "").toUpperCase()
    const taken = new Set(kept.map((one) => plain(one.accountNumber)))
    const seen = new Set<string>()
    for (const row of rows) {
      // Whose account it is: named in the table, or the only organization there is.
      const word = fold(row.values.organization ?? "")
      const found = word ? entities.filter((one) => [one.name, one.shortName, one.voen].some((name) => name && fold(name) === word)) : entities
      if (found.length === 1) row.values.legalEntityId = found[0].id
      else row.problems.push({ column: "Təşkilat", problem: word || !entities.length ? "unknownOrganization" : "whichOrganization" })
      const number = plain(row.values.accountNumber ?? "")
      if (!number) continue
      if (taken.has(number)) row.problems.push({ column: "Hesabın nömrəsi", problem: "exists" })
      else if (seen.has(number)) row.problems.push({ column: "Hesabın nömrəsi", problem: "duplicate" })
      seen.add(number)
    }
  } else {
    const kept = catalog === "units" ? units.map((unit) => ({ name: unit.name, code: unit.code }))
      : catalog === "warehouses" ? (await prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { name: true } }) as { name: string }[]).map((row) => ({ name: row.name, code: "" }))
      : (await readGroups(orgId)).map((group) => ({ name: group.name, code: "" }))
    const seen = new Set<string>()
    const seenCodes = new Set<string>()
    for (const row of rows) {
      const name = fold(row.values.name ?? "")
      const code = row.values.code ?? ""
      if (!name) continue
      if (kept.some((one) => fold(one.name) === name) || (code && kept.some((one) => one.code === code))) row.problems.push({ column: "Adı", problem: "exists" })
      else if (seen.has(name) || (code && seenCodes.has(code))) row.problems.push({ column: "Adı", problem: "duplicate" })
      seen.add(name)
      if (code) seenCodes.add(code)
    }
  }
  return { rows, good: rows.filter((row) => row.problems.length === 0).length, newFolders: [...newFolders], newGroups: [...newGroups] }
}

/** Writes the good rows of a table in one go; the rest are named with their row numbers and left out. */
export async function applyLoad(orgId: string, userId: string, catalog: FileCatalog, raw: { row: number; values: Record<string, string> }[]): Promise<LoadPlan & { created: number }> {
  const plan = await planLoad(orgId, catalog, raw)
  const good = plan.rows.filter((row) => row.problems.length === 0)
  if (good.length === 0) return { ...plan, created: 0 }
  const [units, currency] = await Promise.all([readUnits(orgId), catalog === "nomenclature" ? resolveOrgDefaultCurrency(orgId) : Promise.resolve("")])
  await prisma.$transaction(async (tx: Tx) => {
    if (catalog === "units") {
      await tx.erpUnit.createMany({ data: good.map((row) => ({ organizationId: orgId, code: row.values.code ?? "", name: row.values.name, fullName: row.values.fullName ?? "", createdById: userId })) })
      return
    }
    if (catalog === "warehouses") {
      await createWarehousesIn(tx, orgId, userId, good.map((row) => ({ name: row.values.name, comment: row.values.comment ?? "", kind: row.values.kind as WarehouseKind })))
      return
    }
    if (catalog === "bankAccounts") {
      await createBankAccountsIn(tx, orgId, good.map(({ values }) => ({
        bankName: values.bankName, bankCode: values.bankCode, swiftCode: values.swiftCode, accountNumber: values.accountNumber, kind: values.kind as BankAccountKind, openedOn: values.openedOn || null, legalEntityId: values.legalEntityId,
      })))
      return
    }
    if (catalog === "nomenclatureGroups") {
      await tx.erpNomenclatureGroup.createMany({ data: good.map((row) => ({ organizationId: orgId, name: row.values.name, createdById: userId })) })
      return
    }
    const folderIds = new Map<string, string>()
    for (const folder of await tx.erpItemFolder.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } })) folderIds.set(fold(folder.name), folder.id)
    for (const name of plan.newFolders) {
      const id = randomUUID()
      await tx.erpItemFolder.create({ data: { organizationId: orgId, id, name, parentId: null, createdById: userId } })
      folderIds.set(fold(name), id)
    }
    const groupIds = new Map<string, string>()
    for (const group of await tx.erpNomenclatureGroup.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } })) groupIds.set(fold(group.name), group.id)
    for (const name of plan.newGroups) {
      const id = randomUUID()
      await tx.erpNomenclatureGroup.create({ data: { organizationId: orgId, id, name, createdById: userId } })
      groupIds.set(fold(name), id)
    }
    const made = good.map((row) => ({ id: randomUUID(), row }))
    await tx.product.createMany({
      data: made.map(({ id, row }) => {
        const kind = (kindOfWord(row.values.erpKind) ?? row.values.erpKind) as ItemKind
        return {
          id, organizationId: orgId, name: row.values.name, sku: textOrNull(row.values.sku ?? ""), unit: unitAsKept(units, row.values.unit),
          erpKind: kind, fullName: textOrNull(row.values.fullName ?? ""), comment: textOrNull(row.values.comment ?? ""),
          vatCode: textOrNull(row.values.vatCode ?? ""),
          folderId: row.values.folder ? folderIds.get(fold(row.values.folder)) ?? null : null,
          nomenclatureGroupId: row.values.group ? groupIds.get(fold(row.values.group)) ?? null : null,
          ...crmShape(kind), price: 0, currency,
        }
      }),
    })
    await tx.erpItemVatRate.createMany({ data: made.map(({ id, row }) => ({ organizationId: orgId, productId: id, validFrom: null, rate: row.values.vatRate as VatRate, createdById: userId })) })
  })
  await logAudit(orgId, "create", "erp_file_load", catalog, `${good.length}`, { newValue: { catalog, created: good.length, refused: plan.rows.length - good.length }, userId })
  return { ...plan, created: good.length }
}

/**
 * «Цены по умолчанию» a new line of a document takes (rule B-205); the line may change them. The sale price is the
 * CRM product's own price, the purchase price the one procurement keeps — read now, never copied.
 */
export async function defaultPrices(orgId: string, productIds: string[]): Promise<Map<string, { purchase: number | null; sale: number; currency: string }>> {
  const [products, costs] = await readPrices(orgId, productIds)
  const purchase = new Map(costs.map((cost) => [cost.productId, cost.purchasePrice == null ? null : Number(cost.purchasePrice)]))
  return new Map(products.map((product) => [product.id, { purchase: purchase.get(product.id) ?? null, sale: product.price, currency: product.currency }]))
}
const readPrices = (orgId: string, productIds: string[]) => Promise.all([
  prisma.product.findMany({ where: { organizationId: orgId, id: { in: productIds } }, select: { id: true, price: true, currency: true, priceMode: true } }),
  prisma.productCost.findMany({ where: { organizationId: orgId, productId: { in: productIds } }, select: { productId: true, purchasePrice: true, currency: true } }),
]) as Promise<[{ id: string; price: number; currency: string; priceMode: string }[], { productId: string; purchasePrice: unknown; currency: string | null }[]]>

/** The money of the documents: a price in another one is not put into a line. */
const DOCUMENT_MONEY = "AZN"
/** Which of the two prices the lines of a kind of document take: «Поступление» — the purchase, «Реализация» — the sale. */
export const LINE_PRICE: Partial<Record<DocumentKind, "purchase" | "sale">> = { receipt: "purchase", sale: "sale" }
/**
 * The price a line takes when its item is chosen, by item (rule B-205); of what was found — the last purchase of the
 * organization, without VAT (rule B-444a). An item is left out — and the person writes the
 * price — when its card keeps none, keeps it in another money, works it out by quantity or on request, or when it is a
 * purchase price this person does not see.
 */
export async function linePrices(orgId: string, kind: DocumentKind, productIds: string[], sees: boolean, legalEntityId = ""): Promise<Map<string, string>> {
  if (kind === "surplus") return sees ? lastPrices(prisma, orgId, legalEntityId, productIds) : new Map()
  const which = LINE_PRICE[kind]
  if (!which || !productIds.length || !sees) return new Map()
  const [products, costs] = await readPrices(orgId, productIds)
  const kept = which === "sale"
    ? products.filter((product) => product.priceMode === "fixed").map((product) => ({ id: product.id, price: product.price as unknown, currency: product.currency as string | null }))
    : costs.map((cost) => ({ id: cost.productId, price: cost.purchasePrice, currency: cost.currency }))
  return new Map(kept.filter((one) => one.currency === DOCUMENT_MONEY && Number(one.price) > 0).map((one) => [one.id, fromUnits(toUnits(String(one.price), SCALE.price), SCALE.price)]))
}
