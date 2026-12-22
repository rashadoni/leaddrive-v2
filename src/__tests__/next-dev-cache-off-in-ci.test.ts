/**
 * The browser checks run on `next dev`. Its compile cache is off on a CI runner: saving it could stop the
 * server for good (next.config.ts, `turbopackFileSystemCacheForDev`). A developer's machine keeps it.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

async function devCache(ci: string | undefined): Promise<unknown> {
  vi.resetModules()
  vi.stubEnv("CI", ci)
  const { default: exported } = await import("../../next.config")
  const config = typeof exported === "function"
    ? await (exported as (phase: string, context: unknown) => unknown)("phase-development-server", { defaultConfig: {} })
    : exported
  return (config as { experimental?: Record<string, unknown> }).experimental?.turbopackFileSystemCacheForDev
}

describe("the dev server's compile cache", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("is off on a CI runner", async () => {
    expect(await devCache("true")).toBe(false)
  })

  it("stays on elsewhere", async () => {
    expect(await devCache(undefined)).toBe(true)
  })
})
