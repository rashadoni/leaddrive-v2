/**
 * What the output of a month really cost (ERP card 047b; rules B-511–B-515, B-517): the costs gathered on the workshop's account go to what was made — of a
 * group to the products of the group, those without a group to all of them —, by the planned sum; what stays in work stays on the account. A batch that has left
 * takes its share with it by how much of it left, and where it went into another product, that product costs so much more: the count goes round until nothing
 * changes. Pure: whole kopecks and thousandths, the last line takes the kopeck, so every sum agrees.
 */
import { share } from "@/lib/erp/cost-layers"

/** The account the costs were gathered on and the group beside it; "" — the costs of all the products (rule B-515). */
export interface Pool { account: string; itemGroupId: string }
/** What a report brought: a batch of a product, at its planned sum. */
export interface OutputBatch extends Pool { layerId: string; itemId: string; quantity: bigint; plan: bigint }
/** What stands on the account at the end of the month as if the output had not been taken off it: with what was in work at its start. */
export interface PoolCost extends Pool { cost: bigint }
/** A material written into one product (rule B-511a); it is a part of the pool's cost. */
export interface NamedCost extends Pool { itemId: string; amount: bigint }
/** «Незавершённое производство на конец месяца» (rule B-513). */
export interface Unfinished extends Pool { amount: bigint }
/** How much of a batch left by the end of the month and into what: `key` — whose line it is; `into` — the costs it became a part of. */
export interface GonePart { key: string; layerId: string; itemId: string; quantity: bigint; into: (Pool & { madeItemId: string }) | null }

export interface BatchCost extends OutputBatch { /** Of its own group, and of the costs of all the products. */ own: bigint; common: bigint }
export interface OutputCost {
  batches: BatchCost[]
  /** The share of the difference each part that left has taken, in the order they were asked. */
  gone: bigint[]
  /** What stays on the account: by the word of a person, or because nothing of the group was made (rules B-513, B-514). */
  stays: (PoolCost & { why: "unfinished" | "noOutput" })[]
  /** More was said to be in work than was spent, or the costs stand below nothing: counted as nothing left, and said. */
  wrong: (Pool & { code: "UNFINISHED_OVER" | "COSTS_BELOW" })[]
  /** False — products that go into one another did not come to rest; `restless` — which. */
  settled: boolean; restless: string[]
}

const poolKey = (pool: Pool) => `${pool.account}|${pool.itemGroupId}`
export const batchKey = (batch: { layerId: string; itemId: string }) => `${batch.layerId}|${batch.itemId}`
const sum = (values: readonly bigint[]) => values.reduce((all, one) => all + one, 0n)
/** A semi-finished product that goes back into itself comes to rest long before; a composition that never does is said (rule B-517). */
const ROUNDS = 200

/** `whole` by the weights, to the kopeck: the last that weighs anything takes the rest. Nothing weighs — by equal parts. */
export function divide(whole: bigint, weights: readonly bigint[]): bigint[] {
  const all = sum(weights)
  const by = all > 0n ? weights : weights.map(() => 1n), total = all > 0n ? all : BigInt(weights.length)
  const last = by.reduce((found, weight, index) => (weight > 0n ? index : found), -1)
  let left = whole
  return by.map((weight, index) => {
    if (index === last) return left
    const part = weight > 0n ? share(whole, weight, total) : 0n
    left -= part
    return part
  })
}

/** The costs of a pool on its batches: a material that names a product to that product, the rest by the planned sum — first by product, then by batch. */
function onto(cost: bigint, named: ReadonlyMap<string, bigint>, batches: readonly OutputBatch[]): Map<OutputBatch, bigint> {
  const items = [...new Set(batches.map((one) => one.itemId))]
  const own = items.map((itemId) => named.get(itemId) ?? 0n)
  const rest = cost - sum(own)
  // What stays in work took more than the unnamed costs: the named ones give up their part of it.
  const byName = rest < 0n ? divide(cost, own.map((one) => (one > 0n ? one : 0n))) : own
  const plans = items.map((itemId) => sum(batches.filter((one) => one.itemId === itemId).map((one) => one.plan)))
  const byPlan = rest < 0n ? items.map(() => 0n) : divide(rest, plans)
  const result = new Map<OutputBatch, bigint>()
  items.forEach((itemId, index) => {
    const mine = batches.filter((one) => one.itemId === itemId)
    divide(byName[index] + byPlan[index], mine.map((one) => one.plan)).forEach((part, at) => result.set(mine[at], part))
  })
  return result
}

