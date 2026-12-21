/**
 * «Dublikat yarat» and «Başqa lövhəyə köçür» on the task card, against a real
 * Postgres, through the real route handlers.
 *
 * Zeytun, 2026-12-01. Sabina: «eynitipli tasklar üçün mən Bordioda dublicate
 * edib təkcə adda bir hissəni dəyişirdim»; Ulviyyə: «səhvən taski Noyabra
 * yazdım, bütövlüklə move to December etmək istəyirəm». Owner: «Да, делай».
 *
 *  - the copy is a new task on the same board, in the first stage, at the top,
 *    with a new key and everything the original is set up with: name,
 *    description with formatting, type, event type, priority, category, dates,
 *    assignee, co-assignees, «Tapşırığı verən», tags, estimate, the board's
 *    fields, the subtasks unticked;
 *  - the work done on the original stays there: messages, files, time; the
 *    original is not touched;
 *  - a person who left is not carried over;
 *  - who may not create on the board gets 403 and nothing is made; who does not
 *    see the task, or another organization, gets 404;
 *  - moved to another board, a task keeps its key, messages, subtasks and files;
 *  - a task made on a board without a stage of its own — the «Yeni tapşırıq» window, the list's
 *    «Add task…», a copy — goes into the board's first column, as the board names it (owner,
 *    2026-12-03: Zeytun's boards are «New task / In progress / Completed», and new tasks were
 *    «Backlog», a stage none of them has — «В New task»).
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

const adminUrl = process.env.TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL
if (!adminUrl && process.env.TASK_EXTERNAL_IMPORT_DB_GATE === "required") {
  throw new Error("TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL is required by the task import database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.TASK_EXTERNAL_IMPORT_TEST_DATABASE_URL
  if (!admin) return null
  const name = `task_duplicate_${process.pid}`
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
const ORG = "org-dup"
const OTHER_ORG = "org-dup-other"
const NOV = "div-nov"
const DEC = "div-dec"
const SECRET = "div-secret"
const ZEY = "div-zey"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "task-duplicate-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

const request = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

const FULL = { canView: true, canEdit: true, canCreateTask: true, canComment: true, canMoveToTodo: true, canMoveToInProgress: true, canMoveToTesting: true, canMoveToReview: true, canMoveBack: true }
const DUE = new Date("2026-12-12T19:59:59.000Z")
const START = new Date("2026-12-08T05:00:00.000Z")

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("duplicating and moving a task on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let duplicate!: typeof import("@/app/api/v1/tasks/[id]/duplicate/route")
  let task!: typeof import("@/app/api/v1/tasks/[id]/route")
  let tasks!: typeof import("@/app/api/v1/tasks/route")

  const as = (id: string, role: string, organizationId = ORG) => {
    session.current = { user: { id, organizationId, role, email: `${id}@dup.test`, name: id } }
  }
  const call = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const params = (id: string) => ({ params: Promise.resolve({ id }) })
  const copyOf = (id: string) => call(duplicate.POST(request("POST", `/api/v1/tasks/${id}/duplicate`), params(id)))
  const read = (id: string) => bypass(() => prisma.task.findUniqueOrThrow({
    where: { id },
    include: {
      checklist: { orderBy: { sortOrder: "asc" } },
      collaborators: { select: { userId: true } },
      comments: true,
      attachments: true,
      timeEntries: true,
    },
  }))
  const taskCount = () => bypass(() => prisma.task.count({ where: { organizationId: ORG, deletedAt: null } }))

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    duplicate = await import("@/app/api/v1/tasks/[id]/duplicate/route")
    task = await import("@/app/api/v1/tasks/[id]/route")
    tasks = await import("@/app/api/v1/tasks/route")
    await bypass(async () => {
      for (const [id, slug] of [[ORG, "dup"], [OTHER_ORG, "dup-other"]]) {
        await prisma.organization.create({ data: { id, name: slug, slug, modules: { crm: true, tasks: true } } })
      }
      for (const [id, organizationId, role, isActive] of [
        ["sabina", ORG, "sales", true], ["designer", ORG, "sales", true], ["nazrin", ORG, "admin", true],
        ["viewer", ORG, "sales", true], ["stranger", ORG, "sales", true], ["gone", ORG, "sales", false],
        ["outsider", OTHER_ORG, "admin", true],
      ] as const) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@dup.test`, name: id, passwordHash: "-", role, isActive } })
      }
      await prisma.division.create({ data: { id: "dept-mx", organizationId: ORG, key: "MX", name: "Cust-Serv / 2026", isDepartment: true } })
      await prisma.division.create({ data: { id: NOV, organizationId: ORG, key: "MX2611", name: "11. NOYABR 26 MX", parentDivisionId: "dept-mx" } })
      await prisma.division.create({ data: { id: DEC, organizationId: ORG, key: "MX2612", name: "12. DEKABR 26 MX", parentDivisionId: "dept-mx" } })
      await prisma.division.create({ data: { id: SECRET, organizationId: ORG, key: "SEC", name: "Secret" } })
      for (const division of [NOV, DEC]) {
        await prisma.boardColumn.createMany({ data: [
          { organizationId: ORG, divisionId: division, key: "backlog", label: "Gələcək", mapsToStatus: "backlog", sortOrder: 0 },
          { organizationId: ORG, divisionId: division, key: "in_progress", label: "İcrada", mapsToStatus: "in_progress", sortOrder: 1 },
          { organizationId: ORG, divisionId: division, key: "done", label: "Bitdi", mapsToStatus: "done", sortOrder: 2 },
        ] })
        for (const userId of ["sabina", "designer"]) {
          await prisma.boardPermission.create({ data: { organizationId: ORG, userId, divisionId: division, ...FULL } })
        }
      }
      // Zeytun's columns, as Bordio brought them: «New task» is a To Do stage, and there is no Backlog.
      await prisma.division.create({ data: { id: ZEY, organizationId: ORG, key: "MX2612Z", name: "12. DEKABR 26 MX (Zeytun)", parentDivisionId: "dept-mx" } })
      await prisma.boardColumn.createMany({ data: [
        { organizationId: ORG, divisionId: ZEY, key: "col_done", label: "Completed", mapsToStatus: "done", sortOrder: 2 },
        { organizationId: ORG, divisionId: ZEY, key: "col_new", label: "New task", mapsToStatus: "todo", sortOrder: 0 },
        { organizationId: ORG, divisionId: ZEY, key: "col_wip", label: "In progress", mapsToStatus: "in_progress", sortOrder: 1 },
      ] })
      await prisma.boardPermission.create({ data: { organizationId: ORG, userId: "sabina", divisionId: ZEY, ...FULL } })
      await prisma.boardPermission.create({ data: { organizationId: ORG, userId: "viewer", divisionId: NOV, canView: true, canComment: true } })
      await prisma.eventType.create({ data: { organizationId: ORG, name: "SOCIAL_MEDIA", displayName: "Social media" } })
      await prisma.customField.create({ data: { organizationId: ORG, entityType: "task", fieldName: "brand", fieldLabel: "Brend", fieldType: "select", options: ["Noreva"] } })
      await prisma.task.create({ data: {
        id: "orig", organizationId: ORG, divisionId: NOV, taskKey: "MX2611-7", title: "Noreva / Instagram post — Dekabr",
        description: "Brief: 3 slides", descriptionHtml: "<p><strong>Brief:</strong> 3 slides</p>",
        status: "in_progress", boardColumnKey: "in_progress", priority: "high", type: "task", eventType: "SOCIAL_MEDIA", category: "Q4",
        dueDate: DUE, startDate: START, assignedTo: "designer", reporterId: "sabina", createdBy: "sabina",
        tags: ["noreva", "post"], estimatedHours: 3, estimatedPrice: 150, customFields: { brand: "Noreva" },
        recurrenceRule: "weekly", remindAt: new Date("2026-12-10T06:00:00.000Z"),
      } })
      await prisma.taskCollaborator.createMany({ data: [
        { organizationId: ORG, taskId: "orig", userId: "nazrin" },
        { organizationId: ORG, taskId: "orig", userId: "gone" },
      ] })
      await prisma.taskChecklist.createMany({ data: [
        { organizationId: ORG, taskId: "orig", title: "Mətn", sortOrder: 0, completed: true, completedAt: new Date(), assignedTo: "sabina" },
        { organizationId: ORG, taskId: "orig", title: "Dizayn", sortOrder: 1, assignedTo: "gone", dueDate: DUE },
      ] })
      await prisma.taskComment.create({ data: { organizationId: ORG, taskId: "orig", userId: "designer", content: "Maket hazırdır" } })
      await prisma.taskAttachment.create({ data: { organizationId: ORG, taskId: "orig", fileName: "f.png", originalName: "maket.png", fileSize: 10, mimeType: "image/png", uploadedBy: "designer" } })
      await prisma.taskTimeEntry.create({ data: { organizationId: ORG, taskId: "orig", userId: "designer", startedAt: new Date(), minutes: 45 } })
      await prisma.task.create({ data: { id: "secret-1", organizationId: ORG, divisionId: SECRET, title: "x", status: "backlog", createdBy: "nazrin" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
  }, 60_000)

  it("the copy carries the setup, starts as a new task, and leaves the work on the original", async () => {
    const before = await read("orig")
    as("sabina", "sales")
    const res = await copyOf("orig")
    expect(res.status, JSON.stringify(res.body)).toBe(201)
    const copy = await read(res.body.data.id)
    expect(res.body.data.taskKey).toBe(copy.taskKey)
    expect(copy.taskKey).not.toBe("MX2611-7")
    expect(copy.taskKey).toMatch(/^MX2611-/)
    expect(copy).toMatchObject({
      divisionId: NOV, title: "Noreva / Instagram post — Dekabr", description: "Brief: 3 slides",
      descriptionHtml: "<p><strong>Brief:</strong> 3 slides</p>", status: "backlog", boardColumnKey: "backlog", priority: "high", type: "task",
      eventType: "SOCIAL_MEDIA", category: "Q4", assignedTo: "designer", reporterId: "sabina", createdBy: "sabina",
      tags: ["noreva", "post"], customFields: { brand: "Noreva" }, recurrenceRule: null, remindAt: null, completedAt: null,
    })
    expect(copy.dueDate?.toISOString()).toBe(DUE.toISOString())
    expect(copy.startDate?.toISOString()).toBe(START.toISOString())
    expect(Number(copy.estimatedHours)).toBe(3)
    expect(Number(copy.estimatedPrice)).toBe(150)
    // On top of the board: above the original.
    expect(copy.boardPosition).toBeLessThan(before.boardPosition)
    // People: who left is not carried over.
    expect(copy.collaborators.map((c: { userId: string }) => c.userId)).toEqual(["nazrin"])
    expect(copy.checklist.map((item: { title: string; completed: boolean; assignedTo: string | null }) => [item.title, item.completed, item.assignedTo]))
      .toEqual([["Mətn", false, "sabina"], ["Dizayn", false, null]])
    expect(copy.checklist[1].dueDate?.toISOString()).toBe(DUE.toISOString())
    // The work stays on the original.
    expect(copy.comments).toEqual([])
    expect(copy.attachments).toEqual([])
    expect(copy.timeEntries).toEqual([])
    const after = await read("orig")
    expect(after.updatedAt.toISOString()).toBe(before.updatedAt.toISOString())
    expect(after.checklist).toHaveLength(2)
    expect(after.comments).toHaveLength(1)
  })

  it("who may not create on the board gets 403 and nothing is made; who cannot see the task gets 404", async () => {
    const count = await taskCount()
    as("viewer", "sales")
    expect((await copyOf("orig")).status).toBe(403)
    as("stranger", "sales")
    expect((await copyOf("orig")).status).toBe(404)
    as("sabina", "sales")
    expect((await copyOf("secret-1")).status).toBe(404)
    expect((await copyOf("no-such-task")).status).toBe(404)
    as("outsider", "admin", OTHER_ORG)
    expect((await copyOf("orig")).status).toBe(404)
    expect(await taskCount()).toBe(count)
  })

  it("moved to another board, a task keeps its key, messages, subtasks and files", async () => {
    as("sabina", "sales")
    const moved = await call(task.PATCH(request("PATCH", "/api/v1/tasks/orig", { divisionId: DEC }), params("orig")))
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    const after = await read("orig")
    expect(after).toMatchObject({ divisionId: DEC, taskKey: "MX2611-7", status: "in_progress", boardColumnKey: "in_progress" })
    expect(after.comments).toHaveLength(1)
    expect(after.checklist).toHaveLength(2)
    expect(after.attachments).toHaveLength(1)
    // A board the person does not see is refused.
    expect((await call(task.PATCH(request("PATCH", "/api/v1/tasks/orig", { divisionId: SECRET }), params("orig")))).status).toBe(403)
  })
  it("a task made on a board without a stage goes into the board's first column; a stage named is kept", async () => {
    as("sabina", "sales")
    const make = (body: Record<string, unknown>) => call(tasks.POST(request("POST", "/api/v1/tasks", body)))
    // «Yeni tapşırıq» and the list's «Add task…» send no stage now.
    const made = await make({ title: "22 Abşeron / 1C / Mobil tətbiq", divisionId: ZEY })
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(await read(made.body.data.id)).toMatchObject({ divisionId: ZEY, status: "todo", boardColumnKey: "col_new" })
    // A stage named by the caller (a drop into a column, the AI) is what the task gets.
    const named = await make({ title: "Artıq icrada", divisionId: ZEY, status: "in_progress" })
    expect(named.status, JSON.stringify(named.body)).toBe(201)
    expect(await read(named.body.data.id)).toMatchObject({ status: "in_progress", boardColumnKey: null })
    // A copy on that board starts there too, not in a Backlog the board does not have.
    const copy = await copyOf(named.body.data.id)
    expect(copy.status, JSON.stringify(copy.body)).toBe(201)
    expect(await read(copy.body.data.id)).toMatchObject({ divisionId: ZEY, status: "todo", boardColumnKey: "col_new" })
    // A task with no board is a CRM task, as before.
    const crm = await make({ title: "Zəng et" })
    expect(crm.status, JSON.stringify(crm.body)).toBe(201)
    expect(await read(crm.body.data.id)).toMatchObject({ divisionId: null, status: "pending", boardColumnKey: null })
  })
})
