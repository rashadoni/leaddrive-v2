/**
 * «Контрагенты» in the database (ERP card 013, rule A-57): the CRM's own companies — the same list, the same row — with
 * the book's fields added (kind, name for documents, folder, contact person). A field the role's field permissions
 * close, or one an outside register owns (a 1C pharmacy's name and address), is refused by name, as on the contracts'
 * card of a company. Also «Прочие доходы и расходы», «Статьи затрат» (rule B-212) and «Проведение документов»
 * (rules A-29, A-30).
 */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { isAdmin } from "@/lib/constants"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { getFieldPermissions, filterWritableFields } from "@/lib/field-filter"
import { voenInput } from "@/lib/companies/az-taxpayer-registry"
import { PHARMACY_SOURCE_FIELDS } from "@/lib/pharmacy-orders/pharmacy-source"
import { newRecordOwnFields } from "@/lib/custom-fields/own-fields-store"
import { createContactCommand } from "@/lib/crm-commands/contact/contact"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import type { Role } from "@/lib/permissions"
import {
  COUNTERPARTY_COLUMNS, documentName, POSTING_DEFAULTS,
  type CounterpartyField, type CounterpartyFields, type CounterpartyKind, type PostingSettings, type StatementItemKind,
} from "@/lib/erp/warehouses"
import type { Folder, NamedRow } from "@/lib/erp/nomenclature-store"
import { fold } from "@/lib/erp/nomenclature"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export interface CounterpartyRow { id: string; name: string; voen: string; erpKind: CounterpartyKind | null; folderId: string | null }
export interface ContactPerson { id: string; fullName: string; phone: string }
export interface Counterparty extends Omit<CounterpartyFields, "erpKind"> {
  id: string
  /** null — nobody has said yet (a company the CRM made); the form starts from «Hüquqi şəxs». */
  erpKind: CounterpartyKind | null
  /** The company's contacts of the CRM: who may be the contact person. */
  contacts: ContactPerson[]
  /** The fields this reader may not change: closed by field permissions, or owned by an outside register. */
  locked: CounterpartyField[]
  fromRegister: boolean
  updatedAt: string
}

/** At most this many counterparties a level shows: the rest are found by the search. */
export const LEVEL_LIMIT = 500

const FIELDS = Object.keys(COUNTERPARTY_COLUMNS) as CounterpartyField[]
const SELECT = { id: true, externalSource: true, updatedAt: true, ...Object.fromEntries(Object.values(COUNTERPARTY_COLUMNS).map((column) => [column, true])) } as Record<string, true>
const asText = (value: unknown) => (typeof value === "string" ? value : "")

/** The fields of the card from the company's row. */
function fieldsOf(row: Record<string, unknown>): Omit<CounterpartyFields, "erpKind"> & { erpKind: CounterpartyKind | null } {
  const value = (field: CounterpartyField) => row[COUNTERPARTY_COLUMNS[field]]
  return {
    erpKind: (value("erpKind") as CounterpartyKind | null) ?? null,
    name: asText(value("name")), fullName: asText(value("fullName")), folderId: (value("folderId") as string | null) ?? null,
    country: asText(value("country")), voen: asText(value("voen")), bankName: asText(value("bankName")), bankAccount: asText(value("bankAccount")),
    address: asText(value("address")), phone: asText(value("phone")), contactPersonId: (value("contactPersonId") as string | null) ?? null,
    comment: asText(value("comment")),
  }
}

/** The fields of the card this role may not write on this company. */
async function lockedFields(orgId: string, role: string, fromRegister: boolean): Promise<CounterpartyField[]> {
  const perms = await getFieldPermissions(orgId, role, "company")
  const writable = filterWritableFields(Object.fromEntries(FIELDS.map((field) => [COUNTERPARTY_COLUMNS[field], true])), perms, role)
  const owned = fromRegister ? (PHARMACY_SOURCE_FIELDS as readonly string[]) : []
  return FIELDS.filter((field) => !(COUNTERPARTY_COLUMNS[field] in writable) || owned.includes(COUNTERPARTY_COLUMNS[field]))
}

/** The fields this role may not even see: the card leaves them empty and locked. */
/** The company's fields this role does not see. */
export async function hiddenFields(orgId: string, role: string): Promise<Set<CounterpartyField>> {
  const perms = await getFieldPermissions(orgId, role, "company")
  if (isAdmin(role)) return new Set()
  return new Set(FIELDS.filter((field) => perms[COUNTERPARTY_COLUMNS[field]] === "hidden"))
}

// The folders of the list («Qrupa daxildir»)

export async function readCounterpartyFolders(orgId: string): Promise<Folder[]> {
  const rows: Folder[] = await prisma.erpCounterpartyFolder.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, parentId: true } })
  return rows.sort((a, b) => a.name.localeCompare(b.name, "az"))
}

