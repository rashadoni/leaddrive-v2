import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { runInNewContext } from "node:vm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { messagesUnderStaffDrive } from "@/lib/brand-messages"

/**
 * The browser's catalog is built section by section (scripts/build/catalog-by-section-loader.cjs). What must hold: the same
 * words as the file, in every language, and a section nobody read stays text. Checked through the rule of next.config.ts in
 * a real webpack, because a rule that matches nothing looks exactly like one that works.
 */
const require = createRequire(import.meta.url)
const { webpack } = require("next/dist/compiled/webpack/webpack") as { webpack: (config: unknown, done: (error: Error | null, stats: { hasErrors(): boolean; toString(options: string): string }) => void) => void }
const LOCALES = ["ru", "az", "en"] as const
const file = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as Record<string, unknown>

// The plugins around the config add their own rules; only ours is asked about.
vi.mock("next-intl/plugin", () => ({ default: () => (config: unknown) => config }))
vi.mock("@serwist/next", () => ({ default: () => (config: unknown) => config }))
vi.mock("@sentry/nextjs", () => ({ withSentryConfig: (config: unknown) => config }))

let dir = ""
const build = async (isServer: boolean) => {
  const config = (await import("../../next.config")).default as unknown as { webpack: (config: unknown, options: unknown) => { module: { rules: unknown[] } } }
  const ours = config.webpack({ module: { rules: [] }, resolve: {}, plugins: [] }, { isServer, dev: false, dir: process.cwd(), nextRuntime: undefined, buildId: "t", config: {}, webpack: {} })
  const entry = path.join(dir, "components", "intl-catalog-provider.tsx")
  const out = path.join(dir, isServer ? "server" : "browser")
  await new Promise<void>((resolve, reject) => webpack({
    mode: "production", target: "node", optimization: { minimize: false }, context: dir, entry, output: { path: out, filename: "out.js", library: { type: "commonjs2" } },
    module: { rules: (ours.module.rules as Array<{ use?: unknown }>).filter((rule) => JSON.stringify(rule.use ?? "").includes("catalog-by-section")) },
  }, (error, stats) => error || stats.hasErrors() ? reject(error ?? new Error(stats.toString("errors-only"))) : resolve()))
  const sandbox = { module: { exports: {} as Record<string, Record<string, unknown>> }, JSON: { parse: vi.fn(JSON.parse) } }
  runInNewContext(readFileSync(path.join(out, "out.js"), "utf8"), sandbox)
  return { catalogs: sandbox.module.exports, parse: sandbox.JSON.parse }
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "catalog-"))
  mkdirSync(path.join(dir, "components"))
  writeFileSync(path.join(dir, "components", "intl-catalog-provider.tsx"), LOCALES.map((locale) => `export { default as ${locale} } from ${JSON.stringify(path.resolve(`messages/${locale}.json`))}`).join("\n"))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe("the catalog the browser gets", () => {
  it("says in every language what the file says, and builds a section only when it is read", async () => {
    const { catalogs, parse } = await build(false)
    expect(parse).not.toHaveBeenCalled()
    void catalogs.ru.nav
    void catalogs.ru.nav
    expect(parse).toHaveBeenCalledTimes(1)
    for (const locale of LOCALES) expect(JSON.stringify(catalogs[locale]), locale).toBe(JSON.stringify(file(locale)))
  }, 60_000)

  it("leaves the server the plain file", async () => {
    const { catalogs } = await build(true)
    expect(Object.getOwnPropertyDescriptor(catalogs.ru, "nav")?.get).toBeUndefined()
  }, 60_000)

  it("is renamed for StaffDrive a section at a time as well", () => {
    const read: string[] = []
    const source = Object.defineProperties({}, {
      nav: { enumerable: true, get: () => { read.push("nav"); return { a: "CRM" } } },
      erp: { enumerable: true, get: () => { read.push("erp"); return { b: "CRM" } } },
    }) as Record<"nav" | "erp", Record<string, string>>
    const renamed = messagesUnderStaffDrive(source, "en")
    expect(read).toEqual([])
    expect(renamed.nav.a).toBe("StaffDrive")
    expect(read).toEqual(["nav"])
  })
})
