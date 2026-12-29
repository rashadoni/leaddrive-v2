/** The bodies of the price routes, read once (ERP card 047g). */
import { z } from "zod"
import type { ErpAsker } from "@/lib/erp/warehouse-rights"
import { rights, rightsOf } from "@/lib/erp/warehouse-rights"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { PRICE_BASES, PRICE_LIMITS, PRICE_STEPS } from "@/lib/erp/prices"

const id = z.string().min(1).max(64)
const price = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/).refine((text) => Number(text) > 0)
export const kindBody = z.object({ name: z.string().max(200), basis: z.enum(PRICE_BASES), percent: z.string().max(10), step: z.enum(PRICE_STEPS) }).strict()
export const pricesBody = z.object({ kindId: id, from: z.string().max(10), prices: z.array(z.object({ itemId: id, price: price.nullable() }).strict()).min(1).max(PRICE_LIMITS.items) }).strict()
export const previewBody = z.object({
  kindId: id, step: z.enum(PRICE_STEPS), percent: z.string().regex(/^-?\d{1,2}(\.\d{1,2})?$/),
  of: z.discriminatedUnion("what", [z.object({ what: z.literal("all") }).strict(), z.object({ what: z.literal("folder"), folderId: id }).strict(), z.object({ what: z.literal("receipt"), documentId: id }).strict(), z.object({ what: z.literal("items"), itemIds: z.array(id).min(1).max(PRICE_LIMITS.items) }).strict()]),
}).strict()
export const keepBody = z.object({ itemIds: z.array(id).min(1).max(PRICE_LIMITS.items) }).strict()
export const customerBody = z.object({ counterpartyId: id, kindId: id }).strict()

/** Prices of sale are shown to whoever sees them on a sale; what stays of them — to whoever sees what the goods were bought for. */
export function priceRights(asker: ErpAsker) {
  const may = rightsOf(asker)
  if (!may.salePrices) throw new ErpRefusal("PRICES_CLOSED", 403)
  const seesCost = rights(asker).seesCost
  return { seesCost, mayWrite: may.prices && seesCost, maySet: may.settings }
}
export function mayPrice(asker: ErpAsker) {
  const may = priceRights(asker)
  if (!may.mayWrite) throw new ErpRefusal("FORBIDDEN", 403)
  return may
}
