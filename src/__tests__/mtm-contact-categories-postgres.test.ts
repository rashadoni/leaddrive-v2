/**
 * Saving client categories, and filling a category field on a contact, against
 * a real Postgres.
 *
 * Why this exists: on 2026-10-02 the category editor shipped with every unit
 * test green and could not save once on prod. The transaction opened with
 * `tx.$queryRaw\`SELECT pg_advisory_xact_lock(...)\``; that function returns
 * `void`, Prisma cannot deserialize it, and the request died with P2010 before
 * touching a table. The tests mock Prisma, and a mock answers any raw query.
 * The same call had been copied from routes that had themselves never run.
 *
 * Here the real handlers run over a scratch database built from the real
 * schema, with the dictionary table's CHECK and one-active-version index taken
 * from its migration. Only the session and the tenant's plan are stubbed.
 *
 * The task handlers at the bottom took their lock the same way (some thirty
 * call sites did; `advisory-lock-uses-execute-raw.test.ts` keeps the pattern
 * from returning). They are here because fixing the lock is not the same as
 * the action working: behind it sits raw SQL that had never met a database.
 *
 * Set MTM_CONTACT_CATEGORIES_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   MTM_CONTACT_CATEGORIES_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and again in
 * the deploy («MTM client categories database gate»), where
 * `MTM_CONTACT_CATEGORIES_DB_GATE=required` turns a missing URL into a failure
 * so the gate cannot go quietly green.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const adminUrl = process.env.MTM_CONTACT_CATEGORIES_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_CONTACT_CATEGORIES_DB_GATE === "required") {
  throw new Error("MTM_CONTACT_CATEGORIES_TEST_DATABASE_URL is required by the MTM client categories database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_CONTACT_CATEGORIES_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_contact_categories_${process.pid}`
  const url = new URL(admin)
  url.pathname = `/${name}`
  // `@/lib/prisma` builds its client from DATABASE_URL on first import, which
  // happens after the scratch database exists (dynamic imports below).
  process.env.DATABASE_URL = url.toString()
  return { name, url: url.toString() }
})

vi.mock("@/lib/api-auth", () => ({
  getOrgId: vi.fn(),
  getSession: vi.fn().mockResolvedValue(null),
  requireAuth: vi.fn(async () => ({
    orgId: "org-categories",
    userId: "admin-user",
    role: "admin",
    email: "admin@example.com",
    name: "Admin",
    // A person at a browser, as requireAuth marks one: the live map gives an
    // employee's labels and colour to nobody else (an integration key comes
    // through the same wrapper as role «admin»).
    principalType: "session",
  })),
  isAuthError: (value: unknown) => value instanceof Response,
  // The organization's modules as the database has them: whether a push may go
  // to a person is read from there (lib/notifications.ts, resolvePushDecision).
  // Read each time, as api-auth reads it but without its 30-second cache: a
  // test that switches a module on is not answered from before.
  getOrgModuleContext: async (orgId: string) => {
    const { prisma } = await import("@/lib/prisma")
    const { moduleRecordFromOrgFields } = await import("@/lib/modules")
    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { plan: true, addons: true, features: true, modules: true } })
    return {
      plan: org?.plan || "starter",
      addons: (org?.addons as string[] | null) || [],
      modules: moduleRecordFromOrgFields({ features: org?.features, modules: org?.modules }),
    }
  },
}))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
// Nor is the mail transport: what is asked of it is read, nothing is sent.
vi.mock("@/lib/email", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/email")>(),
  sendEmail: vi.fn(async () => ({ success: true })),
}))
// Nor is a browser push sent: who it is addressed to, and with what, is read.
vi.mock("@/lib/push-send", () => ({
  sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0 })),
}))
// The bell rows of a new-doctor request are written after the answer has gone
// (the route does not await them). The test awaits the very sending it started
// instead of guessing from a count that stood still for a while: on a loaded
// runner the rows came more than 200 ms apart, and the third one landed after
// the test had counted two (deploy 50887760003, 2026-12-21).
const doctorRequestTold = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }))
vi.mock("@/lib/mtm/contact-create-request-notify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mtm/contact-create-request-notify")>()
  return {
    ...actual,
    notifyContactCreateRequestReviewers: (...args: Parameters<typeof actual.notifyContactCreateRequestReviewers>) => {
      const sending = actual.notifyContactCreateRequestReviewers(...args)
      doctorRequestTold.pending.push(sending)
      return sending
    },
  }
})
// The tenant's plan is not what is under test.
vi.mock("@/lib/tenant-capability-access", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null,
}))

const ROOT = process.cwd()
const ORG = "org-categories"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) {
    throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
  }
}

/**
 * `db push` builds tables from schema.prisma, which cannot express a CHECK or
 * a partial index. Those two are what decide whether a saved version is
 * accepted, so they are lifted from the migration that created them.
 */
function dictionaryConstraints(): string[] {
  const sql = readFileSync(
    path.join(ROOT, "prisma/migrations/20260808160000_mtm_contact_dictionaries/migration.sql"),
    "utf8",
  )
  const oneActive = sql.match(/CREATE UNIQUE INDEX "mtm_contact_dict_one_active_kind_key"[\s\S]*?;/)
  const signature = sql.match(/ALTER TABLE "mtm_contact_dictionaries"\s+ADD CONSTRAINT "mtm_contact_dict_signature_check"[\s\S]*?\);/)
  if (!oneActive || !signature) throw new Error("dictionary constraints not found in their migration")
  return [oneActive[0], signature[0]]
}

/**
 * The schema as `db push` can build it on any Postgres. Two knowledge-base
 * tables carry a pgvector column; the deploy's database service is plain
 * `postgres:16` without that extension (the pull-request one has it), and the
 * first version of this gate stopped every deploy by asking for it. Nothing
 * here reads those columns, so they are left out of the scratch schema.
 */
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "mtm-contact-categories-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

/**
 * One task per idempotency key is a partial unique index; schema.prisma only
 * declares the plain one.
 */
function taskSourceKeyIndex(): string {
  const sql = readFileSync(
    path.join(ROOT, "prisma/migrations/20260713170000_mtm_visit_next_action_idempotency/migration.sql"),
    "utf8",
  )
  const index = sql.match(/CREATE UNIQUE INDEX "mtm_tasks_org_source_key_unique"[\s\S]*?;/)
  if (!index) throw new Error("task sourceKey index not found in its migration")
  return index[0]
}