export async function saveCounterpartyFolder(orgId: string, userId: string, input: { name: string; parentId?: string | null }, id?: string): Promise<Folder> {
  const parentId = input.parentId ?? null
  const folders = await readCounterpartyFolders(orgId)
  if (parentId) {
    if (!folders.some((folder) => folder.id === parentId)) throw new ErpRefusal("FOLDER_NOT_FOUND", 404)
    for (let at: string | null = parentId; at; at = folders.find((folder) => folder.id === at)?.parentId ?? null) {
      if (at === id) throw new ErpRefusal("FOLDER_INSIDE_ITSELF", 409)
    }
  }
  // Two groups side by side under one name: the database's lower() knows no Azerbaijani case, so the language's way too.
  if (folders.some((folder) => folder.id !== id && (folder.parentId ?? null) === parentId && fold(folder.name) === fold(input.name))) {
    throw new ErpRefusal("NAME_TAKEN", 409)
  }
  try {
    if (!id) {
      const row: Folder = await prisma.erpCounterpartyFolder.create({ data: { organizationId: orgId, name: input.name, parentId, createdById: userId }, select: { id: true, name: true, parentId: true } })
      await logAudit(orgId, "create", "erp_counterparty_folder", row.id, row.name, { userId })
      return row
    }
    const before: Folder | null = await prisma.erpCounterpartyFolder.findFirst({ where: { organizationId: orgId, id } })
    if (!before) throw new ErpRefusal("FOLDER_NOT_FOUND", 404)
    await prisma.erpCounterpartyFolder.updateMany({ where: { organizationId: orgId, id }, data: { name: input.name, parentId } })
    await logAudit(orgId, "update", "erp_counterparty_folder", id, input.name, { oldValue: { name: before.name, parentId: before.parentId }, newValue: { name: input.name, parentId }, userId })
    return { id, name: input.name, parentId }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ErpRefusal("NAME_TAKEN", 409)
    throw error
  }
}

export async function removeCounterpartyFolder(orgId: string, userId: string, id: string): Promise<void> {
  const row: Folder | null = await prisma.erpCounterpartyFolder.findFirst({ where: { organizationId: orgId, id } })
  if (!row) throw new ErpRefusal("FOLDER_NOT_FOUND", 404)
  const [companies, folders] = await Promise.all([
    prisma.company.count({ where: { organizationId: orgId, folderId: id } }),
    prisma.erpCounterpartyFolder.count({ where: { organizationId: orgId, parentId: id } }),
  ])
  if (companies + folders > 0) throw new ErpRefusal("FOLDER_NOT_EMPTY", 409, { count: companies + folders })
  await prisma.erpCounterpartyFolder.deleteMany({ where: { organizationId: orgId, id } })
  await logAudit(orgId, "delete", "erp_counterparty_folder", id, row.name, { userId })
}

// The list and the card

/** One level of the list (a folder, or the top), or the search through all of it; every company of the CRM is here. */
export async function readCounterparties(orgId: string, role: string, query: { folderId?: string | null; search?: string }): Promise<{ counterparties: CounterpartyRow[]; total: number }> {
  const search = query.search?.trim()
  const hidden = await hiddenFields(orgId, role)
  const where = {
    organizationId: orgId,
    ...(search
      ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, ...(hidden.has("voen") ? [] : [{ voen: { contains: search.replace(/\s+/g, "") } }])] }
      : { folderId: query.folderId ?? null }),
  }
  const [rows, total] = await Promise.all([
    prisma.company.findMany({ where, select: { id: true, name: true, voen: true, erpKind: true, folderId: true }, orderBy: { name: "asc" }, take: LEVEL_LIMIT }),
    prisma.company.count({ where }),
  ]) as [{ id: string; name: string; voen: string | null; erpKind: string | null; folderId: string | null }[], number]
  return {
    counterparties: rows.map((row) => ({ id: row.id, name: row.name, voen: hidden.has("voen") ? "" : row.voen ?? "", erpKind: row.erpKind as CounterpartyKind | null, folderId: row.folderId })),
    total,
  }
}

export async function readCounterparty(orgId: string, role: string, id: string): Promise<Counterparty> {
  const row = await prisma.company.findFirst({ where: { organizationId: orgId, id }, select: SELECT }) as Record<string, unknown> | null
  if (!row) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404)
  const fromRegister = Boolean(row.externalSource)
  const [locked, hidden, contacts] = await Promise.all([
    lockedFields(orgId, role, fromRegister),
    hiddenFields(orgId, role),
    prisma.contact.findMany({ where: { organizationId: orgId, companyId: id }, select: { id: true, fullName: true, phone: true }, orderBy: { fullName: "asc" }, take: 200 }) as Promise<{ id: string; fullName: string; phone: string | null }[]>,
  ])
  const fields = fieldsOf(row)
  for (const field of hidden) (fields as Record<string, unknown>)[field] = field === "folderId" || field === "contactPersonId" || field === "erpKind" ? null : ""
  return {
    ...fields, id, contacts: contacts.map((contact) => ({ id: contact.id, fullName: contact.fullName, phone: contact.phone ?? "" })),
    locked: [...new Set([...locked, ...hidden])], fromRegister, updatedAt: (row.updatedAt as Date).toISOString(),
  }
}

