/**
 * The browser checks run on `next dev`. Its compile cache is off on a CI runner: saving it could stop the
 * server for good (next.config.ts, `turbopackFileSystemCacheForDev`). A developer's machine keeps it.
 * Its source maps are off there too: with them the attendance check outgrew the runner's memory.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

async function devSettings(ci: string | undefined): Promise<Record<string, unknown>> {
  vi.resetModules()
  vi.stubEnv("CI", ci)
  const { default: exported } = await import("../../next.config")
  const config = typeof exported === "function"
    ? await (exported as (phase: string, context: unknown) => unknown)("phase-development-server", { defaultConfig: {} })
    : exported
  return (config as { experimental?: Record<string, unknown> }).experimental ?? {}
}

describe("the dev server's compile cache and source maps", () => {
  afterEach(() => vi.unstubAllEnvs())

  const settings = (on: boolean) => ({ turbopackFileSystemCacheForDev: on, turbopackSourceMaps: on, turbopackInputSourceMaps: on })

  it("are off on a CI runner", async () => {
    expect(await devSettings("true")).toMatchObject(settings(false))
  })

  it("stay on elsewhere", async () => {
    expect(await devSettings(undefined)).toMatchObject(settings(true))
  })
})
