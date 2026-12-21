import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import { MetroShopsError, parseMetroShops, readMetroShops, withMetroShops } from "@/lib/voice-agent/pharmacy/zeytun-metro-shops"

/**
 * Zeytun's «Aptek Metro» shops: one 1C counterparty with a contract each, so
 * ListClients never names them, and their list is Samir's file kept beside the
 * line's grant (2026-12-02). Synthetic GUIDs and names.
 */
const SHOP = { guid: "11111111-2222-4333-8444-555555555555", name: "Aptek Metro Sınaq 1" }
const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function grantBeside(file?: string) {
  const root = await mkdtemp(join(tmpdir(), "metro-shops-")); roots.push(root)
  if (file !== undefined) await writeFile(join(root, "zeytun-metro-shops.json"), file, { mode: 0o600 })
  return join(root, "grant.json")
}

describe("Zeytun's Metro shops", () => {
  it("reads the list as Samir gave it, GUIDs in lower case", () => {
    expect(parseMetroShops({ shops: [{ guid: " 11111111-2222-4333-8444-555555555555 ", name: " Aptek Metro Sınaq 1 " },
      { guid: "AAAAAAAA-2222-4333-8444-555555555555", name: "Aptek Metro Sınaq 2" }] })).toEqual([
      SHOP, { guid: "aaaaaaaa-2222-4333-8444-555555555555", name: "Aptek Metro Sınaq 2" }])
  })

  it("takes nothing that is not that list", () => {
    for (const bad of [null, [], {}, { shops: [] }, { shops: [{ guid: "not-a-guid", name: "x" }] }, { shops: [{ ...SHOP, name: " " }] },
      { shops: [SHOP, { ...SHOP, name: "twice" }] }, { shops: [SHOP], extra: 1 }, { shops: [{ ...SHOP, phone: "+994500000000" }] },
      { shops: Array.from({ length: 51 }, (_, i) => ({ guid: `11111111-2222-4333-8444-${String(i).padStart(12, "0")}`, name: `S ${i}` })) }]) {
      expect(() => parseMetroShops(bad), JSON.stringify(bad).slice(0, 80)).toThrow(MetroShopsError)
    }
  })

  it("is none without a grant or a file, and an error for a file that is not the list", async () => {
    expect(await readMetroShops(undefined)).toEqual([])
    expect(await readMetroShops(await grantBeside())).toEqual([])
    expect(await readMetroShops(await grantBeside(JSON.stringify({ shops: [SHOP] })))).toEqual([SHOP])
    await expect(readMetroShops(await grantBeside("{not json"))).rejects.toThrow(MetroShopsError)
  })

  it("adds to 1C's list only the shops it does not name", () => {
    const listed = [{ guid: "11111111-2222-4333-8444-555555555555", name: "1C's own name" }]
    const other = { guid: "aaaaaaaa-2222-4333-8444-555555555555", name: "Aptek Metro Sınaq 2" }
    expect(withMetroShops(listed, [SHOP, other], (shop) => shop)).toEqual([...listed, other])
  })
})