/** What a card sends, made ready for the company's columns; a VÖEN that is not ten digits is refused. */
function columnsOf(fields: Partial<CounterpartyFields>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(fields) as [CounterpartyField, unknown][]) {
    if (value === undefined) continue
    if (field === "voen") {
      const voen = voenInput(value as string)
      if (!voen.ok) throw new ErpRefusal("INVALID_VOEN", 400, { field: "voen" })
      out.voen = voen.value
      continue
    }
    out[COUNTERPARTY_COLUMNS[field]] = typeof value === "string" ? (value.trim() ? value.trim() : field === "name" ? value : null) : value
  }
  return out
}

async function checkLinks(tx: Tx, orgId: string, companyId: string | null, fields: Partial<CounterpartyFields>) {
  if (fields.folderId && !(await tx.erpCounterpartyFolder.findFirst({ where: { organizationId: orgId, id: fields.folderId }, select: { id: true } }))) {
    throw new ErpRefusal("FOLDER_NOT_FOUND", 404, { field: "folderId" })
  }
  if (fields.contactPersonId) {
    const contact = await tx.contact.findFirst({ where: { organizationId: orgId, id: fields.contactPersonId }, select: { companyId: true } })
    if (!contact || !companyId || contact.companyId !== companyId) throw new ErpRefusal("CONTACT_NOT_OF_COMPANY", 409, { field: "contactPersonId" })
  }
}

/** A new counterparty is a new company of the CRM, with the defaults of the company's own fields. */
export async function createCounterparty(orgId: string, userId: string, role: string, input: CounterpartyFields): Promise<Counterparty> {
  const refused = (await lockedFields(orgId, role, false)).filter((field) => field !== "name" && field !== "erpKind" && input[field] !== null && input[field] !== "" && input[field] !== undefined)
  if (refused.length > 0) throw new ErpRefusal("FIELD_LOCKED", 403, { fields: refused })
  const id = await prisma.$transaction(async (tx: Tx) => {
    await checkLinks(tx, orgId, null, { ...input, contactPersonId: null })
    const data = columnsOf({ ...input, fullName: documentName(input), contactPersonId: null })
    const customFields = await newRecordOwnFields(tx, orgId, "company")
    const created = await tx.company.create({ data: { organizationId: orgId, ...data, customFields }, select: { id: true } })
    return created.id as string
  })
  await logAudit(orgId, "create", "company", id, input.name, { newValue: { ...input, via: "erp.counterparties" }, userId })
  return readCounterparty(orgId, role, id)
}

/**
 * The card written back: only the fields sent, only those the role may write, and only over the version the card
 * was read at — a change made meanwhile in the CRM is not overwritten.
 */
export async function updateCounterparty(orgId: string, userId: string, role: string, id: string, patch: Partial<CounterpartyFields> & { updatedAt: string }): Promise<Counterparty> {
  const { updatedAt, ...sent } = patch
  const result = await prisma.$transaction(async (tx: Tx) => {
    const [locked] = (await tx.$queryRaw`
      SELECT "updatedAt" FROM "companies" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR NO KEY UPDATE`) as { updatedAt: Date }[]
    if (!locked) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404)
    if (locked.updatedAt.toISOString() !== updatedAt) throw new ErpRefusal("COUNTERPARTY_STALE", 409)
    const row = await tx.company.findFirst({ where: { organizationId: orgId, id }, select: SELECT }) as Record<string, unknown>
    const before = fieldsOf(row)
    const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "")
    const changed = (Object.keys(sent) as CounterpartyField[]).filter((field) => sent[field] !== undefined && !same(before[field], typeof sent[field] === "string" ? (sent[field] as string).trim() : sent[field]))
    if (changed.length === 0) return { changed, before }
    const refused = (await lockedFields(orgId, role, Boolean(row.externalSource))).filter((field) => changed.includes(field))
    if (refused.length > 0) {
      const owned = Boolean(row.externalSource) && refused.some((field) => (PHARMACY_SOURCE_FIELDS as readonly string[]).includes(COUNTERPARTY_COLUMNS[field]))
      throw new ErpRefusal(owned ? "SOURCE_MANAGED" : "FIELD_LOCKED", owned ? 409 : 403, { fields: refused })
    }
    const wanted = Object.fromEntries(changed.map((field) => [field, sent[field]])) as Partial<CounterpartyFields>
    await checkLinks(tx, orgId, id, wanted)
    await tx.company.updateMany({ where: { organizationId: orgId, id }, data: { ...columnsOf(wanted), updatedAt: new Date() } })
    return { changed, before }
  })
  if (result.changed.length > 0) {
    await logAudit(orgId, "update", "company", id, (sent.name as string | undefined) ?? result.before.name, {
      oldValue: Object.fromEntries(result.changed.map((field) => [field, result.before[field] ?? null])),
      newValue: { ...Object.fromEntries(result.changed.map((field) => [field, sent[field] ?? null])), via: "erp.counterparties" },
      userId,
    })
  }
  return readCounterparty(orgId, role, id)
}

