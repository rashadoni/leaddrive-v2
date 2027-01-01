/**
 * «Создать копию» and «Архив» of the boards (owner, 2026-12-03 — for every
 * tenant; src/lib/tasks/board-copy.ts, src/lib/tasks/board-archive.ts) against
 * a real Postgres, through the real route handlers:
 *
 *  - a copy of a folder carries its boards' columns 1:1 and, when asked, every
 *    access row with every flag — denials too — and the settings; never a task
 *    or a note; the names and keys are the ones the window shows (the same
 *    library builds them);
 *  - a repeated copy meets its own keys (409) and makes nothing; a board added
 *    since the window opened refuses the copy (TREE_CHANGED);
 *  - another organization sees and copies nothing, and only board admins copy,
 *    archive or bring back; the manager who made a copy always sees it;
 *  - «В архив» takes a folder with its live sections at one moment, who and
 *    when recorded; the board leaves the default list and shows in
 *    ?archived=only; it still opens and takes a new task, and its open tasks
 *    stay in «Мои задачи»;
 *  - «Вернуть» brings a folder back with the sections that went with it — not a
 *    section archived on its own before — and refuses a section whose folder is
 *    still in the archive.
 *
 * Runs in the same database gate as the task import (TASK_EXTERNAL_IMPORT_*).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { planCopy, suggestReplacements, type Replacement } from "@/lib/tasks/board-copy"

const adminUrl = process.env.TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL
if (!adminUrl && process.env.TASK_EXTERNAL_IMPORT_DB_GATE === "required") {
  throw new Error("TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL is required by the task import database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL
  if (!admin) return null
  const name = `board_copy_archive_${process.pid}`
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
const ORG = "org-copy"
const OTHER_ORG = "org-copy-other"
const FOLDER = "div-cs-2026"
const JAN = "div-cs-2026-01"
const FEB = "div-cs-2026-02"
const MAR = "div-cs-2026-03"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "board-copy-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

const request = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const on = (id: string) => ({ params: Promise.resolve({ id }) })

const FLAGS = ["canView", "canEdit", "canMoveToTodo", "canMoveToInProgress", "canMoveToTesting", "canMoveToReview", "canMoveBack", "canMoveToDone", "canCreateTask", "canComment"] as const
const FULL = Object.fromEntries(FLAGS.map((flag) => [flag, true])) as Record<(typeof FLAGS)[number], boolean>
const NO_DONE = { ...FULL, canMoveToDone: false }
const DENIED = { ...Object.fromEntries(FLAGS.map((flag) => [flag, false])), canView: false } as Record<(typeof FLAGS)[number], boolean>

const pgDescribe = scratch ? describe : describe.skip

// `prisma` is `any` to the type checker here: the rows read back are named.
type StoredBoard = { id: string; isActive: boolean; archivedAt: Date | null; archivedById: string | null; parentDivisionId: string | null }
type BoardRow = StoredBoard & { key: string; name: string; sortOrder: number; color: string | null; boardTeamId: string | null }
type ColumnRow = { key: string; label: string; sortOrder: number; mapsToStatus: string; color: string | null }
type AccessRow = { userId: string; divisionId: string } & Record<(typeof FLAGS)[number], boolean>

pgDescribe("board copy and archive on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let divisions!: typeof import("@/app/api/v1/divisions/route")
  let oneDivision!: typeof import("@/app/api/v1/divisions/[id]/route")
  let copy!: typeof import("@/app/api/v1/divisions/[id]/copy/route")
  let restore!: typeof import("@/app/api/v1/divisions/[id]/restore/route")
  let tasks!: typeof import("@/app/api/v1/tasks/route")

  const as = (id: string, role: string, organizationId = ORG) => {
    session.current = { user: { id, organizationId, role, email: `${id}@copy.test`, name: id } }
  }
  const call = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const preview = (id: string) => call(copy.GET(request("GET", `/api/v1/divisions/${id}/copy`), on(id)))
  const makeCopy = (id: string, body: unknown) => call(copy.POST(request("POST", `/api/v1/divisions/${id}/copy`, body), on(id)))
  const archive = (id: string) => call(oneDivision.DELETE(request("DELETE", `/api/v1/divisions/${id}`), on(id)))
  const bringBack = (id: string) => call(restore.POST(request("POST", `/api/v1/divisions/${id}/restore`), on(id)))
  const list = async (query = "") => {
    const res = await call(divisions.GET(request("GET", `/api/v1/divisions${query}`)))
    expect(res.status).toBe(200)
    return res.body.data as { divisions: Array<{ id: string; name: string; isActive: boolean; archivedAt: string | null; archivedBy: { id: string } | null }>; archivedCount: number; myOpenTasks: number | null }
  }
  const idsOf = (rows: Array<{ id: string }>) => rows.map((row) => row.id).sort()
  const rows = (preview: { boards: Array<{ id: string; name: string; key: string }>; takenKeys: string[] }, pairs: Replacement[]) =>
    planCopy(preview.boards, pairs, preview.takenKeys)
  const allBoards = (): Promise<BoardRow[]> => bypass(() => prisma.division.findMany({ where: { organizationId: ORG }, orderBy: { key: "asc" } }))

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    divisions = await import("@/app/api/v1/divisions/route")
    oneDivision = await import("@/app/api/v1/divisions/[id]/route")
    copy = await import("@/app/api/v1/divisions/[id]/copy/route")
    restore = await import("@/app/api/v1/divisions/[id]/restore/route")
    tasks = await import("@/app/api/v1/tasks/route")
    // The board ↔ team trigger of the team task types migration: a copied board keeps its team.
    const teamMigration = readFileSync(path.join(ROOT, "prisma/migrations/20270115120000_board_team_task_types/migration.sql"), "utf8")
    prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, teamMigration.slice(teamMigration.indexOf("CREATE OR REPLACE FUNCTION")))
    await bypass(async () => {
      for (const [id, slug] of [[ORG, "copy"], [OTHER_ORG, "copy-other"]]) {
        await prisma.organization.create({ data: { id, name: slug, slug, modules: { crm: true, tasks: true } } })
      }
      for (const [id, organizationId, role, isActive] of [
        ["admin", ORG, "admin", true], ["nazrin", ORG, "manager", true], ["elvira", ORG, "sales", true],
        ["leyla", ORG, "sales", true], ["gone", ORG, "sales", false], ["outsider", OTHER_ORG, "admin", true],
      ] as const) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@copy.test`, name: id, passwordHash: "-", role, isActive } })
      }
      await prisma.boardTeam.create({ data: { id: "team-cs", organizationId: ORG, name: "Customer service" } })
      await prisma.division.create({ data: {
        id: FOLDER, organizationId: ORG, key: "CUSTSERV26", name: "Cust-Serv / 2026", isDepartment: true, description: "Müştəri xidməti",
        color: "#0F766E", headUserId: "nazrin", slaTargetDays: 3, boardTeamId: "team-cs", sortOrder: 5,
      } })
      for (const [id, n, name] of [[JAN, "01", "1. YANVAR 26 MX"], [FEB, "02", "2. FEVRAL 26 MX"], [MAR, "03", "3. MART 26 MX"]]) {
        await prisma.division.create({ data: { id, organizationId: ORG, key: `MX26${n}`, name, parentDivisionId: FOLDER, sortOrder: Number(n), color: "#1D4ED8" } })
        await prisma.boardColumn.createMany({ data: [
          { organizationId: ORG, divisionId: id, key: "yeni", label: "Yeni", sortOrder: 0, mapsToStatus: "todo", color: "#94A3B8" },
          { organizationId: ORG, divisionId: id, key: "zeng", label: "Zəng edilir", sortOrder: 1, mapsToStatus: "in_progress", color: null },
          { organizationId: ORG, divisionId: id, key: "hell", label: "Həll olundu", sortOrder: 2, mapsToStatus: "done", color: "#16A34A" },
        ] })
      }
      await prisma.boardPermission.createMany({ data: [
        { organizationId: ORG, userId: "elvira", divisionId: FOLDER, ...NO_DONE },
        { organizationId: ORG, userId: "leyla", divisionId: JAN, ...DENIED },
        { organizationId: ORG, userId: "leyla", divisionId: FEB, ...FULL },
        // Someone who left: their row is not carried into the copy.
        { organizationId: ORG, userId: "gone", divisionId: FEB, ...FULL },
      ] })
      await prisma.task.create({ data: { id: "t-open", organizationId: ORG, taskKey: "MX2601-1", title: "Zəng et", status: "todo", boardColumnKey: "yeni", divisionId: JAN, assignedTo: "elvira" } })
      await prisma.task.create({ data: { id: "t-done", organizationId: ORG, taskKey: "MX2601-2", title: "Bağlandı", status: "done", boardColumnKey: "hell", divisionId: JAN, assignedTo: "elvira" } })
      await prisma.boardNote.create({ data: { organizationId: ORG, divisionId: JAN, title: "Yanvar planı", content: "…" } })
    })
  }, 240_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
  })

  it("the window reads what will be copied; only board admins of this organization", async () => {
    as("nazrin", "manager")
    const res = await preview(FOLDER)
    expect(res.status).toBe(200)
    const data = res.body.data
    expect(data.source).toMatchObject({ id: FOLDER, name: "Cust-Serv / 2026", isDepartment: true, isActive: true, folder: null })
    expect(data.boards.map((b: { key: string }) => b.key)).toEqual(["CUSTSERV26", "MX2601", "MX2602", "MX2603"])
    expect(data.boards[1].columns).toEqual(["Yeni", "Zəng edilir", "Həll olundu"])
    expect(data.boards[1].tasks).toBe(2)
    expect(data.people).toBe(2) // elvira and leyla; the one who left is not counted
    expect(data.denials).toBe(1)
    expect(data.takenKeys).toEqual(expect.arrayContaining(["CUSTSERV26", "MX2601"]))

    as("elvira", "sales")
    expect((await preview(FOLDER)).status).toBe(403)
    as("outsider", "admin", OTHER_ORG)
    expect((await preview(FOLDER)).status).toBe(404)
    expect((await makeCopy(FOLDER, { boards: [{ sourceId: FOLDER, name: "X", key: "X1" }], copyAccess: true, copySettings: true, archiveSource: false })).status).toBe(404)
    expect(await bypass(() => prisma.division.count({ where: { organizationId: OTHER_ORG } }))).toBe(0)
  })

  it("a copy of the folder: the same boards for 2027, columns and every access row, no task and no note", async () => {
    as("nazrin", "manager")
    const data = (await preview(FOLDER)).body.data
    const plan = rows(data, suggestReplacements(data.boards))
    expect(plan.map((row) => row.name)).toEqual(["Cust-Serv / 2027", "1. YANVAR 27 MX", "2. FEVRAL 27 MX", "3. MART 27 MX"])
    const res = await makeCopy(FOLDER, { boards: plan, copyAccess: true, copySettings: true, archiveSource: false })
    expect(res.status).toBe(201)
    expect(res.body.data).toMatchObject({ boards: 4, archived: [] })

    const boards = await allBoards()
    const folder = boards.find((b) => b.key === "CUSTSERV27")!
    expect(folder).toMatchObject({
      id: res.body.data.id, name: "Cust-Serv / 2027", isDepartment: true, isActive: true, parentDivisionId: null,
      description: "Müştəri xidməti", color: "#0F766E", headUserId: "nazrin", slaTargetDays: 3, boardTeamId: "team-cs", sortOrder: 6,
    })
    const sections = boards.filter((b) => b.parentDivisionId === folder.id).sort((a, b) => a.sortOrder - b.sortOrder)
    expect(sections.map((s) => [s.key, s.name, s.sortOrder, s.color, s.boardTeamId])).toEqual([
      ["MX2701", "1. YANVAR 27 MX", 1, "#1D4ED8", null],
      ["MX2702", "2. FEVRAL 27 MX", 2, "#1D4ED8", null],
      ["MX2703", "3. MART 27 MX", 3, "#1D4ED8", null],
    ])

    await bypass(async () => {
      const columnsOf = async (id: string) => (await prisma.boardColumn.findMany({ where: { divisionId: id }, orderBy: { sortOrder: "asc" } }))
        .map((c: ColumnRow) => [c.key, c.label, c.sortOrder, c.mapsToStatus, c.color])
      expect(await columnsOf(sections[0].id)).toEqual(await columnsOf(JAN))

      const accessOf = async (id: string) => (await prisma.boardPermission.findMany({ where: { divisionId: id }, orderBy: { userId: "asc" } }))
        .map((p: AccessRow) => [p.userId, ...FLAGS.map((flag) => p[flag])])
      expect(await accessOf(folder.id)).toEqual(await accessOf(FOLDER))
      expect(await accessOf(sections[0].id)).toEqual([["leyla", ...FLAGS.map(() => false)]]) // the denial travels too
      expect((await accessOf(sections[1].id)).map((row: unknown[]) => row[0])).toEqual(["leyla"]) // not the one who left

      const newIds = [folder.id, ...sections.map((s) => s.id)]
      expect(await prisma.task.count({ where: { divisionId: { in: newIds } } })).toBe(0)
      expect(await prisma.boardNote.count({ where: { divisionId: { in: newIds } } })).toBe(0)
      expect((await prisma.division.findUnique({ where: { id: FOLDER } }))!.isActive).toBe(true)
    })

    // Elvira's grant on the folder carries to the copy's boards, as on the old ones.
    as("elvira", "sales")
    expect(idsOf((await list()).divisions)).toEqual(expect.arrayContaining([folder.id, ...sections.map((s) => s.id)]))
  })

  it("the same copy again meets its own keys and makes nothing; a section added since refuses it", async () => {
    as("nazrin", "manager")
    const before = (await allBoards()).length
    const sameKeys = [
      { sourceId: FOLDER, name: "Cust-Serv / 2027", key: "CUSTSERV27" },
      { sourceId: JAN, name: "1. YANVAR 27 MX", key: "MX2701" },
      { sourceId: FEB, name: "2. FEVRAL 27 MX", key: "MX2702" },
      { sourceId: MAR, name: "3. MART 27 MX", key: "MX2703" },
    ]
    const again = await makeCopy(FOLDER, { boards: sameKeys, copyAccess: true, copySettings: true, archiveSource: false })
    expect(again.status).toBe(409)
    expect(again.body).toMatchObject({ code: "KEY_TAKEN" })

    const short = await makeCopy(FOLDER, { boards: sameKeys.slice(0, 3).map((row) => ({ ...row, key: `${row.key}X` })), copyAccess: true, copySettings: true, archiveSource: false })
    expect(short.status).toBe(409)
    expect(short.body.code).toBe("TREE_CHANGED")

    const twice = await makeCopy(FOLDER, { boards: sameKeys.map((row) => ({ ...row, key: "SAME" })), copyAccess: true, copySettings: true, archiveSource: false })
    expect(twice.status).toBe(400)
    expect(twice.body.code).toBe("KEY_REPEATED")

    expect((await allBoards()).length).toBe(before)
  })

  it("«В архив» takes the folder with its live sections at one moment; it leaves the list and stays in ?archived", async () => {
    as("elvira", "sales")
    expect((await archive(FOLDER)).status).toBe(403)
    as("nazrin", "manager")
    // March goes on its own first: it must not come back with the folder later.
    const march = await archive(MAR)
    expect(march.status).toBe(200)
    expect(march.body.data.archived).toEqual([MAR])
    const res = await archive(FOLDER)
    expect(res.status).toBe(200)
    expect(res.body.data.archived.sort()).toEqual([FEB, FOLDER, JAN].sort())
    expect((await archive(FOLDER)).body.data.archived).toEqual([])

    const stored = await bypass(() => prisma.division.findMany({ where: { id: { in: [FOLDER, JAN, FEB, MAR] } } }))
    const byId = new Map((stored as StoredBoard[]).map((d) => [d.id, d]))
    expect((stored as StoredBoard[]).every((d) => !d.isActive && d.archivedById === "nazrin")).toBe(true)
    expect(byId.get(JAN)!.archivedAt!.getTime()).toBe(byId.get(FOLDER)!.archivedAt!.getTime())
    expect(byId.get(MAR)!.archivedAt!.getTime()).toBeLessThan(byId.get(FOLDER)!.archivedAt!.getTime())
    expect(byId.get(JAN)!.parentDivisionId).toBe(FOLDER) // not detached any more

    const live = await list()
    expect(idsOf(live.divisions)).not.toEqual(expect.arrayContaining([FOLDER]))
    expect(live.divisions.some((d) => [FOLDER, JAN, FEB, MAR].includes(d.id))).toBe(false)
    expect(live.archivedCount).toBe(1) // the folder is one entry
    const archived = await list("?archived=only")
    expect(idsOf(archived.divisions)).toEqual([FOLDER, JAN, FEB, MAR].sort())
    expect(archived.divisions.find((d) => d.id === FOLDER)!.archivedBy).toMatchObject({ id: "nazrin" })
    const both = await list("?archived=include")
    expect(idsOf(both.divisions)).toEqual(expect.arrayContaining([FOLDER, JAN, idsOf(live.divisions)[0]]))

    // Elvira reaches the archived folder through the same grant.
    as("elvira", "sales")
    expect(idsOf((await list("?archived=only")).divisions)).toEqual([FOLDER, JAN, FEB, MAR].sort())

    // Nobody else's organization reaches it.
    as("outsider", "admin", OTHER_ORG)
    expect((await list("?archived=include")).divisions).toEqual([])
    expect((await archive(JAN)).status).toBe(404)
    expect((await bringBack(FOLDER)).status).toBe(404)
  })

  it("an archived board still works: its open task stays in «Мои задачи», and it takes a new task", async () => {
    as("elvira", "sales")
    const mine = await call(tasks.GET(request("GET", "/api/v1/tasks?mine=1&open=1&limit=100")))
    expect(mine.status).toBe(200)
    expect(mine.body.data.tasks.map((t: { id: string }) => t.id)).toContain("t-open")
    expect((await list()).myOpenTasks).toBe(1)
    // The number is the menu's: a screen that reads the boards for itself does not have it counted.
    for (const query of ["?count=0", "?archived=include"]) {
      const quiet = await list(query)
      expect(quiet.myOpenTasks, query).toBeNull()
      expect(quiet.divisions.length, query).toBeGreaterThan(0)
    }

    const created = await call(tasks.POST(request("POST", "/api/v1/tasks", { title: "Fevral zəngi", divisionId: FEB, status: "todo" })))
    expect(created.status).toBe(201)
    expect(created.body.data.divisionId).toBe(FEB)
  })

  it("an archived folder can be copied too — all its own sections — and the copy is live", async () => {
    as("nazrin", "manager")
    const data = (await preview(FOLDER)).body.data
    expect(data.source.isActive).toBe(false)
    expect(data.boards.map((b: { id: string }) => b.id)).toEqual([FOLDER, JAN, FEB, MAR])
    const plan = rows(data, [{ from: "2026", to: "2030" }, { from: "26", to: "30" }])
    const res = await makeCopy(FOLDER, { boards: plan, copyAccess: false, copySettings: false, archiveSource: true })
    expect(res.status).toBe(201)
    expect(res.body.data.archived).toEqual([])
    const copyFolder = await bypass(() => prisma.division.findUnique({ where: { id: res.body.data.id } }))
    expect(copyFolder).toMatchObject({ name: "Cust-Serv / 2030", key: "CUSTSERV30", isActive: true, color: null, headUserId: null, slaTargetDays: null, boardTeamId: null })
    const copied: BoardRow[] = await bypass(() => prisma.division.findMany({ where: { parentDivisionId: res.body.data.id } }))
    expect(copied.map((d) => d.key).sort()).toEqual(["MX3001", "MX3002", "MX3003"])
    // No access was copied, and the head was not: the manager who made it still sees her copy.
    const access: AccessRow[] = await bypass(() => prisma.boardPermission.findMany({ where: { divisionId: { in: [res.body.data.id, ...copied.map((d) => d.id)] } } }))
    expect(access.map((row) => [row.userId, row.divisionId, row.canView, row.canEdit])).toEqual([["nazrin", res.body.data.id, true, true]])
    expect(idsOf((await list()).divisions)).toEqual(expect.arrayContaining([res.body.data.id, ...copied.map((d) => d.id)]))
  })

  it("«Вернуть» brings the folder back with the sections that went with it; a section alone waits for its folder", async () => {
    as("elvira", "sales")
    expect((await bringBack(FOLDER)).status).toBe(403)
    as("nazrin", "manager")
    const early = await bringBack(JAN)
    expect(early.status).toBe(409)
    expect(early.body).toMatchObject({ code: "PARENT_ARCHIVED", parentId: FOLDER })

    const res = await bringBack(FOLDER)
    expect(res.status).toBe(200)
    expect(res.body.data.restored.sort()).toEqual([FEB, FOLDER, JAN].sort())
    const stored = await bypass(() => prisma.division.findMany({ where: { id: { in: [FOLDER, JAN, FEB, MAR] } } }))
    const byId = new Map((stored as StoredBoard[]).map((d) => [d.id, d]))
    for (const id of [FOLDER, JAN, FEB]) expect(byId.get(id)).toMatchObject({ isActive: true, archivedAt: null, archivedById: null })
    expect(byId.get(MAR)!.isActive).toBe(false) // it went on its own

    expect((await bringBack(MAR)).status).toBe(200)
    expect((await list()).archivedCount).toBe(0)
  })

  it("the archive is not switched by PATCH isActive", async () => {
    as("nazrin", "manager")
    const res = await call(oneDivision.PATCH(request("PATCH", `/api/v1/divisions/${JAN}`, { isActive: false }), on(JAN)))
    expect(res.status).toBe(400)
    expect(res.body.code).toBe("USE_ARCHIVE_ROUTES")
    expect((await bypass(() => prisma.division.findUnique({ where: { id: JAN } })))!.isActive).toBe(true)
  })
})
