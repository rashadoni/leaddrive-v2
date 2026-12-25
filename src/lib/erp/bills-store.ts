/**
 * The supplier's bills of the CRM as the books read them (ERP card 036, rule CH-09): «Входящий счёт» is the ground of a «Поступление» with
 * the operation «Услуги (акт)» — one bill, one document. Nothing here writes to a bill.
 */
import { checkPermission, type Role } from "@/lib/permissions"
import { prisma } from "@/lib/prisma"
import { decimalToFixed } from "@/lib/prisma-decimal"
import { readerHasModule } from "@/lib/org-module-check"
import { orgRoleAccess } from "@/lib/role-access-server"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { BOOK_CURRENCY } from "@/lib/erp/sale-invoice"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export interface BillGlance { id: string; number: string; title: string; date: string; dueDate: string | null; total: string; counterpartyId: string | null; counterpartyName: string }

/** Whether this person may see the supplier's bills: the «Финансы» module, its right to read, and the sums of a purchase. */
export async function billsOpen(auth: { orgId: string; role: string; hiddenModules?: string[]; erpProfile?: string | null }): Promise<boolean> {
  return seesSums(rightsOf(auth), "receipt") && checkPermission(auth.role as Role, "finance", "read", orgRoleAccess(auth.orgId)) && (await readerHasModule(auth, "finance"))
}

const SELECT = { id: true, billNumber: true, title: true, issueDate: true, dueDate: true, totalAmount: true, currency: true, status: true, vendorId: true, vendorName: true, vendor: { select: { name: true } } } as const
interface Row { id: string; billNumber: string; title: string; issueDate: Date; dueDate: Date | null; totalAmount: unknown; currency: string; status: string; vendorId: string | null; vendorName: string; vendor: { name: string } | null }
const glance = (row: Row): BillGlance => ({
  id: row.id, number: row.billNumber, title: row.title, date: row.issueDate.toISOString().slice(0, 10), dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : null,
  total: fromUnits(toUnits(decimalToFixed(row.totalAmount, 4), SCALE.money), SCALE.money), counterpartyId: row.vendorId, counterpartyName: row.vendor?.name ?? row.vendorName,
})

export async function readBillGlance(orgId: string, id: string): Promise<BillGlance | null> {
  const row: Row | null = await prisma.bill.findFirst({ where: { organizationId: orgId, id }, select: SELECT })
  return row && glance(row)
}

/** The document that has already taken a bill; null — it is free. */
const takenBy = (db: Tx, orgId: string, billId: string): Promise<{ id: string; number: string } | null> =>
  db.erpDocument.findFirst({ where: { organizationId: orgId, billId, state: { not: "marked" } }, select: { id: true, number: true } })

export async function fillFromBill(orgId: string, id: string): Promise<BillGlance> {
  const row: Row | null = await prisma.bill.findFirst({ where: { organizationId: orgId, id }, select: SELECT })
  if (!row) throw new ErpRefusal("BILL_NOT_FOUND", 404, { field: "billId" })
  if (row.currency.toUpperCase() !== BOOK_CURRENCY) throw new ErpRefusal("BILL_CURRENCY", 409, { currency: row.currency })
  const taken = await takenBy(prisma, orgId, id)
  if (taken) throw new ErpRefusal("BILL_TAKEN", 409, { document: taken.id, number: taken.number })
  return glance(row)
}
/** The bill, held until its document is written: two people pressing at once make one document. */
export async function holdBill(tx: Tx, orgId: string, id: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS "held" FROM "bills" WHERE "organizationId" = ${orgId} AND "id" = ${id} FOR NO KEY UPDATE`
  const taken = await takenBy(tx, orgId, id)
  if (taken) throw new ErpRefusal("BILL_TAKEN", 409, { document: taken.id, number: taken.number })
}

const WAITING = 12
/**
 * The bills no document has taken yet, the newest first: in manats, neither a draft nor cancelled. A bill of an e-qaimə whose goods have been
 * received is not a second debt.
 */
export async function waitingBills(orgId: string): Promise<{ bills: BillGlance[]; more: boolean }> {
  const taken: { billId: string | null; eqaimeId: string | null }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: "receipt", state: { not: "marked" }, OR: [{ billId: { not: null } }, { eqaimeId: { not: null } }] }, select: { billId: true, eqaimeId: true },
  })
  const rows: Row[] = await prisma.bill.findMany({
    where: { organizationId: orgId, currency: BOOK_CURRENCY, status: { notIn: ["draft", "cancelled"] }, id: { notIn: taken.flatMap((one) => one.billId ?? []) }, NOT: { eQaime: { is: { id: { in: taken.flatMap((one) => one.eqaimeId ?? []) } } } } },
    select: SELECT, orderBy: [{ issueDate: "desc" }, { id: "asc" }], take: WAITING + 1,
  })
  return { bills: rows.slice(0, WAITING).map(glance), more: rows.length > WAITING }
}