/** What a batch's difference is to the parts that left it: by quantity, and when all of it has left — all of the difference (rule B-512). */
export function shareOfGone(difference: bigint, quantity: bigint, parts: readonly bigint[]): bigint[] {
  let gone = 0n, before = 0n
  return parts.map((part) => {
    gone += part
    const upTo = gone === quantity ? difference : share(difference, gone, quantity)
    const own = upTo - before
    before = upTo
    return own
  })
}

export function outputCost(month: { batches: readonly OutputBatch[]; costs: readonly PoolCost[]; named: readonly NamedCost[]; unfinished: readonly Unfinished[]; gone: readonly GonePart[] }): OutputCost {
  const { batches } = month
  const groups = new Map<string, OutputBatch[]>(), accounts = new Map<string, OutputBatch[]>()
  for (const one of batches) {
    groups.set(poolKey(one), [...(groups.get(poolKey(one)) ?? []), one])
    accounts.set(one.account, [...(accounts.get(one.account) ?? []), one])
  }
  // Costs without a group belong to everything made on that account; a product without a group is served by them too.
  const servedBy = (pool: Pool) => (pool.itemGroupId ? groups.get(poolKey(pool)) : accounts.get(pool.account)) ?? []
  const pools = new Map<string, PoolCost>()
  for (const one of month.costs) pools.set(poolKey(one), { ...one, cost: (pools.get(poolKey(one))?.cost ?? 0n) + one.cost })
  for (const one of month.gone) if (one.into && !pools.has(poolKey(one.into))) pools.set(poolKey(one.into), { account: one.into.account, itemGroupId: one.into.itemGroupId, cost: 0n })
  const inWork = new Map<string, bigint>()
  for (const one of month.unfinished) inWork.set(poolKey(one), (inWork.get(poolKey(one)) ?? 0n) + one.amount)
  const ofBatch = new Map<string, number[]>()
  month.gone.forEach((one, index) => ofBatch.set(batchKey(one), [...(ofBatch.get(batchKey(one)) ?? []), index]))
  const quantities = new Map<string, bigint>()
  for (const one of batches) quantities.set(batchKey(one), (quantities.get(batchKey(one)) ?? 0n) + one.quantity)

  const count = (fed: readonly bigint[]) => {
    const own = new Map<OutputBatch, bigint>(), common = new Map<OutputBatch, bigint>()
    const stays: OutputCost["stays"] = [], wrong: OutputCost["wrong"] = []
    for (const [key, pool] of pools) {
      const served = servedBy(pool)
      const fedHere = month.gone.reduce((all, one, index) => (one.into && poolKey(one.into) === key ? all + fed[index] : all), 0n)
      let cost = pool.cost + fedHere
      if (!served.length) {
        if (cost !== 0n) stays.push({ ...pool, cost, why: "noOutput" })
        continue
      }
      if (cost < 0n) { wrong.push({ account: pool.account, itemGroupId: pool.itemGroupId, code: "COSTS_BELOW" }); continue }
      const asked = inWork.get(key) ?? 0n, left = asked > cost ? cost : asked
      if (asked > cost) wrong.push({ account: pool.account, itemGroupId: pool.itemGroupId, code: "UNFINISHED_OVER" })
      if (left > 0n) stays.push({ ...pool, cost: left, why: "unfinished" })
      cost -= left
      const named = new Map<string, bigint>()
      for (const one of month.named) if (poolKey(one) === key) named.set(one.itemId, (named.get(one.itemId) ?? 0n) + one.amount)
      month.gone.forEach((one, index) => { if (one.into?.madeItemId && poolKey(one.into) === key) named.set(one.into.madeItemId, (named.get(one.into.madeItemId) ?? 0n) + fed[index]) })
      const parts = onto(cost, named, served)
      for (const [batch, part] of parts) (pool.itemGroupId ? own : common).set(batch, part)
    }
    const costed = batches.map((one): BatchCost => ({ ...one, own: own.get(one) ?? 0n, common: common.get(one) ?? 0n }))
    const difference = new Map<string, bigint>()
    for (const one of costed) difference.set(batchKey(one), (difference.get(batchKey(one)) ?? 0n) + one.own + one.common - one.plan)
    const gone = month.gone.map(() => 0n)
    for (const [key, at] of ofBatch) shareOfGone(difference.get(key) ?? 0n, quantities.get(key) ?? 1n, at.map((index) => month.gone[index].quantity)).forEach((part, order) => { gone[at[order]] = part })
    return { batches: costed, gone, stays, wrong }
  }
  let fed = month.gone.map(() => 0n), round = count(fed)
  const same = (a: readonly bigint[], b: readonly bigint[]) => month.gone.every((one, index) => !one.into || a[index] === b[index])
  let turns = 0
  while (!same(fed, round.gone) && turns < ROUNDS) {
    turns += 1
    fed = round.gone
    round = count(fed)
  }
  const settled = same(fed, round.gone)
  return { ...round, settled, restless: settled ? [] : [...new Set(month.gone.flatMap((one, index) => (one.into && fed[index] !== round.gone[index] ? [one.itemId] : [])))] }
}

