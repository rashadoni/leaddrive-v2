/**
 * Hours on tasks (owner, 2026-12-13) against a real Postgres, through the real
 * route handlers: time written for a day with a note and corrected only by
 * whoever may, the week of one person, the report that names colleagues only
 * to those the boards' «Hesabatlar» are open for — on their own boards — and
 * the Excel file behind the same door.
 *
 * The clock stands still (Wednesday, 16 December 2026, 14:00 in Baku): weeks,
 * months and «ahead of today» are what is being checked.
 *
 * Runs in the same database gate as the task import (TASK_EXTERNAL_IMPORT_*).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL
if (!adminUrl && process.env.TASK_EXTERNAL_IMPORT_DB_GATE === "required") {
  throw new Error("TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL is required by the task import database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL
  if (!admin) return null
  const name = `task_time_${process.pid}`
  const url = new URL(admin)
  url.pathname = `/${name}`
  process.env.DATABASE_URL = url.toString()
  return { name, url: url.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

const ROOT = process.cwd()
const ORG = "org-time"
const FOREIGN = "org-foreign"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "task-time-schema-")), "schema.prisma")
  writeFileSync(file, stripped)
  return file
}
const request = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("hours on tasks on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let time!: typeof import("@/app/api/v1/tasks/[id]/time/route")
  let running!: typeof import("@/app/api/v1/tasks/time/running/route")
  let mine!: typeof import("@/app/api/v1/tasks/time/mine/route")
  let report!: typeof import("@/app/api/v1/tasks/time/report/route")
  let exported!: typeof import("@/app/api/v1/tasks/time/report/export/route")

  // auth() puts the user card's hidden modules on the session; so does this one.
  const as = (id: string, role = "sales", organizationId = ORG, hiddenModules: string[] = []) => {
    session.current = { user: { id, organizationId, role, email: `${id}@time.test`, name: id, hiddenModules } }
  }
  const call = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const on = (id: string) => ({ params: Promise.resolve({ id }) })
  const write = (task: string, body: unknown) => call(time.POST(request("POST", `/api/v1/tasks/${task}/time`, body), on(task)))
  const log = (task: string, minutes: number, day: string, note?: string) => write(task, { action: "log", minutes, day, ...(note ? { note } : {}) })
  const correct = (task: string, body: unknown) => call(time.PATCH(request("PATCH", `/api/v1/tasks/${task}/time`, body), on(task)))
  const week = (day = "") => call(mine.GET(request("GET", `/api/v1/tasks/time/mine${day ? `?day=${day}` : ""}`)))
  const read = (query = "") => call(report.GET(request("GET", `/api/v1/tasks/time/report${query}`)))
  type Row = { key: string | null; label: string | null; minutes: number; taskCount: number; overCount: number }
  const rowsOf = (res: { body: { data: { rows: Row[] } } }) => res.body.data.rows.map((row) => [row.label, row.minutes])

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    // The one-running-timer rule lives in its migration; this change's own migration must run over a table that has it all.
    prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env,
      'CREATE UNIQUE INDEX "task_time_entries_one_running_timer" ON "task_time_entries"("userId") WHERE "endedAt" IS NULL;'
      + readFileSync(path.join(ROOT, "prisma/migrations/20270212090000_task_time_reports/migration.sql"), "utf8"))
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-16T10:00:00Z") })
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    time = await import("@/app/api/v1/tasks/[id]/time/route")
    running = await import("@/app/api/v1/tasks/time/running/route")
    mine = await import("@/app/api/v1/tasks/time/mine/route")
    report = await import("@/app/api/v1/tasks/time/report/route")
    exported = await import("@/app/api/v1/tasks/time/report/export/route")
    await bypass(async () => {
      for (const id of [ORG, FOREIGN]) await prisma.organization.create({ data: { id, name: id, slug: id, modules: { crm: true, tasks: true, boards: true } } })
      const person = (id: string, role: string, organizationId = ORG, more: object = {}) =>
        prisma.user.create({ data: { id, organizationId, email: `${id}@time.test`, name: id, passwordHash: "-", role, isActive: true, ...more } })
      await person("admin", "admin")
      await person("sabina", "sales")
      await person("nazrin", "sales")
      await person("closed", "sales", ORG, { boardReportsHidden: true })
      await person("nocrm", "sales", ORG, { hiddenModules: ["crm"] })
      await person("stranger", "admin", FOREIGN)
      await prisma.division.create({ data: { id: "web", organizationId: ORG, key: "WEB", name: "Vebsayt" } })
      await prisma.division.create({ data: { id: "hr", organizationId: ORG, key: "HR", name: "Kadrlar" } })
      const full = { canView: true, canEdit: true, canCreateTask: true, canComment: true, canMoveToTodo: true, canMoveToInProgress: true, canMoveToTesting: true, canMoveToReview: true, canMoveBack: true }
      for (const userId of ["sabina", "nazrin", "closed", "nocrm"]) await prisma.boardPermission.create({ data: { organizationId: ORG, userId, divisionId: "web", ...full } })
      await prisma.company.create({ data: { id: "acme", organizationId: ORG, name: "Acme MMC" } })
      const task = (id: string, title: string, more: object) =>
        prisma.task.create({ data: { id, organizationId: ORG, taskKey: id.toUpperCase(), title, status: "in_progress", createdBy: "admin", ...more } })
      await task("site", "Sayt dizaynı", { divisionId: "web", assignedTo: "sabina", estimatedHours: 2, relatedType: "company", relatedId: "acme" })
      await task("ads", "Reklam mətni", { divisionId: "web", assignedTo: "nazrin" })
      await task("salary", "Maaş cədvəli", { divisionId: "hr", assignedTo: "admin" })
      await task("loose", "Lövhəsiz iş", { assignedTo: "sabina" })
    })
  }, 600_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
  }, 60_000)

  beforeEach(async () => {
    vi.setSystemTime(new Date("2026-12-16T10:00:00Z"))
    await bypass(async () => { await prisma.taskTimeEntry.deleteMany({}) })
    as("sabina")
  })

  it("time is written for a day with a note, in the organization's day, and never ahead of it", async () => {
    const res = await log("site", 90, "2026-12-14", "ikinci variant")
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    expect(res.body.data).toMatchObject({ totalMinutes: 90, today: "2026-12-16", entries: [{ day: "2026-12-14", minutes: 90, note: "ikinci variant", mayEdit: true, source: "manual" }] })

    // 21:30 UTC on the 16th is already the 17th in Baku: that day may be written, the 18th may not.
    vi.setSystemTime(new Date("2026-12-16T21:30:00Z"))
    expect((await log("site", 30, "2026-12-17")).body.data.entries[0]).toMatchObject({ day: "2026-12-17", minutes: 30 })
    const ahead = await log("site", 30, "2026-12-18")
    expect([ahead.status, ahead.body.code]).toEqual([400, "DAY_AHEAD"])
    expect((await log("site", 0, "2026-12-14")).status).toBe(400)
    expect((await log("site", 1441, "2026-12-14")).status).toBe(400)
    expect(await bypass(async () => prisma.taskTimeEntry.count({}))).toBe(2)
  })

  it("an entry is corrected and removed by whoever wrote it or an admin, and by nobody else", async () => {
    const id = (await log("site", 60, "2026-12-15")).body.data.entries[0].id as string
    const fixed = await correct("site", { entryId: id, minutes: 100, day: "2026-12-14", note: "düzəliş" })
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200)
    expect(fixed.body.data.entries[0]).toMatchObject({ id, minutes: 100, day: "2026-12-14", note: "düzəliş" })
    expect(await bypass(async () => prisma.taskTimeEntry.findUnique({ where: { id } }))).toMatchObject({ minutes: 100, editedBy: "sabina" })
    expect((await correct("site", { entryId: id, day: "2026-12-20" })).body.code).toBe("DAY_AHEAD")

    as("nazrin")
    const seen = await call(time.GET(request("GET", "/api/v1/tasks/site/time"), on("site")))
    expect(seen.body.data.entries[0]).toMatchObject({ id, mayEdit: false })
    expect((await correct("site", { entryId: id, minutes: 5 })).status).toBe(404)
    const remove = () => call(time.DELETE(request("DELETE", `/api/v1/tasks/site/time?entryId=${id}`), on("site")))
    expect((await remove()).status).toBe(404)
    as("stranger", "admin", FOREIGN)
    expect((await correct("site", { entryId: id, minutes: 5 })).status).toBe(404)
    expect(await bypass(async () => prisma.taskTimeEntry.findUnique({ where: { id } }))).toMatchObject({ minutes: 100 })

    as("admin", "admin")
    expect((await correct("site", { entryId: id, minutes: 45 })).body.data.entries[0]).toMatchObject({ minutes: 45, note: "düzəliş", user: { id: "sabina" } })
    expect((await remove()).status).toBe(200)
    expect(await bypass(async () => prisma.taskTimeEntry.count({}))).toBe(0)
  })

  it("a running timer is stopped from anywhere, once, and a forgotten one for as long as it really was", async () => {
    await write("site", { action: "start" })
    const now = await call(running.GET(request("GET", "/api/v1/tasks/time/running")))
    expect(now.body.data.running).toMatchObject({ task: { id: "site", title: "Sayt dizaynı" } })
    const entryId = now.body.data.running.id as string
    expect((await correct("site", { entryId, minutes: 5 })).body.code).toBe("TIMER_RUNNING")

    const stop = (body: object) => call(running.POST(request("POST", "/api/v1/tasks/time/running", { action: "stop", entryId, ...body })))
    as("nazrin")
    await stop({ minutes: 1 })
    expect(await bypass(async () => prisma.taskTimeEntry.findUnique({ where: { id: entryId } }))).toMatchObject({ endedAt: null })

    // Left on overnight: two presses at once, and the night is not written down as work.
    vi.setSystemTime(new Date("2026-12-17T06:00:00Z"))
    as("sabina")
    const both = await Promise.all([stop({ minutes: 150 }), stop({ minutes: 150 })])
    expect(both.map((res) => [res.status, res.body.data.running])).toEqual([[200, null], [200, null]])
    const rows = await bypass(async () => prisma.taskTimeEntry.findMany({}))
    expect(rows.map((row) => [row.minutes, row.endedAt?.toISOString()])).toEqual([[150, "2026-12-16T12:30:00.000Z"]])
  })

  it("the rows of «Vaxtım» keep their places when an amount is corrected", async () => {
    // Every hour written by hand for a past day stands at that day's noon, so the time alone does not order them.
    const entries: Record<string, string> = {}
    for (const task of ["site", "ads", "loose"]) entries[task] = (await log(task, 60, "2026-12-14")).body.data.entries[0].id
    const rows = async () => (await week()).body.data.tasks.map((task: { id: string }) => task.id)
    expect(await rows()).toEqual(["site", "ads", "loose"])
    expect((await correct("site", { entryId: entries.site, minutes: 90 })).status).toBe(200)
    expect((await correct("ads", { entryId: entries.ads, minutes: 45 })).status).toBe(200)
    expect(await rows()).toEqual(["site", "ads", "loose"])
  })

  it("«Vaxtım» is one's own week, Monday to Sunday, with the week before beside it", async () => {
    await log("site", 120, "2026-12-14")
    await log("site", 60, "2026-12-16")
    await log("loose", 30, "2026-12-13") // Sunday — last week's
    as("nazrin")
    await log("ads", 200, "2026-12-15")

    as("sabina")
    const res = (await week()).body.data
    expect(res).toMatchObject({ today: "2026-12-16", from: "2026-12-14", to: "2026-12-20", previousMinutes: 30, running: null })
    expect(res.entries.map((entry: { taskId: string; day: string; minutes: number }) => [entry.taskId, entry.day, entry.minutes])).toEqual([["site", "2026-12-14", 120], ["site", "2026-12-16", 60]])
    // Three hours on a task estimated at two.
    expect(res.tasks).toMatchObject([{ id: "site", title: "Sayt dizaynı", board: { name: "Vebsayt" }, overMinutes: 60 }])
    const before = (await week("2026-12-13")).body.data
    expect([before.from, before.entries.length, before.entries[0].taskId]).toEqual(["2026-12-07", 1, "loose"])
    expect((await week("2026-13-40")).status).toBe(400)
  })

  describe("«Vaxt hesabatı»", () => {
    beforeEach(async () => {
      as("sabina"); await log("site", 120, "2026-12-14"); await log("site", 45, "2026-12-16", "qeyd"); await log("loose", 30, "2026-12-01"); await log("site", 15, "2026-11-30")
      as("nazrin"); await log("ads", 60, "2026-12-15")
      as("admin", "admin"); await log("salary", 300, "2026-12-10")
    })

    it("adds up to every entry of the period, by each axis, and the estimate is the whole task's", async () => {
      const all = await read()
      expect(all.status, JSON.stringify(all.body)).toBe(200)
      expect(all.body.data).toMatchObject({ period: { from: "2026-12-01", to: "2026-12-16" }, groupBy: "person", totals: { minutes: 555, tasks: 4, over: { tasks: 1, minutes: 60 } } })
      expect(rowsOf(all)).toEqual([["admin", 300], ["sabina", 195], ["nazrin", 60]])
      expect(all.body.data.days.map((day: { minutes: number }) => day.minutes)).toEqual([300, 0, 0, 0, 120, 60, 45])
      expect(all.body.data.lines).toBeUndefined()
      expect(rowsOf(await read("?groupBy=board"))).toEqual([["Kadrlar", 300], ["Vebsayt", 225], [null, 30]])
      expect(rowsOf(await read("?groupBy=client"))).toEqual([[null, 390], ["Acme MMC", 165]])
      for (const by of ["person", "board", "type", "client"]) {
        const res = await read(`?groupBy=${by}`)
        expect(res.body.data.rows.reduce((sum: number, row: Row) => sum + row.minutes, 0), by).toBe(555)
      }
      expect((await read("?period=week")).body.data.totals.minutes).toBe(225)
      expect((await read("?period=lastMonth")).body.data.totals.minutes).toBe(15)
      expect((await read("?from=2026-12-14&to=2026-12-15")).body.data.totals.minutes).toBe(180)
      expect((await read("?from=2026-12-15&to=2026-12-14")).status).toBe(400)
    })

    it("shows a colleague's hours only on boards open to the reader", async () => {
      as("sabina")
      const own = await read()
      expect(rowsOf(own)).toEqual([["sabina", 195], ["nazrin", 60]])
      expect(JSON.stringify(own.body)).not.toContain("Maaş")
      expect((await read("?board=hr")).status).toBe(404)
      expect((await read("?board=web")).body.data).toMatchObject({ board: { name: "Vebsayt" }, totals: { minutes: 225 } })
    })

    it("is closed to whoever «Hesabatlar» are closed for — who still has a week of their own", async () => {
      as("closed")
      const refused = await read()
      expect([refused.status, refused.body.code]).toEqual([403, "REPORTS_CLOSED"])
      expect((await exported.GET(request("GET", "/api/v1/tasks/time/report/export"))).status).toBe(403)
      await log("ads", 25, "2026-12-16")
      expect((await week()).body.data.entries).toMatchObject([{ taskId: "ads", minutes: 25 }])
    })

    it("names clients only to whoever has the CRM, and nothing to another organization", async () => {
      as("nocrm", "sales", ORG, ["crm"])
      expect((await read()).body.data.mayGroupByClient).toBe(false)
      expect((await read("?groupBy=client")).body.code).toBe("CLIENTS_CLOSED")
      as("stranger", "admin", FOREIGN)
      const foreign = await read()
      expect([foreign.status, foreign.body.data.totals.minutes, foreign.body.data.rows]).toEqual([200, 0, []])
      expect((await read("?board=web")).status).toBe(404)
    })

    it("the Excel file holds the same hours, entry by entry, and no client for whoever may not see them", async () => {
      const sheets = async () => {
        const res = await exported.GET(request("GET", "/api/v1/tasks/time/report/export?lang=az"))
        expect(res.status).toBe(200)
        const book = new ExcelJS.Workbook()
        await book.xlsx.load(await res.arrayBuffer() as never)
        return book.worksheets.map((sheet) => ({ name: sheet.name, rows: sheet.getSheetValues().slice(1).map((row) => (row as unknown[]).slice(1)) }))
      }
      as("admin", "admin")
      const [summary, entries] = await sheets()
      expect([summary!.name, entries!.name]).toEqual(["Yekun", "Qeydlər"])
      expect(summary!.rows.at(-1)).toEqual(["Cəmi", 9.25, 4, 1])
      expect(entries!.rows).toHaveLength(6)
      expect(entries!.rows.at(-1)).toEqual(["2026-12-16", "sabina", "Vebsayt", "SITE", "Sayt dizaynı", expect.any(String), "Acme MMC", 0.75, "qeyd"])
      as("nocrm", "sales", ORG, ["crm"])
      expect(JSON.stringify(await sheets())).not.toContain("Acme")
    })
  })
})