/** «Контактное лицо» who is not in the CRM yet: a new contact of this company, made by the CRM's own command. */
export async function addContactPerson(orgId: string, userId: string, role: string, companyId: string, input: { fullName: string; phone: string }): Promise<ContactPerson> {
  const company = await prisma.company.findFirst({ where: { organizationId: orgId, id: companyId }, select: { id: true } })
  if (!company) throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404)
  const { entity } = await createContactCommand(
    createRestActorContext({ organizationId: orgId, userId, role: role as Role }),
    { fullName: input.fullName, ...(input.phone ? { phone: input.phone } : {}), companyId, source: "erp" },
  )
  return { id: entity.id, fullName: entity.fullName, phone: entity.phone ?? "" }
}

// «Прочие доходы и расходы» and «Статьи затрат»

const ITEM_TABLE: Record<StatementItemKind, { model: "erpOtherIncomeExpense" | "erpCostItem"; audit: string; missing: string }> = {
  otherIncomeExpenses: { model: "erpOtherIncomeExpense", audit: "erp_other_income_expense", missing: "ITEM_NOT_FOUND" },
  costItems: { model: "erpCostItem", audit: "erp_cost_item", missing: "ITEM_NOT_FOUND" },
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- one of the two delegates, alike in shape
const delegate = (kind: StatementItemKind): any => (prisma as unknown as Record<string, unknown>)[ITEM_TABLE[kind].model]

export async function readStatementItems(orgId: string, kind: StatementItemKind): Promise<NamedRow[]> {
  const rows: NamedRow[] = await delegate(kind).findMany({ where: { organizationId: orgId }, select: { id: true, name: true } })
  return rows.sort((a, b) => a.name.localeCompare(b.name, "az"))
}

export async function saveStatementItem(orgId: string, userId: string, kind: StatementItemKind, name: string, id?: string): Promise<NamedRow> {
  const audit = ITEM_TABLE[kind].audit
  // The database's lower() knows no Azerbaijani case (I and ı, İ and i): the name is compared the language's way too.
  if ((await readStatementItems(orgId, kind)).some((row) => row.id !== id && fold(row.name) === fold(name))) throw new ErpRefusal("NAME_TAKEN", 409)
  try {
    if (!id) {
      const row: NamedRow = await delegate(kind).create({ data: { organizationId: orgId, name, createdById: userId }, select: { id: true, name: true } })
      await logAudit(orgId, "create", audit, row.id, name, { userId })
      return row
    }
    const before: NamedRow | null = await delegate(kind).findFirst({ where: { organizationId: orgId, id } })
    if (!before) throw new ErpRefusal(ITEM_TABLE[kind].missing, 404)
    await delegate(kind).updateMany({ where: { organizationId: orgId, id }, data: { name } })
    await logAudit(orgId, "update", audit, id, name, { oldValue: { name: before.name }, newValue: { name }, userId })
    return { id, name }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ErpRefusal("NAME_TAKEN", 409)
    throw error
  }
}

export async function removeStatementItem(orgId: string, userId: string, kind: StatementItemKind, id: string): Promise<void> {
  const row: NamedRow | null = await delegate(kind).findFirst({ where: { organizationId: orgId, id } })
  if (!row) throw new ErpRefusal(ITEM_TABLE[kind].missing, 404)
  await delegate(kind).deleteMany({ where: { organizationId: orgId, id } })
  await logAudit(orgId, "delete", ITEM_TABLE[kind].audit, id, row.name, { userId })
}

// «Проведение документов»

/** The company's settings of posting; no row — the program's own defaults. Nothing switches them on before B-314 is seen. */
export async function readPostingSettings(orgId: string): Promise<PostingSettings> {
  const row = await prisma.erpPostingSettings.findFirst({ where: { organizationId: orgId }, select: { allowNegativeStock: true } }) as { allowNegativeStock: boolean } | null
  return { ...POSTING_DEFAULTS, allowNegativeStock: row?.allowNegativeStock ?? POSTING_DEFAULTS.allowNegativeStock }
}
