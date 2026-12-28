/**
 * «Склады» in the database (ERP card 013): one list for the whole company, the person in charge with the history of
 * changes, and the person's own main warehouse («Əsas olaraq istifadə et» — a setting of the person, as in the
 * program, not of the warehouse).
 */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationToday } from "@/lib/finance/today"
import {
  MAIN_WAREHOUSE_NAME, nextWarehouseCode, responsibleOn,
  type ResponsibleRecord, type WarehouseKind,
} from "@/lib/erp/warehouses"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export interface WarehouseRow {
  id: string
  code: string
  name: string
  kind: WarehouseKind
  comment: string
  /** «Məsul şəxs» today; null — nobody. */
  responsible: string | null
}
export interface Warehouse extends WarehouseRow {
  history: ResponsibleRecord[]
  updatedAt: string
}

const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)
const MAIN_KEY = "erpMainWarehouseId"
/** The warehouse the program makes for a company that has none (rule B-208a, before it is seen). */
const FIRST_ID = "warehouse-main"

/** Today by the calendar of the company, and its language. */
export async function orgDay(orgId: string): Promise<{ today: string; language: string }> {
  const org = await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } })
  const settings = (org?.settings ?? {}) as Record<string, unknown>
  return { today: day(organizationToday(org?.settings, new Date()).today) as string, language: typeof settings.language === "string" ? settings.language : "az" }
}

/** The codes are given in order under a lock of the company: two warehouses made at once get two codes. */
async function lockCodes(tx: Tx, orgId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_warehouse_code:${orgId}`}))`
}
async function codesIn(tx: Tx, orgId: string): Promise<string[]> {
  return (await tx.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { code: true } })).map((row: { code: string }) => row.code)
}

/**
 * Makes «Əsas anbar» for a company that has no warehouse yet: without one no document could be posted. How the
 * program itself does it is to be seen (rule B-208a); until then this is what happens.
 */
export async function ensureWarehouse(orgId: string): Promise<void> {
  if ((await prisma.erpWarehouse.count({ where: { organizationId: orgId } })) > 0) return
  const { language } = await orgDay(orgId)
  const name = MAIN_WAREHOUSE_NAME[(["az", "ru", "en"].includes(language) ? language : "az") as "az" | "ru" | "en"]
  await prisma.erpWarehouse.createMany({ data: [{ organizationId: orgId, id: FIRST_ID, code: "00-000001", name, kind: "wholesale" }], skipDuplicates: true })
}

async function histories(orgId: string, warehouseIds?: string[]): Promise<Map<string, ResponsibleRecord[]>> {
  const rows: { id: string; warehouseId: string; validFrom: Date | null; fullName: string }[] = await prisma.erpWarehouseResponsible.findMany({
    where: { organizationId: orgId, ...(warehouseIds ? { warehouseId: { in: warehouseIds } } : {}) },
    select: { id: true, warehouseId: true, validFrom: true, fullName: true },
  })
  const out = new Map<string, ResponsibleRecord[]>()
  for (const row of rows) {
    const list = out.get(row.warehouseId) ?? []
    list.push({ id: row.id, validFrom: day(row.validFrom), fullName: row.fullName })
    out.set(row.warehouseId, list)
  }
  for (const list of out.values()) list.sort((a, b) => ((a.validFrom ?? "") < (b.validFrom ?? "") ? 1 : -1))
  return out
}

const ROW = { id: true, code: true, name: true, kind: true, comment: true, updatedAt: true } as const

/** The person's main warehouse: the one they chose, if it is still there; otherwise none is marked. */
async function mainOf(orgId: string, userId: string, ids: readonly string[]): Promise<string | null> {
  const pref = await prisma.userPreference.findFirst({ where: { userId, organizationId: orgId }, select: { data: true } })
  const chosen = (pref?.data as Record<string, unknown> | null)?.[MAIN_KEY]
  return typeof chosen === "string" && ids.includes(chosen) ? chosen : null
}

export async function readWarehouses(orgId: string, userId: string): Promise<{ warehouses: WarehouseRow[]; mainId: string | null }> {
  await ensureWarehouse(orgId)
  const [rows, { today }] = await Promise.all([
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: ROW }) as Promise<(Omit<WarehouseRow, "responsible"> & { updatedAt: Date })[]>,
    orgDay(orgId),
  ])
  const history = await histories(orgId)
  const warehouses = rows
    .sort((a, b) => a.code.localeCompare(b.code))
    .map(({ updatedAt: _updated, ...row }) => ({ ...row, responsible: responsibleOn(history.get(row.id) ?? [], today) }))
  return { warehouses, mainId: await mainOf(orgId, userId, warehouses.map((row) => row.id)) }
}

