/**
 * The catalogue of what a connected assistant may read (src/lib/mcp/section-list.ts), against the routes themselves:
 * every module of the CRM is in it, and nothing in it goes round the CRM's own check of the person.
 */
import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {}, logAudit: vi.fn() }))

import { actingMayWrite, actingPerson, readAsPerson, writeAsPerson } from "@/lib/acting-person"
import { MCP_MODULES } from "@/lib/mcp/company-modules"
import { MODULE_SECTIONS } from "@/lib/mcp/section-list"
import { isWithdrawnCrmPath } from "@/lib/crm-product-availability"
import { GROUP_MODULE_IDS } from "@/lib/modules"
import { resolveModuleFromPath } from "@/lib/permissions"

const GUARDS = ["withRlsAuth", "withRls", "withRouteFieldRlsAuth", "withRouteFieldWebRlsAuth", "withMtmRlsAuth", "withMtmAttendanceAuth", "withVoiceQueueReadAuth"]
const entries = Object.entries(MODULE_SECTIONS).flatMap(([module, list]) => list.map((entry) => ({ module, path: entry[0], load: entry[2], more: entry[3] })))
const fileOf = (one: (typeof entries)[number]) => `src/app/api/${one.more?.outsideV1 ? "" : "v1/"}${one.path}/route.ts`
const getOf = (source: string) => source.split(/(?=export (?:const|async function) (?:GET|POST|PUT|PATCH|DELETE)\b)/).find((part) => /^export (const|async function) GET\b/.test(part)) ?? ""

describe("the sections an assistant may read", () => {
  it("covers every module of the CRM, and the administrator can close each of them", () => {
    for (const id of [...GROUP_MODULE_IDS, "personnel", "ai"] as const) expect(MODULE_SECTIONS[id]?.length, id).toBeGreaterThan(0)
    expect(Object.keys(MODULE_SECTIONS).sort()).toEqual([...MCP_MODULES].sort())
    expect(new Set(entries.map((one) => one.path)).size).toBe(entries.length)
    // One entry is not a module: the owner found the boards listed without their cards (2026-12-26).
    for (const path of ["tasks", "warehouse/documents/[kind]/[id]", "accounting/payments/[kind]/[id]", "mtm/attendance/positions", "social/brands"]) expect(entries.map((one) => one.path)).toContain(path)
  })

  it.each(entries.map((one) => [one.path, one] as const))("%s is a guarded read of its own route", (_path, one) => {
    expect(existsSync(fileOf(one))).toBe(true)
    expect(isWithdrawnCrmPath(fileOf(one).slice("src/app".length))).toBe(false)
    expect(one.load.toString()).toContain(one.path)
    const get = getOf(readFileSync(fileOf(one), "utf8"))
    const guard = get.match(/^export const GET\s*=\s*(\w+)/)?.[1]
    expect(GUARDS, `${one.path} answers without a guard this list knows`).toContain(guard)
    // `withRls` asks the role by the path alone: a path that names no module needs its scope here.
    if (guard === "withRls") expect(resolveModuleFromPath(`/api/v1/${one.path.replace(/\[\w+\]/, "x")}`) ?? one.more?.scope).toBeTruthy()
    expect(one.path).not.toMatch(/export|download|\/pdf|token|secret|credential|api-keys|webhook|integrations|^channels|oauth/)
  })
})

describe("reading as a person already proven", () => {
  const person = { id: "u", organizationId: "o", role: "sales", email: "", name: "", hiddenModules: [], hiddenChannelConfigIds: [], settingsSections: [] }

  it("is for a GET alone, and ends with it", async () => {
    expect(() => readAsPerson(person, new Request("https://crm.example/x", { method: "POST" }), async () => 1)).toThrow()
    expect(() => readAsPerson({ ...person, organizationId: "" }, new Request("https://crm.example/x"), async () => 1)).toThrow()
    expect(await readAsPerson(person, new Request("https://crm.example/x"), async () => actingPerson()?.id)).toBe("u")
    expect(actingPerson()).toBeUndefined()
  })

  it("is never taken from what a request says: only MCP Connect calls it", async () => {
    const { execFileSync } = await import("node:child_process")
    const users = execFileSync("grep", ["-rlE", "readAsPerson\\(", "src/lib", "src/app"], { encoding: "utf8" }).trim().split("\n").sort()
    expect(users).toEqual(["src/lib/mcp/sections.ts"])
  })

  it("writes with the one request the person confirmed, and with no other", async () => {
    const post = () => new Request("https://crm.example/x", { method: "POST" })
    const confirmed = post()
    expect(await writeAsPerson(person, confirmed, async () => [actingPerson()?.id, actingMayWrite(confirmed), actingMayWrite(post())])).toEqual(["u", true, false])
    expect(await readAsPerson(person, new Request("https://crm.example/x"), async () => actingMayWrite(confirmed))).toBe(false)
    expect(actingMayWrite(confirmed)).toBe(false)
    for (const method of ["GET", "DELETE", "HEAD"]) expect(() => writeAsPerson(person, new Request("https://crm.example/x", { method }), async () => 1), method).toThrow()
    const { execFileSync } = await import("node:child_process")
    const users = (what: string) => execFileSync("grep", ["-rlE", what, "src/lib", "src/app"], { encoding: "utf8" }).trim().split("\n").sort()
    expect(users("writeAsPerson[<(]")).toEqual(["src/lib/acting-person.ts", "src/lib/mcp/write-kit.ts"])
    expect(users("sendAsPerson\\(").every((file) => file.startsWith("src/lib/mcp/write-"))).toBe(true)
  })
})
