/**
 * Teams of the boards — Bordio's «Teams & Users» (owner, 2026-11-13) against a
 * real Postgres, through the real route handlers:
 *
 *  - the admin makes, renames and removes teams; nobody else does;
 *  - a person is in ONE team: moving them is one row, and makes them a member
 *    of the new team; in the same team the role stays;
 *  - everyone on the boards reads the teams, the leader first; another
 *    organization reads none and cannot be put into one;
 *  - a team's page lists its people's OPEN BOARD tasks (assignee or
 *    co-assignee) — and only those the viewer may see anyway;
 *  - both tables ship under FORCE ROW LEVEL SECURITY with the tenant policy;
 *  - a team ticks its task types and links its boards (2026-12-02): a task on
 *    those boards and their sections reads the team's list, a board belongs
 *    to one team, another company's type or board is refused, and the
 *    database refuses a board linked to another company's team;
 *  - a type no task has leaves the company's list and every team's ticks; one on tasks stays, and
 *    the count says how many and on which boards (2026-12-03, «Növləri siyahıdan sil»);
 *  - a team opens its boards and their sections to its people as full members; a board's own
 *    «no» still holds; out of the team, out of its boards (2026-12-10).
 *
 * Runs in the same database gate as the task import (TASK_EXTERNAL_IMPORT_*).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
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
  const name = `board_teams_${process.pid}`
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
const ORG = "org-teams"
const OTHER_ORG = "org-teams-other"
const BOARD_A = "div-teams-a"
const BOARD_B = "div-teams-b"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "board-teams-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

const request = (method: string, url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const onTeam = (teamId: string) => ({ params: Promise.resolve({ teamId }) })

const FULL = { canView: true, canEdit: true, canCreateTask: true, canComment: true, canMoveToTodo: true, canMoveToInProgress: true, canMoveToTesting: true, canMoveToReview: true, canMoveBack: true }

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("board teams on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let teams!: typeof import("@/app/api/v1/tasks/teams/route")
  let oneTeam!: typeof import("@/app/api/v1/tasks/teams/[teamId]/route")
  let members!: typeof import("@/app/api/v1/tasks/teams/members/route")
  let tasks!: typeof import("@/app/api/v1/tasks/route")
  let taskTypes!: typeof import("@/app/api/v1/task-types/route")
  let usedTypes!: typeof import("@/app/api/v1/tasks/teams/[teamId]/used-types/route")
  let taskTypeOne!: typeof import("@/app/api/v1/task-types/[id]/route")
  let typeUsage!: typeof import("@/app/api/v1/task-types/usage/route")

  const as = (id: string, role: string, organizationId = ORG) => {
    session.current = { user: { id, organizationId, role, email: `${id}@teams.test`, name: id } }
  }
  const call = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const readTeams = () => call(teams.GET(request("GET", "/api/v1/tasks/teams")))
  const makeTeam = (name: unknown) => call(teams.POST(request("POST", "/api/v1/tasks/teams", { name })))
  const place = (body: unknown) => call(members.PUT(request("PUT", "/api/v1/tasks/teams/members", body)))
  const teamTasks = async (teamId: string) => {
    const res = await call(tasks.GET(request("GET", `/api/v1/tasks?teamId=${teamId}&open=1&limit=1000`)))
    return (res.body.data?.tasks ?? []).map((t: { id: string }) => t.id).sort()
  }
  let traditional = ""
  let digital = ""

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    teams = await import("@/app/api/v1/tasks/teams/route")
    oneTeam = await import("@/app/api/v1/tasks/teams/[teamId]/route")
    members = await import("@/app/api/v1/tasks/teams/members/route")
    tasks = await import("@/app/api/v1/tasks/route")
    taskTypes = await import("@/app/api/v1/task-types/route")
    usedTypes = await import("@/app/api/v1/tasks/teams/[teamId]/used-types/route")
    taskTypeOne = await import("@/app/api/v1/task-types/[id]/route")
    typeUsage = await import("@/app/api/v1/task-types/usage/route")
    // db push makes the tables, not the migration's trigger: install it as the migration does.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270115120000_board_team_task_types/migration.sql"), "utf8")
    prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION")))
    await bypass(async () => {
      for (const [id, slug] of [[ORG, "teams"], [OTHER_ORG, "teams-other"]]) {
        await prisma.organization.create({ data: { id, name: slug, slug, modules: { crm: true, tasks: true } } })
      }
      for (const [id, organizationId, role] of [
        ["admin", ORG, "admin"], ["nazrin", ORG, "manager"], ["elvira", ORG, "sales"], ["turkan", ORG, "sales"],
        ["xayala", ORG, "sales"], ["outsider", OTHER_ORG, "admin"],
      ]) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@teams.test`, name: id, passwordHash: "-", role, isActive: true } })
      }
      await prisma.division.create({ data: { id: BOARD_A, organizationId: ORG, key: "TA", name: "Zeytun" } })
      await prisma.division.create({ data: { id: BOARD_B, organizationId: ORG, key: "TB", name: "Pharmastore" } })
      await prisma.boardPermission.createMany({ data: [
        { organizationId: ORG, userId: "elvira", divisionId: BOARD_A, ...FULL },
        { organizationId: ORG, userId: "xayala", divisionId: BOARD_A, ...FULL },
        { organizationId: ORG, userId: "turkan", divisionId: BOARD_B, ...FULL },
      ] })
      const task = (id: string, extra: Record<string, unknown>) =>
        prisma.task.create({ data: { id, organizationId: ORG, taskKey: id.toUpperCase(), title: id, status: "todo", ...extra } })
      await task("t-elvira", { divisionId: BOARD_A, assignedTo: "elvira" })
      await task("t-xayala", { divisionId: BOARD_A, assignedTo: "xayala" })
      await task("t-turkan", { divisionId: BOARD_B, assignedTo: "turkan" })
      await task("t-shared", { divisionId: BOARD_A, assignedTo: "xayala" })
      await prisma.taskCollaborator.create({ data: { organizationId: ORG, taskId: "t-shared", userId: "elvira" } })
      await task("t-offboard", { assignedTo: "elvira" })
      await task("t-done", { divisionId: BOARD_A, assignedTo: "elvira", status: "done", completedAt: new Date() })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
  }, 60_000)

  beforeEach(() => as("admin", "admin"))

  it("the admin makes teams; a manager and a member do not; a name is taken once", async () => {
    for (const [id, role] of [["nazrin", "manager"], ["elvira", "sales"]]) {
      as(id, role)
      expect((await makeTeam("Gizli")).status, id).toBe(403)
    }
    as("admin", "admin")
    const first = await makeTeam("Traditional Marketing")
    expect(first.status, JSON.stringify(first.body)).toBe(201)
    traditional = first.body.data.id
    digital = (await makeTeam("Digital Marketing")).body.data.id
    expect((await makeTeam("Traditional Marketing")).status).toBe(409)
    expect((await makeTeam("  ")).status).toBe(400)
    expect((await readTeams()).body.data.teams.map((t: { name: string }) => t.name)).toEqual(["Traditional Marketing", "Digital Marketing"])
  })

  it("a person may be in several teams, with a role in each; added again, the role stays", async () => {
    expect((await place({ userId: "elvira", teamId: traditional, role: "leader" })).status).toBe(200)
    expect((await place({ userId: "turkan", teamId: traditional })).status).toBe(200)
    expect((await place({ userId: "xayala", teamId: digital })).status).toBe(200)
    // The same team, no role named: still the leader.
    expect((await place({ userId: "elvira", teamId: traditional })).body.data.role).toBe("leader")
    // Into Digital as well (Zeytun, 2026-12-02): a member there, still the leader of Traditional.
    expect((await place({ userId: "elvira", teamId: digital })).body.data).toMatchObject({ teamId: digital, role: "member" })
    const rows = await bypass(() => prisma.boardTeamMember.findMany({ where: { userId: "elvira" }, select: { teamId: true, role: true }, orderBy: { role: "asc" } }))
    expect(rows).toEqual([{ teamId: traditional, role: "leader" }, { teamId: digital, role: "member" }])
    // Out of Digital only.
    expect((await place({ userId: "elvira", teamId: null, fromTeamId: digital })).status).toBe(200)
    expect(await bypass(() => prisma.boardTeamMember.findMany({ where: { userId: "elvira" }, select: { teamId: true } }))).toEqual([{ teamId: traditional }])
    // Twice into one team is still one row.
    await place({ userId: "turkan", teamId: traditional })
    expect(await bypass(() => prisma.boardTeamMember.count({ where: { userId: "turkan", teamId: traditional } }))).toBe(1)

    as("elvira", "sales")
    expect((await place({ userId: "turkan", teamId: digital })).status).toBe(403)
    as("admin", "admin")
    expect((await place({ userId: "outsider", teamId: traditional })).status).toBe(404)
    expect((await place({ userId: "turkan", teamId: "no-such-team" })).status).toBe(404)
    expect((await place({ userId: "turkan", teamId: traditional, role: "boss" })).status).toBe(400)
  })

  it("everyone on the boards reads the teams, the leader first; another organization reads none", async () => {
    as("xayala", "sales")
    const read = await readTeams()
    expect(read.status).toBe(200)
    expect(read.body.data.canManage).toBe(false)
    const team = read.body.data.teams.find((t: { id: string }) => t.id === traditional)
    expect(team.members.map((m: { userId: string; role: string }) => [m.userId, m.role])).toEqual([["elvira", "leader"], ["turkan", "member"]])
    as("outsider", "admin", OTHER_ORG)
    expect((await readTeams()).body.data.teams).toEqual([])
    expect((await call(oneTeam.DELETE(request("DELETE", `/api/v1/tasks/teams/${traditional}`), onTeam(traditional)))).status).toBe(404)
  })

  it("a team's page lists its people's open board tasks — those the viewer may see", async () => {
    // Elvira (assignee, co-assignee) and Turkan; not Xayala's own, not a task off the boards, not a finished one.
    expect(await teamTasks(traditional)).toEqual(["t-elvira", "t-shared", "t-turkan"])
    expect(await teamTasks(digital)).toEqual(["t-shared", "t-xayala"])
    // Xayala does not see board B: Turkan's task stays hidden from her on the team page too.
    as("xayala", "sales")
    expect(await teamTasks(traditional)).toEqual(["t-elvira", "t-shared"])
  })

  it("one task of a list is read under the list's own filters and rights (one-task-refresh.ts)", async () => {
    const one = async (scope: string, id: string) => {
      const res = await call(tasks.GET(request("GET", `/api/v1/tasks?${scope}&taskId=${id}&limit=1`)))
      expect(res.status).toBe(200)
      expect(res.body.data.total).toBe(res.body.data.tasks.length)
      return res.body.data.tasks.map((t: { id: string }) => t.id)
    }
    expect(await one(`divisionId=${BOARD_A}`, "t-elvira")).toEqual(["t-elvira"])
    // Of another board, and finished on a page of open tasks: not of this list.
    expect(await one(`divisionId=${BOARD_B}`, "t-elvira")).toEqual([])
    expect(await one(`divisionId=${BOARD_A}`, "t-done")).toEqual(["t-done"])
    expect(await one(`teamId=${traditional}&open=1`, "t-done")).toEqual([])
    expect(await one(`divisionIds=${BOARD_A},${BOARD_B}`, "t-turkan")).toEqual(["t-turkan"])
    // Naming a task opens nothing: Xayala is not on board B, and another company sees none of it.
    as("xayala", "sales")
    expect(await one(`divisionId=${BOARD_B}`, "t-turkan")).toEqual([])
    expect(await one(`divisionIds=${BOARD_A},${BOARD_B}`, "t-turkan")).toEqual([])
    as("outsider", "admin", OTHER_ORG)
    expect(await one("divisionIds=", "t-elvira")).toEqual([])
  })

  it("a team ticks its task types and links its boards; a task there reads the team's list", async () => {
    await bypass(async () => {
      await prisma.taskType.createMany({ data: [
        { organizationId: ORG, name: "marketing", displayName: "Marketing", sortOrder: 0 },
        { organizationId: ORG, name: "customer_service", displayName: "Customer Service", sortOrder: 1 },
        { organizationId: ORG, name: "it", displayName: "IT Departamenti", sortOrder: 2 },
        { organizationId: OTHER_ORG, name: "legal", displayName: "Hüquq", sortOrder: 0 },
      ] })
      await prisma.division.create({ data: { id: "div-teams-a-dec", organizationId: ORG, key: "TAD", name: "12. DEKABR", parentDivisionId: BOARD_A } })
      await prisma.division.create({ data: { id: "div-teams-other", organizationId: OTHER_ORG, key: "TO", name: "Other" } })
    })
    const patchTeam = (teamId: string, body: unknown) => call(oneTeam.PATCH(request("PATCH", `/api/v1/tasks/teams/${teamId}`, body), onTeam(teamId)))
    const boardTypes = (divisionId: string) => call(taskTypes.GET(request("GET", `/api/v1/task-types?activeOnly=true&divisionId=${divisionId}`)))
    const teamOf = (id: string) => bypass(() => prisma.division.findUnique({ where: { id }, select: { boardTeamId: true } })).then((row) => row?.boardTeamId ?? null)

    const saved = await patchTeam(traditional, { taskTypes: ["customer_service", "marketing", "marketing"], boardIds: [BOARD_A] })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(await teamOf(BOARD_A)).toBe(traditional)
    const team = (await readTeams()).body.data.teams.find((x: { id: string }) => x.id === traditional)
    expect(team.taskTypes).toEqual(["customer_service", "marketing"])
    expect(team.boards).toEqual([{ id: BOARD_A, name: "Zeytun" }])

    // A task on the board, and on its month: the whole catalogue plus the team's ticks. Another board: no team.
    for (const board of [BOARD_A, "div-teams-a-dec"]) {
      const read = await boardTypes(board)
      expect(read.body.data.map((x: { name: string }) => x.name)).toEqual(["marketing", "customer_service", "it"])
      expect(read.body.team).toEqual({ id: traditional, name: "Traditional Marketing", taskTypes: ["customer_service", "marketing"] })
    }
    expect((await boardTypes(BOARD_B)).body.team).toBeNull()
    as("elvira", "sales")
    expect((await boardTypes(BOARD_A)).body.team.taskTypes).toEqual(["customer_service", "marketing"])
    as("outsider", "admin", OTHER_ORG)
    expect((await boardTypes(BOARD_A)).body.team).toBeNull()

    // Refused, and nothing changes: not an admin, another company's type, a month board, another company's board.
    as("nazrin", "manager")
    expect((await patchTeam(traditional, { taskTypes: ["it"] })).status).toBe(403)
    as("admin", "admin")
    const foreignType = await patchTeam(traditional, { taskTypes: ["it", "legal"] })
    expect([foreignType.status, foreignType.body.code, foreignType.body.types]).toEqual([400, "UNKNOWN_TASK_TYPE", ["legal"]])
    expect((await patchTeam(traditional, { boardIds: ["div-teams-a-dec"] })).body.code).toBe("NOT_A_TOP_BOARD")
    expect((await patchTeam(traditional, { boardIds: ["div-teams-other"] })).status).toBe(404)
    expect((await patchTeam(traditional, {})).status).toBe(400)
    expect(await bypass(() => prisma.boardTeam.findUnique({ where: { id: traditional }, select: { taskTypes: true } }))).toEqual({ taskTypes: ["customer_service", "marketing"] })
    expect(await teamOf(BOARD_A)).toBe(traditional)
    as("outsider", "admin", OTHER_ORG)
    expect((await patchTeam(traditional, { taskTypes: [] })).status).toBe(404)
    as("admin", "admin")

    // «Отметить типы, которые уже стоят в задачах команды»: the board and its months; another company's board counts nothing.
    await bypass(async () => {
      await prisma.task.update({ where: { id: "t-elvira" }, data: { type: "marketing" } })
      await prisma.task.create({ data: { id: "t-dec", organizationId: ORG, taskKey: "T-DEC", title: "t-dec", status: "todo", type: "customer_service", divisionId: "div-teams-a-dec" } })
      await prisma.task.create({ data: { id: "t-gone", organizationId: ORG, taskKey: "T-GONE", title: "t-gone", status: "todo", type: "it", divisionId: BOARD_A, deletedAt: new Date() } })
      await prisma.task.create({ data: { id: "t-other", organizationId: OTHER_ORG, taskKey: "T-OTHER", title: "t-other", status: "todo", type: "legal", divisionId: "div-teams-other" } })
    })
    const used = await call(usedTypes.GET(request("GET", `/api/v1/tasks/teams/${traditional}/used-types?boards=${BOARD_A},div-teams-other`), onTeam(traditional)))
    expect(used.status).toBe(200)
    expect([...used.body.data.types].sort()).toEqual(["customer_service", "marketing", "task"])
    as("elvira", "sales")
    expect((await call(usedTypes.GET(request("GET", `/api/v1/tasks/teams/${traditional}/used-types?boards=${BOARD_A}`), onTeam(traditional)))).status).toBe(403)
    as("admin", "admin")

    // A board belongs to one team: Digital takes Zeytun; Traditional keeps Pharmastore.
    expect((await patchTeam(digital, { boardIds: [BOARD_A] })).status).toBe(200)
    expect((await patchTeam(traditional, { boardIds: [BOARD_B] })).status).toBe(200)
    expect([await teamOf(BOARD_A), await teamOf(BOARD_B)]).toEqual([digital, traditional])
    expect((await boardTypes("div-teams-a-dec")).body.team).toMatchObject({ id: digital, taskTypes: [] })

    // The database itself refuses a board linked to another company's team.
    await expect(bypass(() => prisma.division.update({ where: { id: "div-teams-other" }, data: { boardTeamId: traditional } }))).rejects.toThrow(/belongs to org/u)
  })

  it("a type no task has leaves the company's list and every team's ticks; one on tasks stays, counted by board", async () => {
    // Zeytun, 2026-12-03: Nazrin wanted Feature, Bug, Epic, Task and Story off a team's list («как мне
    // их отсюда удалить?»). The list is the company's: a type no task has can go, for every team.
    const readUsage = () => call(typeUsage.GET(request("GET", "/api/v1/task-types/usage")))
    const removeType = (id: string) => call(taskTypeOne.DELETE(request("DELETE", `/api/v1/task-types/${id}`), { params: Promise.resolve({ id }) }))
    const idOf = (name: string, organizationId = ORG) =>
      bypass(() => prisma.taskType.findFirst({ where: { organizationId, name }, select: { id: true } })).then((row) => row?.id ?? null)
    const ticks = (id: string) => bypass(() => prisma.boardTeam.findUnique({ where: { id }, select: { taskTypes: true } })).then((row) => row?.taskTypes)
    // Digital ticks «it», which only a deleted task has, and «marketing».
    expect((await call(oneTeam.PATCH(request("PATCH", `/api/v1/tasks/teams/${digital}`, { taskTypes: ["it", "marketing"] }), onTeam(digital)))).status).toBe(200)

    // How many tasks have each type, on which boards (a month counts for its board), and who ticked it.
    // A deleted task does not count; another company's type and task are not there.
    const usage = await readUsage()
    expect(usage.status, JSON.stringify(usage.body)).toBe(200)
    expect(usage.body.data).toEqual([
      { name: "marketing", tasks: 1, boards: ["Zeytun"], teams: ["Traditional Marketing", "Digital Marketing"] },
      { name: "customer_service", tasks: 1, boards: ["Zeytun"], teams: ["Traditional Marketing"] },
      { name: "it", tasks: 0, boards: [], teams: ["Digital Marketing"] },
    ])
    as("outsider", "admin", OTHER_ORG)
    expect((await readUsage()).body.data).toEqual([{ name: "legal", tasks: 1, boards: ["Other"], teams: [] }])
    // The same right as removing a type: not a manager's, not a member's.
    for (const [id, role] of [["nazrin", "manager"], ["elvira", "sales"]]) {
      as(id, role)
      expect((await readUsage()).status, role).toBe(403)
      expect((await removeType((await idOf("it"))!)).status, role).toBe(403)
    }
    as("admin", "admin")

    // A type on a task stays; another company's type is not found; nothing changed.
    const kept = await removeType((await idOf("marketing"))!)
    expect([kept.status, kept.body.taskCount]).toEqual([400, 1])
    as("admin", "admin")
    expect((await removeType((await idOf("legal", OTHER_ORG))!)).status).toBe(404)
    expect(await idOf("legal", OTHER_ORG)).not.toBeNull()

    // A type no task has goes — from the list and from the team that ticked it, the other ticks kept.
    expect((await removeType((await idOf("it"))!)).status).toBe(200)
    expect(await idOf("it")).toBeNull()
    expect(await ticks(digital)).toEqual(["marketing"])
    expect(await ticks(traditional)).toEqual(["customer_service", "marketing"])
    expect((await readUsage()).body.data.map((row: { name: string }) => row.name)).toEqual(["marketing", "customer_service"])
  })

  it("a person switched off leaves the lists; out of a team — by null; a removed team takes only the grouping", async () => {
    await bypass(() => prisma.user.update({ where: { id: "turkan" }, data: { isActive: false } }))
    const members = (await readTeams()).body.data.teams.find((t: { id: string }) => t.id === traditional).members
    expect(members.map((m: { userId: string }) => m.userId)).toEqual(["elvira"])
    // «Komandadan çıxar» on a team's page names that team: moved meanwhile, the person stays where they went.
    expect((await place({ userId: "xayala", teamId: null, fromTeamId: traditional })).status).toBe(200)
    expect(await bypass(() => prisma.boardTeamMember.findFirst({ where: { userId: "xayala" }, select: { teamId: true } }))).toEqual({ teamId: digital })
    expect((await place({ userId: "xayala", teamId: null, fromTeamId: digital })).status).toBe(200)
    expect(await bypass(() => prisma.boardTeamMember.count({ where: { userId: "xayala" } }))).toBe(0)
    expect((await place({ userId: "xayala", teamId: digital })).status).toBe(200)
    expect((await place({ userId: "xayala", teamId: null })).body.data).toEqual({ userId: "xayala", teamId: null, role: null })
    expect(await bypass(() => prisma.boardTeamMember.count({ where: { userId: "xayala" } }))).toBe(0)

    const renamed = await call(oneTeam.PATCH(request("PATCH", `/api/v1/tasks/teams/${digital}`, { name: "Traditional Marketing" }), onTeam(digital)))
    expect(renamed.status).toBe(409)
    expect((await call(oneTeam.PATCH(request("PATCH", `/api/v1/tasks/teams/${digital}`, { name: "Digital" }), onTeam(digital)))).status).toBe(200)
    as("nazrin", "manager")
    expect((await call(oneTeam.DELETE(request("DELETE", `/api/v1/tasks/teams/${traditional}`), onTeam(traditional)))).status).toBe(403)
    as("admin", "admin")
    expect((await call(oneTeam.DELETE(request("DELETE", `/api/v1/tasks/teams/${traditional}`), onTeam(traditional)))).status).toBe(200)
    expect(await bypass(() => prisma.boardTeamMember.count({ where: { teamId: traditional } }))).toBe(0)
    // Its board stays, unlinked: it offers every type again.
    expect(await bypass(() => prisma.division.findUnique({ where: { id: BOARD_B }, select: { boardTeamId: true, isActive: true } }))).toEqual({ boardTeamId: null, isActive: true })
    // The people and their tasks are as they were.
    expect(await bypass(() => prisma.user.count({ where: { id: { in: ["elvira", "turkan"] } } }))).toBe(2)
    expect(await bypass(() => prisma.task.count({ where: { id: "t-elvira", deletedAt: null } }))).toBe(1)
  })

  // A team opens its boards to its people (team-boards.ts, owner 2026-12-10): Zeytun put Kamala
  // into two teams and she logged in to an empty «Lövhələr» — a team only chose task types then.
  it("a team opens its boards and their sections to its people, and they go when the person leaves", async () => {
    const divisions = await import("@/app/api/v1/divisions/route")
    const taskOne = await import("@/app/api/v1/tasks/[id]/route")
    const assignable = await import("@/app/api/v1/users/assignable/route")
    await bypass(async () => {
      for (const id of ["kamala", "rashida"]) {
        await prisma.user.create({ data: { id, organizationId: ORG, email: `${id}@teams.test`, name: id, passwordHash: "-", role: "sales", isActive: true } })
      }
      await prisma.division.create({ data: { id: "div-dm", organizationId: ORG, key: "DM", name: "Digital Marketing", isDepartment: true } })
      await prisma.division.create({ data: { id: "div-dm-zeytun", organizationId: ORG, key: "DMZ", name: "Zeytun", parentDivisionId: "div-dm" } })
      await prisma.division.create({ data: { id: "div-dm-pharma", organizationId: ORG, key: "DMP", name: "Pharmastore", parentDivisionId: "div-dm" } })
      // Pharmastore itself says «no» to Rashida.
      await prisma.boardPermission.create({ data: { organizationId: ORG, userId: "rashida", divisionId: "div-dm-pharma", canView: false } })
    })
    const sees = async (who: string) => {
      as(who, "sales")
      const res = await call(divisions.GET(request("GET", "/api/v1/divisions")))
      return res.body.data.divisions.map((d: { id: string }) => d.id).filter((id: string) => id.startsWith("div-dm")).sort()
    }
    const create = (who: string, divisionId: string) => {
      as(who, "sales")
      return call(tasks.POST(request("POST", "/api/v1/tasks", { title: `${who} on ${divisionId}`, divisionId })))
    }
    const offered = async (divisionId: string) => {
      as("admin", "admin")
      const res = await call(assignable.GET(request("GET", `/api/v1/users/assignable?divisionId=${divisionId}`)))
      return res.body.data.map((u: { id: string }) => u.id).filter((id: string) => ["kamala", "rashida"].includes(id)).sort()
    }

    // In no team: no board, and no task on one.
    expect(await sees("kamala")).toEqual([])
    expect((await create("kamala", "div-dm-zeytun")).status).toBe(403)

    as("admin", "admin")
    const team = (await makeTeam("Digital Marketing TEAM")).body.data.id as string
    expect((await place({ userId: "kamala", teamId: team })).status).toBe(200)
    expect((await place({ userId: "rashida", teamId: team })).status).toBe(200)
    // In the team before it has boards: still none.
    expect(await sees("kamala")).toEqual([])
    as("admin", "admin")
    expect((await call(oneTeam.PATCH(request("PATCH", `/api/v1/tasks/teams/${team}`, { boardIds: ["div-dm"] }), onTeam(team)))).status).toBe(200)

    // The team's department and every section of it — without a tick of her own.
    expect(await sees("kamala")).toEqual(["div-dm", "div-dm-pharma", "div-dm-zeytun"])
    expect(await bypass(() => prisma.boardPermission.count({ where: { userId: "kamala" } }))).toBe(0)
    // A board's own «no» still holds.
    expect(await sees("rashida")).toEqual(["div-dm", "div-dm-zeytun"])
    expect((await create("rashida", "div-dm-pharma")).status).toBe(403)

    // A full member: she makes a task there and finishes it, as a ticked member does.
    const made = await create("kamala", "div-dm-zeytun")
    expect(made.status).toBe(201)
    const id = made.body.data.id as string
    as("kamala", "sales")
    const done = await call(taskOne.PATCH(request("PATCH", `/api/v1/tasks/${id}`, { status: "done" }), { params: Promise.resolve({ id }) }))
    expect(done.status).toBe(200)
    expect(await bypass(() => prisma.task.findUnique({ where: { id }, select: { status: true } }))).toEqual({ status: "done" })

    // The board's tasks offer her among its people.
    expect(await offered("div-dm-zeytun")).toEqual(["kamala", "rashida"])
    expect(await offered("div-dm-pharma")).toEqual(["kamala"])

    // Out of the team: the boards go with it.
    as("admin", "admin")
    expect((await place({ userId: "kamala", teamId: null, fromTeamId: team })).status).toBe(200)
    expect(await sees("kamala")).toEqual([])
    expect((await create("kamala", "div-dm-zeytun")).status).toBe(403)
    expect(await offered("div-dm-zeytun")).toEqual(["rashida"])
  })

  // Owner, 2026-12-10: «если кому-то из пользователей не добавлено доски — не должен быть виден там; это также
  // касается других модулей». A section's people lists name only those who can open it (lib/module-people.ts).
  it("a section's people lists leave out whoever the module is hidden from; an admin is always there", async () => {
    const assignable = await import("@/app/api/v1/users/assignable/route")
    const roster = await import("@/app/api/v1/users/route")
    await bypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { modules: { crm: true, tasks: true, boards: true, sales: true, settings: true } } })
      await prisma.user.create({ data: { id: "hr-aynur", organizationId: ORG, email: "hr-aynur@teams.test", name: "hr-aynur", passwordHash: "-", role: "sales", isActive: true, hiddenModules: ["boards", "sales"] } })
      await prisma.user.create({ data: { id: "admin-hidden", organizationId: ORG, email: "admin-hidden@teams.test", name: "admin-hidden", passwordHash: "-", role: "admin", isActive: true, hiddenModules: ["boards"] } })
      // On the board itself, too: a tick on a board does not bring back a module hidden on the card.
      await prisma.boardPermission.create({ data: { organizationId: ORG, userId: "hr-aynur", divisionId: "div-dm-zeytun", ...FULL } })
    })
    const ids = async (handler: (req: NextRequest) => Promise<Response> | Response, url: string) => {
      as("admin", "admin")
      const res = await call(handler(request("GET", url)))
      expect(res.status).toBe(200)
      return res.body.data.map((u: { id: string }) => u.id) as string[]
    }
    const read = (url: string) => ids((req) => assignable.GET(req, { params: Promise.resolve({}) } as never), url)
    const readRoster = (url: string) => ids((req) => roster.GET(req, { params: Promise.resolve({}) } as never), url)

    // The whole organization when no module is named, as before.
    expect(await read("/api/v1/users/assignable")).toContain("hr-aynur")
    // The boards' pickers: not her; the admin, whose card hides nothing from an admin, yes.
    expect(await read("/api/v1/users/assignable?module=boards")).not.toContain("hr-aynur")
    expect(await read("/api/v1/users/assignable?module=boards")).toContain("admin-hidden")
    expect(await read("/api/v1/users/assignable?module=boards")).toContain("kamala")
    // A board's own list is the boards': her tick on it does not put her back.
    expect(await read("/api/v1/users/assignable?divisionId=div-dm-zeytun")).not.toContain("hr-aynur")
    expect(await read("/api/v1/users/assignable?divisionId=div-dm-zeytun")).toContain("rashida")
    // Another module, the same rule; a module name nobody knows narrows nothing.
    expect(await readRoster("/api/v1/users?module=sales")).not.toContain("hr-aynur")
    expect(await readRoster("/api/v1/users?module=sales")).toContain("kamala")
    expect(await readRoster("/api/v1/users")).toContain("hr-aynur")
    expect(await readRoster("/api/v1/users?module=nonsense")).toContain("hr-aynur")
  })
})

describe("board teams migration", () => {
  it("adds the team's task types and board link without touching a row; the trigger keeps a board and its team in one company", () => {
    const sql = readFileSync(path.join(ROOT, "prisma/migrations/20270115120000_board_team_task_types/migration.sql"), "utf8")
    expect(sql).toContain(`ALTER TABLE "board_teams" ADD COLUMN "taskTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`)
    expect(sql).toContain(`ALTER TABLE "divisions" ADD COLUMN "boardTeamId" TEXT`)
    expect(sql).toMatch(/REFERENCES "board_teams"\("id"\) ON DELETE SET NULL/u)
    expect(sql).toContain("CREATE TRIGGER divisions_board_team_coherence_trigger")
    expect(sql).not.toMatch(/\b(DELETE FROM|UPDATE "|INSERT INTO)/u)
  })

  it("ships both tables under FORCE ROW LEVEL SECURITY with the tenant policy; a person in a team once", () => {
    const sql = readFileSync(path.join(ROOT, "prisma/migrations/20261216100000_board_teams/migration.sql"), "utf8")
    for (const table of ["board_teams", "board_team_members"]) {
      expect(sql).toContain(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`)
      expect(sql).toContain(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`)
      expect(sql).toMatch(new RegExp(`CREATE POLICY tenant_isolation ON "${table}"\\s+USING \\("organizationId" = current_setting\\('app\\.org_id', true\\)`))
    }
    expect(sql).toContain('CREATE UNIQUE INDEX "board_team_members_userId_key" ON "board_team_members"("userId")')
    // 2026-12-02: one team per person lifted — once per team instead, the rows untouched.
    const several = readFileSync(path.join(ROOT, "prisma/migrations/20270114090000_board_team_members_several_teams/migration.sql"), "utf8")
    expect(several).toContain('DROP INDEX IF EXISTS "board_team_members_userId_key"')
    expect(several).toContain('CREATE UNIQUE INDEX "board_team_members_teamId_userId_key" ON "board_team_members"("teamId", "userId")')
    expect(several).not.toMatch(/DELETE|UPDATE|INSERT/u)
  })
})
