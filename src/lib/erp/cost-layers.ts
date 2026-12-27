/**
 * What goods cost when they leave (ERP card 025; rules B-501a, B-508, B-704, A-19a): «По ФИФО» — the batch that came
 * first goes first. A batch is the document that brought it; it has a quantity and a sum, no price of its own.
 * Part of a batch takes its share of the sum that is left, to the kopeck, and the last part takes all of it.
 */

import type { DocumentKind, ReturnKind } from "@/lib/erp/documents"

/**
 * Whether a document of this day carries a cost: from «Учёт себестоимости ведётся с» on (rule B-112). The opening stock
 * stands on the last day before the start and is what the start begins with.
 */
export function carriesCost(from: string | null, kind: DocumentKind | ReturnKind, date: string): boolean {
  if (!from) return false
  const day = date.slice(0, 10)
  if (day >= from) return true
  return kind === "opening" && day === new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
}

/** What is left of a batch at a moment, in whole units of the quantity and in kopecks; batches come in the order of their day. */
export interface Layer { layerId: string; quantity: bigint; amount: bigint }
/** `layerId` "" — there was no batch to take from: the goods leave by quantity, their cost is not known. */
export interface Taken { layerId: string; quantity: bigint; amount: bigint }

/** amount × part / whole, half a kopeck away from zero. */
export function share(amount: bigint, part: bigint, whole: bigint): bigint {
  const twice = 2n * amount * part
  const sign = twice < 0n ? -1n : 1n
  return (twice + sign * whole) / (2n * whole)
}

export function takeFromLayers(layers: readonly Layer[], quantity: bigint): Taken[] {
  const taken: Taken[] = []
  let left = quantity
  for (const layer of layers) {
    if (left <= 0n) break
    // A batch taken below nothing by a document of an earlier day waits until the later ones are posted again.
    if (layer.quantity <= 0n) continue
    const part = left < layer.quantity ? left : layer.quantity
    taken.push({ layerId: layer.layerId, quantity: part, amount: part === layer.quantity ? layer.amount : share(layer.amount, part, layer.quantity) })
    left -= part
  }
  if (left > 0n) taken.push({ layerId: "", quantity: left, amount: 0n })
  return taken
}
/** What the batches hold once this was taken. */
export function leftOf(layers: readonly Layer[], taken: readonly Taken[]): Layer[] {
  const gone = new Map(taken.map((part) => [part.layerId, part]))
  return layers.map((layer) => {
    const part = gone.get(layer.layerId)
    return part ? { ...layer, quantity: layer.quantity - part.quantity, amount: layer.amount - part.amount } : layer
  })
}