// «Калькуляция себестоимости» (rule B-516): what each product's cost is made of

/** «Материалы», what was paid to people, everything else, and what was in work when the month began. */
export const COST_SORTS = ["material", "people", "other", "before"] as const
export type CostSort = (typeof COST_SORTS)[number]
/** One thing the workshop spent: by the group it stands beside, "" — of all the products; `madeItemId` — of one product. */
export interface CostLine extends Pool { key: string; sort: CostSort; madeItemId: string; quantity: bigint; amount: bigint }
/** The part of a line that went into a product. */
export interface CostPiece { key: string; quantity: bigint; amount: bigint }

/**
 * The cost of each product by the lines it was gathered from: a line written into a product is its own, the others are shared as their pool was — by what the
 * product has taken of it. The pieces add up to the cost of the product to the kopeck; the last line takes it.
 */
export function calculationOf(cost: Pick<OutputCost, "batches">, lines: readonly CostLine[]): Map<string, CostPiece[]> {
  const pieces = new Map<string, Map<string, CostPiece>>()
  const add = (itemId: string, key: string, quantity: bigint, amount: bigint) => {
    if (quantity === 0n && amount === 0n) return
    const own = pieces.get(itemId) ?? new Map<string, CostPiece>()
    const one = own.get(key)
    own.set(key, { key, quantity: (one?.quantity ?? 0n) + quantity, amount: (one?.amount ?? 0n) + amount })
    pieces.set(itemId, own)
  }
  const pools = [...new Map(lines.map((one) => [poolKey(one), { account: one.account, itemGroupId: one.itemGroupId }])).values()]
  for (const pool of pools) {
    const served = cost.batches.filter((one) => one.account === pool.account && (!pool.itemGroupId || one.itemGroupId === pool.itemGroupId))
    const items = [...new Set(served.map((one) => one.itemId))]
    const here = lines.filter((one) => poolKey(one) === poolKey(pool))
    const direct = (itemId: string) => here.filter((one) => one.madeItemId === itemId)
    const shared = here.filter((one) => !one.madeItemId || !items.includes(one.madeItemId)), whole = sum(shared.map((one) => one.amount))
    for (const itemId of items) {
      const taken = sum(served.filter((one) => one.itemId === itemId).map((one) => (pool.itemGroupId ? one.own : one.common)))
      const own = direct(itemId), named = sum(own.map((one) => one.amount))
      // What stayed in work took a part of the lines written into the product too: they are said in the measure they were taken.
      const less = named > taken && named > 0n
      let left = taken
      for (const [index, one] of own.entries()) {
        const last = less && index === own.length - 1
        const amount = last ? left : less ? share(one.amount, taken, named) : one.amount
        add(itemId, one.key, less ? share(one.quantity, taken, named) : one.quantity, amount)
        left -= amount
      }
      if (left === 0n) continue
      if (whole === 0n) { add(itemId, shared[0]?.key ?? "", 0n, left); continue }
      const rest = left
      shared.forEach((one, index) => {
        const amount = index === shared.length - 1 ? left : share(one.amount, rest, whole)
        add(itemId, one.key, share(one.quantity, rest, whole), amount)
        left -= amount
      })
    }
  }
  return new Map([...pieces].map(([itemId, own]) => [itemId, [...own.values()]]))
}
