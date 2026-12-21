import { createHash } from "node:crypto"
import { join } from "node:path"
import { z } from "zod"

import { EXTRA_LINE_GRANT_FILE, extraLineFolders } from "./line-folders"
import { inboundPilotConfigSchema, isLineGrant } from "./zeytun-inbound-pilot"
import { readPrivate } from "./zeytun-private-file"
import { ZeytunSnapshotStore } from "./zeytun-snapshot-store"

/**
 * A demo line's catalog (owner, 2026-12-13: the demo organization shows how
 * orders are taken by phone «не заходя к реальному клиенту, не показывая их
 * рабочие процессы»). A demo line has no 1C of its own, and the real client's
 * price list must not be read out to somebody else's prospects. So its catalog
 * is made here: the products of another line's newest snapshot — medicine
 * names are nobody's secret — with every price and every stock figure replaced.
 *
 * Asked for by a private file in the demo line's folder (`demo-catalog.json`,
 * beside its grant) naming the snapshot to take the products from. The result
 * is saved as the demo line's own snapshot, under its grant's `approvedSource`,
 * and from there on the line reads it as any line reads its catalog.
 *
 * The new figures are a function of the product and the demo organization
 * alone: a product costs the same on every call and after every refresh, as a
 * real price list would. Nothing is ever written to the snapshot it reads.
 */
export const DEMO_CATALOG_FILE = "demo-catalog.json"
const id = z.string().trim().min(1).max(128)
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const demoCatalogSchema = z.strictObject({
  version: z.literal(1),
  /** The snapshot the products come from: another line's `approvedSource`. */
  source: z.strictObject({ organizationId: id, scopeKey: hash }),
})

/** A demo snapshot older than this is made again even when its source did not change: the line reads no catalog older than a day. */
const REMAKE_AFTER_MS = 6 * 60 * 60_000

async function readOptional(path: string): Promise<unknown | null> {
  try { return await readPrivate(path, 16_384) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

const seedOf = (organizationId: string, productGuid: string) =>
  createHash("sha256").update(`${organizationId}\n${productGuid.toLowerCase()}`).digest().readUInt32BE(0)
/** Another price for the product: 80–130 % of the source's, in whole qəpik; nothing stays free that was not. */
function demoPrice(price: unknown, seed: number): unknown {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return price
  return Math.max(0.01, Math.round(price * (0.8 + (seed % 5001) / 10_000) * 100) / 100)
}

/** The source's goods with other prices and stock, as the same 1C answer. */
export function demoCatalogPayload(payload: Uint8Array, organizationId: string): Buffer {
  const body = JSON.parse(Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength).toString("utf8")) as
    { data?: { goods?: unknown } } | null
  const goods = body?.data?.goods
  if (!Array.isArray(goods) || !goods.length) throw new Error("demo_catalog_source_invalid")
  for (const row of goods as Array<Record<string, unknown> | null>) {
    if (!row || typeof row !== "object") continue
    const product = row["Номенклатура"] as { Guid?: unknown; МассивСроков?: unknown } | null
    const guid = product?.Guid
    // The batches carry the real client's stock (since 2026-12-14).
    if (product && typeof product === "object") delete product.МассивСроков
    const seed = seedOf(organizationId, typeof guid === "string" ? guid : "")
    row["Цена"] = demoPrice(row["Цена"], seed)
    if (row["РеферентЦена"] !== undefined) row["РеферентЦена"] = demoPrice(row["РеферентЦена"], seed)
    // In stock, as everything 1C exports is: 5 to 94 of its unit.
    if (typeof row["Количество"] === "number") row["Количество"] = 5 + (seed >>> 8) % 90
  }
  return Buffer.from(JSON.stringify(body), "utf8")
}

export type DemoCatalogResult = { line: string
  outcome: "made" | "fresh" | "no_source" | "not_configured" | "invalid_configuration" | "failed" }

/**
 * One tick for every demo line: make its catalog again when the source was
 * observed anew or the demo one is getting old. Looks at snapshot headers only
 * unless there is something to make; a line without `demo-catalog.json` is not
 * a demo line and is not listed.
 */
export async function refreshDemoCatalogs(env: { grantFile?: string; cacheDir?: string } = {
  grantFile: process.env.ZEYTUN_INBOUND_PILOT_FILE, cacheDir: process.env.ZEYTUN_CACHE_DIR,
}, now: () => number = Date.now): Promise<DemoCatalogResult[]> {
  if (!env.grantFile || !env.cacheDir) return []
  const results: DemoCatalogResult[] = []
  for (const { name: line, folder } of await extraLineFolders(env.grantFile)) {
    try {
      const asked = await readOptional(join(folder, DEMO_CATALOG_FILE))
      if (asked === null) continue
      const demo = demoCatalogSchema.safeParse(asked)
      const grant = inboundPilotConfigSchema.safeParse(await readOptional(join(folder, EXTRA_LINE_GRANT_FILE)))
      if (!grant.success || !isLineGrant(grant.data)) { results.push({ line, outcome: "not_configured" }); continue }
      const target = grant.data.approvedSource
      // Snapshots are files named by their scope alone: a demo catalog with its source's scope, or in
      // its source's organization, would be written over the catalog it was made from.
      if (!demo.success || demo.data.source.scopeKey === target.scopeKey || demo.data.source.organizationId === target.organizationId) {
        results.push({ line, outcome: "invalid_configuration" }); continue
      }
      const from = new ZeytunSnapshotStore(env.cacheDir, demo.data.source.organizationId, demo.data.source.scopeKey)
      const to = new ZeytunSnapshotStore(env.cacheDir, target.organizationId, target.scopeKey)
      const [head, have] = await Promise.all([from.peek(), to.peek()])
      if (!head) { results.push({ line, outcome: "no_source" }); continue }
      const madeAt = have ? Date.parse(have.observedAt) : NaN
      if (Number.isFinite(madeAt) && Date.parse(head.observedAt) <= madeAt && now() - madeAt < REMAKE_AFTER_MS) {
        results.push({ line, outcome: "fresh" }); continue
      }
      const source = await from.load()
      if (!source || source.context.source !== "live") { results.push({ line, outcome: "no_source" }); continue }
      const payload = demoCatalogPayload(source.payload, target.organizationId)
      await to.save({ payload, version: createHash("sha256").update(payload).digest("hex"),
        context: { organizationId: target.organizationId, observedAt: new Date(now()).toISOString(), source: "live" } })
      results.push({ line, outcome: "made" })
    } catch (error) {
      // The kind of failure only: nothing of a grant or a catalog is printed.
      console.warn("[line-demo-catalog] not made", JSON.stringify({ line, error: error instanceof Error ? error.name : typeof error }))
      results.push({ line, outcome: "failed" })
    }
  }
  return results
}
