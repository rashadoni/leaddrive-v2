/** The sales «Выгрузка накладных» shows and packs (ERP card 036; rules E-10–E-11a). It writes nothing: the number the portal gives comes back by a person. */
import JSZip from "jszip"
import { logAudit, prisma } from "@/lib/prisma"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { wallClock } from "@/lib/erp/document-writes"
import { codedUnits, PACKAGE_LIMIT, packageFiles, packageGaps, type PackageGap, type PackageSale } from "@/lib/erp/eqaime-package"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import type { VatRate } from "@/lib/erp/nomenclature"
import { sheetNumber } from "@/lib/erp/operations"

const money = (value: unknown) => fromUnits(toUnits(String(value ?? "0"), SCALE.money), SCALE.money)

async function readSales(orgId: string, where: Record<string, unknown>, take: number): Promise<(PackageSale & { total: string; vat: string })[]> {
  const rows: { id: string; number: string; date: Date; legalEntityId: string; counterpartyId: string | null }[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind: "sale", state: "posted", ...where }, orderBy: [{ date: "asc" }, { number: "asc" }], take, select: { id: true, number: true, date: true, legalEntityId: true, counterpartyId: true },
  })
  const ids = rows.map((row) => row.id)
  const [entities, companies, lines] = (await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, voen: true } }),
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: rows.map((row) => row.counterpartyId ?? "") } }, select: { id: true, name: true, voen: true } }),
    prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: ids } }, orderBy: [{ documentId: "asc" }, { lineNo: "asc" }], select: { documentId: true, itemId: true, quantity: true, vatRate: true, vat: true, total: true } }),
  ])) as [{ id: string; voen: string }[], { id: string; name: string; voen: string | null }[], { documentId: string; itemId: string; quantity: unknown; vatRate: string; vat: unknown; total: unknown }[]]
  const items: { id: string; name: string; fullName: string | null; vatCode: string | null; unit: string | null }[] = await prisma.product.findMany({ where: { organizationId: orgId, id: { in: [...new Set(lines.map((line) => line.itemId))] } }, select: { id: true, name: true, fullName: true, vatCode: true, unit: true } })
  const entityOf = new Map(entities.map((row) => [row.id, row.voen])), partyOf = new Map(companies.map((row) => [row.id, row])), itemOf = new Map(items.map((row) => [row.id, row]))
  return rows.map((row) => {
    const party = partyOf.get(row.counterpartyId ?? "")
    const own = lines.filter((line) => line.documentId === row.id)
    const sumOf = (field: "total" | "vat") => fromUnits(own.reduce((sum, line) => sum + toUnits(money(line[field]), SCALE.money), 0n), SCALE.money)
    return {
      id: row.id, number: row.number, date: wallClock(row.date), ourVoen: entityOf.get(row.legalEntityId) ?? "", counterpartyId: row.counterpartyId ?? "", counterpartyName: party?.name ?? "", theirVoen: party?.voen ?? "", note: sheetNumber(row.number), total: sumOf("total"), vat: sumOf("vat"),
      lines: own.map((line) => {
        const item = itemOf.get(line.itemId)
        return { itemId: line.itemId, name: item?.fullName || item?.name || "", code: item?.vatCode ?? "", unit: item?.unit ?? "", quantity: String(line.quantity), vatRate: line.vatRate as VatRate, vat: String(line.vat), total: String(line.total) }
      }),
    }
  })
}
const unitsOf = async (orgId: string) => codedUnits((await prisma.erpUnit.findMany({ where: { organizationId: orgId }, select: { name: true, code: true } })) as { name: string; code: string }[])

export interface PackageRow { id: string; number: string; date: string; counterpartyId: string; counterpartyName: string; total: string; vat: string; gaps: PackageGap[] }
/** The posted sales of the period that have no number of the portal yet; `numbered` — how many have one. */
export async function listForPackage(orgId: string, asked: { legalEntityId: string; from: string; to: string }): Promise<{ sales: PackageRow[]; numbered: number; more: boolean }> {
  const date = { gte: new Date(`${asked.from}T00:00:00.000Z`), lte: new Date(`${asked.to}T23:59:59.000Z`) }
  const [sales, units, numbered] = await Promise.all([
    readSales(orgId, { legalEntityId: asked.legalEntityId, date, incomingNumber: "" }, PACKAGE_LIMIT + 1), unitsOf(orgId),
    prisma.erpDocument.count({ where: { organizationId: orgId, kind: "sale", state: "posted", legalEntityId: asked.legalEntityId, date, incomingNumber: { not: "" } } }) as Promise<number>,
  ])
  return {
    sales: sales.slice(0, PACKAGE_LIMIT).map((sale) => ({ id: sale.id, number: sale.number, date: sale.date, counterpartyId: sale.counterpartyId, counterpartyName: sale.counterpartyName, total: sale.total, vat: sale.vat, gaps: packageGaps(sale, units) })),
    numbered, more: sales.length > PACKAGE_LIMIT,
  }
}
/** The chosen sales as a ZIP; without «Только пакет» the file holds the package and, beside it, every invoice as a file of its own. */
export async function buildPackage(orgId: string, userId: string, ids: readonly string[], onlyPackage: boolean): Promise<Uint8Array> {
  const sales = await readSales(orgId, { id: { in: [...ids] } }, PACKAGE_LIMIT)
  if (sales.length !== new Set(ids).size) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const units = await unitsOf(orgId)
  const waiting = sales.filter((sale) => packageGaps(sale, units).length)
  if (waiting.length) throw new ErpRefusal("PACKAGE_NOT_READY", 409, { documents: waiting.map((sale) => sale.id) })
  const files = packageFiles(sales)
  const inside = new JSZip()
  for (const file of files) inside.file(file.path, file.text)
  const bytes = await inside.generateAsync({ type: "uint8array", compression: "DEFLATE" })
  await logAudit(orgId, "export", "erp_eqaime_package", sales[0].id, sales.map((sale) => sale.number).join(", ").slice(0, 200), { newValue: { documents: sales.length }, userId })
  if (onlyPackage) return bytes
  const whole = new JSZip()
  whole.file("paket.zip", bytes)
  for (const file of files.slice(1)) whole.file(`xml/${file.path}`, file.text)
  return whole.generateAsync({ type: "uint8array", compression: "DEFLATE" })
}