export async function readWarehouse(orgId: string, id: string): Promise<Warehouse> {
  const row = await prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id }, select: ROW }) as (Omit<WarehouseRow, "responsible"> & { updatedAt: Date }) | null
  if (!row) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404)
  const [{ today }, history] = await Promise.all([orgDay(orgId), histories(orgId, [id])])
  const records = history.get(id) ?? []
  return { ...row, responsible: responsibleOn(records, today), history: records, updatedAt: row.updatedAt.toISOString() }
}

/** The warehouses a table brings, with the next codes; written in the caller's transaction. */
export async function createWarehousesIn(tx: Tx, orgId: string, userId: string, rows: readonly { name: string; comment: string; kind: WarehouseKind }[]): Promise<{ id: string; code: string; name: string }[]> {
  await lockCodes(tx, orgId)
  const codes = await codesIn(tx, orgId)
  const made: { id: string; code: string; name: string }[] = []
  for (const row of rows) {
    const code = nextWarehouseCode([...codes, ...made.map((one) => one.code)])
    const created = await tx.erpWarehouse.create({ data: { organizationId: orgId, code, name: row.name, kind: row.kind, comment: row.comment, createdById: userId }, select: { id: true, code: true, name: true } })
    made.push(created)
  }
  return made
}

export async function createWarehouse(orgId: string, userId: string, input: { name: string; comment: string; responsible: string }): Promise<Warehouse> {
  await ensureWarehouse(orgId)
  const id = await prisma.$transaction(async (tx: Tx) => {
    const [made] = await createWarehousesIn(tx, orgId, userId, [{ name: input.name, comment: input.comment, kind: "wholesale" }])
    if (input.responsible) await tx.erpWarehouseResponsible.create({ data: { organizationId: orgId, warehouseId: made.id, validFrom: null, fullName: input.responsible, createdById: userId } })
    return made.id as string
  })
  await logAudit(orgId, "create", "erp_warehouse", id, input.name, { newValue: input, userId })
  return readWarehouse(orgId, id)
}

/**
 * The card written back. A new person in charge is a record from today (a warehouse that never had one gets it from
 * the beginning); a record of the same day is replaced. A card changed meanwhile by somebody else is not overwritten.
 */
export async function updateWarehouse(orgId: string, userId: string, id: string, patch: { name?: string; comment?: string; responsible?: string; updatedAt: string }): Promise<Warehouse> {
  const { today } = await orgDay(orgId)
  const before = await prisma.$transaction(async (tx: Tx) => {
    const [locked] = (await tx.$queryRaw`
      SELECT "updatedAt", "name", "comment" FROM "erp_warehouses" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR NO KEY UPDATE`) as { updatedAt: Date; name: string; comment: string }[]
    if (!locked) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404)
    if (locked.updatedAt.toISOString() !== patch.updatedAt) throw new ErpRefusal("WAREHOUSE_STALE", 409)
    const records: { id: string; validFrom: Date | null; fullName: string }[] = await tx.erpWarehouseResponsible.findMany({ where: { organizationId: orgId, warehouseId: id }, select: { id: true, validFrom: true, fullName: true } })
    const now = responsibleOn(records.map((record) => ({ validFrom: day(record.validFrom), fullName: record.fullName })), today)
    if (patch.responsible !== undefined && patch.responsible !== (now ?? "")) {
      if (!patch.responsible) {
        if (records.length > 0) throw new ErpRefusal("RESPONSIBLE_BY_HISTORY", 409)
      } else if (records.length === 0) {
        await tx.erpWarehouseResponsible.create({ data: { organizationId: orgId, warehouseId: id, validFrom: null, fullName: patch.responsible, createdById: userId } })
      } else {
        const sameDay = records.find((record) => day(record.validFrom) === today)
        if (sameDay) await tx.erpWarehouseResponsible.updateMany({ where: { organizationId: orgId, id: sameDay.id }, data: { fullName: patch.responsible } })
        else await tx.erpWarehouseResponsible.create({ data: { organizationId: orgId, warehouseId: id, validFrom: new Date(`${today}T00:00:00Z`), fullName: patch.responsible, createdById: userId } })
      }
    }
    await tx.erpWarehouse.updateMany({
      where: { organizationId: orgId, id },
      data: { ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.comment !== undefined ? { comment: patch.comment } : {}), updatedAt: new Date() },
    })
    return { name: locked.name, comment: locked.comment, responsible: now }
  })
  await logAudit(orgId, "update", "erp_warehouse", id, patch.name ?? before.name, {
    oldValue: before, newValue: { name: patch.name, comment: patch.comment, responsible: patch.responsible }, userId,
  })
  return readWarehouse(orgId, id)
}

