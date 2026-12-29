import { prisma } from "@/lib/prisma"
import { rateOn, type VatRate } from "@/lib/erp/nomenclature"

/** «% НДС» of each item on the document's day, from the item's history; an item without one has 18 %. */
export async function ratesOn(orgId: string, ids: readonly string[], day: string): Promise<Map<string, VatRate>> {
  const rows: { productId: string; validFrom: Date | null; rate: string }[] = ids.length
    ? await prisma.erpItemVatRate.findMany({ where: { organizationId: orgId, productId: { in: [...new Set(ids)] } }, select: { productId: true, validFrom: true, rate: true } })
    : []
  const history = new Map<string, { validFrom: string | null; rate: VatRate }[]>()
  for (const row of rows) {
    const list = history.get(row.productId) ?? []
    list.push({ validFrom: row.validFrom ? row.validFrom.toISOString().slice(0, 10) : null, rate: row.rate as VatRate })
    history.set(row.productId, list)
  }
  return new Map(ids.map((id) => [id, rateOn(history.get(id) ?? [], day) ?? "18"]))
}
