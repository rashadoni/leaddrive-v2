import { dirname, join } from "node:path"
import { z } from "zod"

import { readPrivate } from "./zeytun-private-file"

/**
 * Zeytun's «Aptek Metro» shops (Pharmastore's metro-station chemists). 1C keeps
 * them as ONE counterparty, «Metro», with a contract per shop (Samir, 1C,
 * 2026-12-02 00:12: «они под одним именем сидят в системе как контрагент
 * Метро, у них разные договора»), so ListClients never names them, and the
 * line, the pharmacy cards and the 1C order knew none of the 14. An order for
 * one goes to AcceptOrderPharmstore with the shop's own GUID and `METRO: true`
 * («для аптек метро true а для других false», 2026-12-02 08:56).
 *
 * The list is Samir's file (Наименование, ZTN_Контрагент_Guid), kept as a
 * private file beside the line's grant — not in Git: the repository is public.
 *
 *   { "shops": [{ "guid": "<ZTN GUID>", "name": "Aptek Metro 28 May" }, …] }
 *
 * What reads it: the pharmacy cards (pharmacy-companies-load.ts) and the line
 * (zeytun-inbound-host.ts) add the shops to 1C's list; the 1C order
 * (erp-order.ts) sends `METRO: true` for exactly these GUIDs. No file: no shops.
 */
export const ZEYTUN_METRO_SHOPS_FILE = "zeytun-metro-shops.json"

/** Samir's list has 14; a file far longer is not that list. */
export const METRO_SHOPS_MAX = 50

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

const fileSchema = z.strictObject({
  shops: z.array(z.strictObject({
    guid: z.string().trim().toLowerCase().regex(GUID),
    name: z.string().trim().min(1).max(200),
  })).min(1).max(METRO_SHOPS_MAX),
}).refine((file) => new Set(file.shops.map((shop) => shop.guid)).size === file.shops.length, "duplicate_guid")

export type MetroShop = { guid: string; name: string }

export class MetroShopsError extends Error {
  constructor() { super("metro_shops_invalid"); this.name = "MetroShopsError" }
}

/** The shops of a parsed file; MetroShopsError for anything else. */
export function parseMetroShops(raw: unknown): MetroShop[] {
  const parsed = fileSchema.safeParse(raw)
  if (!parsed.success) throw new MetroShopsError()
  return parsed.data.shops
}

/**
 * The shops beside this grant file: none when there is no grant or no file,
 * MetroShopsError when the file is there and is not the list. A caller that
 * must not guess (the 1C order) refuses then; one that can go on without the
 * shops (the line) catches it.
 */
export async function readMetroShops(grantFile: string | undefined): Promise<MetroShop[]> {
  if (!grantFile) return []
  let raw: unknown
  try { raw = await readPrivate(join(dirname(grantFile), ZEYTUN_METRO_SHOPS_FILE), 16_384) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw new MetroShopsError()
  }
  return parseMetroShops(raw)
}

/** 1C's own pharmacies, then each shop 1C's list does not already name. */
export function withMetroShops<T extends { guid: string }>(pharmacies: readonly T[], shops: readonly MetroShop[], asPharmacy: (shop: MetroShop) => T): T[] {
  const listed = new Set(pharmacies.map((pharmacy) => pharmacy.guid.toLowerCase()))
  return [...pharmacies, ...shops.filter((shop) => !listed.has(shop.guid)).map(asPharmacy)]
}