function send(method: "POST" | "PUT", url: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

function put(url: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${url}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("client categories on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(
      ["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"],
      { ...process.env, DATABASE_URL: scratch!.url },
    )
    for (const statement of [organizationForeignKeys(), ...dictionaryConstraints(), taskSourceKeyIndex()]) {
      prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, statement)
    }
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    await bypass(() => prisma.organization.create({ data: { id: ORG, name: "Zeytun Pharma", slug: "categories-test" } }))
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
  }, 60_000)

  it("saves a patient-count field for doctors, then a second edit on top of it", async () => {
    const { GET, PUT } = await import("@/app/api/v1/mtm/contact-categories/route")
    const { contactCategoriesForSave, defaultContactCategories } = await import("@/lib/mtm/contact-category-editor")

    const categories = defaultContactCategories()
    categories[0].fields = [{ key: "", order: 0, type: "NUMBER", required: false, labels: { ru: "", az: "Xəstə sayı", en: "" } }]
    const first = await PUT(put("/api/v1/mtm/contact-categories", {
      expectedDictionaryId: null,
      categories: contactCategoriesForSave(categories, "az"),
    }))
    const firstBody = await first.json()
    expect(firstBody).toMatchObject({ success: true, data: { version: 1, changed: true } })
    expect(first.status).toBe(200)

    categories[0].fields[0].key = "xeste_sayi"
    categories.push({ code: "", order: 0, labels: { ru: "", az: "Tibb bacısı", en: "" }, fields: [] })
    const second = await PUT(put("/api/v1/mtm/contact-categories", {
      expectedDictionaryId: firstBody.data.dictionaryId,
      categories: contactCategoriesForSave(categories, "az"),
    }))
    expect(await second.json()).toMatchObject({ success: true, data: { version: 2, changed: true } })

    const rows = await bypass(() => prisma.mtmContactDictionary.findMany({
      where: { organizationId: ORG, kind: "CLIENT_TYPE" },
      orderBy: { version: "asc" },
      select: { version: true, status: true, retiredAt: true },
    }))
    expect(rows.map((row: { version: number; status: string }) => [row.version, row.status])).toEqual([[1, "RETIRED"], [2, "ACTIVE"]])
    expect(rows[0].retiredAt).toBeInstanceOf(Date)

    const read = await (await GET(new NextRequest("http://localhost:3000/api/v1/mtm/contact-categories"))).json()
    expect(read.data.categories.map((category: { code: string }) => category.code))
      .toEqual(["DOCTOR", "PHARMACIST", "OTHER", "TIBB_BACISI"])
    expect(read.data.categories[0].fields[0]).toMatchObject({ key: "xeste_sayi", type: "NUMBER" })
    const audit = await bypass(() => prisma.mtmAuditLog.count({ where: { organizationId: ORG, action: "CONTACT_CATEGORIES_SAVED" } }))
    expect(audit).toBe(2)
  })

  it("stores the patient count on a doctor who existed before the field did", async () => {
    const { PUT } = await import("@/app/api/v1/mtm/contacts/[id]/dictionary-assignments/route")
    const { contactDictionaryAssignmentStateHash } = await import("@/lib/mtm/contact-dictionary-assignment")
    const contact = await bypass(() => prisma.mtmContact.create({
      data: { organizationId: ORG, firstName: "Leyla", lastName: "Əliyeva", displayName: "Əliyeva Leyla", type: "DOCTOR" },
      select: { id: true },
    }))
    const active = await bypass(() => prisma.mtmContactDictionary.findFirstOrThrow({
      where: { organizationId: ORG, kind: "CLIENT_TYPE", status: "ACTIVE" },
      select: { id: true },
    }))

    const response = await PUT(put(`/api/v1/mtm/contacts/${contact.id}/dictionary-assignments`, {
      expectedStateHash: contactDictionaryAssignmentStateHash([]),
      // No reason: this is what the card sends when a manager just fills it in.
      clientType: { dictionaryId: active.id, code: "DOCTOR", values: { xeste_sayi: 120 } },
      psychotype: null,
      productCategories: null,
      brandCategories: null,
    }), { params: Promise.resolve({ id: contact.id }) })
    expect(await response.json()).toMatchObject({ success: true, data: { created: 1 } })

    const stored = await bypass(() => prisma.mtmContact.findUniqueOrThrow({
      where: { id: contact.id },
      select: { type: true, categoryData: true, dictionaryAssignments: { select: { kind: true, entryCode: true, effectiveTo: true } } },
    }))
    expect(stored).toMatchObject({
      type: "DOCTOR",
      categoryData: { xeste_sayi: 120 },
      dictionaryAssignments: [{ kind: "CLIENT_TYPE", entryCode: "DOCTOR", effectiveTo: null }],
    })
  })

  // Owner, 2026-10-06: «может быть, что клиент привязан к нескольким агентам» —
  // and, asked what «Привязать» does to a client who already has an employee:
  // «добавлять агента». Until then attaching ENDED the current employee's
  // assignment: two of one agent's clients attached to another were taken away
  // from the first. The rules are effective-dated rows and relation filters,
  // which a mocked Prisma answers however it is told to — so they run here.
  describe("a client attached to several employees", () => {
    const today = new Date().toISOString().slice(0, 10)
    const ids = {} as Record<"seymur" | "rashad" | "leyla" | "aydin" | "vuqar" | "xalid", string>

    type Handler = (request: NextRequest) => Promise<Response>
    async function change(
      routes: { preview: Handler; execute: Handler },
      body: Record<string, unknown>,
      key: string,
    ) {
      const request = { reason: "Field ownership", ...body }
      const previewed = await (await routes.preview(send("POST", "/preview", request))).json()
      if (!previewed.data) throw new Error(`preview refused: ${JSON.stringify(previewed)}`)
      const preview = previewed.data
      const executed = await routes.execute(send("POST", "/execute", {
        ...request,
        previewToken: preview.previewToken,
        idempotencyKey: `several-employees-${key}`,
      }))
      return { preview, status: executed.status, result: await executed.json() }
    }
    async function assignments() {
      const { POST: preview } = await import("@/app/api/v1/mtm/contact-assignments/preview/route")
      const { POST: execute } = await import("@/app/api/v1/mtm/contact-assignments/route")
      return { preview: preview as Handler, execute: execute as Handler }
    }
    /** Who the client is attached to today, as the database has it: "name:ROLE", responsible first. */
    async function employeesOf(contactId: string): Promise<string[]> {
      const rows = await bypass(() => prisma.mtmContactAgentAssignment.findMany({
        where: { contactId, deletedAt: null, effectiveFrom: { lte: new Date(`${today}T00:00:00.000Z`) }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date(`${today}T00:00:00.000Z`) } }] },
        select: { role: true, agent: { select: { name: true } } },
        orderBy: [{ role: "asc" }, { agent: { name: "asc" } }],
      }))
      return rows.map((row: { role: string; agent: { name: string } }) => `${row.agent.name}:${row.role}`)
    }
    /** Names the Clients list returns for a query, and the employees it shows per client. */
    async function listed(query: string): Promise<Record<string, string[]>> {
      const { GET } = await import("@/app/api/v1/mtm/contacts/route")
      const response = await GET(new NextRequest(`http://localhost:3000/api/v1/mtm/contacts?status=ACTIVE&limit=200&${query}`))
      const body = await response.json() as { data: { contacts: Array<{ displayName: string; agentAssignments: Array<{ agent: { name: string } }> }> } }
      return Object.fromEntries(body.data.contacts
        .filter((contact) => contact.displayName.startsWith("Abbasov "))
        .map((contact) => [contact.displayName, contact.agentAssignments.map((assignment) => assignment.agent.name)]))
    }

    beforeAll(async () => {
      await bypass(async () => {
        for (const name of ["seymur", "rashad", "leyla"] as const) {
          ids[name] = (await prisma.mtmAgent.create({
            data: { organizationId: ORG, name: name[0].toUpperCase() + name.slice(1) },
            select: { id: true },
          })).id
        }
        for (const [key, firstName] of [["aydin", "Aydın"], ["vuqar", "Vüqar"], ["xalid", "Xalid"]] as const) {
          ids[key] = (await prisma.mtmContact.create({
            data: { organizationId: ORG, firstName, lastName: "Abbasov", displayName: `Abbasov ${firstName}`, type: "DOCTOR" },
            select: { id: true },
          })).id
        }
        // Seymur has Aydın and Xalid; nobody has Vüqar.
        for (const contactId of [ids.aydin, ids.xalid]) {
          await prisma.mtmContactAgentAssignment.create({
            data: { organizationId: ORG, contactId, agentId: ids.seymur, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
          })
        }
      })
    })

    it("adds a second employee to a client and takes nothing from the first", async () => {
      const body = { contactIds: [ids.aydin], mode: "ASSIGN", targetAgentId: ids.rashad, effectiveFrom: today }
      const { preview, status } = await change(await assignments(), body, "add-second")

      expect(preview.summary).toMatchObject({ selected: 1, assignable: 1, excluded: 0, additional: 1 })
      expect(status).toBe(200)
      expect(await employeesOf(ids.aydin)).toEqual(["Seymur:PRIMARY", "Rashad:SECONDARY"])

      // Both employees' lists hold the client, and each row names them both.
      expect(await listed(`ownerAgentId=${ids.seymur}`)).toEqual({ "Abbasov Aydın": ["Seymur", "Rashad"], "Abbasov Xalid": ["Seymur"] })
      expect(await listed(`ownerAgentId=${ids.rashad}`)).toEqual({ "Abbasov Aydın": ["Seymur", "Rashad"] })
      // The attach tab offers Rashad everyone he does not have yet — with or without an employee.
      expect(await listed(`notAgentId=${ids.rashad}`)).toEqual({ "Abbasov Vüqar": [], "Abbasov Xalid": ["Seymur"] })

      // The agents list resolves its tenant through getOrgId, not requireAuth.
      const { getOrgId } = await import("@/lib/api-auth")
      vi.mocked(getOrgId).mockResolvedValueOnce(ORG)
      const { GET } = await import("@/app/api/v1/mtm/agents/route")
      const agents = (await (await GET(new NextRequest("http://localhost:3000/api/v1/mtm/agents?limit=100"))).json()).data.agents as Array<{ name: string; clients: number | null }>
      const clients = Object.fromEntries(agents.map((agent) => [agent.name, agent.clients]))
      expect([clients.Seymur, clients.Rashad, clients.Leyla]).toEqual([2, 1, 0])
    })

    it("refuses to attach the same employee twice", async () => {
      const { preview } = await change(await assignments(), { contactIds: [ids.aydin], mode: "ASSIGN", targetAgentId: ids.rashad, effectiveFrom: today }, "add-twice")
      expect(preview.rows[0].issues).toEqual(["TARGET_ALREADY_ASSIGNED"])
      expect(await employeesOf(ids.aydin)).toEqual(["Seymur:PRIMARY", "Rashad:SECONDARY"])
    })

    it("makes the first employee of a client the responsible one", async () => {
      await change(await assignments(), { contactIds: [ids.vuqar], mode: "ASSIGN", targetAgentId: ids.leyla, effectiveFrom: today }, "first-employee")
      expect(await employeesOf(ids.vuqar)).toEqual(["Leyla:PRIMARY"])
    })

    // The route builder's «assign and add to the route» used to TRANSFER a
    // client of another employee to the route's employee.
    it("puts another employee's client into a route without taking the client away", async () => {
      const { PUT } = await import("@/app/api/v1/mtm/field-assignments/route")
      const attach = async (contactId: string, agentId: string) => {
        const response = await PUT(send("PUT", "/api/v1/mtm/field-assignments", {
          subjectType: "CONTACT", subjectId: contactId, agentId, keepOthers: true, effectiveFrom: today, reason: `Route builder: ${today}`,
        }))
        return response.status
      }
      const [taken, free] = await bypass(async () => {
        const created: string[] = []
        for (const [firstName, lastName] of [["Elçin", "Quliyev"], ["Fidan", "Rzayeva"]] as const) {
          created.push((await prisma.mtmContact.create({
            data: { organizationId: ORG, firstName, lastName, displayName: `${lastName} ${firstName}`, type: "DOCTOR" },
            select: { id: true },
          })).id)
        }
        await prisma.mtmContactAgentAssignment.create({
          data: { organizationId: ORG, contactId: created[0], agentId: ids.seymur, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
        })
        return created
      })

      expect(await attach(taken, ids.leyla)).toBe(200)
      expect(await employeesOf(taken)).toEqual(["Seymur:PRIMARY", "Leyla:SECONDARY"])
      // Asked twice — by a retry or a second route — it stays one attachment.
      expect(await attach(taken, ids.leyla)).toBe(200)
      expect(await employeesOf(taken)).toEqual(["Seymur:PRIMARY", "Leyla:SECONDARY"])
      // A client nobody has gets a responsible employee, as before.
      expect(await attach(free, ids.leyla)).toBe(200)
      expect(await employeesOf(free)).toEqual(["Leyla:PRIMARY"])
    })

    it("detaches one employee and leaves the other; the one who stays becomes responsible", async () => {
      const body = { contactIds: [ids.aydin], mode: "UNASSIGN", targetAgentId: null, sourceAgentId: ids.seymur, effectiveFrom: today }
      const { status } = await change(await assignments(), body, "detach-responsible")

      expect(status).toBe(200)
      expect(await employeesOf(ids.aydin)).toEqual(["Rashad:PRIMARY"])
      expect(await listed(`ownerAgentId=${ids.seymur}`)).toEqual({ "Abbasov Xalid": ["Seymur"] })
      // Nothing is deleted: the history keeps who had the client and until when.
      const history = await bypass(() => prisma.mtmContactAgentAssignment.count({ where: { contactId: ids.aydin } }))
      expect(history).toBe(3)
    })

    it("refuses to detach an employee the client is not attached to", async () => {
      const body = { contactIds: [ids.aydin], mode: "UNASSIGN", targetAgentId: null, sourceAgentId: ids.leyla, effectiveFrom: today }
      const { preview } = await change(await assignments(), body, "detach-stranger")
      expect(preview.rows[0].issues).toEqual(["SOURCE_NOT_ASSIGNED"])
      expect(await employeesOf(ids.aydin)).toEqual(["Rashad:PRIMARY"])
    })

    it("hands over the place of an employee who is not the responsible one", async () => {
      await change(await assignments(), { contactIds: [ids.xalid], mode: "ASSIGN", targetAgentId: ids.rashad, effectiveFrom: today }, "second-for-transfer")
      expect(await employeesOf(ids.xalid)).toEqual(["Seymur:PRIMARY", "Rashad:SECONDARY"])

      const { POST: preview } = await import("@/app/api/v1/mtm/contact-transfers/preview/route")
      const { POST: execute } = await import("@/app/api/v1/mtm/contact-transfers/route")
      const { status } = await change(
        { preview: preview as Handler, execute: execute as Handler },
        { contactIds: [ids.xalid], sourceAgentId: ids.rashad, targetAgentId: ids.leyla, effectiveFrom: today },
        "transfer-second",
      )

      expect(status).toBe(200)
      expect(await employeesOf(ids.xalid)).toEqual(["Seymur:PRIMARY", "Leyla:SECONDARY"])
    })

    it("detaches everyone when no employee is named, and the client is free again", async () => {
      const body = { contactIds: [ids.xalid], mode: "UNASSIGN", targetAgentId: null, effectiveFrom: today }
      await change(await assignments(), body, "detach-everyone")

      expect(await employeesOf(ids.xalid)).toEqual([])
      expect(Object.keys(await listed("assignmentState=UNASSIGNED"))).toEqual(["Abbasov Xalid"])
    })
  })

  // Prod, 2026-10-06, owner's screenshot of «Удалить агента»: «Invalid
  // `prisma.mtmAgent.deleteMany()` invocation: Foreign key constraint violated
  // on the constraint: `workforce_employee_team_memberships_agent_fkey`». Since
  // 2026-08-30 a trigger gives every new employee a team-membership row that
  // can be neither changed nor deleted, so nobody could be deleted at all. His
  // decision: an employee without work history can be; one with it cannot.
  // Triggers and cascades are what decide this, and a mocked Prisma has neither.
  describe("deleting an employee", () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) })

    /**
     * The handler is a privileged web operation: it wants a browser session —
     * marked as one, the way `getSession` marks it. The journal records an
     * actor only for a person at a browser, never for an integration key.
     */
    async function remove(agentId: string) {
      const { getSession } = await import("@/lib/api-auth")
      vi.mocked(getSession).mockResolvedValueOnce({ orgId: ORG, userId: "admin-user", role: "admin", email: "admin@example.com", name: "Admin", principalType: "session" } as never)
      const { DELETE } = await import("@/app/api/v1/mtm/agents/[id]/route")
      const response = await DELETE(new NextRequest(`http://localhost:3000/api/v1/mtm/agents/${agentId}`, { method: "DELETE" }), params(agentId))
      return { status: response.status, body: await response.json() }
    }
    const hire = (name: string) => bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name }, select: { id: true } }))
    const teamHistory = (agentId: string) => bypass(() => prisma.workforceEmployeeTeamMembership.count({ where: { agentId } }))

    beforeAll(async () => {
      const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
      const original = readFileSync(path.join(ROOT, "prisma/migrations/20260830130000_workforce_employee_team_membership_history/migration.sql"), "utf8")
      const follows = readFileSync(path.join(ROOT, "prisma/migrations/20261006120000_workforce_team_membership_follows_deleted_agent/migration.sql"), "utf8")

      // 1. Production as it stood. `db push` builds the key from schema.prisma
      //    under its own name and knows no triggers: put back the restricting
      //    key under the name production has, and the triggers of 2026-08-30.
      run(`DO $$ DECLARE existing text; BEGIN
        SELECT conname INTO existing FROM pg_constraint
        WHERE conrelid = '"workforce_employee_team_memberships"'::regclass AND confrelid = '"mtm_agents"'::regclass;
        EXECUTE format('ALTER TABLE "workforce_employee_team_memberships" DROP CONSTRAINT %I', existing);
      END $$;`)
      run(`ALTER TABLE "workforce_employee_team_memberships"
        ADD CONSTRAINT "workforce_employee_team_memberships_agent_fkey"
        FOREIGN KEY ("organizationId", "agentId") REFERENCES "mtm_agents"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;`)
      for (const pattern of [
        /CREATE OR REPLACE FUNCTION workforce_capture_employee_team_membership\(\)[\s\S]*?\$\$;/,
        /CREATE TRIGGER workforce_capture_employee_team_membership_after_change[\s\S]*?;/,
        /CREATE OR REPLACE FUNCTION workforce_reject_employee_team_membership_mutation\(\)[\s\S]*?\$\$;/,
        /CREATE TRIGGER workforce_employee_team_memberships_immutable[\s\S]*?;/,
      ]) {
        const statement = original.match(pattern)
        if (!statement) throw new Error(`not found in the 2026-08-30 migration: ${pattern}`)
        run(statement[0])
      }
      // That state is the bug: an employee nobody has ever worked with cannot be deleted.
      const stuck = await hire("Undeletable before the migration")
      await expect(bypass(() => prisma.mtmAgent.delete({ where: { id: stuck.id } }))).rejects.toThrow(/workforce_employee_team_memberships_agent_fkey|Foreign key/i)

      // 2. The migration, exactly as production will run it.
      run(follows)
    }, 120_000)

    it("removes an employee from Field while retaining the team and client history", async () => {
      const agent = await hire("Created by mistake")
      expect(await teamHistory(agent.id)).toBe(1)
      // Clients attached to them are an arrangement, not work history.
      const client = await bypass(() => prisma.mtmContact.create({
        data: { organizationId: ORG, firstName: "Kamran", lastName: "Hüseynov", displayName: "Hüseynov Kamran", type: "DOCTOR" },
        select: { id: true },
      }))
      await bypass(() => prisma.mtmContactAgentAssignment.create({
        data: { organizationId: ORG, contactId: client.id, agentId: agent.id, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
      }))

      const { status, body } = await remove(agent.id)

      expect([status, body]).toEqual([200, { success: true }])
      expect(await bypass(() => prisma.mtmAgent.count({ where: { id: agent.id, fieldDeletedAt: null } }))).toBe(0)
      expect(await teamHistory(agent.id)).toBe(1)
      expect(await bypass(() => prisma.mtmContactAgentAssignment.count({ where: { agentId: agent.id } }))).toBe(1)
      // Client and assignment records are retained for history.
      expect(await bypass(() => prisma.mtmContact.count({ where: { id: client.id } }))).toBe(1)
      // Retained actor and audit stay linked, in the same transaction.
      const journal = await bypass(() => prisma.mtmAuditLog.findMany({
        where: { organizationId: ORG, action: "AGENT_DELETE", entityId: agent.id },
        select: { agentId: true, actorUserId: true, entity: true, metadataKind: true, oldData: true },
      }))
      expect(journal).toEqual([{
        agentId: agent.id,
        actorUserId: "admin-user",
        entity: "agent",
        metadataKind: "agent_delete",
        oldData: { id: agent.id, name: "Created by mistake", role: "AGENT" },
      }])
    })

    it("removes Field access for an employee with a visit without deleting the visit", async () => {
      const agent = await hire("Has been in the field")
      const visit = await bypass(async () => {
        const customer = await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Mərkəzi Klinika" }, select: { id: true } })
        return prisma.mtmVisit.create({ data: { organizationId: ORG, agentId: agent.id, customerId: customer.id }, select: { id: true } })
      })

      const { status, body } = await remove(agent.id)

      expect(status).toBe(200)
      expect(body).toEqual({ success: true })
      expect(await bypass(() => prisma.mtmAgent.count({ where: { id: agent.id, fieldDeletedAt: null } }))).toBe(0)
      expect(JSON.stringify(body)).not.toMatch(/prisma|constraint|fkey/i)
      // Before this check the delete cascaded through the employee's visits.
      expect(await bypass(() => prisma.mtmAgent.count({ where: { id: agent.id } }))).toBe(1)
      expect(await bypass(() => prisma.mtmVisit.count({ where: { id: visit.id } }))).toBe(1)
      // Removal is recorded while all historical facts remain.
      expect(await bypass(() => prisma.mtmAuditLog.count({ where: { action: "AGENT_DELETE", entityId: agent.id } }))).toBe(1)
    })

    it("stops push delivery to a removed Field actor while keeping an independent Time phone reachable", async () => {
      const { notifyAgents } = await import("@/lib/mtm/push-notify")
      const { agentsReachableByPush } = await import("@/lib/mtm/agent-task-glance")
      const field = await hire("Removed push recipient")
      const person = await bypass(() => prisma.user.create({ data: { organizationId: ORG,
        email: `time-push-${field.id}@fixture.invalid`, name: "Time push recipient", role: "viewer", passwordHash: "!fixture-no-login" }, select: { id: true } }))
      const time = await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, userId: person.id,
        name: "Time push recipient", role: "EMPLOYEE", attendanceParticipant: true }, select: { id: true } }))
      await bypass(() => prisma.mtmDeviceToken.createMany({ data: [
        { organizationId: ORG, agentId: field.id, token: `fixture-field-${field.id}` },
        { organizationId: ORG, agentId: time.id, token: `fixture-time-${time.id}` },
      ] }))
      expect((await remove(field.id)).status).toBe(200)
      const send = vi.fn(async ({ messages }: { messages: Array<{ token: string }> }) =>
        messages.map(({ token }) => ({ token, ok: true as const })))
      const sent = await bypass(() => notifyAgents({ client: prisma, organizationId: ORG,
        agentIds: [field.id, time.id], title: "Synthetic", body: "No provider access", configured: true, send: send as never }))
      expect(sent).toEqual({ sent: 1, failed: 0, retired: 0 })
      expect(send.mock.calls[0][0].messages.map(m => m.token)).toEqual([`fixture-time-${time.id}`])
      expect(await bypass(() => agentsReachableByPush(prisma, ORG, [field.id, time.id], true))).toEqual(new Set([time.id]))
      expect(await bypass(() => prisma.mtmDeviceToken.count({ where: { agentId: field.id } }))).toBe(1)
    })

    it("still refuses to rewrite or erase the team history of an employee who exists", async () => {
      const agent = await hire("Still employed")
      const erase = bypass(() => prisma.$executeRaw`DELETE FROM "workforce_employee_team_memberships" WHERE "agentId" = ${agent.id}`)
      await expect(erase).rejects.toThrow(/immutable/i)
      const rewrite = bypass(() => prisma.$executeRaw`UPDATE "workforce_employee_team_memberships" SET "source" = 'TAMPERED' WHERE "agentId" = ${agent.id}`)
      await expect(rewrite).rejects.toThrow(/immutable/i)
      expect(await teamHistory(agent.id)).toBe(1)
    })
  })

  describe("task actions behind the same lock", () => {
    const AGENT_USER = "field-user"
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    let agentId!: string

    /** The next request is made by the field employee, not by the administrator. */
    async function asAssignee() {
      const { requireAuth } = await import("@/lib/api-auth")
      vi.mocked(requireAuth).mockResolvedValueOnce({
        orgId: ORG,
        userId: AGENT_USER,
        role: "member",
        email: "anar@example.com",
        name: "Anar",
      } as never)
    }

    beforeAll(async () => {
      await bypass(async () => {
        await prisma.user.create({
          data: { id: AGENT_USER, organizationId: ORG, email: "anar@example.com", name: "Anar", passwordHash: "-", role: "member" },
        })
        agentId = (await prisma.mtmAgent.create({
          data: { organizationId: ORG, name: "Anar", userId: AGENT_USER },
          select: { id: true },
        })).id
      })
    })

    it("duplicates a task to another date, and a repeated request returns the same copy", async () => {
      const { POST } = await import("@/app/api/v1/mtm/tasks/[id]/duplicate/route")
      const source = await bypass(() => prisma.mtmTask.create({
        data: { organizationId: ORG, agentId, title: "Həkimə zəng", dueDate: new Date("2026-10-05T09:00:00.000Z") },
        select: { id: true },
      }))
      const body = { targetDueDate: "2026-10-12T09:00:00.000Z", idempotencyKey: "duplicate-to-next-week", expectedVersion: 1 }

      const first = await POST(send("POST", `/api/v1/mtm/tasks/${source.id}/duplicate`, body), params(source.id))
      const firstBody = await first.json()
      expect(firstBody).toMatchObject({ success: true, data: { title: "Həkimə zəng", status: "PENDING", idempotent: false } })
      expect(first.status).toBe(201)

      const again = await POST(send("POST", `/api/v1/mtm/tasks/${source.id}/duplicate`, body), params(source.id))
      expect(await again.json()).toMatchObject({ success: true, data: { id: firstBody.data.id, idempotent: true } })

      const copies = await bypass(() => prisma.mtmTask.findMany({
        where: { organizationId: ORG, copiedFromId: source.id },
        select: { id: true, dueDate: true, events: { select: { type: true } } },
      }))
      expect(copies).toEqual([
        { id: firstBody.data.id, dueDate: new Date("2026-10-12T09:00:00.000Z"), events: [{ type: "COPIED" }] },
      ])
    })

    it("adds a comment to a task", async () => {
      const { POST } = await import("@/app/api/v1/mtm/tasks/[id]/events/route")
      const task = await bypass(() => prisma.mtmTask.create({
        data: { organizationId: ORG, agentId, title: "Aptekə baş çək" },
        select: { id: true },
      }))

      const response = await POST(
        send("POST", `/api/v1/mtm/tasks/${task.id}/events`, { clientEventId: "comment-0001", comment: "Sabah 10:00-da" }),
        params(task.id),
      )
      expect(await response.json()).toMatchObject({ success: true, data: { type: "COMMENTED", comment: "Sabah 10:00-da", idempotent: false } })
      expect(response.status).toBe(201)

      const stored = await bypass(() => prisma.mtmTaskEvent.findMany({
        where: { organizationId: ORG, taskId: task.id },
        select: { type: true, comment: true, clientEventId: true },
      }))
      expect(stored).toEqual([{ type: "COMMENTED", comment: "Sabah 10:00-da", clientEventId: "comment-0001" }])
    })

    it("creates the next occurrence when a repeating task is completed, twice in a row", async () => {
      const { PUT } = await import("@/app/api/v1/mtm/tasks/[id]/route")
      const root = await bypass(() => prisma.mtmTask.create({
        data: {
          organizationId: ORG,
          agentId,
          title: "Həftəlik hesabat",
          dueDate: new Date("2026-10-05T09:00:00.000Z"),
          recurrenceRule: "WEEKLY",
          recurrenceInterval: 1,
          recurrenceTimezone: "Asia/Baku",
        },
        select: { id: true },
      }))

      await asAssignee()
      const first = await PUT(
        send("PUT", `/api/v1/mtm/tasks/${root.id}`, { status: "COMPLETED", result: "Göndərildi", expectedVersion: 1 }),
        params(root.id),
      )
      expect(await first.json()).toMatchObject({ success: true })
      expect(first.status).toBe(200)

      const series = () => bypass(() => prisma.mtmTask.findMany({
        where: { organizationId: ORG, recurrenceParentId: root.id },
        orderBy: { dueDate: "asc" },
        select: { id: true, status: true, dueDate: true, version: true },
      }))
      const afterFirst = await series()
      expect(afterFirst.map((task: { status: string; dueDate: Date }) => [task.status, task.dueDate.toISOString()]))
        .toEqual([["PENDING", "2026-10-12T09:00:00.000Z"]])

      // The second completion starts from a generated task, so the series root
      // is read back with raw SQL before the next date is computed.
      await asAssignee()
      const second = await PUT(
        send("PUT", `/api/v1/mtm/tasks/${afterFirst[0].id}`, { status: "COMPLETED", result: "Göndərildi", expectedVersion: afterFirst[0].version }),
        params(afterFirst[0].id),
      )
      expect(await second.json()).toMatchObject({ success: true })
      expect((await series()).map((task: { status: string; dueDate: Date }) => [task.status, task.dueDate.toISOString()]))
        .toEqual([["COMPLETED", "2026-10-12T09:00:00.000Z"], ["PENDING", "2026-10-19T09:00:00.000Z"]])
    })
  })

  // «Стоит N минут»: the current stop, kept with the latest position by every
  // GPS write. No CI step compares schema.prisma with the SQL of a migration,
  // and this scratch database is built by `db push` — so a column misspelled
  // in the migration would fail every GPS write on production with nothing
  // red beforehand. Here the four columns are taken away and put back by the
  // real migration file, and the real writer is driven through a day against
  // them.
  describe("the anchor of the current stop", () => {
    const AT = Date.parse("2026-10-09T08:00:00.000Z")
    const at = (minutes: number) => new Date(AT + minutes * 60_000)
    /** About this many metres north of the place. */
    const north = (meters: number) => 40.4 + meters / 111_195
    let agentId = ""
    type Point = { minutes: number; latitude?: number; isMoving?: boolean; speed?: number | null; accuracy?: number | null }
    async function gps(point: Point) {
      const { advanceMtmAgentLatestLocation } = await import("@/lib/mtm/mobile-location-latest")
      await bypass(() => prisma.$transaction((tx) => advanceMtmAgentLatestLocation(tx, {
        organizationId: ORG, agentId, sourceLocationId: null, payloadSha256: null,
        latitude: point.latitude ?? 40.4, longitude: 49.85, accuracy: point.accuracy === undefined ? 10 : point.accuracy,
        speed: point.speed === undefined ? 0 : point.speed, heading: null, altitude: null, battery: 80,
        isMoving: point.isMoving ?? false, recordedAt: at(point.minutes), receivedAt: at(point.minutes),
      })))
    }
    const row = () => bypass(() => prisma.mtmAgentLatestLocation.findUniqueOrThrow({
      where: { organizationId_agentId: { organizationId: ORG, agentId } },
      select: { latitude: true, recordedAt: true, stationarySince: true, stationaryLatitude: true, stationaryLongitude: true, stationaryConfirmedAt: true },
    }))

    beforeAll(async () => {
      const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
      // Production as it stood before the migration…
      run(`ALTER TABLE "mtm_agent_latest_locations" DROP COLUMN "stationarySince", DROP COLUMN "stationaryLatitude", DROP COLUMN "stationaryLongitude", DROP COLUMN "stationaryConfirmedAt";`)
      // …then the migration itself, the very file the deploy applies. Twice: it must be safe to re-run.
      const migration = readFileSync(path.join(ROOT, "prisma/migrations/20261009200000_mtm_latest_location_stationary_anchor/migration.sql"), "utf8")
      run(migration)
      run(migration)
      agentId = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Stationary Anchor" }, select: { id: true } }))).id
    }, 120_000)

    it("starts with the first still point and keeps that moment while he stands", async () => {
      await gps({ minutes: 0 })
      expect(await row()).toMatchObject({ stationarySince: at(0), stationaryLatitude: 40.4, stationaryLongitude: 49.85, stationaryConfirmedAt: at(0) })
      await gps({ minutes: 1, latitude: north(8) })
      await gps({ minutes: 2, latitude: north(-6) })
      const standing = await row()
      expect(standing.stationarySince).toEqual(at(0))
      // Each still point confirms the stop.
      expect(standing.stationaryConfirmedAt).toEqual(at(2))
      // The position itself goes on advancing.
      expect(standing.recordedAt).toEqual(at(2))
      expect(standing.latitude).toBeCloseTo(north(-6), 9)
      // The stop is measured from where it began, not from the last point.
      expect(standing.stationaryLatitude).toBe(40.4)
    })

    it("is cleared by a moving point and started again by the next stop", async () => {
      await gps({ minutes: 3, latitude: north(300), isMoving: true, speed: 9 })
      expect(await row()).toMatchObject({ stationarySince: null, stationaryLatitude: null, stationaryLongitude: null, stationaryConfirmedAt: null, recordedAt: at(3) })
      await gps({ minutes: 4, latitude: north(600) })
      await gps({ minutes: 5, latitude: north(600) })
      expect(await row()).toMatchObject({ stationarySince: at(4), stationaryLatitude: north(600) })
    })

    it("starts again sixty metres away, and after eleven minutes of silence", async () => {
      await gps({ minutes: 6, latitude: north(660) })
      expect(await row()).toMatchObject({ stationarySince: at(6), stationaryLatitude: north(660) })
      await gps({ minutes: 17, latitude: north(660) })
      expect((await row()).stationarySince).toEqual(at(17))
    })

    it("is left alone by a still coordinate too vague to trust, and by a point older than the row", async () => {
      await gps({ minutes: 18, latitude: north(5_000), accuracy: 300 })
      // The row advances — the map's own accuracy rule decides what it shows —; the stop is neither moved nor confirmed.
      expect(await row()).toMatchObject({ recordedAt: at(18), stationarySince: at(17), stationaryLatitude: north(660), stationaryConfirmedAt: at(17) })
      await gps({ minutes: 10, latitude: north(-900) })
      expect(await row()).toMatchObject({ recordedAt: at(18), stationarySince: at(17), stationaryConfirmedAt: at(17) })
    })

    it("two points arriving at once leave a row that tells the truth about one of them", async () => {
      await Promise.all([
        gps({ minutes: 19, latitude: north(660) }),
        gps({ minutes: 20, latitude: north(9_000), isMoving: true, speed: 12 }),
      ])
      const after = await row()
      expect(after.recordedAt).toEqual(at(20))
      // The moving point is the newest: whatever the order of arrival, nobody is «standing since» anything.
      expect(after).toMatchObject({ stationarySince: null, stationaryLatitude: null, stationaryLongitude: null })
    })

    it("vague points do not keep a stop alive: after a quarter of an hour of them it starts again", async () => {
      await gps({ minutes: 40 })
      expect((await row()).stationarySince).toEqual(at(40))
      // Every minute a coordinate, none of them worth trusting — one of them five kilometres away.
      for (let minutes = 41; minutes <= 55; minutes += 1) await gps({ minutes, accuracy: 300, latitude: minutes === 48 ? north(5_000) : 40.4 })
      expect(await row()).toMatchObject({ recordedAt: at(55), stationarySince: at(40), stationaryConfirmedAt: at(40) })
      // A good point at the very same place: the same place, but nobody knows about the fifteen minutes.
      await gps({ minutes: 56 })
      expect(await row()).toMatchObject({ stationarySince: at(56), stationaryConfirmedAt: at(56) })
    })

    it("a vague point that says he is moving ends the stop all the same", async () => {
      await gps({ minutes: 57 })
      expect((await row()).stationarySince).toEqual(at(56))
      await gps({ minutes: 58, accuracy: 300, isMoving: true, speed: 9 })
      expect(await row()).toMatchObject({ stationarySince: null, stationaryConfirmedAt: null, recordedAt: at(58) })
    })

    it("a stop that a build without the anchor rode over is not believed afterwards", async () => {
      await gps({ minutes: 60 })
      await gps({ minutes: 61 })
      expect((await row()).stationarySince).toEqual(at(60))
      // The release is rolled back: the older build advances the position and
      // its time for a day and knows nothing of the four columns.
      await bypass(() => prisma.mtmAgentLatestLocation.update({
        where: { organizationId_agentId: { organizationId: ORG, agentId } },
        data: { latitude: 40.4, longitude: 49.85, recordedAt: at(24 * 60 + 59) },
      }))
      // The release is back, and he stands at the same place a minute later.
      await gps({ minutes: 24 * 60 + 60 })
      expect(await row()).toMatchObject({ stationarySince: at(24 * 60 + 60), stationaryConfirmedAt: at(24 * 60 + 60) })
    })

    it("reaches the live map's list: «стоит с …» for the employee who stands", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      try {
        const DAY = 24 * 60
        vi.setSystemTime(at(2 * DAY + 31))
        const workDate = new Date("2026-10-11T00:00:00.000Z")
        await bypass(() => prisma.mtmAgentWorkday.create({
          data: { organizationId: ORG, agentId, workDate, status: "STARTED", startedAt: at(2 * DAY - 60) },
        }))
        // He stops at 08:21 and is still there at 08:30; each point is also a row of raw GPS, as an upload writes it.
        for (const minutes of [2 * DAY + 21, 2 * DAY + 24, 2 * DAY + 27, 2 * DAY + 30]) {
          await gps({ minutes, latitude: north(9_000) })
          await bypass(() => prisma.mtmAgentLocation.create({
            data: { organizationId: ORG, agentId, latitude: north(9_000), longitude: 49.85, accuracy: 10, speed: 0, isMoving: false, recordedAt: at(minutes) },
          }))
        }
        // An upload also marks the phone as heard from.
        await bypass(() => prisma.mtmAgent.update({ where: { id: agentId }, data: { isOnline: true, lastSeenAt: at(2 * DAY + 30) } }))
        const { GET } = await import("@/app/api/v1/mtm/locations/route")
        const response = await GET(new NextRequest("http://localhost:3000/api/v1/mtm/locations"))
        const body = await response.json()
        expect(response.status, JSON.stringify(body).slice(0, 300)).toBe(200)
        const mine = body.data.agentLocations.find((entry: { agentId: string }) => entry.agentId === agentId)
        expect(mine).toMatchObject({ fieldStatus: "STOPPED", stationarySince: at(2 * DAY + 21).toISOString() })
      } finally {
        vi.useRealTimers()
      }
    })

    // The owner's line of 2026-10-15: from 3 km/h as a screen shows it
    // (src/lib/mtm/gps-speed.ts). The live map reads the newest five points
    // itself and asks the database for any moving one older than that within
    // five minutes — so the line is drawn twice, once in a Prisma filter on
    // the stored column. Here the moving point is the sixth newest: only
    // Postgres can see it.
    it("a standing phone's jitter reads «Стоит» on the live map, and 3 km/h as shown reads «В пути» from the database alone", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      try {
        const DAY = 24 * 60
        const { GET } = await import("@/app/api/v1/mtm/locations/route")
        async function statusAfter(start: number, firstSpeed: number) {
          // One point at `firstSpeed`, then two and a half minutes of a phone lying still.
          const speeds = [firstSpeed, 1.4, 2.4, 1.9, 2.4, 1.1]
          for (const [index, speed] of speeds.entries()) {
            const minutes = start + index / 2
            await gps({ minutes, latitude: north(9_000), speed })
            // The flag left unset, as the web and API-key entry leaves it: the speed alone has to say it.
            await bypass(() => prisma.mtmAgentLocation.create({
              data: { organizationId: ORG, agentId, latitude: north(9_000), longitude: 49.85, accuracy: 10, speed, isMoving: false, recordedAt: at(minutes) },
            }))
          }
          await bypass(() => prisma.mtmAgent.update({ where: { id: agentId }, data: { isOnline: true, lastSeenAt: at(start + 2.5) } }))
          vi.setSystemTime(at(start + 3))
          const response = await GET(new NextRequest("http://localhost:3000/api/v1/mtm/locations"))
          const body = await response.json()
          expect(response.status, JSON.stringify(body).slice(0, 300)).toBe(200)
          return body.data.agentLocations.find((entry: { agentId: string }) => entry.agentId === agentId)?.fieldStatus
        }
        // 2.4 km/h is «2 km/h» on a screen: jitter. Until 2026-10-15 it said «В пути».
        expect(await statusAfter(2 * DAY + 41, 2.4)).toBe("STOPPED")
        // 2.5 km/h is «3 km/h».
        expect(await statusAfter(2 * DAY + 51, 2.5)).toBe("ON_ROAD")
      } finally {
        vi.useRealTimers()
      }
    })
  })

  // Labels and a personal map colour on an employee's card (owner, 2026-10-09:
  // «добей до 100 %»). A text array is the kind of column a mocked Prisma
  // proves nothing about: the default, the round trip and «has any of these»
  // are decided by Postgres. The two columns are taken away and put back by
  // the real migration file, then written and searched through the real routes.
  describe("labels and a map colour on an employee", () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const asWebAdmin = async () => {
      const { getSession } = await import("@/lib/api-auth")
      vi.mocked(getSession).mockResolvedValue({ orgId: ORG, userId: "admin-user", role: "admin", email: "admin@example.com", name: "Admin" } as never)
    }
    let labelled = ""
    let plain = ""

    beforeAll(async () => {
      const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
      // Production as it stood before the migration…
      run(`ALTER TABLE "mtm_agents" DROP COLUMN "tags", DROP COLUMN "mapColor";`)
      // …an employee hired by the build that knew neither column…
      run(`INSERT INTO "mtm_agents" ("id", "organizationId", "name", "updatedAt") VALUES ('agent-before-labels', '${ORG}', 'Hired Before Labels', now());`)
      // …then the migration itself, the very file the deploy applies. Twice: it must be safe to re-run.
      const migration = readFileSync(path.join(ROOT, "prisma/migrations/20261010090000_mtm_agent_tags_map_color/migration.sql"), "utf8")
      run(migration)
      run(migration)
      labelled = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Labelled Person" }, select: { id: true } }))).id
      plain = "agent-before-labels"
    }, 120_000)

    afterAll(async () => {
      const { getSession } = await import("@/lib/api-auth")
      vi.mocked(getSession).mockResolvedValue(null)
    })

    it("everybody starts with no labels and no colour — also the people hired before the columns existed", async () => {
      const rows = await bypass(() => prisma.mtmAgent.findMany({
        where: { id: { in: [labelled, plain] } }, orderBy: { name: "asc" }, select: { name: true, tags: true, mapColor: true },
      }))
      expect(rows).toEqual([
        { name: "Hired Before Labels", tags: [], mapColor: null },
        { name: "Labelled Person", tags: [], mapColor: null },
      ])
    })

    it("stores what the manager typed, tidied, and gives it back to the web — the array comes back as it went in", async () => {
      await asWebAdmin()
      const { GET, PUT } = await import("@/app/api/v1/mtm/agents/[id]/route")
      const saved = await PUT(put(`/api/v1/mtm/agents/${labelled}`, { tags: ["  стажёр ", "Север", "север", "VIP №1"], mapColor: "teal" }), params(labelled))
      const savedBody = await saved.json()
      expect(saved.status, JSON.stringify(savedBody).slice(0, 300)).toBe(200)
      const stored = await bypass(() => prisma.mtmAgent.findUniqueOrThrow({ where: { id: labelled }, select: { tags: true, mapColor: true, name: true } }))
      expect(stored).toEqual({ name: "Labelled Person", tags: ["стажёр", "Север", "VIP №1"], mapColor: "teal" })
      const read = await (await GET(new NextRequest(`http://localhost:3000/api/v1/mtm/agents/${labelled}`), params(labelled))).json()
      expect(read.data).toMatchObject({ tags: ["стажёр", "Север", "VIP №1"], mapColor: "teal" })

      // A label that could start a spreadsheet formula is refused, and nothing is written.
      const refused = await PUT(put(`/api/v1/mtm/agents/${labelled}`, { tags: ["=cmd"] }), params(labelled))
      expect(refused.status).toBe(400)
      expect((await bypass(() => prisma.mtmAgent.findUniqueOrThrow({ where: { id: labelled }, select: { tags: true } }))).tags).toEqual(["стажёр", "Север", "VIP №1"])
      // Saving something else leaves the labels alone; an empty list takes them all off.
      await PUT(put(`/api/v1/mtm/agents/${labelled}`, { name: "Labelled Person" }), params(labelled))
      expect((await bypass(() => prisma.mtmAgent.findUniqueOrThrow({ where: { id: labelled }, select: { tags: true, mapColor: true } }))))
        .toEqual({ tags: ["стажёр", "Север", "VIP №1"], mapColor: "teal" })
    })

    it("the live map's list carries them, and its search finds an employee by a label as well as by name", async () => {
      await asWebAdmin()
      const { GET } = await import("@/app/api/v1/mtm/locations/route")
      const roster = async (query = "") => {
        const response = await GET(new NextRequest(`http://localhost:3000/api/v1/mtm/locations${query}`))
        const body = await response.json()
        expect(response.status, JSON.stringify(body).slice(0, 300)).toBe(200)
        return body.data.agentLocations as Array<{ agentId: string; name: string; tags: string[]; mapColor: string | null }>
      }
      const everybody = await roster()
      expect(everybody.find((row) => row.agentId === labelled)).toMatchObject({ tags: ["стажёр", "Север", "VIP №1"], mapColor: "teal" })
      expect(everybody.find((row) => row.agentId === plain)).toMatchObject({ tags: [], mapColor: null })
      // By a part of a label, in any case; by a name as before; and a word that is neither finds nobody.
      expect((await roster(`?employee=${encodeURIComponent("СЕВ")}`)).map((row) => row.agentId)).toEqual([labelled])
      // From the middle of a label too: «a part» is not «the beginning».
      expect((await roster(`?employee=${encodeURIComponent("евер")}`)).map((row) => row.agentId)).toEqual([labelled])
      expect((await roster(`?employee=${encodeURIComponent("vip")}`)).map((row) => row.agentId)).toEqual([labelled])
      expect((await roster(`?employee=${encodeURIComponent("Before Labels")}`)).map((row) => row.agentId)).toEqual([plain])
      expect(await roster(`?employee=${encodeURIComponent("нет-такого")}`)).toEqual([])

      await bypass(() => prisma.mtmAgent.update({ where: { id: labelled }, data: { tags: [], mapColor: null } }))
      expect((await roster(`?employee=${encodeURIComponent("сев")}`)).map((row) => row.agentId)).toEqual([])
    })
  })

  // «Тут код агента — чтоб автоматически задавался, последовательно» (owner,
  // 2026-10-20). Which code is taken is decided by the database's unique index
  // on the organization and the code: two saves at the same moment draw the
  // same number, and only Postgres says which of them lost — in a refusal a
  // mocked Prisma has to be told the shape of.
  describe("an agent's code given in sequence", () => {
    const CODES = "org-agent-codes"
    const asWebAdmin = async () => {
      const { getSession } = await import("@/lib/api-auth")
      vi.mocked(getSession).mockResolvedValue({ orgId: CODES, userId: "codes-admin", role: "admin", email: "codes-admin@example.com", name: "Admin" } as never)
    }
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const codeOf = async (id: string) => (await bypass(() => prisma.mtmAgent.findUniqueOrThrow({ where: { id }, select: { externalCode: true } }))).externalCode

    beforeAll(async () => {
      await bypass(async () => {
        await prisma.organization.create({ data: { id: CODES, name: "Fictional code company", slug: "agent-codes-test" } })
        // Newest last: a manager with AG-007, an agent once typed by hand as NZ-001, the newest agent AG-016.
        const day = (n: number) => new Date(Date.UTC(2026, 9, n))
        await prisma.mtmAgent.create({ data: { id: "codes-manager", organizationId: CODES, name: "Fictional Manager", role: "MANAGER", externalCode: "AG-007", createdAt: day(2) } })
        await prisma.mtmAgent.create({ data: { id: "codes-typed", organizationId: CODES, name: "Fictional Typed", externalCode: "NZ-001", createdAt: day(3) } })
        await prisma.mtmAgent.create({ data: { id: "codes-newest", organizationId: CODES, name: "Fictional Newest", externalCode: "AG-016", status: "INACTIVE", createdAt: day(19) } })
        await prisma.mtmAgent.create({ data: { id: "codes-none", organizationId: CODES, name: "Fictional Without Code", createdAt: day(1) } })
        await prisma.mtmAgent.create({ data: { id: "codes-untouched", organizationId: CODES, name: "Fictional Untouched", createdAt: day(1) } })
      })
    })

    afterAll(async () => {
      const { getSession } = await import("@/lib/api-auth")
      vi.mocked(getSession).mockResolvedValue(null)
    })

    it("shows the next code, gives it to a new agent saved without one, and five saved at once get five codes in a row", async () => {
      await asWebAdmin()
      const { GET } = await import("@/app/api/v1/mtm/agents/next-code/route")
      const { POST } = await import("@/app/api/v1/mtm/agents/route")
      const shown = await GET(new NextRequest("http://localhost:3000/api/v1/mtm/agents/next-code"))
      expect((await shown.json()).data).toEqual({ code: "AG-017" })

      const first = await POST(send("POST", "/api/v1/mtm/agents", { name: "Fictional First", externalCode: "", role: "AGENT" }))
      const firstBody = await first.json()
      expect(first.status, JSON.stringify(firstBody).slice(0, 300)).toBe(201)
      expect(firstBody.data.externalCode).toBe("AG-017")

      const crowd = await Promise.all([1, 2, 3, 4, 5].map((n) => POST(send("POST", "/api/v1/mtm/agents", { name: `Fictional Crowd ${n}`, role: "AGENT" }))))
      const bodies = await Promise.all(crowd.map((response) => response.json()))
      expect(crowd.map((response) => response.status), JSON.stringify(bodies).slice(0, 400)).toEqual([201, 201, 201, 201, 201])
      expect(bodies.map((body) => body.data.externalCode).sort()).toEqual(["AG-018", "AG-019", "AG-020", "AG-021", "AG-022"])
    })

    it("keeps a code typed by hand, refuses one another agent holds by name, and the sequence goes on past the typed one", async () => {
      await asWebAdmin()
      const { POST } = await import("@/app/api/v1/mtm/agents/route")
      const typed = await POST(send("POST", "/api/v1/mtm/agents", { name: "Fictional Typed Again", externalCode: "EXT-9" }))
      expect(typed.status).toBe(201)
      expect((await typed.json()).data.externalCode).toBe("EXT-9")

      const taken = await POST(send("POST", "/api/v1/mtm/agents", { name: "Fictional Duplicate", externalCode: "AG-007" }))
      expect(taken.status).toBe(409)
      expect((await taken.json()).code).toBe("MTM_AGENT_CODE_TAKEN")
      expect(await bypass(() => prisma.mtmAgent.count({ where: { organizationId: CODES, name: "Fictional Duplicate" } }))).toBe(0)

      const next = await POST(send("POST", "/api/v1/mtm/agents", { name: "Fictional After Typed" }))
      expect((await next.json()).data.externalCode).toBe("AG-023")
    })

    it("gives a card without a code the next one when the form saves it, leaves it alone when the field is not sent, and refuses a taken one", async () => {
      await asWebAdmin()
      const { PUT } = await import("@/app/api/v1/mtm/agents/[id]/route")
      const saved = await PUT(put("/api/v1/mtm/agents/codes-none", { name: "Fictional Without Code", externalCode: "" }), params("codes-none"))
      expect(saved.status).toBe(200)
      expect(await codeOf("codes-none")).toBe("AG-024")

      await PUT(put("/api/v1/mtm/agents/codes-untouched", { status: "INACTIVE" }), params("codes-untouched"))
      expect(await codeOf("codes-untouched")).toBeNull()

      // Saved again with its own code, the card keeps it.
      const again = await PUT(put("/api/v1/mtm/agents/codes-none", { name: "Fictional Renamed", externalCode: "AG-024" }), params("codes-none"))
      expect(again.status).toBe(200)
      expect(await codeOf("codes-none")).toBe("AG-024")

      const refused = await PUT(put("/api/v1/mtm/agents/codes-none", { externalCode: "AG-007" }), params("codes-none"))
      expect(refused.status).toBe(409)
      expect((await refused.json()).code).toBe("MTM_AGENT_CODE_TAKEN")
      expect(await codeOf("codes-none")).toBe("AG-024")
    })
  })

  // «Свои зоны» of the live map (owner, 2026-10-09: «бери почти всё, чего у
  // нас нет»): named areas a manager draws by hand. Two things about them are
  // decided by Postgres, and a mocked Prisma shows neither. The table accepts
  // a row by its own CHECK — one whole shape, a circle or an outline. And a
  // circle's empty outline has to reach the column as NULL: Prisma has two
  // nulls for a JSON column, and its «JSON null» is a value, which that CHECK
  // refuses on a circle — and it is the null the neighbouring routes write.
  // `db push` knows neither the CHECK nor the policy, so the table is replaced
  // by the very file the deploy applies, and the real routes write to it.
  //
  // Not shown here: the tenant policy. This connection is a superuser, which
  // no policy holds; the policy's text is kept by migration-mtm-map-zones.test.ts.
  describe("zones drawn on the live map", () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const zonesUrl = "/api/v1/mtm/locations/zones"
    const circle = { kind: "CIRCLE", centerLatitude: 40.4, centerLongitude: 49.85, radiusMeters: 1500 }
    // An invented block of a hundredth of a degree a side.
    const outline = {
      kind: "POLYGON",
      polygon: { type: "Polygon", coordinates: [[[49.8, 40.4], [49.81, 40.4], [49.81, 40.41], [49.8, 40.41], [49.8, 40.4]]] },
    }
    let zoneId = ""

    beforeAll(() => {
      const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
      run(`DROP TABLE "mtm_map_zones";`)
      run(readFileSync(path.join(ROOT, "prisma/migrations/20261010120000_mtm_map_zones/migration.sql"), "utf8"))
    }, 120_000)

    it("keeps a circle and an outline drawn through the real routes, and lists them as they were drawn", async () => {
      const { GET, POST } = await import("@/app/api/v1/mtm/locations/zones/route")
      const drawnCircle = await POST(send("POST", zonesUrl, { name: "Центр", color: "teal", ...circle }))
      const circleBody = await drawnCircle.json()
      expect(drawnCircle.status, JSON.stringify(circleBody).slice(0, 300)).toBe(201)
      const drawnOutline = await POST(send("POST", zonesUrl, { name: "Северный участок", ...outline }))
      const outlineBody = await drawnOutline.json()
      expect(drawnOutline.status, JSON.stringify(outlineBody).slice(0, 300)).toBe(201)
      zoneId = circleBody.data.id

      // The answer to a drawing can be lost on its way back, and «Сохранить» is
      // pressed again: the same drawing from the same person a moment later is
      // the zone already kept — answered 200, not kept twice. Asked of Postgres
      // because the comparison is of what it hands back: an outline out of a
      // jsonb column (which reorders an object's keys), a moment of drawing out
      // of a timestamp column. The list and the count of rows below, and the
      // one MAP_ZONE_CREATE in the journal further down, are the proof that
      // nothing was written a second time.
      for (const [body, kept] of [
        [{ name: "Центр", color: "teal", ...circle }, circleBody.data],
        [{ name: "Северный участок", ...outline }, outlineBody.data],
      ] as const) {
        const again = await POST(send("POST", zonesUrl, body))
        const againBody = await again.json()
        expect(again.status, JSON.stringify(againBody).slice(0, 300)).toBe(200)
        expect(againBody.data).toEqual(kept)
      }

      const listed = await (await GET(new NextRequest(`http://localhost:3000${zonesUrl}`))).json()
      expect(listed.data.access).toEqual({ canWrite: true })
      const byName = Object.fromEntries((listed.data.zones as Array<{ name: string }>).map((zone) => [zone.name, zone]))
      expect(Object.keys(byName).sort()).toEqual(["Северный участок", "Центр"])
      expect(byName["Центр"]).toEqual({
        id: zoneId, name: "Центр", kind: "CIRCLE", color: "teal",
        centerLatitude: 40.4, centerLongitude: 49.85, radiusMeters: 1500, polygon: null,
      })
      // The ring comes back pair for pair: [longitude, latitude], closed.
      expect(byName["Северный участок"]).toEqual({
        id: outlineBody.data.id, name: "Северный участок", kind: "POLYGON", color: null,
        centerLatitude: null, centerLongitude: null, radiusMeters: null, polygon: outline.polygon,
      })
      const rows = await bypass(() => prisma.mtmMapZone.findMany({ where: { organizationId: ORG }, select: { createdBy: true, deletedAt: true } }))
      expect(rows).toEqual([{ createdBy: "admin-user", deletedAt: null }, { createdBy: "admin-user", deletedAt: null }])
    })

    it("redraws a circle as an outline and back: each way the row passes the table's own shape rule", async () => {
      const { PUT } = await import("@/app/api/v1/mtm/locations/zones/[id]/route")
      const asOutline = await PUT(put(`${zonesUrl}/${zoneId}`, outline), params(zoneId))
      const outlineBody = await asOutline.json()
      expect(asOutline.status, JSON.stringify(outlineBody).slice(0, 300)).toBe(200)
      expect(outlineBody.data).toEqual({
        id: zoneId, name: "Центр", kind: "POLYGON", color: "teal",
        centerLatitude: null, centerLongitude: null, radiusMeters: null, polygon: outline.polygon,
      })
      const asCircle = await PUT(put(`${zonesUrl}/${zoneId}`, { name: "Центр города", ...circle, radiusMeters: 250 }), params(zoneId))
      const circleBody = await asCircle.json()
      expect(asCircle.status, JSON.stringify(circleBody).slice(0, 300)).toBe(200)
      expect(circleBody.data).toEqual({
        id: zoneId, name: "Центр города", kind: "CIRCLE", color: "teal",
        centerLatitude: 40.4, centerLongitude: 49.85, radiusMeters: 250, polygon: null,
      })
    })

    it("takes a zone off the map without deleting the row, and the journal says who did each thing", async () => {
      const { GET } = await import("@/app/api/v1/mtm/locations/zones/route")
      const { DELETE } = await import("@/app/api/v1/mtm/locations/zones/[id]/route")
      const removed = await DELETE(new NextRequest(`http://localhost:3000${zonesUrl}/${zoneId}`, { method: "DELETE" }), params(zoneId))
      expect(removed.status).toBe(200)
      const row = await bypass(() => prisma.mtmMapZone.findUniqueOrThrow({ where: { id: zoneId }, select: { name: true, deletedAt: true } }))
      expect(row.name).toBe("Центр города")
      expect(row.deletedAt).toBeInstanceOf(Date)
      const listed = await (await GET(new NextRequest(`http://localhost:3000${zonesUrl}`))).json()
      expect((listed.data.zones as Array<{ name: string }>).map((zone) => zone.name)).toEqual(["Северный участок"])

      const journal = await bypass(() => prisma.mtmAuditLog.findMany({
        where: { organizationId: ORG, entity: "map_zone", entityId: zoneId },
        select: { action: true, actorUserId: true },
      }))
      expect(journal.map((entry) => entry.action).sort()).toEqual(["MAP_ZONE_CREATE", "MAP_ZONE_DELETE", "MAP_ZONE_UPDATE", "MAP_ZONE_UPDATE"])
      expect(new Set(journal.map((entry) => entry.actorUserId))).toEqual(new Set(["admin-user"]))
    })

    it("the table itself refuses half a shape, whoever writes it", async () => {
      const insert = (id: string, values: string) => bypass(() => prisma.$executeRawUnsafe(
        `INSERT INTO "mtm_map_zones" ("id", "organizationId", "name", "kind", "centerLatitude", "centerLongitude", "radiusMeters", "polygon", "updatedAt")
         VALUES ('${id}', '${ORG}', ${values}, now())`,
      ))
      // A whole circle and a whole outline are accepted: what follows is
      // refused for its shape, not for a slip in the statement.
      await insert("raw-circle", `'Круг', 'CIRCLE', 40.4, 49.85, 500, NULL`)
      await insert("raw-outline", `'Участок', 'POLYGON', NULL, NULL, NULL, '{"type":"Polygon","coordinates":[]}'::jsonb`)

      const halves: Array<[string, string]> = [
        ["a circle without a radius", `'Круг', 'CIRCLE', 40.4, 49.85, NULL, NULL`],
        ["a circle without a centre", `'Круг', 'CIRCLE', NULL, NULL, 500, NULL`],
        ["a circle of a metre", `'Круг', 'CIRCLE', 40.4, 49.85, 1, NULL`],
        ["a circle off the globe", `'Круг', 'CIRCLE', 140.4, 49.85, 500, NULL`],
        // What Prisma.JsonNull writes: a value, not an empty column.
        ["a circle whose outline is a JSON null", `'Круг', 'CIRCLE', 40.4, 49.85, 500, 'null'::jsonb`],
        ["an outline that kept a radius", `'Участок', 'POLYGON', NULL, NULL, 500, '{"type":"Polygon"}'::jsonb`],
        ["an outline that is a list, not a polygon", `'Участок', 'POLYGON', NULL, NULL, NULL, '[]'::jsonb`],
        ["an outline with nothing in it", `'Участок', 'POLYGON', NULL, NULL, NULL, NULL`],
      ]
      for (const [index, [what, values]] of halves.entries()) {
        await expect(insert(`raw-refused-${index}`, values), what).rejects.toThrow(/mtm_map_zones_shape_check/)
      }
      await expect(insert("raw-square", `'Квадрат', 'SQUARE', NULL, NULL, NULL, NULL`)).rejects.toThrow(/mtm_map_zones_(kind|shape)_check/)
      await expect(insert("raw-nameless", `'   ', 'CIRCLE', 40.4, 49.85, 500, NULL`)).rejects.toThrow(/mtm_map_zones_name_check/)

      const kept = await bypass(() => prisma.mtmMapZone.findMany({ where: { id: { startsWith: "raw-" } }, orderBy: { id: "asc" }, select: { id: true } }))
      expect(kept.map((row) => row.id)).toEqual(["raw-circle", "raw-outline"])
    })
  })

  // «Ссылка на местоположение» (2026-10-10): a manager makes a link on the
  // live map, and whoever opens it, without signing in, sees where one
  // employee is now. Everything that keeps this from being a hole is decided
  // by Postgres, and a mocked Prisma shows none of it:
  //
  //   - the public page knows the token and nothing else, so the one lookup by
  //     hash runs with no organization, under `app.rls_bypass`. If the policy
  //     lacked that clause every link would be dead; if it were written
  //     loosely, a query with no context at all would read every
  //     organization's hashes;
  //   - one hash must lead to one row across ALL organizations;
  //   - the table's CHECKs are what stand between a slip in the code and a
  //     stored link, a link that never ends, a negative count;
  //   - a link has to leave with its employee, or he could never be deleted.
  //
  // `db push` knows neither the CHECKs nor the policy, so the table is
  // replaced by the very file the deploy applies, and the real routes write
  // to it.
  //
  // What the policy probes below do and do not prove. This suite's own
  // connection is a superuser, which no policy holds — so each probe steps
  // down, inside a transaction, to a role made here: NOSUPERUSER, NOBYPASSRLS,
  // with nothing but DML on this one table. For that role the policy is
  // really evaluated by Postgres: these are rows it does or does not get.
  // FORCE is a separate matter — it changes nothing for a role that does not
  // own the table. So one probe hands the table to that role (and rolls the
  // handover back): the owner, too, reads nothing without a context, and with
  // FORCE taken off he reads everything — which is what FORCE is there to stop.
  // What stays unproven here is a fact about production, not about this file:
  // that the application's own database role is neither a superuser nor
  // BYPASSRLS. A role that is either is held by no policy, forced or not.
  describe("links to an employee's position", () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const linksUrl = "/api/v1/mtm/locations/share-links"
    const TABLE = "mtm_location_share_links"
    const OTHER_ORG = "org-share-links-other"
    const OUTSIDER = `mtm_share_link_probe_${process.pid}`
    const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")
    const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
    let shown = ""
    let elsewhere = ""
    let linkId = ""
    let token = ""

    /** A row written past the routes: only the table's own rules stand in its way. */
    const insertLink = (id: string, over: { organizationId?: string; agentId?: string; tokenHash?: string; createdAt?: string; expiresAt?: string; viewCount?: number } = {}) =>
      bypass(() => prisma.$executeRawUnsafe(
        `INSERT INTO "${TABLE}" ("id", "organizationId", "agentId", "tokenHash", "createdAt", "expiresAt", "viewCount")
         VALUES ('${id}', '${over.organizationId ?? ORG}', '${over.agentId ?? shown}', '${over.tokenHash ?? sha256(id)}',
                 ${over.createdAt ?? "now()"}, ${over.expiresAt ?? "now() + interval '1 hour'"}, ${over.viewCount ?? 0})`,
      ))

    /** As much of a transaction as the probes use: raw statements on its one connection. */
    interface RawTx {
      $executeRawUnsafe: (sql: string, ...values: unknown[]) => Promise<number>
      $queryRawUnsafe: <T = unknown>(sql: string, ...values: unknown[]) => Promise<T>
      $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>
    }
    class Undone extends Error {}
    /** Runs `work` in a transaction that is always rolled back, and hands back what it returned. */
    async function andUndo<T>(work: (tx: RawTx) => Promise<T>): Promise<T> {
      const kept: { result?: T } = {}
      try {
        await prisma.$transaction(async (tx) => {
          kept.result = await work(tx as unknown as RawTx)
          throw new Undone()
        })
      } catch (error) {
        if (!(error instanceof Undone)) throw error
      }
      return kept.result as T
    }
    /**
     * A statement as the role that no policy exempts, with exactly the given
     * settings and nothing else — raw SQL throughout, since a model call with
     * no organization is refused by the client before it reaches Postgres.
     */
    const asOutsider = <T>(settings: { orgId?: string; bypass?: string }, sql: string, ...values: unknown[]) =>
      andUndo(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE "${OUTSIDER}"`)
        if (settings.orgId !== undefined) await tx.$queryRaw`SELECT set_config('app.org_id', ${settings.orgId}, true)`
        if (settings.bypass !== undefined) await tx.$queryRaw`SELECT set_config('app.rls_bypass', ${settings.bypass}, true)`
        return tx.$queryRawUnsafe<T>(sql, ...values)
      })
    const found = async (settings: { orgId?: string; bypass?: string }, tokenHash: string) =>
      (await asOutsider<Array<{ organizationId: string }>>(settings, `SELECT "organizationId" FROM "${TABLE}" WHERE "tokenHash" = $1`, tokenHash))
        .map((row) => row.organizationId)

    /**
     * The organization's switch lives in `mtm_settings`, which `db push`
     * builds with no policy at all. A creation reads that row by a raw
     * statement inside its transaction; whether the statement runs inside the
     * organization's scope shows only against the table as production guards
     * it — so its flags and its policy are lifted from their migration.
     */
    function settingsTableGuard(): string {
      const sql = readFileSync(path.join(ROOT, "prisma/migrations/20260806120000_mtm_rls_coverage_completion/migration.sql"), "utf8")
      const guard = sql.match(/ALTER TABLE "mtm_settings" ENABLE ROW LEVEL SECURITY;\s*ALTER TABLE "mtm_settings" FORCE ROW LEVEL SECURITY;[\s\S]*?CREATE POLICY tenant_isolation ON "mtm_settings"[\s\S]*?;/)
      if (!guard) throw new Error("the policy of mtm_settings was not found in its migration")
      return guard[0]
    }

    beforeAll(async () => {
      run(`DROP TABLE "${TABLE}";`)
      run(readFileSync(path.join(ROOT, "prisma/migrations/20261010150000_mtm_location_share_links/migration.sql"), "utf8"))
      // …and the columns «агент едет к вам» added to it (2026-11-02), as the deploy applies them after.
      run(readFileSync(path.join(ROOT, "prisma/migrations/20261120090000_mtm_customer_eta_links/migration.sql"), "utf8"))
      run(settingsTableGuard())
      // Cluster-wide, unlike the scratch database: made once, removed below.
      run(`DO $$ BEGIN
             IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${OUTSIDER}') THEN
               CREATE ROLE "${OUTSIDER}" NOLOGIN NOSUPERUSER NOBYPASSRLS;
             END IF;
           END $$;`)
      run(`GRANT SELECT, INSERT, UPDATE, DELETE ON "${TABLE}" TO "${OUTSIDER}";`)
      await bypass(() => prisma.organization.create({ data: { id: OTHER_ORG, name: "Araz Logistics", slug: "share-links-other" } }))
      shown = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Shown Courier" }, select: { id: true } }))).id
      elsewhere = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: OTHER_ORG, name: "Courier Elsewhere" }, select: { id: true } }))).id
    }, 120_000)

    afterAll(async () => {
      const { getSession } = await import("@/lib/api-auth")
      vi.mocked(getSession).mockResolvedValue(null)
      // The role outlives the scratch database unless what it was granted there is taken back first.
      run(`DO $$ BEGIN
             IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${OUTSIDER}') THEN
               EXECUTE 'DROP OWNED BY "${OUTSIDER}"';
               EXECUTE 'DROP ROLE "${OUTSIDER}"';
             END IF;
           END $$;`)
    }, 60_000)

    it("is switched off for an organization that never touched the setting: the real route makes nothing until the real setting is saved", async () => {
      const { POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
      const refused = await POST(send("POST", linksUrl, { agentId: shown, duration: "1h" }))
      expect(refused.status).toBe(403)
      expect(await refused.json()).toMatchObject({ code: "MTM_LOCATION_SHARE_LINK_DISABLED" })
      expect(await bypass(() => prisma.mtmLocationShareLink.count())).toBe(0)

      // Switched on the way a person does it: the settings page's own save.
      const { PUT } = await import("@/app/api/v1/mtm/settings/route")
      const saved = await PUT(put("/api/v1/mtm/settings", { locationShareLinksEnabled: true }))
      expect(saved.status, JSON.stringify(await saved.clone().json()).slice(0, 300)).toBe(200)
      const { getMtmSettings } = await import("@/lib/mtm-settings")
      const { runWithTenant } = await import("@/lib/rls-context")
      expect((await runWithTenant(ORG, () => getMtmSettings(ORG))).locationShareLinksEnabled).toBe(true)
      // …for this organization, and for no other.
      expect((await runWithTenant(OTHER_ORG, () => getMtmSettings(OTHER_ORG))).locationShareLinksEnabled).toBe(false)
    })

    it("makes a link through the real route: the table keeps the SHA-256 of the token, and the list never gives either back", async () => {
      const { GET, POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
      const before = Date.now()
      const made = await POST(send("POST", linksUrl, { agentId: shown, duration: "1h" }))
      const body = await made.json()
      expect(made.status, JSON.stringify(body).slice(0, 300)).toBe(201)
      linkId = body.data.link.id
      token = new URL(body.data.url, "http://localhost").pathname.split("/").pop() ?? ""
      expect(token).toMatch(/^[a-f0-9]{64}$/)
      expect(body.data.url).toContain(`/share/location/${token}?lang=ru`)

      const row = await bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id: linkId } }))
      expect(row).toMatchObject({
        organizationId: ORG, agentId: shown, tokenHash: sha256(token), createdBy: "admin-user",
        revokedAt: null, revokedBy: null, viewCount: 0, lastViewedAt: null,
      })
      // Found by the hash, as the public lookup will find it — and by nothing else in the row.
      expect((await bypass(() => prisma.mtmLocationShareLink.findUnique({ where: { tokenHash: sha256(token) }, select: { id: true } })))?.id).toBe(linkId)
      expect(JSON.stringify(row)).not.toContain(token)
      // The moment the manager was told is the moment the table holds, an hour on at most (less only near the organization's midnight).
      expect(row.expiresAt.toISOString()).toBe(body.data.link.expiresAt)
      expect(row.expiresAt.getTime()).toBeGreaterThan(row.createdAt.getTime())
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(60 * 60 * 1000)
      expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(before)

      const listed = await GET(new NextRequest(`http://localhost:3000${linksUrl}?agentId=${shown}`))
      const listedText = await listed.text()
      expect(listed.status, listedText.slice(0, 300)).toBe(200)
      expect(listedText).not.toContain(token)
      expect(listedText).not.toContain(sha256(token))
      expect(JSON.parse(listedText).data).toEqual({
        links: [{ ...body.data.link, createdByName: null }],
        access: { enabled: true, canWrite: true },
        // He has no shift yet: a link to him shows nothing at this moment.
        showsNow: false,
      })
      // The journal has the row, about the employee, and nothing that opens the link.
      const journal = await bypass(() => prisma.mtmAuditLog.findMany({ where: { organizationId: ORG, entity: "location_share_link", entityId: linkId } }))
      expect(journal.map((entry) => [entry.action, entry.agentId, entry.actorUserId])).toEqual([["LOCATION_SHARE_LINK_CREATE", shown, "admin-user"]])
      expect(JSON.stringify(journal)).not.toContain(token)
      expect(JSON.stringify(journal)).not.toContain(sha256(token))
    })

    it("is a table Postgres really guards: the flags are on, and the probe role is one no policy exempts", async () => {
      const [flags] = await bypass(() => prisma.$queryRawUnsafe<Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>>(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = '"${TABLE}"'::regclass`,
      ))
      expect(flags).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
      const [who] = await asOutsider<Array<{ name: string; rolsuper: boolean; rolbypassrls: boolean; owns: boolean }>>({}, `
        SELECT current_user::text AS name, r.rolsuper, r.rolbypassrls,
               (SELECT tableowner = current_user FROM pg_tables WHERE tablename = '${TABLE}') AS owns
        FROM pg_roles r WHERE r.rolname = current_user`)
      expect(who).toEqual({ name: OUTSIDER, rolsuper: false, rolbypassrls: false, owns: false })
      // And this suite's own connection is exactly what such a probe must not be.
      const [me] = await bypass(() => prisma.$queryRawUnsafe<Array<{ rolsuper: boolean }>>(`SELECT rolsuper FROM pg_roles WHERE rolname = current_user`))
      expect(me.rolsuper).toBe(true)
    })

    it("gives the lookup by token nothing without a context, nothing under another organization, and the row under the right one or under the bypass", async () => {
      const hash = sha256(token)
      // A link of the other organization as well, so that «nothing» below is the policy at work and not an empty table.
      await insertLink("theirs", { organizationId: OTHER_ORG, agentId: elsewhere })
      const theirs = sha256("theirs")

      // No setting at all: what a statement that lost its context gets.
      expect(await found({}, hash)).toEqual([])
      expect(await asOutsider({}, `SELECT count(*)::int AS n FROM "${TABLE}"`)).toEqual([{ n: 0 }])
      // Another organization's context.
      expect(await found({ orgId: OTHER_ORG }, hash)).toEqual([])
      expect(await found({ orgId: ORG }, theirs)).toEqual([])
      // An organization that does not exist, and an empty one.
      expect(await found({ orgId: "no-such-organization" }, hash)).toEqual([])
      expect(await found({ orgId: "" }, hash)).toEqual([])
      // The right organization: its own row and only its own rows.
      expect(await found({ orgId: ORG }, hash)).toEqual([ORG])
      expect(await asOutsider({ orgId: ORG }, `SELECT DISTINCT "organizationId" FROM "${TABLE}"`)).toEqual([{ organizationId: ORG }])
      expect(await found({ orgId: OTHER_ORG }, theirs)).toEqual([OTHER_ORG])
      // The bypass, with no organization named: how the public lookup finds whose link a token is.
      expect(await found({ bypass: "on" }, hash)).toEqual([ORG])
      expect(await found({ bypass: "on" }, theirs)).toEqual([OTHER_ORG])
      // It opens on the exact word and on nothing that merely looks like a yes.
      for (const notOn of ["off", "true", "ON", "1", ""]) expect(await found({ bypass: notOn }, hash), notOn).toEqual([])
    })

    it("lets nobody write into another organization, or change its rows, from inside his own", async () => {
      const values = (id: string, organizationId: string, agentId: string) =>
        `INSERT INTO "${TABLE}" ("id", "organizationId", "agentId", "tokenHash", "expiresAt")
         VALUES ('${id}', '${organizationId}', '${agentId}', '${sha256(id)}', now() + interval '1 hour')`
      // His own organization: accepted — so what follows is refused by the policy, not by a missing grant.
      expect(await asOutsider({ orgId: ORG }, `${values("probe-own", ORG, shown)} RETURNING "organizationId"`)).toEqual([{ organizationId: ORG }])
      await expect(asOutsider({ orgId: ORG }, values("probe-into-theirs", OTHER_ORG, elsewhere))).rejects.toThrow(/row-level security/)
      await expect(asOutsider({}, values("probe-no-context", ORG, shown))).rejects.toThrow(/row-level security/)
      // Revoking, counting a view, deleting: another organization's rows are not there to be touched.
      for (const statement of [
        `UPDATE "${TABLE}" SET "revokedAt" = now() WHERE "id" = 'theirs' RETURNING "id"`,
        `UPDATE "${TABLE}" SET "viewCount" = "viewCount" + 1 WHERE "tokenHash" = '${sha256("theirs")}' RETURNING "id"`,
        `DELETE FROM "${TABLE}" WHERE "id" = 'theirs' RETURNING "id"`,
      ]) {
        expect(await asOutsider({ orgId: ORG }, statement), statement).toEqual([])
        expect(await asOutsider({}, statement), statement).toEqual([])
      }
      // A row cannot be moved out of its organization either.
      await expect(asOutsider({ orgId: ORG }, `UPDATE "${TABLE}" SET "organizationId" = '${OTHER_ORG}', "agentId" = '${elsewhere}' WHERE "id" = '${linkId}'`))
        .rejects.toThrow(/row-level security/)
      // Every probe was rolled back: the two rows are as they were.
      const rows = await bypass(() => prisma.mtmLocationShareLink.findMany({ orderBy: { id: "asc" }, select: { id: true, organizationId: true, revokedAt: true, viewCount: true } }))
      expect(rows).toEqual([
        { id: linkId, organizationId: ORG, revokedAt: null, viewCount: 0 },
        { id: "theirs", organizationId: OTHER_ORG, revokedAt: null, viewCount: 0 },
      ].sort((left, right) => left.id.localeCompare(right.id)))
    })

    it("holds the table's owner to the policy too — that is what FORCE is for", async () => {
      const visible = (force: boolean, settings: { orgId?: string } = {}) => andUndo(async (tx) => {
        // Handed over for the length of this transaction only.
        await tx.$executeRawUnsafe(`ALTER TABLE "${TABLE}" OWNER TO "${OUTSIDER}"`)
        if (!force) await tx.$executeRawUnsafe(`ALTER TABLE "${TABLE}" NO FORCE ROW LEVEL SECURITY`)
        await tx.$executeRawUnsafe(`SET LOCAL ROLE "${OUTSIDER}"`)
        if (settings.orgId !== undefined) await tx.$queryRaw`SELECT set_config('app.org_id', ${settings.orgId}, true)`
        const [row] = await tx.$queryRawUnsafe<Array<{ n: number; owns: boolean }>>(
          `SELECT (SELECT count(*)::int FROM "${TABLE}") AS n,
                  (SELECT tableowner = current_user FROM pg_tables WHERE tablename = '${TABLE}') AS owns`,
        )
        return row
      })
      // As the migration leaves the table: the owner, with no context, reads nothing, and with one reads his organization's row.
      expect(await visible(true)).toEqual({ n: 0, owns: true })
      expect(await visible(true, { orgId: ORG })).toEqual({ n: 1, owns: true })
      // Without FORCE the same owner reads every organization's links with no context at all.
      expect(await visible(false)).toEqual({ n: 2, owns: true })
      // Nothing of the handover is left behind.
      const [after] = await bypass(() => prisma.$queryRawUnsafe<Array<{ owner: string; relforcerowsecurity: boolean }>>(
        `SELECT pg_get_userbyid(relowner)::text AS owner, relforcerowsecurity FROM pg_class WHERE oid = '"${TABLE}"'::regclass`,
      ))
      expect(after.owner).not.toBe(OUTSIDER)
      expect(after.relforcerowsecurity).toBe(true)
    })

    it("one hash is one row across every organization: the same hash under another organization is refused", async () => {
      // 23505 is Postgres's «unique violation», and it names the column that collided.
      const collision = /23505[\s\S]*"tokenHash"/
      await expect(insertLink("same-hash-elsewhere", { organizationId: OTHER_ORG, agentId: elsewhere, tokenHash: sha256(token) }))
        .rejects.toThrow(collision)
      await expect(insertLink("same-hash-here", { tokenHash: sha256(token) })).rejects.toThrow(collision)
      // Through the client as well: the model's own unique field.
      await expect(bypass(() => prisma.mtmLocationShareLink.create({
        data: { organizationId: OTHER_ORG, agentId: elsewhere, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60_000) },
      }))).rejects.toMatchObject({ code: "P2002" })
      // The index that refuses is the one the migration made, on the hash alone.
      const indexes = await bypass(() => prisma.$queryRawUnsafe<Array<{ indexdef: string }>>(
        `SELECT indexdef FROM pg_indexes WHERE tablename = '${TABLE}' AND indexname = '${TABLE}_tokenHash_key'`,
      ))
      expect(indexes).toEqual([{ indexdef: expect.stringMatching(/CREATE UNIQUE INDEX .* \("tokenHash"\)$/) }])
      expect(await bypass(() => prisma.mtmLocationShareLink.count({ where: { tokenHash: sha256(token) } }))).toBe(1)
    })

    it("the table itself refuses what is not a link, whoever writes it", async () => {
      // A whole row is accepted: what follows is refused for what it is, not for a slip in the statement.
      await insertLink("raw-whole")
      const refusals: Array<[string, Parameters<typeof insertLink>[1], RegExp]> = [
        ["a link itself where its hash belongs", { tokenHash: `https://app.example.test/share/location/${"a".repeat(64)}` }, /tokenHash_check/],
        ["a hash in capitals", { tokenHash: "A".repeat(64) }, /tokenHash_check/],
        ["a hash one character short", { tokenHash: "a".repeat(63) }, /tokenHash_check/],
        ["a hash with something after it", { tokenHash: `${"a".repeat(64)}x` }, /tokenHash_check/],
        ["no hash", { tokenHash: "" }, /tokenHash_check/],
        ["a link that ends the moment it begins", { createdAt: "'2026-10-10 08:00:00'", expiresAt: "'2026-10-10 08:00:00'" }, /expiresAt_check/],
        ["a link that ends before it begins", { expiresAt: "now() - interval '1 second'" }, /expiresAt_check/],
        ["fewer views than none", { viewCount: -1 }, /viewCount_check/],
        // The composite key: a link of this organization cannot show another organization's employee.
        ["an employee of another organization", { agentId: elsewhere }, /organizationId_agentId_fkey/],
        ["an employee who does not exist", { agentId: "nobody" }, /organizationId_agentId_fkey/],
      ]
      for (const [index, [what, over, constraint]] of refusals.entries()) {
        await expect(insertLink(`raw-refused-${index}`, over), what).rejects.toThrow(constraint)
      }
      const kept = await bypass(() => prisma.mtmLocationShareLink.findMany({ where: { id: { startsWith: "raw-" } }, select: { id: true } }))
      expect(kept.map((row) => row.id)).toEqual(["raw-whole"])
    })

    it("revokes through the real route by marking the row, once, and the journal says who did each thing", async () => {
      const { GET } = await import("@/app/api/v1/mtm/locations/share-links/route")
      const { DELETE } = await import("@/app/api/v1/mtm/locations/share-links/[id]/route")
      const revoke = (id: string) => DELETE(new NextRequest(`http://localhost:3000${linksUrl}/${id}`, { method: "DELETE" }), params(id))
      // Another organization's link is not there for this administrator.
      expect((await revoke("theirs")).status).toBe(404)

      const revoked = await revoke(linkId)
      const body = await revoked.json()
      expect(revoked.status, JSON.stringify(body).slice(0, 300)).toBe(200)
      const row = await bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id: linkId } }))
      expect(row.revokedAt).toBeInstanceOf(Date)
      expect(row.revokedAt?.toISOString()).toBe(body.data.revokedAt)
      expect(row).toMatchObject({ revokedBy: "admin-user", tokenHash: sha256(token) })
      // Done once.
      expect((await revoke(linkId)).status).toBe(404)
      expect((await bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id: linkId } }))).revokedAt).toEqual(row.revokedAt)
      expect((await bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id: "theirs" } }))).revokedAt).toBeNull()

      const listed = await (await GET(new NextRequest(`http://localhost:3000${linksUrl}?agentId=${shown}`))).json()
      // The revoked link stays on the card for the rest of the organization's
      // day (the list shows today's only — and this suite may run across a midnight).
      const { locationShareLinkTodayStartedAt } = await import("@/lib/mtm/location-share-link")
      const madeToday = row.createdAt.getTime() >= locationShareLinkTodayStartedAt(new Date(), "Asia/Baku").getTime()
      expect((listed.data.links as Array<{ id: string; alive: boolean }>).map((link) => [link.id, link.alive]))
        .toEqual(expect.arrayContaining([...(madeToday ? [[linkId, false]] : []), ["raw-whole", true]]))
      const journal = await bypass(() => prisma.mtmAuditLog.findMany({
        where: { organizationId: ORG, entity: "location_share_link", entityId: linkId },
        orderBy: { createdAt: "asc" },
        select: { action: true, agentId: true, actorUserId: true, metadataKind: true },
      }))
      expect(journal).toEqual([
        { action: "LOCATION_SHARE_LINK_CREATE", agentId: shown, actorUserId: "admin-user", metadataKind: "location_share_link" },
        { action: "LOCATION_SHARE_LINK_REVOKE", agentId: shown, actorUserId: "admin-user", metadataKind: "location_share_link" },
      ])
    })

    it("retains link history when the agent is removed from Field", async () => {
      const { getSession } = await import("@/lib/api-auth")
      vi.mocked(getSession).mockResolvedValue({ orgId: ORG, userId: "admin-user", role: "admin", email: "admin@example.com", name: "Admin" } as never)
      const { POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
      const { DELETE } = await import("@/app/api/v1/mtm/agents/[id]/route")
      const leaving = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Hired By Mistake" }, select: { id: true } }))).id
      for (const duration of ["1h", "day"]) {
        expect((await POST(send("POST", linksUrl, { agentId: leaving, duration }))).status).toBe(201)
      }
      const linksOf = (agentId: string) => bypass(() => prisma.mtmLocationShareLink.count({ where: { agentId } }))
      expect(await linksOf(leaving)).toBe(2)
      const others = await linksOf(shown)

      const deleted = await DELETE(new NextRequest(`http://localhost:3000/api/v1/mtm/agents/${leaving}`, { method: "DELETE" }), params(leaving))
      const body = await deleted.json()
      // Not 409 MTM_AGENT_HAS_HISTORY: a link is an arrangement about him, not his work.
      expect(deleted.status, JSON.stringify(body).slice(0, 300)).toBe(200)
      expect(await bypass(() => prisma.mtmAgent.count({ where: { id: leaving, fieldDeletedAt: null } }))).toBe(0)
      expect(await linksOf(leaving)).toBe(2)
      // His, and nobody else's.
      expect(await linksOf(shown)).toBe(others)
      expect(await linksOf(elsewhere)).toBe(1)
    })

    // ─── No more than five, also for requests that arrive together ────────
    //
    // The route counts his working links and then makes one more. With those
    // two as separate statements, requests arriving together each counted
    // four before any had made the fifth: 8 to 12 of 12 were let in. They now
    // take turns behind a lock per employee — which only a real Postgres can
    // show: a mock answers `pg_advisory_xact_lock` whatever it is asked.
    it("holds an employee to five working links when the sixth, seventh… arrive at the same instant: exactly one more is made", async () => {
      const { POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
      const { resetRateLimit } = await import("@/lib/rate-limit")
      const { LOCATION_SHARE_LINK_ALIVE_LIMIT } = await import("@/lib/mtm/location-share-link")
      const working = (agentId: string) => bypass(() => prisma.mtmLocationShareLink.count({ where: { agentId, revokedAt: null, expiresAt: { gt: new Date() } } }))
      const TOGETHER = 12
      // The connections the burst will run on exist before it starts: a pool
      // that opens them one by one would line the requests up by itself.
      // (`$executeRaw`: pg_sleep returns void too.)
      await Promise.all(Array.from({ length: TOGETHER }, () => bypass(() => prisma.$executeRawUnsafe(`SELECT pg_sleep(0.05)`))))

      // Twice over, each time for an employee with no links of his own yet.
      for (const name of ["Busy Courier", "Busier Courier"]) {
        // A person's own allowance of changes a minute is not what is being measured here.
        resetRateLimit(`mtm-location-share-links-write:${ORG}:admin-user`)
        const busy = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name }, select: { id: true } }))).id
        for (let made = 1; made < LOCATION_SHARE_LINK_ALIVE_LIMIT; made += 1) {
          expect((await POST(send("POST", linksUrl, { agentId: busy, duration: "1h" }))).status, `${name}: link ${made}`).toBe(201)
        }
        expect(await working(busy)).toBe(LOCATION_SHARE_LINK_ALIVE_LIMIT - 1)

        const answers = await Promise.all(Array.from({ length: TOGETHER }, async () => {
          const response = await POST(send("POST", linksUrl, { agentId: busy, duration: "1h" }))
          return { status: response.status, body: await response.json() }
        }))
        const statuses = answers.map((answer) => answer.status).sort()
        expect(statuses, name).toEqual([201, ...Array.from({ length: TOGETHER - 1 }, () => 409)])
        for (const refused of answers.filter((answer) => answer.status === 409)) {
          expect(refused.body).toMatchObject({ code: "MTM_LOCATION_SHARE_LINK_LIMIT_REACHED", limit: LOCATION_SHARE_LINK_ALIVE_LIMIT })
        }
        expect(await working(busy), name).toBe(LOCATION_SHARE_LINK_ALIVE_LIMIT)
        // One token was handed out for one row: nobody holds a link the table does not know.
        const made = answers.find((answer) => answer.status === 201)!
        const madeToken = new URL(made.body.data.url, "http://localhost").pathname.split("/").pop() ?? ""
        expect((await bypass(() => prisma.mtmLocationShareLink.findUnique({ where: { tokenHash: sha256(madeToken) }, select: { id: true } })))?.id).toBe(made.body.data.link.id)
        // The journal has one row per link that exists, and none for a refusal.
        expect(await bypass(() => prisma.mtmAuditLog.count({ where: { organizationId: ORG, agentId: busy, action: "LOCATION_SHARE_LINK_CREATE" } })))
          .toBe(LOCATION_SHARE_LINK_ALIVE_LIMIT)
      }
      // Another employee's lock is another lock: his colleague's five do not stand in his way.
      resetRateLimit(`mtm-location-share-links-write:${ORG}:admin-user`)
      expect((await POST(send("POST", linksUrl, { agentId: shown, duration: "1h" }))).status).toBe(201)
    }, 120_000)

    // ─── What a stranger with the link is told ────────────────────────────
    //
    // The real handler of GET /api/v1/public/location-share/[token], over the
    // same table and the real rows of a shift, its journal and of GPS —
    // nothing mocked but the clock, which is held so that «fifteen minutes
    // old» and «five minutes since the last look» are exact and the run does
    // not depend on the hour it happens at.
    const HOUR = 60 * 60 * 1000
    const MINUTE = 60 * 1000
    const SECOND = 1000
    // Noon in Baku — the organization's zone as it ships.
    const NOON = new Date("2026-10-12T08:00:00.000Z")
    const after = (ms: number) => new Date(NOON.getTime() + ms)
    const GONE = { status: 404, body: { success: false, state: "GONE" } }
    const POINT = { latitude: 40.3777, longitude: 49.892 }
    let watched = ""
    let watchedToken = ""
    let shift = ""

    async function at<T>(moment: Date, work: () => Promise<T>): Promise<T> {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(moment)
      try {
        return await work()
      } finally {
        vi.useRealTimers()
      }
    }
    /** A link opened as its recipient opens it: no session, only the address. */
    async function openLink(from = "203.0.113.50", token = watchedToken) {
      const { GET } = await import("@/app/api/v1/public/location-share/[token]/route")
      const response = await GET(
        new NextRequest(`http://localhost:3000/api/v1/public/location-share/${token}`, { headers: { "x-real-ip": from } }),
        { params: Promise.resolve({ token }) },
      )
      return { status: response.status, body: await response.json() }
    }
    const openings = () => bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({
      where: { id: watched },
      select: { viewCount: true, lastViewedAt: true },
    }))
    const setShift = (data: { status: "STARTED" | "PAUSED" | "COMPLETED"; pausedAt?: Date | null; completedAt?: Date | null }) =>
      bypass(() => prisma.mtmAgentWorkday.updateMany({ where: { organizationId: ORG, agentId: shown }, data }))
    /** An entry of his shift's journal, as the phone's «перерыв» and «продолжить» leave it. */
    const journal = (type: "PAUSE" | "RESUME", occurredAt: Date) =>
      bypass(() => prisma.mtmAgentWorkdayEvent.create({ data: { organizationId: ORG, agentId: shown, workdayId: shift, type, occurredAt, appliedAt: occurredAt } }))
    const report = (recordedAt: Date, where: { latitude: number; longitude: number }) =>
      bypass(() => prisma.mtmAgentLocation.create({ data: { organizationId: ORG, agentId: shown, ...where, accuracy: 9, recordedAt } }))

    /**
     * Runs `work` with this suite's own connections switched to the role no
     * policy exempts. The suite connects as a superuser, and Postgres holds a
     * superuser to no policy — so a statement that ran outside its
     * organization's scope would pass everywhere else in this file.
     */
    async function underNoExemption<T>(work: () => Promise<T>): Promise<T> {
      run(`GRANT SELECT ON "mtm_agents", "organizations", "mtm_agent_workdays", "mtm_agent_workday_events", "mtm_agent_locations" TO "${OUTSIDER}";
           GRANT SELECT, INSERT, UPDATE ON "mtm_settings", "mtm_audit_logs" TO "${OUTSIDER}";`)
      const onAdmin = (sql: string) => prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, sql)
      const [{ me }] = await bypass(() => prisma.$queryRawUnsafe<Array<{ me: string }>>(`SELECT session_user::text AS me`))
      onAdmin(`ALTER ROLE "${me}" IN DATABASE "${scratch!.name}" SET role = '${OUTSIDER}';`)
      await prisma.$disconnect()
      try {
        const [who] = await bypass(() => prisma.$queryRawUnsafe<Array<{ name: string; exempt: boolean }>>(
          `SELECT current_user::text AS name, (r.rolsuper OR r.rolbypassrls) AS exempt FROM pg_roles r WHERE r.rolname = current_user`,
        ))
        expect(who).toEqual({ name: OUTSIDER, exempt: false })
        return await work()
      } finally {
        onAdmin(`ALTER ROLE "${me}" IN DATABASE "${scratch!.name}" RESET role;`)
        await prisma.$disconnect()
        const [again] = await bypass(() => prisma.$queryRawUnsafe<Array<{ name: string }>>(`SELECT current_user::text AS name`))
        expect(again.name).toBe(me)
      }
    }

    it("tells a stranger nothing while the organization has no field product, and then exactly the point the employee's phone last reported", async () => {
      await at(NOON, async () => {
        const { POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
        const made = await POST(send("POST", linksUrl, { agentId: shown, duration: "1h" }))
        const link = await made.json()
        expect(made.status, JSON.stringify(link).slice(0, 300)).toBe(201)
        watched = link.data.link.id
        watchedToken = new URL(link.data.url, "http://localhost").pathname.split("/").pop() ?? ""
        expect(link.data.link.expiresAt).toBe(after(HOUR).toISOString())

        // He started at nine. His phone reported two minutes ago; a minute ago it
        // sent one more point, too vague to be a position; and there is one from
        // the evening before, when he was not on shift.
        shift = (await bypass(() => prisma.mtmAgentWorkday.create({
          data: { organizationId: ORG, agentId: shown, workDate: new Date("2026-10-12T00:00:00.000Z"), status: "STARTED", startedAt: after(-3 * HOUR) },
          select: { id: true },
        }))).id
        await bypass(() => prisma.mtmAgentLocation.createMany({
          data: [
            { organizationId: ORG, agentId: shown, ...POINT, accuracy: 15, speed: 11, heading: 90, battery: 64, isMoving: true, recordedAt: after(-2 * MINUTE) },
            { organizationId: ORG, agentId: shown, latitude: 40.9, longitude: 49.1, accuracy: 800, speed: 0, battery: 64, isMoving: false, recordedAt: after(-1 * MINUTE) },
            { organizationId: ORG, agentId: shown, latitude: 40.1, longitude: 49.5, accuracy: 5, speed: 0, battery: 90, isMoving: false, recordedAt: after(-16 * HOUR) },
          ],
        }))

        // The organization as this suite made it was never given the field product: its links open nothing.
        expect(await openLink()).toEqual(GONE)
        expect(await openings()).toEqual({ viewCount: 0, lastViewedAt: null })

        await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { "route-field": true } } }))
        const organization = await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { name: true } }))
        expect(await openLink()).toEqual({
          status: 200,
          body: {
            success: true,
            state: "AVAILABLE",
            data: {
              name: "Shown Courier",
              organizationName: organization.name,
              ...POINT,
              recordedAt: after(-2 * MINUTE).toISOString(),
              expiresAt: after(HOUR).toISOString(),
              generatedAt: NOON.toISOString(),
              timezone: "Asia/Baku",
            },
          },
        })
        expect(await openings()).toEqual({ viewCount: 1, lastViewedAt: NOON })

        // The managers' list tells the card the same thing at the same moment: a link to him shows a point now.
        const { GET } = await import("@/app/api/v1/mtm/locations/share-links/route")
        const listed = await (await GET(new NextRequest(`http://localhost:3000${linksUrl}?agentId=${shown}`))).json()
        expect(listed.data.showsNow).toBe(true)
        expect(listed.data.links.find((one: { id: string }) => one.id === watched)).toMatchObject({ alive: true, viewCount: 1 })
      })
    })

    it("counts a page left open as one opening, and a look after five minutes of silence as the next — also when two people look at the same instant", async () => {
      // The page's own refresh half a minute later writes nothing.
      await at(after(30 * SECOND), async () => expect((await openLink()).status).toBe(200))
      expect(await openings()).toEqual({ viewCount: 1, lastViewedAt: NOON })
      // A minute on it is the same visitor still: «последний раз» moves, the count does not.
      await at(after(MINUTE), async () => expect((await openLink()).status).toBe(200))
      expect(await openings()).toEqual({ viewCount: 1, lastViewedAt: after(MINUTE) })
      // Both read the row before either writes to it: each handler has five
      // more reads to make first. Postgres lets one of the two updates through.
      const both = () => Promise.all([openLink(), openLink("203.0.113.51")])
      await at(after(3 * MINUTE), async () => {
        expect((await both()).map((answer) => [answer.status, answer.body.state])).toEqual([[200, "AVAILABLE"], [200, "AVAILABLE"]])
      })
      expect(await openings()).toEqual({ viewCount: 1, lastViewedAt: after(3 * MINUTE) })
      // Nobody asks for five minutes. Then two people at once: one new opening, not two.
      await at(after(8 * MINUTE), async () => {
        expect((await both()).map((answer) => answer.status)).toEqual([200, 200])
      })
      expect(await openings()).toEqual({ viewCount: 2, lastViewedAt: after(8 * MINUTE) })
      // Nobody else's link was counted with it.
      expect(await bypass(() => prisma.mtmLocationShareLink.count({ where: { id: { not: watched }, viewCount: { gt: 0 } } }))).toBe(0)
    })

    it("says nothing of where he is during a break — nor, after it, of where he spent it", async () => {
      const lunchPlace = { latitude: 40.2, longitude: 49.6 }
      const backAtWork = { latitude: 40.39, longitude: 49.84 }
      await at(after(10 * MINUTE), async () => {
        const organization = await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { name: true } }))
        const nothingToShow = {
          status: 200,
          body: {
            success: true,
            state: "UNAVAILABLE",
            data: {
              name: "Shown Courier", organizationName: organization.name,
              expiresAt: after(HOUR).toISOString(), generatedAt: after(10 * MINUTE).toISOString(), timezone: "Asia/Baku",
            },
          },
        }
        // He pressed «перерыв» a minute and a half ago. His phone went on
        // reporting through a door that does not refuse a break's points
        // (the batch ingestion, «поделиться своим местоположением»).
        await setShift({ status: "PAUSED", pausedAt: after(8 * MINUTE + 30 * SECOND) })
        await journal("PAUSE", after(8 * MINUTE + 30 * SECOND))
        await report(after(9 * MINUTE), lunchPlace)
        // The link works; there is no point in the answer, and no word about why.
        expect(await openLink()).toEqual(nothingToShow)
        const { GET } = await import("@/app/api/v1/mtm/locations/share-links/route")
        const told = async () => (await (await GET(new NextRequest(`http://localhost:3000${linksUrl}?agentId=${shown}`))).json()).data.showsNow
        expect(await told()).toBe(false)

        await setShift({ status: "COMPLETED", pausedAt: null, completedAt: after(9 * MINUTE) })
        expect((await openLink()).body.state).toBe("UNAVAILABLE")

        // «Продолжить», half a minute ago. The newest point the table holds
        // of him is the one from the break, a minute old — and it is not shown.
        await journal("RESUME", after(9 * MINUTE + 30 * SECOND))
        await setShift({ status: "STARTED", pausedAt: null, completedAt: null })
        expect(await openLink()).toEqual(nothingToShow)
        expect(await told()).toBe(false)

        // The phone reports from where he is now: that, and only that, is shown.
        await report(after(9 * MINUTE + 45 * SECOND), backAtWork)
        expect((await openLink()).body).toMatchObject({ state: "AVAILABLE", data: { ...backAtWork, recordedAt: after(9 * MINUTE + 45 * SECOND).toISOString() } })
        expect(await told()).toBe(true)
      })
    })

    it("answers the same to a database role no policy exempts: the lookup by token goes through the bypass, everything after it through the organization", async () => {
      const { runWithTenant } = await import("@/lib/rls-context")
      const byToken = () => prisma.mtmLocationShareLink.findUnique({ where: { tokenHash: sha256(watchedToken) }, select: { id: true } })
      await underNoExemption(async () => {
        // The client's own contexts, as the handler uses them: another
        // organization's finds nothing, the right one and the bypass find the link.
        expect(await runWithTenant(OTHER_ORG, byToken)).toBeNull()
        expect(await runWithTenant(ORG, byToken)).toEqual({ id: watched })
        expect(await bypass(byToken)).toEqual({ id: watched })

        const before = await openings()
        await at(after(16 * MINUTE), async () => {
          expect(await openLink("203.0.113.52")).toMatchObject({
            status: 200,
            body: { success: true, state: "AVAILABLE", data: { name: "Shown Courier", latitude: 40.39, longitude: 49.84, recordedAt: after(9 * MINUTE + 45 * SECOND).toISOString() } },
          })
        })
        // Six minutes after the last look: a new opening, written too — an UPDATE the policy had to let through.
        expect(await openings()).toEqual({ viewCount: before.viewCount + 1, lastViewedAt: after(16 * MINUTE) })
      })
    }, 120_000)

    // ─── Switching the links off ──────────────────────────────────────────
    //
    // Decision of 2026-10-11: off ends every link already handed out, for
    // good. An administrator who switches off to stop a leak expects it to
    // stay stopped; switching on again an hour later must bring nothing back.

    it("a save that cannot end the links does not switch them off either: nothing is half done, and the link goes on working", async () => {
      const { PUT } = await import("@/app/api/v1/mtm/settings/route")
      const { getMtmSettings } = await import("@/lib/mtm-settings")
      const { runWithTenant } = await import("@/lib/rls-context")
      // The table refuses every change to a link, as a database in trouble would.
      run(`CREATE FUNCTION mtm_share_link_refuse_${process.pid}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'links cannot be written right now'; END $$;
           CREATE TRIGGER refuse_writes BEFORE UPDATE ON "${TABLE}" FOR EACH ROW EXECUTE FUNCTION mtm_share_link_refuse_${process.pid}();`)
      try {
        await at(after(17 * MINUTE), async () => {
          const refused = await PUT(put("/api/v1/mtm/settings", { locationShareLinksEnabled: false }))
          expect(refused.status).toBe(400)
          // Still on — the switch and the links are one transaction — and the link still opens.
          expect((await runWithTenant(ORG, () => getMtmSettings(ORG))).locationShareLinksEnabled).toBe(true)
          expect((await bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id: watched } }))).revokedAt).toBeNull()
          expect((await openLink("203.0.113.55")).body.state).toBe("AVAILABLE")
        })
      } finally {
        run(`DROP TRIGGER refuse_writes ON "${TABLE}";
             DROP FUNCTION mtm_share_link_refuse_${process.pid}();`)
      }
    }, 120_000)

    it("switched off, every working link of the organization is ended for good: on again it is STILL gone, and a link made afterwards works", async () => {
      const { PUT } = await import("@/app/api/v1/mtm/settings/route")
      const { POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
      // Another organization's link that works at this hour, and one of this organization's whose time is long up.
      await insertLink("theirs-working", { organizationId: OTHER_ORG, agentId: elsewhere, createdAt: `'${NOON.toISOString()}'`, expiresAt: `'${after(2 * HOUR).toISOString()}'` })
      await insertLink("ours-ran-out", { createdAt: `'${after(-2 * HOUR).toISOString()}'`, expiresAt: `'${after(-1 * HOUR).toISOString()}'` })
      const rowOf = (id: string) => bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id }, select: { revokedAt: true, revokedBy: true } }))

      // As the role no policy exempts: the statement that ends the links has to
      // run inside its organization's scope, or it would find no row to end.
      await underNoExemption(() => at(after(18 * MINUTE), async () => {
        expect((await openLink("203.0.113.56")).body.state).toBe("AVAILABLE")
        const working = await bypass(() => prisma.mtmLocationShareLink.count({ where: { organizationId: ORG, revokedAt: null, expiresAt: { gt: after(18 * MINUTE) } } }))
        expect(working).toBeGreaterThanOrEqual(1)
        const counted = await openings()

        // Switched off the way a person does it: the settings page's own save.
        const off = await PUT(put("/api/v1/mtm/settings", { locationShareLinksEnabled: false }))
        expect(off.status, JSON.stringify(await off.clone().json()).slice(0, 300)).toBe(200)
        expect(await openLink("203.0.113.56")).toEqual(GONE)
        // A link that does not work is not «opened».
        expect(await openings()).toEqual(counted)
        // Ended in the table, at that moment, by whoever saved…
        expect(await rowOf(watched)).toEqual({ revokedAt: after(18 * MINUTE), revokedBy: "admin-user" })
        expect(await bypass(() => prisma.mtmLocationShareLink.count({ where: { organizationId: ORG, revokedAt: null, expiresAt: { gt: after(18 * MINUTE) } } }))).toBe(0)
        // …this organization's working links only: not one whose time was up, not another organization's.
        expect(await rowOf("ours-ran-out")).toEqual({ revokedAt: null, revokedBy: null })
        expect(await rowOf("theirs-working")).toEqual({ revokedAt: null, revokedBy: null })
        // The journal's one row for the save says how many; there is no row per link.
        const [saved] = await bypass(() => prisma.mtmAuditLog.findMany({
          where: { organizationId: ORG, action: "SETTINGS_UPDATE" }, orderBy: { createdAt: "desc" }, take: 1, select: { newData: true, actorUserId: true },
        }))
        expect(saved).toMatchObject({ actorUserId: "admin-user", newData: { locationShareLinksEnabled: false, locationShareLinksEnded: working } })
        expect(await bypass(() => prisma.mtmAuditLog.count({ where: { organizationId: ORG, entityId: watched, action: "LOCATION_SHARE_LINK_REVOKE" } }))).toBe(0)

        // Switched back on: nothing comes back.
        expect((await PUT(put("/api/v1/mtm/settings", { locationShareLinksEnabled: true }))).status).toBe(200)
        expect(await openLink("203.0.113.56")).toEqual(GONE)
        expect(await rowOf(watched)).toEqual({ revokedAt: after(18 * MINUTE), revokedBy: "admin-user" })
        // The managers' list shows it as one that no longer works.
        const { GET } = await import("@/app/api/v1/mtm/locations/share-links/route")
        const listed = await (await GET(new NextRequest(`http://localhost:3000${linksUrl}?agentId=${shown}`))).json()
        expect(listed.data.links.find((one: { id: string }) => one.id === watched)).toMatchObject({ alive: false, revokedAt: after(18 * MINUTE).toISOString() })

        // A link made now is a new link, and it works.
        const dead = watchedToken
        const made = await POST(send("POST", linksUrl, { agentId: shown, duration: "1h" }))
        const link = await made.json()
        expect(made.status, JSON.stringify(link).slice(0, 300)).toBe(201)
        watched = link.data.link.id
        watchedToken = new URL(link.data.url, "http://localhost").pathname.split("/").pop() ?? ""
        expect(watchedToken).not.toBe(dead)
        expect((await openLink("203.0.113.56")).body).toMatchObject({ state: "AVAILABLE", data: { latitude: 40.39, longitude: 49.84, expiresAt: after(HOUR + 18 * MINUTE).toISOString() } })
        expect(await openLink("203.0.113.56", dead)).toEqual(GONE)
      }))
      // The other organization's link was never this save's to touch — also when its own switch is looked at.
      expect((await bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id: "theirs-working" } }))).revokedAt).toBeNull()
    }, 120_000)

    it("stops at the moment its time is up, and at once when it is revoked", async () => {
      // The link made after the switch came back on: an hour from 12:18.
      const ends = after(HOUR + 18 * MINUTE)
      // A millisecond before its time the link still works — though by then
      // the point is an hour old and is not shown.
      expect(await at(new Date(ends.getTime() - 1), () => openLink())).toMatchObject({ status: 200, body: { state: "UNAVAILABLE" } })
      const counted = await openings()
      expect(await at(ends, () => openLink())).toEqual(GONE)
      expect(await at(new Date(ends.getTime() + HOUR), () => openLink())).toEqual(GONE)
      expect(await openings()).toEqual(counted)

      // Back within its time, with a fresh point: it works — until it is revoked through the real route.
      await at(after(30 * MINUTE), async () => {
        await bypass(() => prisma.mtmAgentLocation.create({
          data: { organizationId: ORG, agentId: shown, latitude: 40.41, longitude: 49.87, accuracy: 9, recordedAt: after(29 * MINUTE) },
        }))
        expect((await openLink("203.0.113.53")).body).toMatchObject({ state: "AVAILABLE", data: { latitude: 40.41, longitude: 49.87 } })
        const { DELETE } = await import("@/app/api/v1/mtm/locations/share-links/[id]/route")
        const revoked = await DELETE(new NextRequest(`http://localhost:3000${linksUrl}/${watched}`, { method: "DELETE" }), params(watched))
        expect(revoked.status).toBe(200)
        expect(await openLink("203.0.113.53")).toEqual(GONE)
      })
      // Revoked is revoked: at no later or earlier moment does it open again.
      expect(await at(after(31 * MINUTE), () => openLink("203.0.113.54"))).toEqual(GONE)
    })

    // ─── Switched off while a link is being made ──────────────────────────
    //
    // A creation looks at the switch, then waits for the employee's lock,
    // then inserts. A save that switched the links off inside that wait had
    // ended every link there was and gone — and the creation then made one
    // more, ended by nobody: gone while off, working again the moment the
    // switch came back on (found on 2026-10-11 by holding the lock the way
    // the first case below does). The creation now reads the switch once
    // more behind the lock and holds its row, so that the save and the
    // creation take turns. Neither turn can be shown by a mock: it takes two
    // sessions of a real Postgres, one of them stopped half-way by a third.

    /** Sessions of this database that stand in a queue right now: for an advisory lock, or for a row another session holds. */
    const queued = async (what: "advisory" | "row") => {
      const [{ n }]: Array<{ n: number }> = await bypass(() => prisma.$queryRawUnsafe(
        `SELECT count(DISTINCT l.pid)::int AS n
         FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
         WHERE a.datname = current_database() AND NOT l.granted
           AND l.locktype IN (${what === "advisory" ? "'advisory'" : "'transactionid', 'tuple'"})`,
      ))
      return n
    }
    /**
     * Waits for what another session is about to do, and says what never
     * happened instead of hanging. By the steady clock: the calendar one is
     * held still here. Shorter than the five seconds a creation's own
     * transaction is given, so a wait that fails does so by its own name.
     */
    async function until(happened: () => Promise<boolean>, what: string) {
      const started = performance.now()
      while (!(await happened())) {
        if (performance.now() - started > 4_000) throw new Error(`never happened: ${what}`)
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
    /**
     * Another session — a colleague's request half-way through — that keeps
     * what `take` took until it is let go. Nothing of it is left afterwards.
     */
    async function heldByAnotherSession(take: (tx: RawTx) => Promise<unknown>) {
      let letGo: () => void = () => {}
      const lettingGo = new Promise<void>((resolve) => { letGo = resolve })
      let taken: () => void = () => {}
      let refused: (error: unknown) => void = () => {}
      const holding = new Promise<void>((resolve, reject) => { taken = resolve; refused = reject })
      const session = bypass(() => prisma.$transaction(async (tx: unknown) => {
        await take(tx as RawTx)
        taken()
        await lettingGo
      }, { timeout: 60_000, maxWait: 20_000 }))
      session.catch(refused)
      await holding
      return async () => {
        letGo()
        await session
      }
    }
    const switchLinks = async (on: boolean) => {
      const { PUT } = await import("@/app/api/v1/mtm/settings/route")
      return PUT(put("/api/v1/mtm/settings", { locationShareLinksEnabled: on }))
    }
    const linksOfOrganization = (working: boolean) => bypass(() => prisma.mtmLocationShareLink.count({
      where: { organizationId: ORG, ...(working ? { revokedAt: null, expiresAt: { gt: new Date() } } : {}) },
    }))
    const tokenIn = (body: { data?: { url?: unknown } } | null) =>
      typeof body?.data?.url === "string" ? new URL(body.data.url, "http://localhost").pathname.split("/").pop() ?? "" : ""

    it("keeps the organization's switch in a table Postgres guards as production does — the reads of it above ran against that policy", async () => {
      const [flags]: Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }> = await bypass(() => prisma.$queryRawUnsafe(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = '"mtm_settings"'::regclass`,
      ))
      expect(flags).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
      // The role no policy exempts (the save and the creation ran as it two cases up) reads the row inside its organization and nowhere else.
      run(`GRANT SELECT, UPDATE ON "mtm_settings" TO "${OUTSIDER}";`)
      const switchOf = (settings: { orgId?: string }) => asOutsider<Array<{ value: unknown }>>(
        settings, `SELECT "value" FROM "mtm_settings" WHERE "key" = 'locationShareLinksEnabled' FOR SHARE`,
      )
      expect(await switchOf({ orgId: ORG })).toEqual([{ value: true }])
      expect(await switchOf({ orgId: OTHER_ORG })).toEqual([])
      expect(await switchOf({})).toEqual([])
    })

    it("a link being made at the moment the links are switched off is not made: behind the employee's lock the creation asks the switch again", async () => {
      const { POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
      const { resetRateLimit } = await import("@/lib/rate-limit")
      resetRateLimit(`mtm-location-share-links-write:${ORG}:admin-user`)
      const journalled = () => bypass(() => prisma.mtmAuditLog.count({ where: { organizationId: ORG, agentId: shown, action: "LOCATION_SHARE_LINK_CREATE" } }))

      await at(after(40 * MINUTE), async () => {
        expect((await switchLinks(true)).status).toBe(200)
        const before = { rows: await linksOfOrganization(false), journalled: await journalled() }

        // A colleague's request holds this employee's lock: the creation has
        // looked at the switch — on — and now stands between that look and its insert.
        const letGo = await heldByAnotherSession((tx) => tx.$executeRawUnsafe(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, `mtm-location-share-link:${ORG}:${shown}`,
        ))
        const creating = POST(send("POST", linksUrl, { agentId: shown, duration: "1h" }))
        let off: Response | null = null
        let workingRightAfterOff: number | null = null
        try {
          await until(async () => (await queued("advisory")) >= 1, "the creation came to wait for the employee's lock")
          // Switched off meanwhile, the way a person does it: the settings page's own save. It waits for nobody.
          off = await switchLinks(false)
          workingRightAfterOff = await linksOfOrganization(true)
        } finally {
          await letGo()
          await creating.catch(() => null)
        }
        const made = await creating
        const body = await made.json()
        const handedOver = tokenIn(body)
        const workingAfterCreation = await linksOfOrganization(true)

        // Switched on again.
        const on = await switchLinks(true)
        expect({
          off: off?.status,
          workingRightAfterOff,
          creation: made.status,
          rowsAdded: (await linksOfOrganization(false)) - before.rows,
          journalRowsAdded: (await journalled()) - before.journalled,
          workingAfterCreation,
          on: on.status,
          workingAfterOnAgain: await linksOfOrganization(true),
          // Were a link handed over all the same, this is where it would open.
          handedOverLinkOpens: handedOver ? (await openLink("203.0.113.60", handedOver)).status : "no link was handed over",
        }).toEqual({
          off: 200,
          workingRightAfterOff: 0,
          creation: 403,
          rowsAdded: 0,
          journalRowsAdded: 0,
          workingAfterCreation: 0,
          on: 200,
          workingAfterOnAgain: 0,
          handedOverLinkOpens: "no link was handed over",
        })
        // The same answer as a creation that found the links off at the door.
        expect(body).toEqual({
          error: "The organization has location links switched off",
          code: "MTM_LOCATION_SHARE_LINK_DISABLED",
          setting: "locationShareLinksEnabled",
        })
      })
    }, 120_000)

    it("and one that got to the switch first is ended by that very save: the save waits for the link to be made, then ends it with the rest", async () => {
      const { POST } = await import("@/app/api/v1/mtm/locations/share-links/route")
      const { resetRateLimit } = await import("@/lib/rate-limit")
      resetRateLimit(`mtm-location-share-links-write:${ORG}:admin-user`)

      await at(after(45 * MINUTE), async () => {
        expect((await switchLinks(true)).status).toBe(200)
        const workingBefore = await linksOfOrganization(true)

        // A colleague's request holds the employee's own row: the creation
        // gets through the lock and the switch — on, its row now held — and
        // stops at the insert, which has to look that employee up.
        const letGo = await heldByAnotherSession((tx) => tx.$queryRawUnsafe(
          `SELECT 1 AS held FROM "mtm_agents" WHERE "organizationId" = $1 AND "id" = $2 FOR UPDATE`, ORG, shown,
        ))
        const creating = POST(send("POST", linksUrl, { agentId: shown, duration: "1h" }))
        let saving: Promise<Response> | null = null
        let saved = false
        try {
          await until(async () => (await queued("row")) >= 1, "the creation came to wait at its insert")
          saving = switchLinks(false).finally(() => { saved = true })
          // The save has to wait for the row the creation holds. (Were the row
          // not held, the save would be through by now — and what follows would say so.)
          await until(async () => saved || (await queued("row")) >= 2, "the save either waited for the creation or went past it")
        } finally {
          await letGo()
          await creating.catch(() => null)
          await saving?.catch(() => null)
        }
        const made = await creating
        const body = await made.json()
        expect(made.status, JSON.stringify(body).slice(0, 300)).toBe(201)
        const madeToken = tokenIn(body)
        expect(madeToken).toMatch(/^[a-f0-9]{64}$/)
        const off = await saving
        expect(off?.status, JSON.stringify(await off?.clone().json()).slice(0, 300)).toBe(200)

        // The link was made — and ended by the save that had been waiting for it, at that save's own moment, by whoever saved.
        const row = () => bypass(() => prisma.mtmLocationShareLink.findUniqueOrThrow({ where: { id: body.data.link.id }, select: { revokedAt: true, revokedBy: true } }))
        expect(await row()).toEqual({ revokedAt: after(45 * MINUTE), revokedBy: "admin-user" })
        expect(await linksOfOrganization(true)).toBe(0)
        // The journal's row for the save counts it with the rest.
        const [journal] = await bypass(() => prisma.mtmAuditLog.findMany({
          where: { organizationId: ORG, action: "SETTINGS_UPDATE" }, orderBy: { createdAt: "desc" }, take: 1, select: { newData: true },
        }))
        expect(journal.newData).toMatchObject({ locationShareLinksEnabled: false, locationShareLinksEnded: workingBefore + 1 })
        expect(await openLink("203.0.113.61", madeToken)).toEqual(GONE)

        // Switched on again: it stays ended.
        expect((await switchLinks(true)).status).toBe(200)
        expect(await openLink("203.0.113.62", madeToken)).toEqual(GONE)
        expect(await row()).toEqual({ revokedAt: after(45 * MINUTE), revokedBy: "admin-user" })
        expect(await linksOfOrganization(true)).toBe(0)
      })
    }, 120_000)
  })
  // «Клиент здесь» (owner, 2026-10-12): «агент приходит на тот адрес, но видит,
  // что не те координаты. У него должна быть возможность отправить запрос на
  // корректировку, отправляя с места, где клиент, координаты».
  //
  // What is at stake is a customer's pin — the thing every visit is measured
  // against — so the real routes write to the real table: the one-waiting
  // index, the CHECKs and the policy come from the very file the deploy
  // applies (`db push` knows none of them), and «accepting moves the pin only
  // from where it stood» is a conditional UPDATE that a mocked client would
  // answer however it was told to.
  describe("a customer's pin corrected from the spot", () => {
    const TABLE = "mtm_customer_location_requests"
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
    /** About this many metres north of a latitude. */
    const north = (latitude: number, meters: number) => latitude + meters / 111_195
    const PIN = { latitude: 40.4, longitude: 49.85 }
    // Where the pharmacy really is: 1.2 km north of its pin. Seventeen
    // significant digits on purpose — a coordinate as a phone sends it, which
    // comes back from Postgres different in the last one.
    const DOOR = { latitude: north(40.4, 1_200), longitude: 49.85 }
    /** The same place, give or take the last digit of a double. */
    const at = (place: { latitude: number; longitude: number }) => ({
      latitude: expect.closeTo(place.latitude, 9), longitude: expect.closeTo(place.longitude, 9),
    })
    let asker = ""
    let colleague = ""
    let pharmacy = ""
    let pinless = ""
    let waitingId = ""

    const phoneUrl = (customerId: string) => `/api/v2/mtm/mobile/route-field/organizations/${customerId}/location-request`
    const asAgent = async (agentId: string) => {
      const { resolveMobileAuth } = await import("@/lib/mobile-auth")
      vi.mocked(resolveMobileAuth).mockResolvedValue({ agentId, userId: `user-of-${agentId}`, orgId: ORG, email: "agent@example.com", name: "Agent", role: "AGENT" } as never)
    }
    const sending = (key: string, over: { proposed?: { latitude: number; longitude: number }; agent?: Record<string, unknown>; comment?: string } = {}) => ({
      idempotencyKey: key,
      proposed: over.proposed ?? DOOR,
      agent: { ...(over.proposed ?? DOOR), accuracyMeters: 8, fixAgeSeconds: 5, ...over.agent },
      ...(over.comment ? { comment: over.comment } : {}),
    })
    const ask = async (agentId: string, customerId: string, body: unknown) => {
      await asAgent(agentId)
      const { POST } = await import("@/app/api/v2/mtm/mobile/route-field/organizations/[id]/location-request/route")
      const response = await POST(send("POST", phoneUrl(customerId), body), params(customerId))
      return { status: response.status, body: await response.json() }
    }
    const takeBack = async (agentId: string, customerId: string) => {
      await asAgent(agentId)
      const { DELETE } = await import("@/app/api/v2/mtm/mobile/route-field/organizations/[id]/location-request/route")
      const response = await DELETE(new NextRequest(`http://localhost:3000${phoneUrl(customerId)}`, { method: "DELETE" }), params(customerId))
      return { status: response.status, body: await response.json() }
    }
    const cardOf = async (agentId: string, customerId: string) => {
      await asAgent(agentId)
      const { GET } = await import("@/app/api/v2/mtm/mobile/route-field/organizations/[id]/route")
      const response = await GET(new NextRequest(`http://localhost:3000/api/v2/mtm/mobile/route-field/organizations/${customerId}`), params(customerId))
      return (await response.json()).data as { organization: { latitude: number | null; longitude: number | null }; locationRequest: Record<string, unknown> | null }
    }
    const decide = async (requestId: string, body: unknown) => {
      const { POST } = await import("@/app/api/v1/mtm/customer-location-requests/[id]/decision/route")
      const response = await POST(send("POST", `/api/v1/mtm/customer-location-requests/${requestId}/decision`, body), params(requestId))
      return { status: response.status, body: await response.json() }
    }
    const waitingList = async (query = "") => {
      const { GET } = await import("@/app/api/v1/mtm/customer-location-requests/route")
      const response = await GET(new NextRequest(`http://localhost:3000/api/v1/mtm/customer-location-requests${query}`))
      return (await response.json()).data.requests as Array<Record<string, unknown>>
    }
    const pinOf = (customerId: string) => bypass(() => prisma.mtmCustomer.findUniqueOrThrow({ where: { id: customerId }, select: { latitude: true, longitude: true } }))
    const rows = (where: Record<string, unknown> = {}) => bypass(() => prisma.mtmCustomerLocationRequest.findMany({ where: { organizationId: ORG, ...where }, orderBy: { createdAt: "asc" } }))

    beforeAll(async () => {
      // Production as it stood before the two migrations (`db push` built both
      // from schema.prisma, without the CHECKs, the one-waiting index or the
      // policy)…
      run(`ALTER TABLE "mtm_visits" DROP COLUMN "locationRequestId";`)
      run(`DROP TABLE "${TABLE}";`)
      run(`DROP TYPE "MtmLocationRequestOrigin";`)
      // …then the very files the deploy applies, in their order.
      run(readFileSync(path.join(ROOT, "prisma/migrations/20261012100000_mtm_customer_location_requests/migration.sql"), "utf8"))
      run(readFileSync(path.join(ROOT, "prisma/migrations/20261012160000_mtm_visit_location_request/migration.sql"), "utf8"))
      run(readFileSync(path.join(ROOT, "prisma/migrations/20261124090000_mtm_location_request_in_advance/migration.sql"), "utf8"))
      asker = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Nigar at the Door" }, select: { id: true } }))).id
      colleague = (await bypass(() => prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Second at the Door" }, select: { id: true } }))).id
      pharmacy = (await bypass(() => prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Aptek Nümunə", address: "Nümunə küç. 12", ...PIN }, select: { id: true } }))).id
      pinless = (await bypass(() => prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Aptek Xəritəsiz" }, select: { id: true } }))).id
      // Who is at the office when the request arrives. Two directors, each with a
      // language; one who left; a salesman with no MTM card; an MTM administrator
      // who is not a web administrator; an agent with a login of his own.
      await bypass(() => prisma.user.createMany({
        data: [
          { id: "loc-director-az", organizationId: ORG, email: "loc-director-az@example.com", name: "Director", passwordHash: "-", role: "admin", preferredLanguage: "az" },
          { id: "loc-director-ru", organizationId: ORG, email: "loc-director-ru@example.com", name: "Second director", passwordHash: "-", role: "admin" },
          { id: "loc-director-gone", organizationId: ORG, email: "loc-director-gone@example.com", name: "Former director", passwordHash: "-", role: "admin", isActive: false },
          { id: "loc-salesman", organizationId: ORG, email: "loc-salesman@example.com", name: "Salesman", passwordHash: "-", role: "sales", preferredLanguage: "az" },
          { id: "loc-field-admin", organizationId: ORG, email: "loc-field-admin@example.com", name: "Field administrator", passwordHash: "-", role: "member", preferredLanguage: "en" },
          { id: "loc-agent-login", organizationId: ORG, email: "loc-agent-login@example.com", name: "Agent with a login", passwordHash: "-", role: "member" },
        ],
      }))
      await bypass(() => prisma.mtmAgent.createMany({
        data: [
          { organizationId: ORG, name: "Field administrator", userId: "loc-field-admin", role: "ADMIN" },
          { organizationId: ORG, name: "Agent with a login", userId: "loc-agent-login", role: "AGENT" },
        ],
      }))
      const since = new Date("2026-01-01T00:00:00.000Z")
      await bypass(() => prisma.mtmCustomerAgentAssignment.createMany({
        data: [
          { organizationId: ORG, customerId: pharmacy, agentId: asker, effectiveFrom: since },
          { organizationId: ORG, customerId: pharmacy, agentId: colleague, effectiveFrom: since },
          { organizationId: ORG, customerId: pinless, agentId: asker, effectiveFrom: since },
        ],
      }))
      // Two visits «вне зоны» at this pharmacy in the last weeks, and one at another customer.
      await bypass(() => prisma.mtmAlert.createMany({
        data: [pharmacy, pharmacy, pinless].map((customerId) => ({
          organizationId: ORG, agentId: asker, type: "OUT_OF_ZONE" as const, category: "WARNING" as const,
          title: "Out of zone check-in", metadata: { customerId },
        })),
      }))
    }, 120_000)

    afterAll(async () => {
      const { resolveMobileAuth } = await import("@/lib/mobile-auth")
      vi.mocked(resolveMobileAuth).mockReset()
    })

    it("is a table Postgres really guards, and one that refuses a place that is none", async () => {
      const flags = await bypass(() => prisma.$queryRawUnsafe<Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>>(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = '${TABLE}'`,
      ))
      expect(flags).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
      const policies = await bypass(() => prisma.$queryRawUnsafe<Array<{ policyname: string }>>(`SELECT policyname FROM pg_policies WHERE tablename = '${TABLE}'`))
      expect(policies).toEqual([{ policyname: "tenant_isolation" }])
      // 0,0 is «no coordinates» written as a number: nobody's customer is in the Gulf of Guinea.
      await expect(bypass(() => prisma.$executeRawUnsafe(
        `INSERT INTO "${TABLE}" ("id", "organizationId", "customerId", "requestedByAgentId", "idempotencyKey", "proposedLatitude", "proposedLongitude", "agentLatitude", "agentLongitude", "agentAccuracyMeters", "agentFixAt", "agentToProposedMeters", "updatedAt")
         VALUES ('raw-null-island', '${ORG}', '${pharmacy}', '${asker}', 'raw-null-island', 0, 0, 40.4, 49.85, 5, now(), 0, now())`,
      ))).rejects.toThrow(/mtm_customer_location_requests_proposed_check/)
    })

    it("refuses a phone that does not know where it is, a mocked place and a pin put streets away — and writes nothing", async () => {
      const vague = await ask(asker, pharmacy, sending("refused-accuracy-1", { agent: { accuracyMeters: 350 } }))
      expect(vague).toMatchObject({ status: 422, body: { code: "MTM_LOCATION_REQUEST_ACCURACY_TOO_LOW", details: { accuracyMeters: 350, maxAccuracyMeters: 100 } } })
      const mocked = await ask(asker, pharmacy, sending("refused-mock-0001", { agent: { isMock: true } }))
      expect(mocked).toMatchObject({ status: 422, body: { code: "MTM_LOCATION_REQUEST_MOCK_LOCATION" } })
      // The agent is at the old pin; the pin he draws is 1.2 km from him.
      const drawn = await ask(asker, pharmacy, sending("refused-far-00001", { agent: PIN }))
      expect(drawn).toMatchObject({ status: 422, body: { code: "MTM_LOCATION_REQUEST_PIN_TOO_FAR", details: { maxDistanceMeters: 150 } } })
      const same = await ask(asker, pharmacy, sending("refused-same-0001", { proposed: { latitude: north(40.4, 8), longitude: 49.85 } }))
      expect(same).toMatchObject({ status: 422, body: { code: "MTM_LOCATION_REQUEST_UNCHANGED" } })
      expect(await rows()).toEqual([])
      expect(await pinOf(pharmacy)).toEqual(PIN)
    })

    it("takes the request from the spot, keeps what the phone knew — and moves nothing yet", async () => {
      const taken = await ask(asker, pharmacy, sending("from-the-door-0001", { comment: "Вход со двора" }))
      expect(taken.status, JSON.stringify(taken.body).slice(0, 300)).toBe(201)
      waitingId = taken.body.data.request.id
      expect(taken.body.data.request).toMatchObject({ status: "SUBMITTED", mine: true, proposedLatitude: at(DOOR).latitude, proposedLongitude: 49.85, movedMeters: 1_200 })

      const [row] = await rows()
      expect(row).toMatchObject({
        id: waitingId, customerId: pharmacy, requestedByAgentId: asker, status: "SUBMITTED",
        previousLatitude: 40.4, previousLongitude: 49.85,
        proposedLatitude: at(DOOR).latitude, proposedLongitude: 49.85,
        agentLatitude: at(DOOR).latitude, agentLongitude: 49.85, agentAccuracyMeters: 8,
        movedMeters: 1_200, agentToProposedMeters: 0, comment: "Вход со двора", reviewedBy: null, reviewedAt: null,
      })
      // The fix is five seconds older than the moment the server took the request.
      expect(row.submittedAt.getTime() - row.agentFixAt.getTime()).toBe(5_000)
      // The agent asked; he changed nothing.
      expect(await pinOf(pharmacy)).toEqual(PIN)

      const card = await cardOf(asker, pharmacy)
      expect(card.organization).toMatchObject(PIN)
      expect(card.locationRequest).toMatchObject({ id: waitingId, status: "SUBMITTED", mine: true })
      const journal = await bypass(() => prisma.mtmAuditLog.findMany({ where: { organizationId: ORG, entity: "customer_location_request", entityId: waitingId } }))
      expect(journal.map((entry) => [entry.action, entry.agentId])).toEqual([["CUSTOMER_LOCATION_REQUEST", asker]])
    })

    // Owner, 2026-10-12, after sending the first request from a phone and finding
    // only a «1» on a tab: «уведомление где теперь для менеджера… оно должно
    // быть заметным… агент может быть рядом с клиентом, и чтоб долго не ждать».
    const toldAbout = () => bypass(() => prisma.notification.findMany({
      where: { organizationId: ORG, entityType: "mtm_location_request" },
      orderBy: { userId: "asc" },
    }))

    it("tells everyone who may decide, at once and each in their own language — and nobody else", async () => {
      const told = await toldAbout()
      // The four sendings that were refused told nobody: every row is about the one that was taken.
      expect(told.map((row) => [row.userId, row.entityId, row.type, row.isRead])).toEqual([
        ["loc-director-az", waitingId, "warning", false],
        ["loc-director-ru", waitingId, "warning", false],
        ["loc-field-admin", waitingId, "warning", false],
      ])
      expect(told[0]).toMatchObject({
        title: "Müştəri ünvanı: agent qərar gözləyir",
        message: "Nigar at the Door «Aptek Nümunə» müştərisinin yanındadır və nöqtənin yerində olmadığını bildirir — əvvəlkindən 1,2 km aralıda. Yeni yeri qəbul edin və ya olduğu kimi saxlayın.",
      })
      // He chose no language: he is written to in the one most of the
      // organization chose (two for Azerbaijani, one for English), not in the
      // application's default.
      expect(told[1]).toMatchObject({
        title: "Müştəri ünvanı: agent qərar gözləyir",
        message: told[0].message,
      })
      expect(told[2].title).toBe("Customer address: an agent is waiting for a decision")

      // A manager who is not looking at the CRM gets a letter, with the way to the queue.
      const { sendEmail } = await import("@/lib/email")
      await vi.waitFor(() => expect(vi.mocked(sendEmail)).toHaveBeenCalledTimes(3))
      const letters = vi.mocked(sendEmail).mock.calls.map(([letter]) => letter)
      expect(letters.map((letter) => letter.to).sort()).toEqual(["loc-director-az@example.com", "loc-director-ru@example.com", "loc-field-admin@example.com"])
      for (const letter of letters) {
        expect(letter).toMatchObject({ organizationId: ORG, transactional: true })
        expect(letter.text).toContain("/mtm/routes?view=approvals")
      }
    })

    it("takes a sending that is sent again as the same request, and refuses its key for another pin", async () => {
      const again = await ask(asker, pharmacy, sending("from-the-door-0001", { comment: "Вход со двора" }))
      expect(again).toMatchObject({ status: 200, body: { idempotent: true, data: { request: { id: waitingId } } } })
      const other = await ask(asker, pharmacy, sending("from-the-door-0001", { proposed: { latitude: north(DOOR.latitude, 30), longitude: 49.85 } }))
      expect(other).toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_IDEMPOTENCY_MISMATCH" } })
      expect(await rows()).toHaveLength(1)
      // The phone repeated itself; nobody was told a second time.
      expect(await toldAbout()).toHaveLength(3)
    })

    it("tells a second agent at the same door that one is already waiting — and the database itself holds that", async () => {
      const second = await ask(colleague, pharmacy, sending("second-at-door-01"))
      expect(second).toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_PENDING", data: { request: { id: waitingId, mine: false, decisionComment: null } } } })
      // Not who sent it.
      expect(JSON.stringify(second.body)).not.toContain(asker)
      const card = await cardOf(colleague, pharmacy)
      expect(card.locationRequest).toMatchObject({ id: waitingId, status: "SUBMITTED", mine: false })
      // Past the route: two waiting rows about one customer cannot exist.
      await expect(bypass(() => prisma.$executeRawUnsafe(
        `INSERT INTO "${TABLE}" ("id", "organizationId", "customerId", "requestedByAgentId", "idempotencyKey", "proposedLatitude", "proposedLongitude", "agentLatitude", "agentLongitude", "agentAccuracyMeters", "agentFixAt", "agentToProposedMeters", "updatedAt")
         VALUES ('raw-second', '${ORG}', '${pharmacy}', '${colleague}', 'raw-second', 40.41, 49.85, 40.41, 49.85, 5, now(), 0, now())`,
      // 23505: a unique index refused it — and the only one on these two columns is «one waiting per customer».
      ))).rejects.toThrow(/23505[\s\S]*organizationId[\s\S]*customerId[\s\S]*already exists/)
      expect(await rows()).toHaveLength(1)
    })

    it("lets the agent take his own request back — not somebody else's — and ask again", async () => {
      expect(await takeBack(colleague, pharmacy)).toMatchObject({ status: 404, body: { code: "MTM_LOCATION_REQUEST_NOT_FOUND" } })
      expect((await rows())[0].status).toBe("SUBMITTED")
      expect(await takeBack(asker, pharmacy)).toMatchObject({ status: 200, body: { data: { id: waitingId, status: "CANCELLED" } } })
      expect((await rows())[0].status).toBe("CANCELLED")
      expect((await cardOf(asker, pharmacy)).locationRequest).toBeNull()
      expect(await takeBack(asker, pharmacy)).toMatchObject({ status: 404 })

      const again = await ask(asker, pharmacy, sending("from-the-door-0002"))
      expect(again.status, JSON.stringify(again.body).slice(0, 300)).toBe(201)
      waitingId = again.body.data.request.id
    })

    it("shows a manager what waits: where the pin stood, where the agent stood, and how often visits there were «вне зоны»", async () => {
      const [request, ...rest] = await waitingList()
      expect(rest).toEqual([])
      expect(request).toMatchObject({
        id: waitingId, status: "SUBMITTED",
        agent: { id: asker, name: "Nigar at the Door" },
        customer: { id: pharmacy, name: "Aptek Nümunə", address: "Nümunə küç. 12", ...PIN },
        previous: PIN, proposed: at(DOOR),
        agentFix: { latitude: at(DOOR).latitude, longitude: 49.85, accuracyMeters: 8 },
        movedMeters: 1_200, agentToProposedMeters: 0,
        pinMovedSince: false, canDecide: true,
        // Of this pharmacy, not of the other customer.
        outOfZoneAlerts: 2,
      })
    })

    it("on «принять» moves the pin from where it stood, leaves a receipt, tells the agent and writes the journal — once", async () => {
      const accepted = await decide(waitingId, { decision: "APPROVED" })
      expect(accepted.status, JSON.stringify(accepted.body).slice(0, 300)).toBe(200)
      expect(await pinOf(pharmacy)).toEqual(at(DOOR))
      const [row] = await rows({ id: waitingId })
      expect(row).toMatchObject({ status: "APPROVED", reviewedBy: "admin-user", decisionComment: null })
      expect(row.reviewedAt).toBeInstanceOf(Date)

      const receipts = await bypass(() => prisma.mtmCustomerCoordinateVerification.findMany({ where: { organizationId: ORG, customerId: pharmacy } }))
      expect(receipts).toHaveLength(1)
      expect(receipts[0]).toMatchObject({
        latitude: at(DOOR).latitude, longitude: 49.85, status: "VERIFIED", accuracyMeters: 8,
        sourceSystem: "FIELD_AGENT", sourceReference: `customer-location-request:${waitingId}`, verifiedByUserId: "admin-user",
      })
      const told = await bypass(() => prisma.mtmRouteNotificationOutbox.findMany({ where: { organizationId: ORG, dedupeKey: { startsWith: `customer-location-request:${waitingId}:` } } }))
      expect(told.map((message) => [message.agentId, message.title])).toEqual([[asker, "Customer location corrected"]])
      const journal = await bypass(() => prisma.mtmAuditLog.findMany({ where: { organizationId: ORG, action: "CUSTOMER_LOCATION_DECISION", entityId: waitingId } }))
      expect(journal).toHaveLength(1)
      expect(journal[0]).toMatchObject({ agentId: asker, actorUserId: "admin-user" })
      expect(journal[0].oldData).toMatchObject({ status: "SUBMITTED", ...PIN })
      expect(journal[0].newData).toMatchObject({ status: "APPROVED", customerId: pharmacy, ...at(DOOR) })

      // The same answer again changes nothing; the other answer is refused.
      expect(await decide(waitingId, { decision: "APPROVED" })).toMatchObject({ status: 200, body: { idempotent: true } })
      expect(await decide(waitingId, { decision: "REJECTED" })).toMatchObject({ status: 409, body: { code: "APPROVAL_ALREADY_DECIDED" } })
      expect(await bypass(() => prisma.mtmCustomerCoordinateVerification.count({ where: { organizationId: ORG, customerId: pharmacy } }))).toBe(1)
      expect(await waitingList()).toEqual([])

      // The agent's card: the pin he asked for, and the answer to his question.
      const card = await cardOf(asker, pharmacy)
      expect(card.organization).toMatchObject(at(DOOR))
      expect(card.locationRequest).toMatchObject({ id: waitingId, status: "APPROVED", mine: true })
      // A colleague is shown the new pin, and nobody else's answered question.
      expect((await cardOf(colleague, pharmacy)).locationRequest).toBeNull()
    })

    it("does not move a pin that somebody moved after the agent asked: the request waits, and can be declined with a word", async () => {
      // The pharmacy is said to be 300 m further north still.
      const further = { latitude: north(DOOR.latitude, 300), longitude: 49.85 }
      const asked = await ask(asker, pharmacy, sending("further-north-0001", { proposed: further }))
      expect(asked.status, JSON.stringify(asked.body).slice(0, 300)).toBe(201)
      const requestId = asked.body.data.request.id
      // Meanwhile a manager corrects the card himself.
      const byHand = { latitude: north(DOOR.latitude, 40), longitude: 49.851 }
      await bypass(() => prisma.mtmCustomer.update({ where: { id: pharmacy }, data: byHand }))

      expect((await waitingList())[0]).toMatchObject({ id: requestId, pinMovedSince: true })
      expect(await decide(requestId, { decision: "APPROVED" })).toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_CUSTOMER_MOVED" } })
      // Nothing of the refused answer stayed: not the status, not the pin, not a receipt, not a word to the agent.
      expect((await rows({ id: requestId }))[0]).toMatchObject({ status: "SUBMITTED", reviewedBy: null, reviewedAt: null })
      expect(await pinOf(pharmacy)).toEqual(at(byHand))
      expect(await bypass(() => prisma.mtmCustomerCoordinateVerification.count({ where: { organizationId: ORG, customerId: pharmacy } }))).toBe(1)
      expect(await bypass(() => prisma.mtmRouteNotificationOutbox.count({ where: { organizationId: ORG, dedupeKey: { startsWith: `customer-location-request:${requestId}:` } } }))).toBe(0)

      const declined = await decide(requestId, { decision: "REJECTED", comment: "Точку уже поправили вручную" })
      expect(declined.status, JSON.stringify(declined.body).slice(0, 300)).toBe(200)
      expect(await pinOf(pharmacy)).toEqual(at(byHand))
      expect((await rows({ id: requestId }))[0]).toMatchObject({ status: "REJECTED", reviewedBy: "admin-user", decisionComment: "Точку уже поправили вручную" })
      const told = await bypass(() => prisma.mtmRouteNotificationOutbox.findMany({ where: { organizationId: ORG, dedupeKey: { startsWith: `customer-location-request:${requestId}:` } } }))
      expect(told.map((message) => [message.agentId, message.title, message.body])).toEqual([[asker, "Customer location request declined", "Aptek Nümunə: Точку уже поправили вручную"]])
      // Whoever asked reads the manager's word on the card.
      expect((await cardOf(asker, pharmacy)).locationRequest).toMatchObject({ id: requestId, status: "REJECTED", mine: true, decisionComment: "Точку уже поправили вручную" })
    })

    // Owner, 2026-10-16: «тут должно быть либо подтверждаю, либо отклоняю».
    // The card always offers both; over a pin moved since, «Подтвердить» asks
    // once more and then sends confirmPinMoved.
    it("moves a pin changed since the request only on the manager's explicit confirmation, and journals what it replaced", async () => {
      const further = { latitude: north(DOOR.latitude, 500), longitude: 49.852 }
      const asked = await ask(asker, pharmacy, sending("confirm-moved-0001", { proposed: further }))
      expect(asked.status, JSON.stringify(asked.body).slice(0, 300)).toBe(201)
      const requestId = asked.body.data.request.id
      const byHand = { latitude: north(DOOR.latitude, 60), longitude: 49.8505 }
      await bypass(() => prisma.mtmCustomer.update({ where: { id: pharmacy }, data: byHand }))

      // A tab that never showed the warning still cannot move it.
      expect(await decide(requestId, { decision: "APPROVED" })).toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_CUSTOMER_MOVED" } })
      expect(await pinOf(pharmacy)).toEqual(at(byHand))

      const confirmed = await decide(requestId, { decision: "APPROVED", confirmPinMoved: true })
      expect(confirmed.status, JSON.stringify(confirmed.body).slice(0, 300)).toBe(200)
      expect(await pinOf(pharmacy)).toEqual(at(further))
      expect((await rows({ id: requestId }))[0]).toMatchObject({ status: "APPROVED", reviewedBy: "admin-user" })
      const journal = await bypass(() => prisma.mtmAuditLog.findFirstOrThrow({ where: { organizationId: ORG, entityId: requestId, entity: "customer_location_request" }, orderBy: { createdAt: "desc" } }))
      expect(journal.oldData).toMatchObject({ status: "SUBMITTED", ...at(byHand) })
      expect(journal.newData).toMatchObject({ status: "APPROVED", confirmedOverPinMovedSinceRequest: true })
    })

    it("gives a customer that had no pin its first one", async () => {
      expect(await pinOf(pinless)).toEqual({ latitude: null, longitude: null })
      const asked = await ask(asker, pinless, sending("first-pin-000001"))
      expect(asked.status, JSON.stringify(asked.body).slice(0, 300)).toBe(201)
      expect(asked.body.data.request).toMatchObject({ movedMeters: null })
      const requestId = asked.body.data.request.id
      expect((await waitingList())[0]).toMatchObject({ id: requestId, previous: null, pinMovedSince: false, outOfZoneAlerts: 1 })
      expect((await decide(requestId, { decision: "APPROVED" })).status).toBe(200)
      expect(await pinOf(pinless)).toEqual(at(DOOR))
    })

    it("is switched off by the organization: the agent is refused and nothing is written", async () => {
      const { PUT } = await import("@/app/api/v1/mtm/settings/route")
      expect((await PUT(put("/api/v1/mtm/settings", { agentCustomerLocationRequests: false }))).status).toBe(200)
      const before = (await rows()).length
      const refused = await ask(asker, pharmacy, sending("switched-off-0001", { proposed: { latitude: north(DOOR.latitude, 500), longitude: 49.85 } }))
      expect(refused).toMatchObject({ status: 403, body: { code: "MTM_AGENT_PERMISSION_DISABLED", permission: "customerLocationRequest" } })
      expect((await rows()).length).toBe(before)
      expect((await PUT(put("/api/v1/mtm/settings", { agentCustomerLocationRequests: true }))).status).toBe(200)
    })

    // The owner, 2026-10-12, on whether an agent may start the visit he came
    // for while his request waits: «пускать, но показывать руководителю такой
    // визит с пометкой "адрес на проверке"» — and, asked about the opening it
    // would leave for a convenient «correction»: the visit must stay what it
    // is until a manager decides. So: accepted, marked, and still measured
    // against the customer's real pin.
    describe("a visit from the reported place, while the request waits", () => {
      const CLINIC_PIN = { latitude: 40.5, longitude: 49.7 }
      // A kilometre north of the clinic's pin: where the agent says it is.
      const CLINIC_DOOR = { latitude: north(40.5, 1_000), longitude: 49.7 }
      let clinic = ""
      let pinlessClinic = ""
      let clinicRequest = ""
      let leaningVisit = ""

      const checkIn = async (agentId: string, customerId: string, at: { latitude: number; longitude: number }) => {
        const { POST } = await import("@/app/api/v1/mtm/visits/route")
        const response = await POST(send("POST", "/api/v1/mtm/visits", { agentId, customerId, ...at }))
        return { status: response.status, body: await response.json() }
      }
      /** One open visit per agent: the one just made is ended, as a check-out would. */
      const endVisits = (agentId: string) => bypass(() => prisma.mtmVisit.updateMany({
        where: { organizationId: ORG, agentId, status: "CHECKED_IN" },
        data: { status: "CHECKED_OUT", checkOutAt: new Date() },
      }))
      const visit = (id: string) => bypass(() => prisma.mtmVisit.findUniqueOrThrow({
        where: { id },
        select: { status: true, locationRequestId: true, checkInLat: true, checkInLng: true, checkInCustomerLat: true, checkInCustomerLng: true, checkInGeofenceRadius: true },
      }))
      const outOfZoneAlerts = (customerId: string) => bypass(() => prisma.mtmAlert.count({
        where: { organizationId: ORG, type: "OUT_OF_ZONE", metadata: { path: ["customerId"], equals: customerId } },
      }))
      /** Where every page says the check-in was made: at the customer's pin, outside its zone, or the customer has none. */
      const verdictOf = async (id: string, customerId: string) => {
        const { visitPlaceSummary } = await import("@/lib/mtm/visit-place-check")
        const customer = await bypass(() => prisma.mtmCustomer.findUniqueOrThrow({ where: { id: customerId }, select: { latitude: true, longitude: true, geofenceRadius: true } }))
        return visitPlaceSummary({ ...(await visit(id)), customer }, 100).checkIn.state
      }

      beforeAll(async () => {
        clinic = (await bypass(() => prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Klinika Nümunə", ...CLINIC_PIN }, select: { id: true } }))).id
        pinlessClinic = (await bypass(() => prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Klinika Xəritəsiz" }, select: { id: true } }))).id
        const since = new Date("2026-01-01T00:00:00.000Z")
        await bypass(() => prisma.mtmCustomerAgentAssignment.createMany({
          data: [asker, colleague].flatMap((agentId) => [clinic, pinlessClinic].map((customerId) => ({ organizationId: ORG, customerId, agentId, effectiveFrom: since }))),
        }))
        await endVisits(asker)
        await endVisits(colleague)
      }, 60_000)

      it("without a request the pin is the rule, as it always was: a kilometre away is refused, and no pin is refused", async () => {
        const far = await checkIn(asker, clinic, CLINIC_DOOR)
        expect(far.status).toBeGreaterThanOrEqual(400)
        expect(far.body).toMatchObject({ code: "MTM_VISIT_OUT_OF_ZONE", distanceMeters: 1_000 })
        const noPin = await checkIn(asker, pinlessClinic, CLINIC_DOOR)
        expect(noPin.body).toMatchObject({ code: "MTM_VISIT_CUSTOMER_NO_COORDINATES" })
        expect(await bypass(() => prisma.mtmVisit.count({ where: { organizationId: ORG, customerId: { in: [clinic, pinlessClinic] } } }))).toBe(0)
      })

      it("lets in the agent who reported the place — at that place — and marks the visit; it stays «вне зоны» for every page", async () => {
        const asked = await ask(asker, clinic, sending("clinic-door-00001", { proposed: CLINIC_DOOR }))
        expect(asked.status, JSON.stringify(asked.body).slice(0, 300)).toBe(201)
        clinicRequest = asked.body.data.request.id
        const alertsBefore = await outOfZoneAlerts(clinic)

        const made = await checkIn(asker, clinic, CLINIC_DOOR)
        expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(201)
        const all = await bypass(() => prisma.mtmVisit.findMany({ where: { organizationId: ORG, customerId: clinic }, select: { id: true } }))
        expect(all).toHaveLength(1)
        leaningVisit = all[0].id
        expect(await visit(leaningVisit)).toMatchObject({
          status: "CHECKED_IN", locationRequestId: clinicRequest,
          // The customer's real pin, not the place the agent would like it to be.
          checkInCustomerLat: 40.5, checkInCustomerLng: 49.7, checkInGeofenceRadius: 100,
        })
        expect(await verdictOf(leaningVisit, clinic)).toBe("outside")
        // Accepted, not «refused» and not «forced»: no alarm was raised about it.
        expect(await outOfZoneAlerts(clinic)).toBe(alertsBefore)

        // The manager who answers the request is told the visit is there…
        const waiting = (await waitingList()).find((request) => request.id === clinicRequest)
        expect((waiting?.visits as Array<{ id: string }>).map((row) => row.id)).toEqual([leaningVisit])
        // …and whoever reads the visits sees which of them leaned on a request, and that it still waits.
        const { GET } = await import("@/app/api/v1/mtm/visits/route")
        const listed = (await (await GET(new NextRequest(`http://localhost:3000/api/v1/mtm/visits?customerId=${clinic}`))).json()).data.visits as Array<{ id: string; locationRequest: unknown }>
        expect(listed.find((row) => row.id === leaningVisit)?.locationRequest).toEqual({ id: clinicRequest, status: "SUBMITTED" })
      })

      it("covers nobody else: a colleague at the same door is measured against the pin as it stands", async () => {
        const other = await checkIn(colleague, clinic, CLINIC_DOOR)
        expect(other.status).toBeGreaterThanOrEqual(400)
        expect(other.body).toMatchObject({ code: "MTM_VISIT_OUT_OF_ZONE" })
      })

      it("names a door, not a district: the reporter himself is refused a few streets from the place he reported", async () => {
        await endVisits(asker)
        const streets = await checkIn(asker, clinic, { latitude: north(CLINIC_DOOR.latitude, 400), longitude: 49.7 })
        expect(streets.status).toBeGreaterThanOrEqual(400)
        expect(streets.body).toMatchObject({ code: "MTM_VISIT_OUT_OF_ZONE" })
        // At the old pin he is in the zone like anybody: the request takes nothing away.
        const atPin = await checkIn(asker, clinic, CLINIC_PIN)
        expect(atPin.status, JSON.stringify(atPin.body).slice(0, 300)).toBe(201)
        const ordinary = await bypass(() => prisma.mtmVisit.findFirstOrThrow({ where: { organizationId: ORG, customerId: clinic, id: { not: leaningVisit } }, select: { locationRequestId: true } }))
        expect(ordinary.locationRequestId).toBeNull()
        await endVisits(asker)
      })

      it("on «принять» the visit becomes one made at the customer — that visit, and no other", async () => {
        expect((await decide(clinicRequest, { decision: "APPROVED" })).status).toBe(200)
        expect(await pinOf(clinic)).toEqual(at(CLINIC_DOOR))
        expect(await visit(leaningVisit)).toMatchObject({ locationRequestId: clinicRequest, checkInCustomerLat: at(CLINIC_DOOR).latitude, checkInCustomerLng: 49.7 })
        expect(await verdictOf(leaningVisit, clinic)).toBe("at_point")
        // The visit made at the old pin that day keeps the pin it was measured against.
        const ordinary = await bypass(() => prisma.mtmVisit.findFirstOrThrow({ where: { organizationId: ORG, customerId: clinic, id: { not: leaningVisit } }, select: { checkInCustomerLat: true } }))
        expect(ordinary.checkInCustomerLat).toBe(40.5)
      })

      it("gives a customer with no pin the same: the reporter starts his visit, nobody else does — and a declined request leaves it without a place", async () => {
        const asked = await ask(asker, pinlessClinic, sending("pinless-door-0001", { proposed: CLINIC_DOOR }))
        expect(asked.status, JSON.stringify(asked.body).slice(0, 300)).toBe(201)
        const requestId = asked.body.data.request.id

        expect((await checkIn(colleague, pinlessClinic, CLINIC_DOOR)).body).toMatchObject({ code: "MTM_VISIT_CUSTOMER_NO_COORDINATES" })
        // Without a position there is nothing to cover.
        const { POST } = await import("@/app/api/v1/mtm/visits/route")
        const blind = await POST(send("POST", "/api/v1/mtm/visits", { agentId: asker, customerId: pinlessClinic }))
        expect(await blind.json()).toMatchObject({ code: "MTM_VISIT_CUSTOMER_NO_COORDINATES" })

        const made = await checkIn(asker, pinlessClinic, CLINIC_DOOR)
        expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(201)
        const row = await bypass(() => prisma.mtmVisit.findFirstOrThrow({ where: { organizationId: ORG, customerId: pinlessClinic }, select: { id: true } }))
        expect(await visit(row.id)).toMatchObject({ locationRequestId: requestId, checkInCustomerLat: null, checkInCustomerLng: null })
        expect(await verdictOf(row.id, pinlessClinic)).toBe("no_pin")

        expect((await decide(requestId, { decision: "REJECTED", comment: "Это не клиника" })).status).toBe(200)
        expect(await pinOf(pinlessClinic)).toEqual({ latitude: null, longitude: null })
        // Still marked, still without a place: what it was is not rewritten by a «нет».
        expect(await visit(row.id)).toMatchObject({ locationRequestId: requestId, checkInCustomerLat: null })
        expect(await verdictOf(row.id, pinlessClinic)).toBe("no_pin")
        await endVisits(asker)
        // The request is answered: the next check-in there is refused again.
        expect((await checkIn(asker, pinlessClinic, CLINIC_DOOR)).body).toMatchObject({ code: "MTM_VISIT_CUSTOMER_NO_COORDINATES" })
      })
    })

    // Owner, 2026-11-04: «должно быть и до и на месте. Например, он заранее
    // смотрит, видит, что уже не там, и предлагает сразу же. Или же пришёл уже
    // на правильное место и подтверждает, что это был правильно предложенный
    // адрес». «Адрес и точка» in «Предложить изменение»: the place and the
    // street address, proposed from wherever the agent is, confirmed at the place.
    describe("a place proposed in advance, and confirmed at it", () => {
      const OLD_PIN = { latitude: 40.6, longitude: 49.6 }
      // Where the pharmacy moved: two kilometres north, another street.
      const NEW_DOOR = { latitude: north(40.6, 2_000), longitude: 49.6 }
      let moved = ""
      let renamed = ""
      let advanceId = ""
      let modulesBefore: unknown = null
      afterAll(async () => {
        await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: modulesBefore as never } }))
      })
      const checkIn = async (agentId: string, customerId: string, place: { latitude: number; longitude: number }) => {
        const { POST } = await import("@/app/api/v1/mtm/visits/route")
        const response = await POST(send("POST", "/api/v1/mtm/visits", { agentId, customerId, ...place }))
        return { status: response.status, body: await response.json() }
      }
      const endVisits = (agentId: string) => bypass(() => prisma.mtmVisit.updateMany({
        where: { organizationId: ORG, agentId, status: "CHECKED_IN" },
        data: { status: "CHECKED_OUT", checkOutAt: new Date() },
      }))
      const confirmAt = async (agentId: string, customerId: string, agent: Record<string, unknown>) => {
        await asAgent(agentId)
        const { POST } = await import("@/app/api/v2/mtm/mobile/route-field/organizations/[id]/location-request/confirm/route")
        const response = await POST(send("POST", `${phoneUrl(customerId)}/confirm`, { agent }), params(customerId))
        return { status: response.status, body: await response.json() }
      }
      const placeOf = (customerId: string) => bypass(() => prisma.mtmCustomer.findUniqueOrThrow({ where: { id: customerId }, select: { latitude: true, longitude: true, address: true } }))
      const fixAt = (place: { latitude: number; longitude: number }, over: Record<string, unknown> = {}) => ({ ...place, accuracyMeters: 9, fixAgeSeconds: 3, ...over })

      beforeAll(async () => {
        moved = (await bypass(() => prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Aptek Köçən", address: "Füzuli küç. 12", ...OLD_PIN }, select: { id: true } }))).id
        renamed = (await bypass(() => prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Aptek Ünvan", address: "Səməd Vurğun küç. 3", latitude: 40.7, longitude: 49.5 }, select: { id: true } }))).id
        const since = new Date("2026-01-01T00:00:00.000Z")
        await bypass(() => prisma.mtmCustomerAgentAssignment.createMany({
          data: [asker, colleague].flatMap((agentId) => [moved, renamed].map((customerId) => ({ organizationId: ORG, customerId, agentId, effectiveFrom: since }))),
        }))
        await endVisits(asker)
        await endVisits(colleague)
        // An organization with the field product, as the one whose managers are told.
        modulesBefore = (await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { modules: true } }))).modules
        await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { modules: { mtm: true, "route-field": true } } }))
        // The tests above already sent a score of requests in this hour.
        const { resetRateLimit } = await import("@/lib/rate-limit")
        resetRateLimit(`mtm-customer-location-request:${ORG}:${asker}`)
        resetRateLimit(`mtm-customer-location-request:${ORG}:${colleague}`)
      }, 60_000)

      it("takes a proposal from anywhere, with the new address — and asks a phone from the spot where it is", async () => {
        // From the spot without the phone's fix is no «Клиент здесь».
        const blind = await ask(asker, moved, { idempotencyKey: "on-site-no-fix-01", proposed: NEW_DOOR, address: "Nizami küç. 41" })
        expect(blind).toMatchObject({ status: 400, body: { code: "MTM_LOCATION_REQUEST_INVALID" } })

        // From home, eight kilometres away: no fix at all.
        const taken = await ask(asker, moved, { idempotencyKey: "advance-moved-01", origin: "REMOTE", proposed: NEW_DOOR, address: "  Nizami  küç. 41 ", comment: "Переехали" })
        expect(taken.status, JSON.stringify(taken.body).slice(0, 300)).toBe(201)
        advanceId = taken.body.data.request.id
        expect(taken.body.data.request).toMatchObject({ origin: "REMOTE", confirmedAt: null, proposedAddress: "Nizami küç. 41", movedMeters: 2_000, mine: true })
        const [row] = await rows({ id: advanceId })
        expect(row).toMatchObject({
          origin: "REMOTE", status: "SUBMITTED",
          previousLatitude: 40.6, proposedLatitude: at(NEW_DOOR).latitude,
          agentLatitude: null, agentLongitude: null, agentAccuracyMeters: null, agentFixAt: null, agentToProposedMeters: null,
          previousAddress: "Füzuli küç. 12", proposedAddress: "Nizami küç. 41", comment: "Переехали",
          confirmedAt: null,
        })
        // Nothing about the customer changed.
        expect(await placeOf(moved)).toEqual({ ...OLD_PIN, address: "Füzuli küç. 12" })
        // The manager is told it was proposed in advance, and what the address becomes.
        const told = await bypass(() => prisma.notification.findFirstOrThrow({ where: { organizationId: ORG, entityType: "mtm_location_request", entityId: advanceId, userId: "loc-director-az" } }))
        expect(told.message).toContain("əvvəlcədən, yerində olmadan")
        expect(told.message).toContain("Yeni ünvan: «Nizami küç. 41».")
        // …and it reaches his screen as a push, not only the bell (owner, 2026-11-04:
        // «проверь, чтоб пуш-уведомление приходило менеджеру»).
        const { sendPushToUser } = await import("@/lib/push-send")
        await vi.waitFor(() => expect(vi.mocked(sendPushToUser)).toHaveBeenCalledWith(
          ORG, "loc-director-az", expect.objectContaining({ title: "Müştəri ünvanı: agent qərar gözləyir", body: told.message }),
        ))
        expect(vi.mocked(sendPushToUser)).toHaveBeenCalledWith(ORG, "loc-director-ru", expect.objectContaining({ body: told.message }))
        // The same sending again is the same request; the key with another address is not.
        expect(await ask(asker, moved, { idempotencyKey: "advance-moved-01", origin: "REMOTE", proposed: NEW_DOOR, address: "Nizami küç. 41", comment: "Переехали" }))
          .toMatchObject({ status: 200, body: { idempotent: true, data: { request: { id: advanceId } } } })
        expect(await ask(asker, moved, { idempotencyKey: "advance-moved-01", origin: "REMOTE", proposed: NEW_DOOR, address: "Nizami küç. 43" }))
          .toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_IDEMPOTENCY_MISMATCH" } })
      })

      // Production, 2026-11-04: one of the two who decide had no browser
      // subscription, only the field app on three phones. The phone push goes
      // to the same people, on their MTM manager cards.
      it("rings on the phone of every manager with a card — never the agent's — and names no customer", async () => {
        const { locationRequestReviewers } = await import("@/lib/mtm/customer-location-request-notify")
        const { pushLocationRequestToReviewers } = await import("@/lib/mtm/customer-location-request-push")
        const notify = vi.fn(async () => ({ sent: 1, failed: 0, retired: 0 }))
        const reviewers = await bypass(() => locationRequestReviewers({ organizationId: ORG, requestedByAgentId: asker }))
        const pushed = await bypass(() => pushLocationRequestToReviewers(
          { organizationId: ORG, requestId: advanceId, requestedByAgentId: asker, agentName: "Nigar at the Door", reviewers, event: "submitted" },
          { notify: notify as never, configured: true },
        ))
        const card = await bypass(() => prisma.mtmAgent.findFirstOrThrow({ where: { organizationId: ORG, userId: "loc-field-admin" }, select: { id: true } }))
        // Of everyone told, only the field administrator holds a manager card.
        expect(pushed).toEqual({ cards: 1 })
        expect(notify).toHaveBeenCalledTimes(1)
        expect(notify).toHaveBeenCalledWith(expect.objectContaining({
          organizationId: ORG,
          agentIds: [card.id],
          title: "Customer address: an agent is waiting for a decision",
          body: "Nigar at the Door proposes a customer's new place. Decide in the CRM, «Routes → Approvals».",
          channelId: "team-messages",
          data: { channel: "team-messages", kind: "customer_location_request", requestId: advanceId },
        }))
        const { title, body, data } = (notify.mock.calls as unknown as Array<[{ title: string; body: string; data: unknown }]>)[0][0]
        expect(JSON.stringify({ title, body, data })).not.toContain("Aptek Köçən")
        // Push switched off on the server: nothing is read, nobody rung.
        expect(await pushLocationRequestToReviewers(
          { organizationId: ORG, requestId: advanceId, requestedByAgentId: asker, agentName: "x", reviewers, event: "confirmed" },
          { notify: notify as never, configured: false },
        )).toEqual({ cards: 0 })
        expect(notify).toHaveBeenCalledTimes(1)
      })

      it("is no place a visit counts from until the agent has stood at it", async () => {
        const refused = await checkIn(asker, moved, NEW_DOOR)
        expect(refused.status).toBeGreaterThanOrEqual(400)
        expect(refused.body).toMatchObject({ code: "MTM_VISIT_OUT_OF_ZONE" })
        expect(await bypass(() => prisma.mtmVisit.count({ where: { organizationId: ORG, customerId: moved } }))).toBe(0)
      })

      it("is held by the database too: «from the spot» never without a fix, a confirmation only of an advance request", async () => {
        await expect(bypass(() => prisma.$executeRawUnsafe(
          `INSERT INTO "${TABLE}" ("id", "organizationId", "customerId", "requestedByAgentId", "idempotencyKey", "proposedLatitude", "proposedLongitude", "updatedAt")
           VALUES ('raw-on-site-blind', '${ORG}', '${renamed}', '${asker}', 'raw-on-site-blind', 40.71, 49.5, now())`,
        ))).rejects.toThrow(/mtm_customer_location_requests_on_site_fix_check/)
        await expect(bypass(() => prisma.$executeRawUnsafe(
          `UPDATE "${TABLE}" SET "confirmedAt" = now(), "confirmLatitude" = 40.4, "confirmLongitude" = 49.85, "confirmAccuracyMeters" = 5, "confirmToProposedMeters" = 0
           WHERE "organizationId" = '${ORG}' AND "origin" = 'ON_SITE'`,
        ))).rejects.toThrow(/mtm_customer_location_requests_confirm_check/)
      })

      it("is confirmed only by the agent who proposed it, standing at it", async () => {
        // At the old pharmacy, two kilometres off.
        const notHere = await confirmAt(asker, moved, fixAt(OLD_PIN))
        expect(notHere).toMatchObject({ status: 422, body: { code: "MTM_LOCATION_REQUEST_CONFIRM_TOO_FAR", details: { distanceMeters: 2_000, maxDistanceMeters: 150 } } })
        expect(await confirmAt(asker, moved, fixAt(NEW_DOOR, { isMock: true }))).toMatchObject({ status: 422, body: { code: "MTM_LOCATION_REQUEST_MOCK_LOCATION" } })
        expect(await confirmAt(colleague, moved, fixAt(NEW_DOOR))).toMatchObject({ status: 404, body: { code: "MTM_LOCATION_REQUEST_NOTHING_TO_CONFIRM" } })
        expect((await rows({ id: advanceId }))[0].confirmedAt).toBeNull()

        const door = { latitude: north(NEW_DOOR.latitude, 25), longitude: 49.6 }
        const confirmed = await confirmAt(asker, moved, fixAt(door))
        expect(confirmed.status, JSON.stringify(confirmed.body).slice(0, 300)).toBe(200)
        expect(confirmed.body.data.request).toMatchObject({ id: advanceId, origin: "REMOTE", confirmedAt: expect.any(String) })
        const [row] = await rows({ id: advanceId })
        expect(row).toMatchObject({ status: "SUBMITTED", confirmLatitude: at(door).latitude, confirmAccuracyMeters: 9, confirmToProposedMeters: 25 })
        // The manager is told at once — the bell and a push; no second letter.
        const { sendPushToUser } = await import("@/lib/push-send")
        const { sendEmail } = await import("@/lib/email")
        const lettersBefore = vi.mocked(sendEmail).mock.calls.length
        await vi.waitFor(() => expect(vi.mocked(sendPushToUser)).toHaveBeenCalledWith(
          ORG, "loc-director-az", expect.objectContaining({ title: "Müştəri ünvanı: agent yerində təsdiqlədi" }),
        ))
        const confirmedNotice = await bypass(() => prisma.notification.findMany({
          where: { organizationId: ORG, entityType: "mtm_location_request", entityId: advanceId, title: { in: ["Müştəri ünvanı: agent yerində təsdiqlədi", "Customer address: the agent confirmed it on the spot"] } },
          orderBy: { userId: "asc" },
        }))
        // Each in his own language, as the request itself.
        expect(confirmedNotice.map((row) => [row.userId, row.title])).toEqual([
          ["loc-director-az", "Müştəri ünvanı: agent yerində təsdiqlədi"],
          ["loc-director-ru", "Müştəri ünvanı: agent yerində təsdiqlədi"],
          ["loc-field-admin", "Customer address: the agent confirmed it on the spot"],
        ])
        expect(confirmedNotice[0].message).toBe("Nigar at the Door «Aptek Köçən» müştərisinin əvvəlcədən təklif etdiyi yeni yerini yerində təsdiqlədi. Yeni ünvan: «Nizami küç. 41». Yeni yeri qəbul edin və ya olduğu kimi saxlayın.")
        expect(await confirmAt(asker, moved, fixAt(door))).toMatchObject({ status: 200, body: { idempotent: true } })
        // A second tap tells nobody again.
        // Three about the request, three about its confirmation.
        expect(await bypass(() => prisma.notification.count({ where: { organizationId: ORG, entityType: "mtm_location_request", entityId: advanceId } }))).toBe(6)
        expect(vi.mocked(sendEmail).mock.calls.length).toBe(lettersBefore)
        // The card the agent reads, and the manager's queue.
        expect((await cardOf(asker, moved)).locationRequest).toMatchObject({ id: advanceId, origin: "REMOTE", confirmedAt: expect.any(String), proposedAddress: "Nizami küç. 41" })
        const waiting = (await waitingList()).find((request) => request.id === advanceId)
        expect(waiting).toMatchObject({
          origin: "REMOTE", agentFix: null,
          confirmation: { accuracyMeters: 9, distanceMeters: 25 },
          previousAddress: "Füzuli küç. 12", proposedAddress: "Nizami küç. 41",
          pinMovedSince: false,
        })
      })

      it("once confirmed, lets the visit count from the proposed place", async () => {
        const made = await checkIn(asker, moved, NEW_DOOR)
        expect(made.status, JSON.stringify(made.body).slice(0, 300)).toBe(201)
        const visit = await bypass(() => prisma.mtmVisit.findFirstOrThrow({ where: { organizationId: ORG, customerId: moved }, select: { locationRequestId: true, checkInCustomerLat: true } }))
        expect(visit).toEqual({ locationRequestId: advanceId, checkInCustomerLat: 40.6 })
        await endVisits(asker)
      })

      it("on «принять» moves the pin and rewrites the address, with a receipt from the confirmation", async () => {
        const accepted = await decide(advanceId, { decision: "APPROVED" })
        expect(accepted.status, JSON.stringify(accepted.body).slice(0, 300)).toBe(200)
        expect(await placeOf(moved)).toEqual({ ...at(NEW_DOOR), address: "Nizami küç. 41" })
        const receipts = await bypass(() => prisma.mtmCustomerCoordinateVerification.findMany({ where: { organizationId: ORG, customerId: moved } }))
        expect(receipts).toHaveLength(1)
        expect(receipts[0]).toMatchObject({ status: "VERIFIED", accuracyMeters: 9, sourceReference: `customer-location-request:${advanceId}` })
        const told = await bypass(() => prisma.mtmRouteNotificationOutbox.findFirstOrThrow({ where: { organizationId: ORG, dedupeKey: { startsWith: `customer-location-request:${advanceId}:` } } }))
        expect(told.body).toBe("Aptek Köçən: the pin now stands where you reported. The address now reads «Nizami küç. 41».")
        const journal = await bypass(() => prisma.mtmAuditLog.findFirstOrThrow({ where: { organizationId: ORG, action: "CUSTOMER_LOCATION_DECISION", entityId: advanceId } }))
        expect(journal.oldData).toMatchObject({ address: "Füzuli küç. 12" })
        expect(journal.newData).toMatchObject({ origin: "REMOTE", confirmedOnSite: true, address: "Nizami küç. 41" })
        // The visit made from there is now one made at the customer.
        expect(await bypass(() => prisma.mtmVisit.findFirstOrThrow({ where: { organizationId: ORG, customerId: moved }, select: { checkInCustomerLat: true } })))
          .toEqual({ checkInCustomerLat: at(NEW_DOOR).latitude })
      })

      it("is replaced by the agent's own next one while unconfirmed — never a request made at the place", async () => {
        const first = await ask(asker, renamed, { idempotencyKey: "advance-replace-1", origin: "REMOTE", proposed: { latitude: north(40.7, 500), longitude: 49.5 } })
        expect(first.status, JSON.stringify(first.body).slice(0, 300)).toBe(201)
        // A colleague is told one waits — his own does not push it out.
        expect(await ask(colleague, renamed, { idempotencyKey: "advance-colleague", origin: "REMOTE", proposed: { latitude: north(40.7, 900), longitude: 49.5 } }))
          .toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_PENDING" } })
        // The agent corrects his proposal: the address only, the pin stays.
        const second = await ask(asker, renamed, { idempotencyKey: "advance-replace-2", origin: "REMOTE", proposed: { latitude: north(40.7, 6), longitude: 49.5 }, address: "Səməd Vurğun küç. 5" })
        expect(second.status, JSON.stringify(second.body).slice(0, 300)).toBe(201)
        const [replaced, current] = await rows({ customerId: renamed })
        expect(replaced).toMatchObject({ id: first.body.data.request.id, status: "CANCELLED" })
        expect(current).toMatchObject({ id: second.body.data.request.id, status: "SUBMITTED", proposedLatitude: 40.7, movedMeters: 0, proposedAddress: "Səməd Vurğun küç. 5" })
        const told = await bypass(() => prisma.notification.findFirstOrThrow({ where: { organizationId: ORG, entityId: current.id, userId: "loc-director-ru" } }))
        // Organization language is Azerbaijani (see above): the address-only text.
        expect(told.message).toContain("ünvanını düzəltməyi təklif edir: «Səməd Vurğun küç. 5»")

        // Somebody rewrites the address meanwhile: accepting would be refused.
        await bypass(() => prisma.mtmCustomer.update({ where: { id: renamed }, data: { address: "Səməd Vurğun küç. 3A" } }))
        expect((await waitingList()).find((request) => request.id === current.id)).toMatchObject({ pinMovedSince: true })
        expect(await decide(current.id, { decision: "APPROVED" })).toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_CUSTOMER_MOVED" } })
        await bypass(() => prisma.mtmCustomer.update({ where: { id: renamed }, data: { address: "Səməd Vurğun küç. 3" } }))

        // Accepted on the agent's word: the address changes, the pin stays, and nobody verified a place.
        expect((await decide(current.id, { decision: "APPROVED" })).status).toBe(200)
        expect(await placeOf(renamed)).toEqual({ latitude: 40.7, longitude: 49.5, address: "Səməd Vurğun küç. 5" })
        expect(await bypass(() => prisma.mtmCustomerCoordinateVerification.count({ where: { organizationId: ORG, customerId: renamed } }))).toBe(0)
        const answer = await bypass(() => prisma.mtmRouteNotificationOutbox.findFirstOrThrow({ where: { organizationId: ORG, dedupeKey: { startsWith: `customer-location-request:${current.id}:` } } }))
        expect(answer.body).toBe("Aptek Ünvan: the address now reads «Səməd Vurğun küç. 5».")
      })

      it("is not a way to push out a request made at the place: the agent's own from the spot stays", async () => {
        const onSite = await ask(asker, renamed, { idempotencyKey: "on-site-stays-01", proposed: { latitude: north(40.7, 400), longitude: 49.5 }, agent: fixAt({ latitude: north(40.7, 400), longitude: 49.5 }) })
        expect(onSite.status, JSON.stringify(onSite.body).slice(0, 300)).toBe(201)
        expect(await ask(asker, renamed, { idempotencyKey: "advance-over-site", origin: "REMOTE", proposed: { latitude: north(40.7, 900), longitude: 49.5 } }))
          .toMatchObject({ status: 409, body: { code: "MTM_LOCATION_REQUEST_PENDING" } })
        expect((await rows({ id: onSite.body.data.request.id }))[0].status).toBe("SUBMITTED")
        // Nothing to confirm about a request from the spot.
        expect(await confirmAt(asker, renamed, fixAt({ latitude: north(40.7, 400), longitude: 49.5 }))).toMatchObject({ status: 404 })
        expect((await takeBack(asker, renamed)).status).toBe(200)
      })
    })
  })

  // Owner, 2026-10-16: on the agent's card, specialty → city → district, then the
  // doctors — since 2026-10-20 one row each, with his class and his institution.
  // Asked of the real handler: which doctors it reads (active, with a current
  // workplace), their class as stored, and which are already the agent's.
  describe("choosing an agent's doctors on his card", () => {
    const picker = async (query: string) => {
      const { GET } = await import("@/app/api/v1/mtm/contacts/agent-picker/route")
      const response = await GET(new NextRequest(`http://localhost:3000/api/v1/mtm/contacts/agent-picker?${query}`))
      return { status: response.status, body: await response.json() }
    }
    let agent = ""
    beforeAll(async () => {
      await bypass(async () => {
        agent = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictional Picker Agent", role: "AGENT" }, select: { id: true } })).id
        const clinic = await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Fictional Picker Clinic", city: "Bakı", district: "Nəsimi", address: "Fictional küç. 1" }, select: { id: true } })
        const suburb = await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Fictional Picker Suburb", locality: "Xırdalan" }, select: { id: true } })
        const make = async (firstName: string, specialtyName: string, customerId: string | null, status: "ACTIVE" | "INACTIVE" = "ACTIVE", ended = false, category?: "VIP") => {
          const contact = await prisma.mtmContact.create({
            data: { organizationId: ORG, firstName, lastName: "Pickerova", displayName: `Pickerova ${firstName}`, type: "DOCTOR", specialtyName, status, ...(category ? { category } : {}) },
            select: { id: true },
          })
          if (customerId) await prisma.mtmContactWorkplace.create({ data: { organizationId: ORG, contactId: contact.id, customerId, isPrimary: true, ...(ended ? { endedOn: new Date("2026-01-01T00:00:00.000Z") } : {}) } })
          return contact.id
        }
        const ayan = await make("Ayan", "Pickerologist", clinic.id)
        await make("Bahar", "Pickerologist", clinic.id, "ACTIVE", false, "VIP")
        await make("Cəmilə", "Pickerologist", suburb.id)
        await make("Dünya", "Pickerologist", clinic.id, "INACTIVE")
        await make("Elmira", "Pickerologist", clinic.id, "ACTIVE", true)
        await make("Fidan", "Otherologist", clinic.id)
        await prisma.mtmContactAgentAssignment.create({ data: { organizationId: ORG, contactId: ayan, agentId: agent, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") } })
      })
    })

    it("offers the cities of the chosen specialty, then their districts, and lists each active doctor with his class and institution", async () => {
      const bySpecialty = await picker(`agentId=${agent}&specialty=Pickerologist`)
      expect(bySpecialty.status, JSON.stringify(bySpecialty.body).slice(0, 300)).toBe(200)
      // Dünya is inactive. Elmira left her workplace: she is a doctor without one.
      expect(bySpecialty.body.data.cities).toEqual(expect.arrayContaining([
        { value: "bakı", label: "Bakı", count: 2 },
        { value: "xırdalan", label: "Xırdalan", count: 1 },
        { value: "__none__", label: null, count: 1 },
      ]))
      const baku = await picker(`agentId=${agent}&specialty=pickerologist&city=Bakı`)
      expect(baku.body.data.districts).toEqual([{ value: "nəsimi", label: "Nəsimi", count: 2 }])
      const contacts = baku.body.data.contacts as Array<{ name: string; category: string; assignedHere: boolean; place: { institution: { name: string } | null; address: string | null; district: string | null } }>
      // Ayan was never graded: the column's own default, B.
      expect(contacts.map(contact => [contact.name, contact.category, contact.place.institution?.name, contact.place.district, contact.place.address, contact.assignedHere])).toEqual([
        ["Pickerova Ayan", "B", "Fictional Picker Clinic", "Nəsimi", "Fictional küç. 1", true],
        ["Pickerova Bahar", "VIP", "Fictional Picker Clinic", "Nəsimi", "Fictional küç. 1", false],
      ])
      expect(baku.body.data.institutions).toBe(1)
      expect(baku.body.data.assignedHere).toBe(1)
    })

    // Owner, 2026-10-21: «я не заметил категории клиентов… нужно добавить в
    // фильтр». The class step reads the company's own classes and the class as
    // stored, and narrows the list by it.
    it("offers every class the company grades with, «0» included, and narrows the doctors by the class chosen", async () => {
      await bypass(() => prisma.mtmSetting.create({ data: { organizationId: ORG, key: "contactClasses", value: ["A", "B", "C", "VIP"] } }))
      try {
        const all = await picker(`agentId=${agent}&specialty=Pickerologist&city=Bakı`)
        expect(all.status, JSON.stringify(all.body).slice(0, 300)).toBe(200)
        expect(all.body.data.classes).toEqual([
          { value: "A", label: "A", count: 0 },
          { value: "B", label: "B", count: 1 },
          { value: "C", label: "C", count: 0 },
          { value: "VIP", label: "VIP", count: 1 },
        ])
        const vip = await picker(`agentId=${agent}&specialty=Pickerologist&city=Bakı&class=VIP`)
        expect((vip.body.data.contacts as Array<{ name: string }>).map(contact => contact.name)).toEqual(["Pickerova Bahar"])
        expect(vip.body.data.matching).toBe(1)
        expect(vip.body.data.assignedHere).toBe(0)
      } finally {
        await bypass(() => prisma.mtmSetting.deleteMany({ where: { organizationId: ORG, key: "contactClasses" } }))
      }
    })

    it("refuses an agent of another company", async () => {
      expect((await picker("agentId=not-an-agent-here&specialty=Pickerologist")).status).toBe(403)
    })
  })

  // Owner, 2026-10-16, once a tick could be taken off on an agent's card: «в
  // приложении будут видны те клиенты, которые будут оставлены?» — and, told
  // that a doctor at an institution on the agent's route stayed in the app up
  // to thirty days through it: «да, нужно, чтоб пропадал сразу».
  describe("a doctor taken off an agent, in the agent's app", () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const today = new Date().toISOString().slice(0, 10)
    const ids = {} as Record<"agent" | "clinic" | "taken" | "never" | "kept", string>
    const ours = (names: string[]) => names.filter((name) => name.startsWith("Routeova ")).sort()
    const asAgent = async () => {
      const { resolveMobileAuth } = await import("@/lib/mobile-auth")
      vi.mocked(resolveMobileAuth).mockResolvedValue({ agentId: ids.agent, userId: `user-of-${ids.agent}`, orgId: ORG, email: "route-agent@example.com", name: "Agent", role: "AGENT" } as never)
    }
    /** What the phone's offline sync hands over: the doctors, and the ones to drop. */
    const pull = async (since?: string) => {
      await asAgent()
      const { GET } = await import("@/app/api/v1/mtm/mobile/sync/pull/route")
      const response = await GET(new NextRequest(`http://localhost:3000/api/v1/mtm/mobile/sync/pull?entities=contacts${since ? `&since=${encodeURIComponent(since)}` : ""}`))
      const body = await response.json()
      if (response.status !== 200) throw new Error(`pull ${response.status}: ${JSON.stringify(body).slice(0, 300)}`)
      return {
        timestamp: body.timestamp as string,
        names: ours((body.changes.contacts.updated as Array<{ displayName: string }>).map((contact) => contact.displayName)),
        dropped: body.changes.contacts.deleted as string[],
      }
    }
    /** The doctors the app's card of the institution lists. */
    const card = async () => {
      await asAgent()
      const { GET } = await import("@/app/api/v2/mtm/mobile/route-field/organizations/[id]/route")
      const response = await GET(new NextRequest(`http://localhost:3000/api/v2/mtm/mobile/route-field/organizations/${ids.clinic}`), params(ids.clinic))
      const body = await response.json()
      if (response.status !== 200) throw new Error(`card ${response.status}: ${JSON.stringify(body).slice(0, 300)}`)
      return ours((body.data.organization.contacts as Array<{ name: string }>).map((contact) => contact.name))
    }
    /** The manager's tick on the agent's card: the same preview → apply. */
    const tick = async (mode: "ASSIGN" | "UNASSIGN", contactId: string, key: string) => {
      const { POST: preview } = await import("@/app/api/v1/mtm/contact-assignments/preview/route")
      const { POST: execute } = await import("@/app/api/v1/mtm/contact-assignments/route")
      const request = {
        contactIds: [contactId],
        mode,
        targetAgentId: mode === "ASSIGN" ? ids.agent : null,
        ...(mode === "UNASSIGN" ? { sourceAgentId: ids.agent } : {}),
        effectiveFrom: today,
        reason: "Chosen on the agent's card",
      }
      const previewed = await (await preview(send("POST", "/api/v1/mtm/contact-assignments/preview", request))).json()
      if (!previewed.data?.previewToken) throw new Error(`preview refused: ${JSON.stringify(previewed).slice(0, 300)}`)
      const executed = await execute(send("POST", "/api/v1/mtm/contact-assignments", { ...request, previewToken: previewed.data.previewToken, idempotencyKey: `taken-off-${key}` }))
      expect(executed.status, JSON.stringify(await executed.clone().json()).slice(0, 300)).toBe(200)
    }

    beforeAll(async () => {
      await bypass(async () => {
        ids.agent = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictional Route Agent", role: "AGENT" }, select: { id: true } })).id
        ids.clinic = (await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Fictional Route Clinic" }, select: { id: true } })).id
        // The clinic is on the agent's route today: through it, every doctor
        // working there is in his app — those who were never his as well.
        const route = await prisma.mtmRoute.create({ data: { organizationId: ORG, agentId: ids.agent, date: new Date(`${today}T00:00:00.000Z`), status: "PLANNED" }, select: { id: true } })
        await prisma.mtmRoutePoint.create({ data: { organizationId: ORG, routeId: route.id, customerId: ids.clinic } })
        for (const [key, firstName] of [["taken", "Taken"], ["never", "Never"], ["kept", "Kept"]] as const) {
          ids[key] = (await prisma.mtmContact.create({ data: { organizationId: ORG, firstName, lastName: "Routeova", displayName: `Routeova ${firstName}`, type: "DOCTOR" }, select: { id: true } })).id
          await prisma.mtmContactWorkplace.create({ data: { organizationId: ORG, contactId: ids[key], customerId: ids.clinic, isPrimary: true } })
        }
        for (const contactId of [ids.taken, ids.kept]) {
          await prisma.mtmContactAgentAssignment.create({ data: { organizationId: ORG, contactId, agentId: ids.agent, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") } })
        }
      })
    })

    it("is dropped by the phone at the next sync and leaves the clinic's card, while the others stay", async () => {
      const before = await pull()
      expect(before.names).toEqual(["Routeova Kept", "Routeova Never", "Routeova Taken"])
      expect(await card()).toEqual(["Routeova Kept", "Routeova Never", "Routeova Taken"])

      await tick("UNASSIGN", ids.taken, "off")

      // The phone that synced before is told to drop him, and only him…
      const delta = await pull(before.timestamp)
      expect(delta.dropped).toContain(ids.taken)
      expect(delta.dropped).not.toContain(ids.kept)
      expect(delta.dropped).not.toContain(ids.never)
      // …a phone syncing from scratch never gets him, and the card of his
      // clinic — on the agent's route today — no longer lists him.
      expect((await pull()).names).toEqual(["Routeova Kept", "Routeova Never"])
      expect(await card()).toEqual(["Routeova Kept", "Routeova Never"])
    })

    it("is back in the app once ticked again", async () => {
      await tick("ASSIGN", ids.taken, "back")
      expect((await pull()).names).toEqual(["Routeova Kept", "Routeova Never", "Routeova Taken"])
      expect(await card()).toEqual(["Routeova Kept", "Routeova Never", "Routeova Taken"])
    })

    // The sync asks once which institutions the agent sees, and then only for their doctors.
    it("follows the route: a clinic taken off it takes its doctors along, a clinic put on it brings them", async () => {
      const other = await bypass(async () => {
        const clinic = await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Fictional Later Clinic" }, select: { id: true } })
        const doctor = await prisma.mtmContact.create({ data: { organizationId: ORG, firstName: "Later", lastName: "Routeova", displayName: "Routeova Later", type: "DOCTOR" }, select: { id: true } })
        await prisma.mtmContactWorkplace.create({ data: { organizationId: ORG, contactId: doctor.id, customerId: clinic.id, isPrimary: true } })
        return { clinic: clinic.id, doctor: doctor.id }
      })
      const before = await pull()
      expect(before.names).not.toContain("Routeova Later")

      await bypass(async () => {
        const stop = await prisma.mtmRoutePoint.findFirstOrThrow({ where: { organizationId: ORG, customerId: ids.clinic, route: { agentId: ids.agent } }, select: { id: true, routeId: true } })
        await prisma.mtmRoutePoint.update({ where: { id: stop.id }, data: { deletedAt: new Date() } })
        await prisma.mtmRoutePoint.create({ data: { organizationId: ORG, routeId: stop.routeId, customerId: other.clinic } })
        await prisma.mtmRoute.update({ where: { id: stop.routeId }, data: { name: "Changed" } })
      })
      // No doctor changed: the later clinic's doctor is sent because the route did.
      expect((await pull(before.timestamp)).names).toContain("Routeova Later")
      // His own doctors stay without the clinic; the one seen only through it is gone.
      expect((await pull()).names).toEqual(["Routeova Kept", "Routeova Later", "Routeova Taken"])

      const second = await pull()
      await bypass(() => prisma.mtmRoute.updateMany({ where: { organizationId: ORG, agentId: ids.agent }, data: { status: "CANCELLED" } }))
      const delta = await pull(second.timestamp)
      expect(delta.dropped).toContain(other.doctor)
      expect(delta.dropped).not.toContain(ids.kept)

      await bypass(() => prisma.mtmContact.update({ where: { id: ids.kept }, data: { deletedAt: new Date() } }))
      expect((await pull(delta.timestamp)).dropped).toContain(ids.kept)
    })
  })

  // Owner, 2026-10-20: «запросы на нового врача от агента не могу найти, куда
  // пришло» — the first one had waited twelve days, saved and listed, but nobody
  // was told it had come.
  describe("a new-doctor request from the phone", () => {
    const ids = {} as Record<"agent" | "lead" | "otherLead", string>
    const submit = async (key: string) => {
      const { resolveMobileAuth } = await import("@/lib/mobile-auth")
      vi.mocked(resolveMobileAuth).mockResolvedValue({ agentId: ids.agent, userId: `user-of-${ids.agent}`, orgId: ORG, email: "doctor-agent@example.com", name: "Agent", role: "AGENT" } as never)
      const { POST } = await import("@/app/api/v2/mtm/mobile/route-field/contact-create-requests/route")
      const response = await POST(send("POST", "/api/v2/mtm/mobile/route-field/contact-create-requests", {
        idempotencyKey: key,
        displayName: "Fictional Newdoctor",
        specialtyName: "Terapevt",
        clinicName: "Fictional Request Clinic",
      }))
      return { status: response.status, body: await response.json() }
    }
    const toldAbout = (requestId: string) => bypass(() => prisma.notification.findMany({
      where: { organizationId: ORG, entityType: "mtm_contact_create_request", entityId: requestId },
      orderBy: { userId: "asc" },
    }))
    // Fire-and-forget: the answer goes out before the bell rows are written —
    // wait for every sending the route started (see doctorRequestTold above).
    const settle = async () => {
      while (doctorRequestTold.pending.length > 0) {
        await Promise.all(doctorRequestTold.pending.splice(0))
      }
    }

    beforeAll(async () => {
      await bypass(async () => {
        await prisma.user.createMany({
          data: [
            { id: "doctor-lead", organizationId: ORG, email: "doctor-lead@example.com", name: "Lead of the agent", passwordHash: "-", role: "member", preferredLanguage: "az" },
            { id: "doctor-other-lead", organizationId: ORG, email: "doctor-other-lead@example.com", name: "Lead of nobody here", passwordHash: "-", role: "member", preferredLanguage: "ru" },
            // The company's web administrator, with no MTM card at all.
            { id: "doctor-web-admin", organizationId: ORG, email: "doctor-web-admin@example.com", name: "Web administrator", passwordHash: "-", role: "admin", preferredLanguage: "en" },
          ],
        })
        ids.lead = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictional Lead", role: "MANAGER", userId: "doctor-lead" }, select: { id: true } })).id
        ids.otherLead = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictional Other Lead", role: "MANAGER", userId: "doctor-other-lead" }, select: { id: true } })).id
        ids.agent = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictional Doctor Agent", role: "AGENT", managerId: ids.lead }, select: { id: true } })).id
      })
    })

    it("tells his manager and the company's administrators, in their language — not a manager of other people — and only once", async () => {
      const first = await submit("doctor-request-0001")
      expect(first.status, JSON.stringify(first.body).slice(0, 300)).toBe(201)
      const requestId = first.body.data.id as string
      await settle()
      const told = await toldAbout(requestId)
      const users = told.map((row) => row.userId)
      expect(users).toContain("doctor-lead")
      expect(users).not.toContain("doctor-other-lead")
      // The company's web administrator may decide any request; told in his language.
      expect(users).toContain("doctor-web-admin")
      expect(told.find((row) => row.userId === "doctor-web-admin")?.title).toBe("A new doctor from an agent — check him")
      expect(told.find((row) => row.userId === "doctor-lead")).toMatchObject({
        type: "info",
        isRead: false,
        title: "Agentdən yeni həkim — yoxlayın",
        message: "Fictional Doctor Agent «Fictional Newdoctor» həkimini (Fictional Request Clinic) əlavə etdi. Agent ona artıq vizit edə bilir; yoxlayın və təsdiq edin və ya rədd edin.",
      })

      // The phone repeats the sending: the same request, nobody told twice.
      const again = await submit("doctor-request-0001")
      expect(again.body.idempotent).toBe(true)
      // A repeat that told anybody again would have started a sending: await it too.
      await settle()
      expect((await toldAbout(requestId)).length).toBe(told.length)
    })

    it("counts his manager among the cards whose phone is told — the one without a CRM login too", async () => {
      const { contactCreateRequestReviewerCards } = await import("@/lib/mtm/contact-create-request-notify")
      await bypass(() => prisma.mtmAgent.update({ where: { id: ids.lead }, data: { userId: null } }))
      const cards = await bypass(() => contactCreateRequestReviewerCards({ organizationId: ORG, requestedByAgentId: ids.agent }))
      const cardIds = cards.map((card) => card.id)
      expect(cardIds).toContain(ids.lead)
      expect(cardIds).not.toContain(ids.otherLead)
      expect(cardIds).not.toContain(ids.agent)
      await bypass(() => prisma.mtmAgent.update({ where: { id: ids.lead }, data: { userId: "doctor-lead" } }))
    })

    // Owner 2026-12-09: the clinic list on the phone is every clinic of the
    // company now; the new-doctor request must take what the list offers, not
    // only the clinics assigned to the agent himself.
    it("takes any clinic of the company the agent picked — not a doctor's card, not a closed one", async () => {
      const { resolveMobileAuth } = await import("@/lib/mobile-auth")
      vi.mocked(resolveMobileAuth).mockResolvedValue({ agentId: ids.agent, userId: `user-of-${ids.agent}`, orgId: ORG, email: "doctor-agent@example.com", name: "Agent", role: "AGENT" } as never)
      const { POST } = await import("@/app/api/v2/mtm/mobile/route-field/contact-create-requests/route")
      await bypass(() => prisma.mtmCustomer.createMany({
        data: [
          { id: "clinic-nobodys", organizationId: ORG, name: "1 saylı Poliklinika", objectType: "CLINIC", address: "Babək pr. 10" },
          { id: "clinic-closed", organizationId: ORG, name: "Köhnə Poliklinika", objectType: "CLINIC", status: "INACTIVE" },
          { id: "clinic-is-doctor", organizationId: ORG, name: "Həkim kartı", objectType: "DOCTOR" },
        ],
      }))
      const send1 = (key: string, customerId: string) => POST(send("POST", "/api/v2/mtm/mobile/route-field/contact-create-requests", {
        idempotencyKey: key,
        displayName: "Fictional Movedoctor",
        specialtyName: "Terapevt",
        clinicName: "typed by the phone",
        customerId,
      }))
      const taken = await send1("doctor-request-clinic-1", "clinic-nobodys")
      const body = await taken.json()
      expect(taken.status, JSON.stringify(body).slice(0, 300)).toBe(201)
      const row = await bypass(() => prisma.mtmContactCreateRequest.findUniqueOrThrow({ where: { id: body.data.id as string } }))
      expect(row).toMatchObject({ requestedCustomerId: "clinic-nobodys", clinicName: "1 saylı Poliklinika" })
      for (const customerId of ["clinic-closed", "clinic-is-doctor"]) {
        const refused = await send1(`doctor-request-clinic-${customerId}`, customerId)
        expect(refused.status, customerId).toBe(400)
        expect((await refused.json()).code, customerId).toBe("MTM_WORKPLACE_REFERENCE_INVALID")
      }
    })
  })

  // Zeytun via the owner, 2026-12-29: «чтоб и работа не останавливалась и
  // запросы чтоб были под контролем». The doctor works from the moment the
  // agent asks for him; the manager's decision settles him (doctor-pending.ts).
  describe("a new doctor works before a manager decides", () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const ids = {} as Record<"agent" | "other" | "baseClinic" | "base", string>
    const asAgent = async () => {
      const { resolveMobileAuth } = await import("@/lib/mobile-auth")
      vi.mocked(resolveMobileAuth).mockResolvedValue({ agentId: ids.agent, userId: `user-of-${ids.agent}`, orgId: ORG, email: "pending-agent@example.com", name: "Agent", role: "AGENT" } as never)
    }
    const submit = async (key: string, body: Record<string, unknown>) => {
      await asAgent()
      const { POST } = await import("@/app/api/v2/mtm/mobile/route-field/contact-create-requests/route")
      const response = await POST(send("POST", "/api/v2/mtm/mobile/route-field/contact-create-requests", { idempotencyKey: key, ...body }))
      return { status: response.status, body: await response.json() }
    }
    const decide = async (id: string, body: Record<string, unknown>) => {
      const { POST } = await import("@/app/api/v1/mtm/contact-create-requests/[id]/decision/route")
      const response = await POST(send("POST", `/api/v1/mtm/contact-create-requests/${id}/decision`, body), params(id))
      return { status: response.status, body: await response.json() }
    }
    const queue = async () => {
      const { GET } = await import("@/app/api/v1/mtm/contact-create-requests/route")
      const response = await GET(new NextRequest("http://localhost:3000/api/v1/mtm/contact-create-requests"))
      return (await response.json()).data.requests as Array<{ id: string; matches: Array<{ id: string }> }>
    }
    const agentList = async (search: string) => {
      await asAgent()
      const { GET } = await import("@/app/api/v2/mtm/mobile/route-field/contacts/route")
      const response = await GET(new NextRequest(`http://localhost:3000/api/v2/mtm/mobile/route-field/contacts?search=${encodeURIComponent(search)}`))
      const body = await response.json()
      if (response.status !== 200) throw new Error(`list ${response.status}: ${JSON.stringify(body).slice(0, 300)}`)
      return (body.data.contacts as Array<{ id: string; name: string }>).map((row) => row.name)
    }
    const visit = (contactId: string, customerId: string) => bypass(() => prisma.mtmVisit.create({
      data: { organizationId: ORG, agentId: ids.agent, customerId, contactId, status: "CHECKED_OUT", checkInAt: new Date(), checkOutAt: new Date() },
      select: { id: true },
    }))
    const doctorOf = (requestId: string) => bypass(() => prisma.mtmContact.findFirstOrThrow({
      where: { organizationId: ORG, pendingRequestId: requestId },
      select: { id: true, status: true, source: true, deletedAt: true, workplaces: { select: { customerId: true } } },
    }))

    beforeAll(async () => {
      await bypass(async () => {
        await prisma.user.create({ data: { id: "pending-admin", organizationId: ORG, email: "pending-admin@example.com", name: "Pending admin", passwordHash: "-", role: "admin", preferredLanguage: "az" } })
        ids.agent = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictiva Pendingagent", role: "AGENT" }, select: { id: true } })).id
        ids.other = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictiva Holder", role: "AGENT" }, select: { id: true } })).id
        ids.baseClinic = (await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Fictiva Mərkəz Klinikası", objectType: "CLINIC", latitude: 40.4, longitude: 49.8 }, select: { id: true } })).id
        // A doctor of the base, another agent's.
        ids.base = (await prisma.mtmContact.create({ data: { organizationId: ORG, firstName: "Gülnarə", lastName: "Bazova", displayName: "Gülnarə Bazova", type: "DOCTOR", specialtyName: "Nevroloq" }, select: { id: true } })).id
        await prisma.mtmContactWorkplace.create({ data: { organizationId: ORG, contactId: ids.base, customerId: ids.baseClinic, isPrimary: true } })
        await prisma.mtmContactAgentAssignment.create({ data: { organizationId: ORG, contactId: ids.base, agentId: ids.other, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") } })
      })
    })

    it("writes the doctor, his new clinic and the agent's assignment with the request — the agent has him at once", async () => {
      const sent = await submit("pending-new-1", { displayName: "Nərgiz Yenizadə", specialtyName: "Terapevt", clinicName: "Fictiva Təzə Klinika" })
      expect(sent.status, JSON.stringify(sent.body).slice(0, 300)).toBe(201)
      expect(sent.body.data.doctor).toMatchObject({ displayName: "Nərgiz Yenizadə", waiting: true })
      const doctor = await doctorOf(sent.body.data.id)
      expect(doctor).toMatchObject({ id: sent.body.data.doctor.id, status: "ACTIVE", source: "FIELD_PENDING", deletedAt: null })
      const clinic = await bypass(() => prisma.mtmCustomer.findUniqueOrThrow({ where: { id: doctor.workplaces[0].customerId }, select: { name: true, pendingRequestId: true } }))
      expect(clinic).toEqual({ name: "Fictiva Təzə Klinika", pendingRequestId: sent.body.data.id })
      expect(await agentList("Yenizadə")).toEqual(["Nərgiz Yenizadə"])
      // The phone repeats the sending: the same request and the same doctor, not a second one.
      const again = await submit("pending-new-1", { displayName: "Nərgiz Yenizadə", specialtyName: "Terapevt", clinicName: "Fictiva Təzə Klinika" })
      expect(again.body).toMatchObject({ idempotent: true, data: { doctor: { id: doctor.id, waiting: true } } })
      expect(await bypass(() => prisma.mtmContact.count({ where: { organizationId: ORG, displayName: "Nərgiz Yenizadə" } }))).toBe(1)
      // The manager's queue does not offer the doctor the request wrote as «already in the base».
      expect((await queue()).find((row) => row.id === sent.body.data.id)?.matches.map((match) => match.id)).not.toContain(doctor.id)
    })

    it("approval clears the mark and keeps the doctor, his visits and his clinic", async () => {
      const requestId = (await bypass(() => prisma.mtmContactCreateRequest.findFirstOrThrow({ where: { organizationId: ORG, idempotencyKey: "pending-new-1" }, select: { id: true } }))).id
      const doctor = await doctorOf(requestId)
      const made = await visit(doctor.id, doctor.workplaces[0].customerId)
      const approved = await decide(requestId, { decision: "APPROVED" })
      expect(approved.status, JSON.stringify(approved.body).slice(0, 300)).toBe(200)
      const after = await bypass(() => prisma.mtmContact.findUniqueOrThrow({ where: { id: doctor.id }, select: { pendingRequestId: true, source: true, deletedAt: true } }))
      expect(after).toEqual({ pendingRequestId: null, source: "FIELD_APPROVED", deletedAt: null })
      const clinic = await bypass(() => prisma.mtmCustomer.findUniqueOrThrow({ where: { id: doctor.workplaces[0].customerId }, select: { pendingRequestId: true, deletedAt: true } }))
      expect(clinic).toEqual({ pendingRequestId: null, deletedAt: null })
      expect(await bypass(() => prisma.mtmVisit.findUniqueOrThrow({ where: { id: made.id }, select: { contactId: true } }))).toEqual({ contactId: doctor.id })
      expect(await bypass(() => prisma.mtmContactCreateRequest.findUniqueOrThrow({ where: { id: requestId }, select: { status: true, approvedContactId: true } })))
        .toEqual({ status: "APPROVED", approvedContactId: doctor.id })
      expect(await agentList("Yenizadə")).toEqual(["Nərgiz Yenizadə"])
    })

    it("refusal takes the doctor off the lists and his stops off the routes; the visit stays, his name marked", async () => {
      const sent = await submit("pending-new-2", { displayName: "Rədd Edilənova", specialtyName: "Terapevt", clinicName: "Fictiva Yalnış Klinika" })
      expect(sent.status).toBe(201)
      const doctor = await doctorOf(sent.body.data.id)
      const clinicId = doctor.workplaces[0].customerId
      const made = await visit(doctor.id, clinicId)
      const route = await bypass(() => prisma.mtmRoute.create({ data: { organizationId: ORG, agentId: ids.agent, date: new Date(Date.now() + 86_400_000) }, select: { id: true } }))
      const stop = await bypass(() => prisma.mtmRoutePoint.create({ data: { organizationId: ORG, routeId: route.id, customerId: clinicId, contactId: doctor.id, orderIndex: 1 }, select: { id: true } }))
      const refused = await decide(sent.body.data.id, { decision: "REJECTED", comment: "Belə həkim yoxdur" })
      expect(refused.status, JSON.stringify(refused.body).slice(0, 300)).toBe(200)
      const after = await bypass(() => prisma.mtmContact.findUniqueOrThrow({ where: { id: doctor.id }, select: { status: true, deletedAt: true, pendingRequestId: true } }))
      expect(after.status).toBe("INACTIVE")
      expect(after.deletedAt).not.toBeNull()
      expect(after.pendingRequestId).toBe(sent.body.data.id)
      expect(await agentList("Edilənova")).toEqual([])
      expect(await bypass(() => prisma.mtmContactAgentAssignment.count({ where: { organizationId: ORG, contactId: doctor.id, deletedAt: null } }))).toBe(0)
      expect((await bypass(() => prisma.mtmRoutePoint.findUniqueOrThrow({ where: { id: stop.id }, select: { deletedAt: true } }))).deletedAt).not.toBeNull()
      // The visit stays, still naming the doctor.
      expect(await bypass(() => prisma.mtmVisit.findUniqueOrThrow({ where: { id: made.id }, select: { contactId: true, deletedAt: true } }))).toEqual({ contactId: doctor.id, deletedAt: null })
      // The clinic only this request made leaves the lists; visited, it stays readable.
      const clinic = await bypass(() => prisma.mtmCustomer.findUniqueOrThrow({ where: { id: clinicId }, select: { deletedAt: true, status: true } }))
      expect(clinic.deletedAt).not.toBeNull()
      expect(clinic.status).toBe("INACTIVE")
    })

    it("«a doctor of the base»: the waiting doctor's visits move onto him, the waiting one is hidden as his duplicate", async () => {
      const sent = await submit("pending-new-3", { displayName: "Bazova Gülnarə", specialtyName: "Nevroloq", clinicName: "Fictiva Mərkəz Klinikası" })
      expect(sent.status).toBe(201)
      const doctor = await doctorOf(sent.body.data.id)
      // The base's clinic, not a second one of that name.
      expect(doctor.workplaces[0].customerId).toBe(ids.baseClinic)
      const made = await visit(doctor.id, ids.baseClinic)
      const queued = (await queue()).find((row) => row.id === sent.body.data.id)
      expect(queued?.matches.map((match) => match.id)).toEqual([ids.base])
      // Without a choice the manager is told the base has her.
      expect((await decide(sent.body.data.id, { decision: "APPROVED" })).body.code).toBe("MTM_CONTACT_CREATE_DUPLICATE")
      const linked = await decide(sent.body.data.id, { decision: "APPROVED", existingContactId: ids.base })
      expect(linked.status, JSON.stringify(linked.body).slice(0, 300)).toBe(200)
      expect(await bypass(() => prisma.mtmVisit.findUniqueOrThrow({ where: { id: made.id }, select: { contactId: true } }))).toEqual({ contactId: ids.base })
      const hidden = await bypass(() => prisma.mtmContact.findUniqueOrThrow({ where: { id: doctor.id }, select: { status: true, duplicateOfContactId: true, deletedAt: true } }))
      expect(hidden).toMatchObject({ status: "MERGED", duplicateOfContactId: ids.base })
      expect(hidden.deletedAt).not.toBeNull()
      const assignments = await bypass(() => prisma.mtmContactAgentAssignment.findMany({ where: { organizationId: ORG, contactId: ids.base, deletedAt: null }, select: { agentId: true, role: true } }))
      expect(assignments.map((row) => [row.agentId, row.role]).sort()).toEqual([[ids.agent, "SECONDARY"], [ids.other, "PRIMARY"]].sort())
      expect((await bypass(() => prisma.mtmCustomer.findUniqueOrThrow({ where: { id: ids.baseClinic }, select: { deletedAt: true } }))).deletedAt).toBeNull()
    })

    it("an agent who says «this is her» gets the doctor of the base at once — and loses her on refusal", async () => {
      await asAgent()
      const { POST: similar } = await import("@/app/api/v2/mtm/mobile/route-field/contact-create-requests/similar/route")
      const asked = await similar(send("POST", "/api/v2/mtm/mobile/route-field/contact-create-requests/similar", { displayName: "Gülnarə Bazova", specialtyName: "Nevroloq" }))
      const found = await asked.json()
      expect(asked.status).toBe(200)
      // After the merge above she is already his.
      expect(found.data.doctors).toEqual([expect.objectContaining({ id: ids.base, exact: true, mine: true, clinics: ["Fictiva Mərkəz Klinikası"] })])
      expect(found.data.doctors[0]).not.toHaveProperty("phone")
      // Route Field 3.18.0 asks under /api/v1 (its call passes 1 as the version): the same answer there.
      const { POST: similarV1 } = await import("@/app/api/v1/mtm/mobile/route-field/contact-create-requests/similar/route")
      const askedV1 = await similarV1(send("POST", "/api/v1/mtm/mobile/route-field/contact-create-requests/similar", { displayName: "Gülnarə Bazova", specialtyName: "Nevroloq" }))
      expect(askedV1.status).toBe(200)
      expect((await askedV1.json()).data.doctors).toEqual(found.data.doctors)
      // A doctor of the base he does not have yet.
      const stranger = await bypass(() => prisma.mtmContact.create({ data: { organizationId: ORG, firstName: "Səbinə", lastName: "Özgəova", displayName: "Səbinə Özgəova", type: "DOCTOR" }, select: { id: true } }))
      // Named, but not like what he typed: refused.
      expect((await submit("pending-pick-0", { displayName: "Başqa Adam", clinicName: "Fictiva Mərkəz Klinikası", existingContactId: stranger.id })).status).toBe(400)
      const picked = await submit("pending-pick-1", { displayName: "Səbinə Özgəova", clinicName: "Fictiva Mərkəz Klinikası", existingContactId: stranger.id })
      expect(picked.status, JSON.stringify(picked.body).slice(0, 300)).toBe(201)
      expect(picked.body.data.doctor).toMatchObject({ id: stranger.id, waiting: false })
      expect(await agentList("Özgəova")).toEqual(["Səbinə Özgəova"])
      expect(await bypass(() => prisma.mtmContact.count({ where: { organizationId: ORG, displayName: "Səbinə Özgəova" } }))).toBe(1)
      expect((await decide(picked.body.data.id, { decision: "REJECTED" })).status).toBe(200)
      expect(await agentList("Özgəova")).toEqual([])
      expect((await bypass(() => prisma.mtmContact.findUniqueOrThrow({ where: { id: stranger.id }, select: { deletedAt: true } }))).deletedAt).toBeNull()
    })

    it("reminds whoever may decide of a request that waited over two days — once a morning", async () => {
      const sent = await submit("pending-new-4", { displayName: "Gözləyən Həkimova", clinicName: "Fictiva Mərkəz Klinikası" })
      const morning = new Date("2026-12-29T07:00:00.000Z") // 11:00 in Baku
      await bypass(() => prisma.mtmContactCreateRequest.update({ where: { id: sent.body.data.id }, data: { submittedAt: new Date(morning.getTime() - 3 * 86_400_000) } }))
      const { remindWaitingDoctorRequests } = await import("@/lib/mtm/doctor-request-reminders")
      // Before nine nobody is woken.
      expect(await bypass(() => remindWaitingDoctorRequests(new Date("2026-12-29T03:00:00.000Z")))).toMatchObject({ told: 0 })
      const first = await bypass(() => remindWaitingDoctorRequests(morning))
      expect(first.told).toBeGreaterThan(0)
      const told = await bypass(() => prisma.notification.findFirstOrThrow({ where: { organizationId: ORG, userId: "pending-admin", entityId: "waiting-2026-12-29" }, select: { title: true, message: true } }))
      expect(told).toEqual({ title: "Həkim sorğuları gözləyir", message: "1 sorğu iki gündən çoxdur gözləyir, ən köhnəsi 3 gündür. Agentlər bu həkimlərə artıq vizit edir." })
      expect((await bypass(() => remindWaitingDoctorRequests(new Date(morning.getTime() + 3_600_000)))).told).toBe(0)
    })

    it("requests sent before the change get their doctor once — the agent's who still works, the clinic still there", async () => {
      const OLD = "org-old-doctor-requests"
      const made = {} as Record<"agent" | "gone" | "clinic" | "lost" | "fresh" | "picked" | "goneAgent" | "lostClinic" | "decided", string>
      await bypass(async () => {
        await prisma.organization.create({ data: { id: OLD, name: OLD, slug: OLD } })
        made.agent = (await prisma.mtmAgent.create({ data: { organizationId: OLD, name: "Fictiva Köhnəagent", role: "AGENT" }, select: { id: true } })).id
        made.gone = (await prisma.mtmAgent.create({ data: { organizationId: OLD, name: "Fictiva Gedən", role: "AGENT", status: "INACTIVE" }, select: { id: true } })).id
        made.clinic = (await prisma.mtmCustomer.create({ data: { organizationId: OLD, name: "Fictiva Köhnə Klinika", objectType: "CLINIC" }, select: { id: true } })).id
        made.lost = (await prisma.mtmCustomer.create({ data: { organizationId: OLD, name: "Fictiva Silinmiş Klinika", objectType: "CLINIC", deletedAt: new Date() }, select: { id: true } })).id
        const old = (key: string, data: Record<string, unknown>) => prisma.mtmContactCreateRequest.create({
          data: { organizationId: OLD, idempotencyKey: key, requestHash: key, requestedByAgentId: made.agent, clinicName: "Fictiva Təzə Yer", submittedAt: new Date("2026-12-06T08:00:00.000Z"), ...data } as never,
          select: { id: true },
        }).then((row) => row.id)
        made.fresh = await old("old-1", { displayName: "Köhnə Sorğuzadə", specialtyName: "Terapevt" })
        made.picked = await old("old-2", { displayName: "Seçilmiş Klinikova", requestedCustomerId: made.clinic, clinicName: "Fictiva Köhnə Klinika" })
        made.goneAgent = await old("old-3", { displayName: "Gedənin Həkimi", requestedByAgentId: made.gone })
        made.lostClinic = await old("old-4", { displayName: "Yoxa Çıxan", requestedCustomerId: made.lost })
        made.decided = await old("old-5", { displayName: "Artıq Rədd", status: "REJECTED" })
      })
      const { startOldDoctorRequests } = await import("@/lib/mtm/doctor-pending-backfill")
      const outcomeOf = (report: Awaited<ReturnType<typeof startOldDoctorRequests>>) =>
        Object.fromEntries(report.requests.map((row) => [row.requestId, row.outcome]))

      // Counting writes nothing.
      const counted = await startOldDoctorRequests({ organizationId: OLD, apply: false, limit: 100 })
      expect(counted.waiting).toBe(4)
      expect(outcomeOf(counted)).toEqual({ [made.fresh]: "would_start", [made.picked]: "would_start", [made.goneAgent]: "agent_gone", [made.lostClinic]: "clinic_gone" })
      expect(await bypass(() => prisma.mtmContact.count({ where: { organizationId: OLD } }))).toBe(0)

      const written = await startOldDoctorRequests({ organizationId: OLD, apply: true, limit: 100 })
      expect(written.outcomes).toMatchObject({ started: 2, agent_gone: 1, clinic_gone: 1 })
      const doctors = await bypass(() => prisma.mtmContact.findMany({
        where: { organizationId: OLD },
        orderBy: { displayName: "asc" },
        select: {
          displayName: true, pendingRequestId: true, source: true,
          workplaces: { select: { customer: { select: { name: true, pendingRequestId: true } } } },
          agentAssignments: { select: { agentId: true, role: true } },
        },
      }))
      expect(doctors).toEqual([
        { displayName: "Köhnə Sorğuzadə", pendingRequestId: made.fresh, source: "FIELD_PENDING", workplaces: [{ customer: { name: "Fictiva Təzə Yer", pendingRequestId: made.fresh } }], agentAssignments: [{ agentId: made.agent, role: "PRIMARY" }] },
        { displayName: "Seçilmiş Klinikova", pendingRequestId: made.picked, source: "FIELD_PENDING", workplaces: [{ customer: { name: "Fictiva Köhnə Klinika", pendingRequestId: null } }], agentAssignments: [{ agentId: made.agent, role: "PRIMARY" }] },
      ])
      // The agent sees the clinic of each, and the requests still wait for the manager.
      expect(await bypass(() => prisma.mtmCustomerAgentAssignment.count({ where: { organizationId: OLD, agentId: made.agent, deletedAt: null } }))).toBe(2)
      expect(await bypass(() => prisma.mtmContactCreateRequest.count({ where: { organizationId: OLD, status: "SUBMITTED" } }))).toBe(4)
      expect(await bypass(() => prisma.mtmAuditLog.count({ where: { organizationId: OLD, action: "CONTACT_CREATE_REQUEST_STARTED" } }))).toBe(2)

      // Again: nothing a second time.
      const again = await startOldDoctorRequests({ organizationId: OLD, apply: true, limit: 100 })
      expect(again.outcomes.started).toBe(0)
      expect(again.waiting).toBe(2)
      expect(await bypass(() => prisma.mtmContact.count({ where: { organizationId: OLD } }))).toBe(2)
      // Another organization's requests are not touched.
      expect(await bypass(() => prisma.mtmContact.count({ where: { organizationId: ORG, pendingRequestId: { in: [made.fresh, made.picked] } } }))).toBe(0)
    })
  })

  // Prod, 2026-12-13, owner's screenshot of «Delete Permanently» on a tenant
  // with four employees: «Workforce employee team membership history is
  // immutable». The tenant's cascade reaches that history before the employees
  // themselves, and past it the open task's tombstone was addressed to an
  // organization already gone. Only triggers and cascades decide this.
  //
  // Last in the file: it installs the phone journal's triggers for good.
  describe("deleting a whole tenant that has employees", () => {
    const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
    const migration = (name: string) => readFileSync(path.join(ROOT, "prisma/migrations", name, "migration.sql"), "utf8")

    /** A tenant in mid-work: a team, an employee in it, and an open task, route and visit. */
    async function tenant(id: string) {
      await bypass(async () => {
        await prisma.organization.create({ data: { id, name: id, slug: id } })
        await prisma.mtmTeam.create({ data: { id: `${id}-team`, organizationId: id, name: "Bakı" } })
        await prisma.mtmAgent.create({ data: { id: `${id}-agent`, organizationId: id, name: "Aynur", teamId: `${id}-team` } })
        await prisma.mtmCustomer.create({ data: { id: `${id}-client`, organizationId: id, name: "Mərkəzi Klinika" } })
        await prisma.mtmTask.create({ data: { id: `${id}-task`, organizationId: id, agentId: `${id}-agent`, title: "Açıq tapşırıq" } })
        await prisma.mtmRoute.create({ data: { id: `${id}-route`, organizationId: id, agentId: `${id}-agent`, date: new Date("2026-12-14T00:00:00.000Z") } })
        await prisma.mtmVisit.create({ data: { id: `${id}-visit`, organizationId: id, agentId: `${id}-agent`, customerId: `${id}-client`, status: "CHECKED_IN" } })
      })
    }
    const left = (id: string) => bypass(async () => {
      const where = { organizationId: id }
      return {
        organizations: await prisma.organization.count({ where: { id } }),
        agents: await prisma.mtmAgent.count({ where }),
        teamHistory: await prisma.workforceEmployeeTeamMembership.count({ where }),
        tasks: await prisma.mtmTask.count({ where }),
        routes: await prisma.mtmRoute.count({ where }),
        visits: await prisma.mtmVisit.count({ where }),
        phoneJournal: await prisma.mtmMobileSyncChange.count({ where }),
        phoneScopes: await prisma.mtmMobileSyncAgentScope.count({ where }),
      }
    })
    const NOTHING = { organizations: 0, agents: 0, teamHistory: 0, tasks: 0, routes: 0, visits: 0, phoneJournal: 0, phoneScopes: 0 }
    const erase = async (id: string) => {
      const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
      return bypass(() => hardDeleteTenant(id))
    }

    beforeAll(async () => {
      // `db push` knows no triggers: the phone journal's, as production has them.
      for (const name of [
        "20260828120000_mtm_mobile_sync_v2_foundation",
        "20260829100000_mtm_mobile_sync_v2_visits_tasks_readonly",
      ]) {
        const statements = migration(name).match(/CREATE OR REPLACE FUNCTION mtm_mobile_sync_[\s\S]*?\n\$\$;|CREATE TRIGGER mtm_mobile_sync_[\s\S]*?;/g)
        if (!statements || statements.length < 10) throw new Error(`phone journal triggers not found in ${name}`)
        run(statements.join("\n"))
      }
      // The cascade runs in the order the keys were created, so which of the
      // two refusals comes first differs between databases. Either is the bug.
      await tenant("tenant-stuck")
      await expect(erase("tenant-stuck")).rejects.toThrow(/Workforce|mtm_mobile_sync_(?:streams|changes|agent_scopes)/)
      run(migration("20270212090000_tenant_delete_reaches_field_records"))
    }, 120_000)

    it("is refused before the migration and leaves everything in place; after it nothing of the tenant stays", async () => {
      expect(await left("tenant-stuck")).toMatchObject({ organizations: 1, agents: 1, teamHistory: 1, tasks: 1, routes: 1, visits: 1 })
      await erase("tenant-stuck")
      expect(await left("tenant-stuck")).toEqual(NOTHING)
    })

    it("takes nothing from the tenant next to it", async () => {
      await tenant("tenant-goes")
      await tenant("tenant-stays")
      const before = await left("tenant-stays")
      await erase("tenant-goes")
      expect(await left("tenant-goes")).toEqual(NOTHING)
      expect(await left("tenant-stays")).toEqual(before)
    })

    it("takes its files off the disk, whoever knew them: the directory or only the row", async () => {
      // The runtime guard refuses /tmp, as it should in production.
      const runtime = mkdtempSync(path.join(homedir(), ".tenant-files-test-"))
      const logs = mkdtempSync(path.join(homedir(), ".tenant-files-logs-"))
      const before = { LEADDRIVE_RUNTIME_DIR: process.env.LEADDRIVE_RUNTIME_DIR, LEADDRIVE_LOG_DIR: process.env.LEADDRIVE_LOG_DIR }
      Object.assign(process.env, { LEADDRIVE_RUNTIME_DIR: runtime, LEADDRIVE_LOG_DIR: logs })
      const file = (...parts: string[]) => path.join(runtime, "uploads", ...parts)
      const put = (...parts: string[]) => { mkdirSync(path.dirname(file(...parts)), { recursive: true }); writeFileSync(file(...parts), "x") }
      try {
        for (const id of ["tenant-files-go", "tenant-files-stay"]) {
          await tenant(id)
          await bypass(async () => {
            await prisma.mtmPhoto.create({ data: { organizationId: id, agentId: `${id}-agent`, url: `/uploads/mtm-photos/${id}.jpg` } })
            await prisma.bookingPage.create({ data: { organizationId: id, slug: id, title: "Saç kəsimi", weekly: {}, photoUrl: `/uploads/booking-photos/${id}.png` } })
          })
          put("mtm-photos", `${id}.jpg`)
          put("booking-photos", `${id}.png`)
          put("employee-files", id, "passport.pdf")
        }
        await erase("tenant-files-go")
        const there = (id: string) => [file("mtm-photos", `${id}.jpg`), file("booking-photos", `${id}.png`), file("employee-files", id, "passport.pdf")].map((name) => existsSync(name))
        expect(there("tenant-files-go")).toEqual([false, false, false])
        expect(there("tenant-files-stay")).toEqual([true, true, true])
      } finally {
        for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value
        for (const folder of [runtime, logs]) rmSync(folder, { recursive: true, force: true })
      }
    })

    it("still tells the phones about a task deleted in a living organization, and still holds its team history", async () => {
      await tenant("tenant-works")
      await bypass(() => prisma.mtmTask.delete({ where: { id: "tenant-works-task" } }))
      expect(await bypass(() => prisma.mtmMobileSyncChange.count({
        where: { organizationId: "tenant-works", changeType: "TOMBSTONE", entityId: "tenant-works-task" },
      }))).toBe(1)
      await expect(bypass(() => prisma.$executeRaw`DELETE FROM "workforce_employee_team_memberships" WHERE "organizationId" = 'tenant-works'`))
        .rejects.toThrow(/immutable/i)
    })
  })

  // Prod, 2026-12-14, owner's screenshot: «Tenant has Workforce history or
  // configuration that must be retained» on a fictional test client. Asked
  // whether a client may go together with its worked time: «Да, разрешить».
  // Thirty-three guards stood in the way, each a trigger — so the real ones are
  // lifted from the migrations, and the real migration opens them.
  describe("deleting a whole tenant together with its history of worked time", () => {
    const run = (sql: string) => prismaCli(["db", "execute", "--url", scratch!.url, "--stdin"], process.env, sql)
    const MIGRATION = "20270218090000_tenant_delete_with_work_history"
    const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    const guards = [...text.matchAll(/^ {4}'(\w+)',?$/gm)].map((match) => match[1])

    /** Every guard the migration names, and its triggers, in the last form earlier migrations gave them. */
    function guardsBefore() {
      const functions = new Map<string, string>()
      const triggers = new Map<string, string>()
      for (const name of readdirSync(path.join(ROOT, "prisma/migrations")).filter((entry) => /^\d/.test(entry) && entry < MIGRATION).sort()) {
        const sql = readFileSync(path.join(ROOT, "prisma/migrations", name, "migration.sql"), "utf8")
        for (const match of sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION\s+"?(?:public"?\."?)?(\w+)"?\s*\(\)[\s\S]*?AS\s+(\$\w*\$)[\s\S]*?\2[^;]*;/g)) {
          if (guards.includes(match[1])) functions.set(match[1], match[0].replace(/^CREATE (?:OR REPLACE )?/, "CREATE OR REPLACE "))
        }
        for (const match of sql.matchAll(/CREATE TRIGGER\s+"?(\w+)"?\s[^;]*?\sON\s+"?(\w+)"?[^;]*?EXECUTE (?:FUNCTION|PROCEDURE)\s+"?(\w+)"?\s*\(\s*\)\s*;/g)) {
          if (guards.includes(match[3])) triggers.set(`${match[2]}.${match[1]}`, `DROP TRIGGER IF EXISTS "${match[1]}" ON "${match[2]}";\n${match[0]}`)
        }
      }
      expect([...functions.keys()].sort()).toEqual([...guards].sort())
      return [...functions.values(), ...triggers.values()].join("\n")
    }

    /** A client whose employee worked a day, asked for a correction and got it, and whose day was reopened once. */
    async function tenant(id: string) {
      const organizationId = id
      const at = (hour: number) => new Date(Date.UTC(2026, 9, 14, hour))
      const day = new Date("2026-10-14T00:00:00.000Z")
      await bypass(async () => {
        await prisma.organization.create({ data: { id, name: id, slug: id } })
        await prisma.user.create({ data: { id: `${id}-user`, organizationId, email: `${id}@example.invalid`, name: "Aynur", passwordHash: "x", role: "admin" } })
        await prisma.mtmAgent.create({ data: { id: `${id}-agent`, organizationId, name: "Aynur", userId: `${id}-user` } })
        await prisma.mtmAgentWorkday.create({ data: {
          id: `${id}-day`, organizationId, agentId: `${id}-agent`, workDate: day, status: "COMPLETED", startedAt: at(5), completedAt: at(14),
        } })
        for (const [type, hour] of [["START", 5], ["FINISH", 14]] as const) {
          await prisma.mtmAgentWorkdayEvent.create({ data: {
            id: `${id}-${type}`, organizationId, agentId: `${id}-agent`, workdayId: `${id}-day`, type, occurredAt: at(hour),
          } })
        }
        await prisma.mtmHrmRequest.create({ data: {
          id: `${id}-request`, organizationId, agentId: `${id}-agent`, clientRequestId: `${id}-r`, type: "TIME_CORRECTION", status: "APPROVED",
          startDate: day, endDate: day, reason: "Gec qeyd etmişəm", submittedAt: at(15), correctionWorkdayId: `${id}-day`, attendanceDetails: { version: 1 },
        } })
        await prisma.workforceTimeCorrection.create({ data: {
          id: `${id}-correction`, organizationId, agentId: `${id}-agent`, workdayId: `${id}-day`, requestId: `${id}-request`,
          source: "REQUEST_APPROVAL",
          operationId: `${id}-op`, actorUserId: `${id}-user`, reason: "Düzəliş", beforeFacts: {}, afterFacts: {}, occurredAt: at(16),
        } })
        await prisma.workforceWorkdayReopen.create({ data: {
          id: `${id}-reopen`, organizationId, agentId: `${id}-agent`, workdayId: `${id}-day`, eventId: `${id}-FINISH`,
          operationId: `${id}-reop`, requestHash: "0".repeat(64), actorUserId: `${id}-user`, reason: "Səhvən bitirib", beforeFacts: {}, afterFacts: {}, occurredAt: at(15),
        } })
        await prisma.$executeRaw`
          INSERT INTO "workforce_employment_events" ("id", "organizationId", "agentId", "kind", "effectiveAt", "source", "recordedByUserId")
          VALUES (${`${id}-hire`}, ${id}, ${`${id}-agent`}, 'HIRE', ${at(1)}, 'TEST', ${`${id}-user`})`
      })
    }
    const left = (id: string) => bypass(async () => {
      const where = { organizationId: id }
      return {
        organizations: await prisma.organization.count({ where: { id } }),
        users: await prisma.user.count({ where }),
        workdays: await prisma.mtmAgentWorkday.count({ where }),
        marks: await prisma.mtmAgentWorkdayEvent.count({ where }),
        requests: await prisma.mtmHrmRequest.count({ where }),
        corrections: await prisma.workforceTimeCorrection.count({ where }),
        reopens: await prisma.workforceWorkdayReopen.count({ where }),
        hired: (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "workforce_employment_events" WHERE "organizationId" = ${id}`)[0].n,
      }
    })
    const ALL = { organizations: 1, users: 1, workdays: 1, marks: 2, requests: 1, corrections: 1, reopens: 1, hired: 1 }
    const NOTHING = { organizations: 0, users: 0, workdays: 0, marks: 0, requests: 0, corrections: 0, reopens: 0, hired: 0 }
    const erase = async (id: string, options?: { eraseWorkHistory: boolean }) => {
      const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
      return bypass(() => hardDeleteTenant(id, options))
    }

    beforeAll(async () => {
      run(guardsBefore())
      await tenant("history-goes")
      await tenant("history-stays")
      // The administrator's agreement alone is not enough: the database refused it too.
      await expect(erase("history-goes", { eraseWorkHistory: true })).rejects.toThrow(/Workforce/)
      run(text)
      // A second run of the migration finds every guard already open and leaves it alone.
      run(text)
    }, 120_000)

    it("names all of it before the button, and refuses without the administrator's tick", async () => {
      const { readTenantWorkHistory } = await import("@/lib/tenant-provisioning")
      expect(await bypass(() => readTenantWorkHistory("history-goes")))
        .toEqual({ workdays: 1, marks: 2, requests: 1, corrections: 1, locations: 0, any: true })
      await expect(erase("history-goes")).rejects.toMatchObject({ code: "WORKFORCE_RETENTION_BLOCKED" })
      expect(await left("history-goes")).toEqual(ALL)
    })

    // «Скачать данные» asked for a column users never had and failed for every client;
    // the window sends the administrator to that button before the deletion.
    it("the copy to download can be made, and holds the worked time", async () => {
      const { exportTenantData } = await import("@/lib/tenant-export")
      const copy = JSON.parse(JSON.stringify((await bypass(() => exportTenantData("history-goes"))).data))
      expect([copy.users, copy.workdays, copy.workdayMarks, copy.attendanceRequests, copy.timeCorrections].map((rows) => rows.length))
        .toEqual([1, 1, 2, 1, 1])
      expect(copy.users[0]).not.toHaveProperty("passwordHash")
    })

    it("erases the client with its worked time, and nothing of the client next to it", async () => {
      await erase("history-goes", { eraseWorkHistory: true })
      expect(await left("history-goes")).toEqual(NOTHING)
      expect(await left("history-stays")).toEqual(ALL)
    })

    it("still keeps a living client's worked time, even in a transaction that declares the erasure", async () => {
      for (const statement of [
        `DELETE FROM "mtm_agent_workday_events" WHERE "organizationId" = 'history-stays'`,
        `DELETE FROM "mtm_agent_workdays" WHERE "organizationId" = 'history-stays'`,
        `DELETE FROM "workforce_time_corrections" WHERE "organizationId" = 'history-stays'`,
        `DELETE FROM "mtm_agents" WHERE "organizationId" = 'history-stays'`,
      ]) {
        await expect(bypass(() => prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.work_history_purge = 'on'`)
          await tx.$executeRawUnsafe(statement)
        }))).rejects.toThrow()
      }
      expect(await left("history-stays")).toEqual(ALL)
    })
  })

  // Owner, 2026-12-24, from a picture: «Təsdiq et» on a new-doctor request
  // answered an English «A matching contact already exists: Aysel Misal» —
  // and asked «а почему тогда агент не смог найти». Of 29 waiting requests at
  // Zeytun, 4 named another agent's doctor (the agent cannot see them), 6 named
  // his own doctor whose clinic his app did not show (the doctors were given to
  // the agents, the clinics were not), 3 named a namesake of another specialty.
  describe("a doctor the base already has", () => {
    const params = (id: string) => ({ params: Promise.resolve({ id }) })
    const ids = {} as Record<"asker" | "other" | "baseClinic" | "hidden" | "own" | "notOwn" | "doctor" | "namesake", string>
    const asker = async () => {
      const { resolveMobileAuth } = await import("@/lib/mobile-auth")
      vi.mocked(resolveMobileAuth).mockResolvedValue({ agentId: ids.asker, userId: `user-of-${ids.asker}`, orgId: ORG, email: "asker@example.com", name: "Agent", role: "AGENT" } as never)
    }
    const ask = (key: string, displayName: string, specialtyName: string) => bypass(async () => (await prisma.mtmContactCreateRequest.create({
      data: {
        organizationId: ORG,
        requestedByAgentId: ids.asker,
        idempotencyKey: `base-doctor-${key}`,
        requestHash: key,
        displayName,
        specialtyName,
        clinicName: "Fictiva Yeni Klinika",
      },
      select: { id: true },
    })).id)
    const queue = async () => {
      const { GET } = await import("@/app/api/v1/mtm/contact-create-requests/route")
      const response = await GET(new NextRequest("http://localhost:3000/api/v1/mtm/contact-create-requests"))
      const body = await response.json()
      if (response.status !== 200) throw new Error(`queue ${response.status}: ${JSON.stringify(body).slice(0, 300)}`)
      return body.data.requests as Array<{ id: string; matches: Array<{ id: string; exact: boolean; clinics: string[]; agents: string[] }> }>
    }
    const decide = async (id: string, body: Record<string, unknown>) => {
      const { POST } = await import("@/app/api/v1/mtm/contact-create-requests/[id]/decision/route")
      const response = await POST(send("POST", `/api/v1/mtm/contact-create-requests/${id}/decision`, { decision: "APPROVED", ...body }), params(id))
      return { status: response.status, body: await response.json() }
    }
    const named = (displayName: string) => bypass(() => prisma.mtmContact.findMany({ where: { organizationId: ORG, displayName, deletedAt: null }, select: { id: true } }))

    beforeAll(async () => {
      await bypass(async () => {
        ids.asker = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictiva Asker", role: "AGENT" }, select: { id: true } })).id
        ids.other = (await prisma.mtmAgent.create({ data: { organizationId: ORG, name: "Fictiva Otheragent", role: "AGENT" }, select: { id: true } })).id
        ids.baseClinic = (await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Fictiva Universal", objectType: "CLINIC" }, select: { id: true } })).id
        // Another agent's ophthalmologist — invisible to the asker.
        ids.doctor = (await prisma.mtmContact.create({ data: { organizationId: ORG, firstName: "Ayselə", lastName: "Fictivova", displayName: "Ayselə Fictivova", type: "DOCTOR", specialtyName: "Oftalmoloq" }, select: { id: true } })).id
        await prisma.mtmContactWorkplace.create({ data: { organizationId: ORG, contactId: ids.doctor, customerId: ids.baseClinic, isPrimary: true } })
        await prisma.mtmContactAgentAssignment.create({ data: { organizationId: ORG, contactId: ids.doctor, agentId: ids.other, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") } })
        // A namesake of another specialty.
        ids.namesake = (await prisma.mtmContact.create({ data: { organizationId: ORG, firstName: "Aynurə", lastName: "Fictivova", displayName: "Aynurə Fictivova", type: "DOCTOR", specialtyName: "Qastroenteroloq" }, select: { id: true } })).id
        // The asker's own doctor at a clinic not given to him, and someone else's
        // doctor at that same clinic.
        ids.hidden = (await prisma.mtmCustomer.create({ data: { organizationId: ORG, name: "Fictiva 23 saylı Poliklinika", objectType: "CLINIC" }, select: { id: true } })).id
        ids.own = (await prisma.mtmContact.create({ data: { organizationId: ORG, firstName: "Sevilə", lastName: "Fictivova", displayName: "Sevilə Fictivova", type: "DOCTOR", specialtyName: "Oftalmoloq" }, select: { id: true } })).id
        ids.notOwn = (await prisma.mtmContact.create({ data: { organizationId: ORG, firstName: "Lalə", lastName: "Fictivova", displayName: "Lalə Fictivova", type: "DOCTOR", specialtyName: "Oftalmoloq" }, select: { id: true } })).id
        for (const contactId of [ids.own, ids.notOwn]) {
          await prisma.mtmContactWorkplace.create({ data: { organizationId: ORG, contactId, customerId: ids.hidden, isPrimary: true } })
        }
        await prisma.mtmContactAgentAssignment.create({ data: { organizationId: ORG, contactId: ids.own, agentId: ids.asker, role: "PRIMARY", effectiveFrom: new Date("2026-01-01T00:00:00.000Z") } })
      })
    })

    it("shows the manager the doctor of the base, and refuses a second one in words the screen can say", async () => {
      const requestId = await ask("same", "Fictivova Ayselə", "Oftalmoloq")
      const row = (await queue()).find((item) => item.id === requestId)
      expect(row?.matches).toEqual([expect.objectContaining({ id: ids.doctor, exact: true, clinics: ["Fictiva Universal"], agents: ["Fictiva Otheragent"] })])

      const refused = await decide(requestId, {})
      expect(refused.status).toBe(409)
      expect(refused.body).toMatchObject({ code: "MTM_CONTACT_CREATE_DUPLICATE", duplicateCandidates: [expect.objectContaining({ id: ids.doctor, clinics: ["Fictiva Universal"] })] })
      expect(await named("Ayselə Fictivova")).toHaveLength(1)
    })

    it("attaches the agent to that doctor, with the clinic as a workplace — no second doctor, the first agent keeps her", async () => {
      const requestId = (await queue()).find((item) => item.matches.some((match) => match.id === ids.doctor))!.id
      const linked = await decide(requestId, { existingContactId: ids.doctor })
      expect(linked.status, JSON.stringify(linked.body).slice(0, 300)).toBe(200)
      expect(await named("Ayselə Fictivova")).toHaveLength(1)

      const doctor = await bypass(() => prisma.mtmContact.findUniqueOrThrow({
        where: { id: ids.doctor },
        select: {
          workplaces: { where: { deletedAt: null, endedOn: null }, select: { isPrimary: true, customer: { select: { name: true } } } },
          agentAssignments: { where: { deletedAt: null, effectiveTo: null }, select: { agentId: true, role: true } },
        },
      }))
      expect(doctor.workplaces.map((place) => [place.customer.name, place.isPrimary]).sort()).toEqual([["Fictiva Universal", true], ["Fictiva Yeni Klinika", false]])
      expect(doctor.agentAssignments.map((row) => [row.agentId, row.role]).sort()).toEqual([[ids.asker, "SECONDARY"], [ids.other, "PRIMARY"]].sort())
      const request = await bypass(() => prisma.mtmContactCreateRequest.findUniqueOrThrow({ where: { id: requestId }, select: { status: true, approvedContactId: true } }))
      expect(request).toEqual({ status: "APPROVED", approvedContactId: ids.doctor })
      // Pressed twice: the same answer, nothing more written.
      expect((await decide(requestId, { existingContactId: ids.doctor })).body.idempotent).toBe(true)
      expect(await named("Ayselə Fictivova")).toHaveLength(1)
    })

    it("refuses to attach a doctor the request is not about", async () => {
      const requestId = await ask("wrong", "Fictivova Ayselə", "Oftalmoloq")
      const refused = await decide(requestId, { existingContactId: ids.own })
      expect(refused).toMatchObject({ status: 409, body: { code: "MTM_CONTACT_CREATE_MATCH_GONE" } })
      // «Another doctor — create a new one» asks for the patronymic first: two
      // doctors of one name are told apart by it (owner 2026-12-24).
      expect((await decide(requestId, { newDoctor: true })).body.code).toBe("MTM_CONTACT_CREATE_MIDDLE_NAME_REQUIRED")
      const created = await decide(requestId, { newDoctor: true, middleName: "Vüqar qızı" })
      expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(200)
      expect(await named("Ayselə Fictivova")).toHaveLength(1)
      const second = await bypass(() => prisma.mtmContact.findFirstOrThrow({ where: { organizationId: ORG, displayName: "Ayselə Fictivova Vüqar qızı" }, select: { firstName: true, lastName: true, middleName: true } }))
      expect(second).toEqual({ firstName: "Ayselə", lastName: "Fictivova", middleName: "Vüqar qızı" })

      // The same name and patronymic once more is the same doctor: refused.
      const third = await ask("third", "Ayselə Fictivova", "Oftalmoloq")
      const queued = (await queue()).find((item) => item.id === third)
      // The doctor with the patronymic is shown beside her, as a similar one.
      expect(queued?.matches.filter((match) => match.exact).map((match) => match.id)).toEqual([ids.doctor])
      expect(queued?.matches.filter((match) => !match.exact)).toHaveLength(1)
      expect((await decide(third, { newDoctor: true, middleName: "Vüqar qızı" })).body.code).toBe("MTM_CONTACT_CREATE_SAME_FULL_NAME")
    })

    it("does not hold back a namesake of another specialty", async () => {
      const requestId = await ask("namesake", "Aynurə Fictivova", "Terapevt")
      const row = (await queue()).find((item) => item.id === requestId)
      expect(row?.matches).toEqual([expect.objectContaining({ id: ids.namesake, exact: false })])
      expect((await decide(requestId, {})).status).toBe(200)
      expect(await named("Aynurə Fictivova")).toHaveLength(2)
    })

    it("shows the agent his own doctor's clinic in «Həkimlər» and finds the doctor by it — not another agent's doctor there", async () => {
      await asker()
      const { GET } = await import("@/app/api/v2/mtm/mobile/route-field/contacts/route")
      const list = async (search: string) => {
        const response = await GET(new NextRequest(`http://localhost:3000/api/v2/mtm/mobile/route-field/contacts?search=${encodeURIComponent(search)}`))
        const body = await response.json()
        if (response.status !== 200) throw new Error(`list ${response.status}: ${JSON.stringify(body).slice(0, 300)}`)
        return (body.data.contacts as Array<{ name: string; workplace: { name: string } | null }>).filter((row) => row.name.endsWith("Fictivova"))
      }
      expect(await list("Sevilə")).toEqual([expect.objectContaining({ name: "Sevilə Fictivova", workplace: expect.objectContaining({ name: "Fictiva 23 saylı Poliklinika" }) })])
      expect((await list("23 saylı")).map((row) => row.name)).toEqual(["Sevilə Fictivova"])

      const { GET: card } = await import("@/app/api/v2/mtm/mobile/route-field/contacts/[id]/route")
      const response = await card(new NextRequest(`http://localhost:3000/api/v2/mtm/mobile/route-field/contacts/${ids.own}`), params(ids.own))
      const body = await response.json()
      expect(response.status, JSON.stringify(body).slice(0, 300)).toBe(200)
      // Shown, but the clinic is not his: no button to a card that would say «not found».
      expect(body.data.contact.workplaces).toEqual([expect.objectContaining({ name: "Fictiva 23 saylı Poliklinika", customerId: null })])
    })
  })
})
