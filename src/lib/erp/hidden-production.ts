/**
 * What a report of production says to someone whose profile does not show sums (ERP cards 023, 047a): how many of what, and never what it costs — the
 * planned price is then put by the program (rule B-498).
 */
import type { ErpRights } from "@/lib/erp/access"
import type { NewProduction, OrderStand, ProductionCard, ProductionFrame, ProductionGlance, ProductionStock, WorkshopHome } from "@/lib/erp/production-store"

const NONE = "0.00"
const glance = <G extends ProductionGlance>(one: G): G => ({ ...one, spent: null })
export const seenProductions = (documents: ProductionGlance[], may: ErpRights) => (may.cost ? documents : documents.map(glance))
export function seenProduction(card: ProductionCard, may: ErpRights): ProductionCard & { sums: boolean } {
  return may.cost ? { ...card, sums: true } : { ...glance(card), sums: false, costs: {}, lines: card.lines.map((line) => ({ ...line, price: "0", amount: NONE })) }
}
export const seenStock = (shown: ProductionStock, may: ErpRights): ProductionStock => (may.cost ? shown : { ...shown, costs: {}, batches: {} })
export function seenFrame(frame: ProductionFrame, may: ErpRights): ProductionFrame {
  if (may.cost) return frame
  const { source } = frame
  return { ...frame, costs: {}, batches: {}, source: source && { ...source, planned: { price: null, from: source.planned.from }, order: source.order && { ...source.order, unitPrice: may.salePrices ? source.order.unitPrice : null } } }
}
export const seenNew = (opened: NewProduction, may: ErpRights) => ({ ...opened, frame: seenFrame(opened.frame, may), sums: may.cost })
export const seenStand = (stand: OrderStand, may: ErpRights): OrderStand => (may.cost ? stand : { ...stand, costs: {} })
export const seenHome = (home: WorkshopHome, may: ErpRights): WorkshopHome & { sums: boolean } => ({ ...home, last: seenProductions(home.last, may), month: may.cost ? home.month : { ...home.month, spent: NONE }, sums: may.cost })