/** «Dəyişikliklərin tarixçəsi»: a record of who is in charge from a day. */
export async function addResponsible(orgId: string, userId: string, warehouseId: string, input: { validFrom: string | null; fullName: string }): Promise<Warehouse> {
  const warehouse = await readWarehouse(orgId, warehouseId)
  try {
    await prisma.erpWarehouseResponsible.create({
      data: { organizationId: orgId, warehouseId, validFrom: input.validFrom ? new Date(`${input.validFrom}T00:00:00Z`) : null, fullName: input.fullName, createdById: userId },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ErpRefusal("RESPONSIBLE_DAY_TAKEN", 409)
    throw error
  }
  await logAudit(orgId, "create", "erp_warehouse_responsible", warehouseId, warehouse.name, { newValue: input, userId })
  return readWarehouse(orgId, warehouseId)
}

export async function removeResponsible(orgId: string, userId: string, warehouseId: string, recordId: string): Promise<Warehouse> {
  const record = await prisma.erpWarehouseResponsible.findFirst({ where: { organizationId: orgId, warehouseId, id: recordId }, select: { validFrom: true, fullName: true } })
  if (!record) throw new ErpRefusal("RESPONSIBLE_NOT_FOUND", 404)
  await prisma.erpWarehouseResponsible.deleteMany({ where: { organizationId: orgId, warehouseId, id: recordId } })
  await logAudit(orgId, "delete", "erp_warehouse_responsible", warehouseId, record.fullName, { oldValue: { validFrom: day(record.validFrom), fullName: record.fullName }, userId })
  return readWarehouse(orgId, warehouseId)
}

/** A warehouse goes, but never the last one: without a warehouse no document could be posted. */
export async function removeWarehouse(orgId: string, userId: string, id: string): Promise<void> {
  await prisma.$transaction(async (tx: Tx) => {
    await lockCodes(tx, orgId)
    const row = await tx.erpWarehouse.findFirst({ where: { organizationId: orgId, id }, select: { name: true, code: true } })
    if (!row) throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404)
    if ((await tx.erpWarehouse.count({ where: { organizationId: orgId } })) <= 1) throw new ErpRefusal("LAST_WAREHOUSE", 409)
    // A warehouse a document names stays, as the program keeps a referenced object (ERP card 015).
    if (await tx.erpDocument.findFirst({ where: { organizationId: orgId, OR: [{ warehouseId: id }, { toWarehouseId: id }] }, select: { id: true } })
      || await tx.erpDocumentLine.findFirst({ where: { organizationId: orgId, warehouseId: id }, select: { documentId: true } })) throw new ErpRefusal("WAREHOUSE_IN_USE", 409)
    await tx.erpWarehouse.deleteMany({ where: { organizationId: orgId, id } })
    await logAudit(orgId, "delete", "erp_warehouse", id, row.name, { oldValue: row, userId })
  })
}

/** «Əsas olaraq istifadə et»: the person's own main warehouse, the one their new documents start from. */
export async function chooseMainWarehouse(orgId: string, userId: string, id: string): Promise<void> {
  await readWarehouse(orgId, id)
  const value = JSON.stringify({ [MAIN_KEY]: id })
  await prisma.$executeRaw`
    INSERT INTO "user_preferences" ("id", "userId", "organizationId", "data", "updatedAt")
    VALUES (${`pref-${userId}`}, ${userId}, ${orgId}, ${value}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT ("userId") DO UPDATE SET "data" = "user_preferences"."data" || ${value}::jsonb, "updatedAt" = CURRENT_TIMESTAMP`
}

/** The person in charge of a warehouse on a day, for the documents that print it (rule B-209). */
export async function responsibleOnDay(orgId: string, warehouseId: string, onDay: string): Promise<string | null> {
  return responsibleOn((await histories(orgId, [warehouseId])).get(warehouseId) ?? [], onDay)
}
