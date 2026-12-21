/**
 * «Опасные места» of a contract on a real Postgres, connected as an application role without
 * BYPASSRLS, the tables under the standard tenant policy — the real routes, only the browser session
 * stubbed (owner 2026-11-26, mock «Опасные места», «Давай»).
 *
 *  - A signed contract is not deleted — its versions and the e-sign trail stay; a draft is.
 *  - The amount of an approved contract changes only with «Сохранить и вернуть в черновик»: then it
 *    is a draft again, its approval round superseded, an e-sign invitation still out voided.
 *  - The approved text changed in the editor: the same, and the reply says so.
 *  - A signed contract's dates change only by an administrator, and the audit log names who.
 *  - One number, one contract: the database refuses a second, the routes say so in a code.
 *
 * The audit of 2026-12-05 added, on the same routes:
 *  - whoever sent a contract for approval does not decide it (an administrator may); a stage is assigned to a
 *    role of the CRM, and its approver decides without the right to edit contracts; a rule's stage is not
 *    replaced by a submitted stage of the same name; the simple view applies no rules; the next level and the
 *    author hear of the decision;
 *  - the other side and the number are terms; /amend asks what the editor asks of a signed text;
 *  - a contract with a signed document or an invoice that went out is not deleted, its never-sent draft
 *    invoices go with it, and the journal names who deleted;
 *  - the list is bounded, and a contract made by the API has an author and readable dates.
 *
 * Set CONTRACT_SAFETY_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55498:5432 postgres:16
 *   CONTRACT_SAFETY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55498/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract safety
 * database gate»), where `CONTRACT_SAFETY_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_SAFETY_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_SAFETY_DB_GATE === "required") {
  throw new Error("CONTRACT_SAFETY_TEST_DATABASE_URL is required by the contract safety database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_SAFETY_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_safety_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-safety-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", () => {
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async () => browser.current ?? unauthorized()),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = ["contracts", "contract_versions", "contract_approval_stages", "esign_envelopes", "esign_signers", "esign_audit_events", "audit_logs"]

const ORG = "org-safe"
const ADMIN = "user-safe-admin"
const MANAGER = "user-safe-manager"
const SIGNED = "ctr-safe-signed"
const DRAFT = "ctr-safe-draft"
const APPROVED = "ctr-safe-approved"
const PENDING = "ctr-safe-pending"
const MANAGER_2 = "user-safe-manager-2"
const SALES = "user-safe-sales"
const SALES_2 = "user-safe-sales-2"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-safety-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
function tenantPolicy(table: string): string {
  return `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
}

;(scratch ? describe : describe.skip)("«Опасные места» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let contract!: typeof import("@/app/api/v1/contracts/[id]/route")
  let contracts!: typeof import("@/app/api/v1/contracts/route")
  let body!: typeof import("@/app/api/v1/contracts/[id]/body/route")
  let submit!: typeof import("@/app/api/v1/contracts/[id]/submit-for-approval/route")
  let approvals!: typeof import("@/app/api/v1/contracts/[id]/approvals/[order]/route")
  let amend!: typeof import("@/app/api/v1/contracts/[id]/amend/route")
  let noticeText!: typeof import("@/lib/contract-lifecycle/notification-text")
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string) => {
    browser.current = { orgId: ORG, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // The exported prisma is untyped (CLAUDE.md, «Память тайпчека»), so are the rows it reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
  const req = (url: string, method: string, payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const read = (id: string) => bypass(() => prisma.contract.findUnique({ where: { id }, select: { status: true, valueAmount: true, endDate: true, currentApprovalStage: true, renderedBody: true } }))
  const stages = (id: string) => bypass(() => prisma.contractApprovalStage.findMany({ where: { contractId: id }, orderBy: { order: "asc" }, select: { status: true } }))
    .then((rows: Array<{ status: string }>) => rows.map((r) => r.status))
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`)
  const make = (id: string, number: string, status: string, extra: Record<string, unknown> = {}) =>
    bypass(() => prisma.contract.create({
      data: { organizationId: ORG, id, contractNumber: number, title: `Müqavilə ${number}`, status, valueAmount: 1_000, currency: "AZN", startDate: day("2026-01-01"), endDate: day("2026-12-31"), ...extra },
    }))
  const send = (id: string, stageList: unknown[]) =>
    call(submit.POST(req(`/api/v1/contracts/${id}/submit-for-approval`, "POST", { stages: stageList }), ctx(id)))
  const decide = (id: string, order: number, decision: "approve" | "reject" = "approve") =>
    call(approvals.POST(req(`/api/v1/contracts/${id}/approvals/${order}`, "POST", { decision }), { params: Promise.resolve({ id, order: String(order) }) }))
  const chain = (id: string) => bypass(() => prisma.contractApprovalStage.findMany({
    where: { contractId: id, status: { not: "superseded" } },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    select: { order: true, label: true, status: true, assigneeUserId: true, assigneeRole: true },
  }))
  /** The titles of what `userId` was told about a contract, oldest first. */
  const told = (userId: string, contractId: string): Promise<string[]> =>
    bypass(() => prisma.notification.findMany({ where: { userId, entityType: "contract", entityId: contractId }, orderBy: { createdAt: "asc" }, select: { title: true } }))
      .then((rows: Array<{ title: string }>) => rows.map((r) => r.title))
  /** A notice's title in any of the three languages: who reads which is the recipient's own setting. */
  const titles = (event: "approval_requested" | "approved" | "rejected", contractTitle: string) =>
    ["az", "ru", "en"].map((locale) => noticeText.contractEventNotice(locale as "az", event, { contract: contractTitle }).title)
  const journal = (id: string) => bypass(() => prisma.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "desc" } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-safety-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    contract = await import("@/app/api/v1/contracts/[id]/route")
    contracts = await import("@/app/api/v1/contracts/route")
    body = await import("@/app/api/v1/contracts/[id]/body/route")
    submit = await import("@/app/api/v1/contracts/[id]/submit-for-approval/route")
    approvals = await import("@/app/api/v1/contracts/[id]/approvals/[order]/route")
    amend = await import("@/app/api/v1/contracts/[id]/amend/route")
    noticeText = await import("@/lib/contract-lifecycle/notification-text")

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Tenant", slug: ORG, modules: { crm: true, contracts: true } } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "a@safe.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "m@safe.test", name: "Menecer", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: MANAGER_2, organizationId: ORG, email: "m2@safe.test", name: "Rəhbər", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "s@safe.test", name: "Satıcı", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: SALES_2, organizationId: ORG, email: "s2@safe.test", name: "Satıcı 2", passwordHash: "x", role: "sales" } })
      const base = { organizationId: ORG, valueAmount: 120_000, currency: "AZN", startDate: new Date("2026-01-01T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z") }
      await prisma.contract.create({ data: { ...base, id: SIGNED, contractNumber: "DG-1", title: "Signed", status: "active", signedAt: new Date("2026-01-01T00:00:00Z"), signedBy: "esign:env-old" } })
      await prisma.contractVersion.create({ data: { organizationId: ORG, contractId: SIGNED, versionNo: 1, renderedBody: "signed text", contentHash: "h1", source: "esign", isCanonicalSigned: true, createdBy: ADMIN } })
      await prisma.contract.create({ data: { ...base, id: DRAFT, contractNumber: "DG-2", title: "Draft", status: "draft" } })
      await prisma.contract.create({ data: { ...base, id: APPROVED, contractNumber: "DG-3", title: "Approved", status: "approved" } })
      await prisma.contract.create({ data: { ...base, id: PENDING, contractNumber: "DG-4", title: "Pending", status: "pending_approval", renderedBody: "<p>old</p>", bodyHtml: "<p>old</p>", currentApprovalStage: 1 } })
      for (const [id, status] of [[APPROVED, "approved"], [PENDING, "pending"]] as const) {
        await prisma.contractApprovalStage.create({ data: { organizationId: ORG, contractId: id, order: 1, label: "Hüquq", assigneeUserId: ADMIN, status } })
      }
      await prisma.esignEnvelope.create({ data: { id: "env-safe-out", organizationId: ORG, contractId: APPROVED, subject: "İmza", status: "sent", sentAt: new Date() } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("a signed contract is not deleted, and its signed version stays; a draft is", async () => {
    as(ADMIN, "admin")
    expect(await call(contract.DELETE(req(`/api/v1/contracts/${SIGNED}`, "DELETE"), ctx(SIGNED)))).toMatchObject({ status: 409, body: { code: "CONTRACT_DELETE_LOCKED" } })
    expect(await read(SIGNED)).not.toBeNull()
    expect(await bypass(() => prisma.contractVersion.count({ where: { contractId: SIGNED } }))).toBe(1)
    expect((await call(contract.DELETE(req(`/api/v1/contracts/${DRAFT}`, "DELETE"), ctx(DRAFT)))).status).toBe(200)
    expect(await read(DRAFT)).toBeNull()
  })

  it("an approved amount changes only with the return to draft, and then the approval starts over", async () => {
    as(MANAGER, "manager")
    expect(await call(contract.PUT(req(`/api/v1/contracts/${APPROVED}`, "PUT", { valueAmount: 125_000 }), ctx(APPROVED))))
      .toMatchObject({ status: 409, body: { code: "REAPPROVAL_REQUIRED", fields: ["valueAmount"] } })
    expect(Number((await read(APPROVED)).valueAmount)).toBe(120_000)
    // a change that is not a term goes through as before
    expect((await call(contract.PUT(req(`/api/v1/contracts/${APPROVED}`, "PUT", { notes: "Qeyd" }), ctx(APPROVED)))).status).toBe(200)
    expect((await read(APPROVED)).status).toBe("approved")

    const res = await call(contract.PUT(req(`/api/v1/contracts/${APPROVED}`, "PUT", { valueAmount: 125_000, confirmReapproval: true }), ctx(APPROVED)))
    expect(res).toMatchObject({ status: 200, body: { returnedToDraft: true } })
    expect(await read(APPROVED)).toMatchObject({ status: "draft", currentApprovalStage: null })
    expect(Number((await read(APPROVED)).valueAmount)).toBe(125_000)
    expect(await stages(APPROVED)).toEqual(["superseded"])
    expect(await bypass(() => prisma.esignEnvelope.findUniqueOrThrow({ where: { id: "env-safe-out" }, select: { status: true, voidReason: true } })))
      .toEqual({ status: "voided", voidReason: "contract_changed" })
    const audit = await bypass(() => prisma.auditLog.findMany({ where: { entityId: APPROVED }, orderBy: { createdAt: "desc" }, take: 1 }))
    expect(audit[0]).toMatchObject({ userId: MANAGER, newValue: { status: "draft", reason: "reapproval_required" } })
  })

  it("a changed text of a contract in approval sends it back to draft too", async () => {
    as(MANAGER, "manager")
    const res = await call(body.PUT(req(`/api/v1/contracts/${PENDING}/body`, "PUT", { bodyHtml: "<p>new terms</p>" }), ctx(PENDING)))
    expect(res).toMatchObject({ status: 200, body: { data: { versionMinted: true, returnedToDraft: true } } })
    expect(await read(PENDING)).toMatchObject({ status: "draft", currentApprovalStage: null })
    expect(await stages(PENDING)).toEqual(["superseded"])
  })

  it("a signed contract's dates change only by an administrator, and the log names who", async () => {
    as(MANAGER, "manager")
    expect(await call(contract.PUT(req(`/api/v1/contracts/${SIGNED}`, "PUT", { endDate: "2027-12-31" }), ctx(SIGNED))))
      .toMatchObject({ status: 403, body: { code: "SIGNED_EDIT_ADMIN_ONLY", fields: ["endDate"] } })
    expect((await call(contract.PUT(req(`/api/v1/contracts/${SIGNED}`, "PUT", { notes: "ok" }), ctx(SIGNED)))).status).toBe(200)
    as(ADMIN, "admin")
    expect((await call(contract.PUT(req(`/api/v1/contracts/${SIGNED}`, "PUT", { endDate: "2027-12-31" }), ctx(SIGNED)))).status).toBe(200)
    expect((await read(SIGNED)).status).toBe("active")
    const audit = await bypass(() => prisma.auditLog.findMany({ where: { entityId: SIGNED }, orderBy: { createdAt: "desc" }, take: 1 }))
    expect(audit[0]).toMatchObject({ userId: ADMIN, oldValue: { endDate: { old: "2026-12-31", new: "2027-12-31" } } })
  })

  it("one number, one contract: a second is refused in a code, not a 500", async () => {
    as(ADMIN, "admin")
    expect(await call(contracts.POST(req("/api/v1/contracts", "POST", { contractNumber: "DG-1", title: "Again", status: "draft" }))))
      .toMatchObject({ status: 409, body: { code: "CONTRACT_NUMBER_TAKEN" } })
    expect(await call(contract.PUT(req(`/api/v1/contracts/${APPROVED}`, "PUT", { contractNumber: "DG-1" }), ctx(APPROVED))))
      .toMatchObject({ status: 409, body: { code: "CONTRACT_NUMBER_TAKEN" } })
    const { freeContractNumber } = await import("@/lib/clm/contract-safety")
    expect(await rls.runWithTenant(ORG, () => freeContractNumber(prisma, ORG, "DG-1"))).toBe("DG-1-2")
  })
  // ── Audit 2026-12-05 ────────────────────────────────────────────────────────────────────────────

  it("whoever sent a contract for approval does not decide it; another manager does, and an administrator may decide their own", async () => {
    await make("ctr-own-1", "OWN-1", "draft", { createdBy: MANAGER })
    as(MANAGER, "manager")
    expect((await send("ctr-own-1", [{ label: "Rəhbər", assigneeRole: "manager" }])).status).toBe(200)
    // who submitted is the journal row of the submit — written with the chain, not after it
    expect((await journal("ctr-own-1"))[0]).toMatchObject({ userId: MANAGER, action: "update", newValue: { status: "pending_approval" } })

    for (const decision of ["approve", "reject"] as const) {
      expect(await decide("ctr-own-1", 1, decision)).toMatchObject({ status: 403, body: { code: "OWN_CONTRACT_APPROVAL" } })
    }
    expect((await read("ctr-own-1")).status).toBe("pending_approval")
    expect(await stages("ctr-own-1")).toEqual(["pending"])

    as(MANAGER_2, "manager")
    expect(await decide("ctr-own-1", 1)).toMatchObject({ status: 200, body: { data: { chainApproved: true } } })
    expect((await read("ctr-own-1")).status).toBe("approved")

    // the simple view's «approve my own draft»: an administrator sends and approves
    await make("ctr-own-2", "OWN-2", "draft", { createdBy: ADMIN })
    as(ADMIN, "admin")
    expect((await send("ctr-own-2", [{ label: "Direktor", assigneeRole: "admin" }])).status).toBe(200)
    expect(await decide("ctr-own-2", 1)).toMatchObject({ status: 200, body: { data: { chainApproved: true } } })
  })

  it("a stage is assigned to a role of the CRM; its approver decides without the right to edit contracts, and the next level and the author are told", async () => {
    await make("ctr-role-1", "ROLE-1", "draft", { createdBy: SALES_2 })
    as(MANAGER, "manager")
    // «director» is a role nobody carries: such a stage could be decided only by an administrator
    expect(await send("ctr-role-1", [{ label: "Direktor", assigneeRole: "director" }])).toMatchObject({ status: 400, body: { code: "ASSIGNEE_ROLE_INVALID" } })
    expect(await send("ctr-role-1", [{ label: "Direktor", approvers: [{ assigneeRole: "member" }] }])).toMatchObject({ status: 400, body: { code: "ASSIGNEE_ROLE_INVALID" } })
    expect((await read("ctr-role-1")).status).toBe("draft")
    expect(await chain("ctr-role-1")).toEqual([])

    expect((await send("ctr-role-1", [{ label: "Satış", assigneeRole: "sales" }, { label: "Son baxış" }])).status).toBe(200)
    const title = "Müqavilə ROLE-1"

    // a sales person only reads contracts (permissions.ts) and is the approver of the first level
    as(SALES, "sales")
    expect(await decide("ctr-role-1", 1)).toMatchObject({ status: 200, body: { data: { levelComplete: true, nextPendingOrder: 2, chainApproved: false } } })
    // the second level names nobody: the admins and managers are told it waits for them
    for (const reader of [ADMIN, MANAGER_2]) {
      const heard = await told(reader, "ctr-role-1")
      expect(heard.filter((t) => titles("approval_requested", title).includes(t)).length, `${reader} told of level 2`).toBeGreaterThanOrEqual(1)
    }
    // …and it is not the sales person's to decide: nobody named them, and they do not edit contracts
    expect((await decide("ctr-role-1", 2)).status).toBe(403)
    expect((await read("ctr-role-1")).status).toBe("pending_approval")

    as(MANAGER_2, "manager")
    expect(await decide("ctr-role-1", 2)).toMatchObject({ status: 200, body: { data: { chainApproved: true } } })
    // the author is neither an administrator nor a manager, and is the one waiting for the answer
    expect((await told(SALES_2, "ctr-role-1")).some((t) => titles("approved", title).includes(t))).toBe(true)
    // a sales person who has nothing to do with the contract hears nothing
    expect(await told(SALES, "ctr-role-1")).toEqual([])
  })

  it("the next level's named approver is told, and a rejection reaches the author", async () => {
    await make("ctr-next-1", "NEXT-1", "draft", { createdBy: SALES_2 })
    as(MANAGER, "manager")
    expect((await send("ctr-next-1", [{ label: "Rəhbər", assigneeUserId: MANAGER_2 }, { label: "Satış", assigneeUserId: SALES }])).status).toBe(200)
    as(MANAGER_2, "manager")
    expect((await decide("ctr-next-1", 1)).status).toBe(200)
    const title = "Müqavilə NEXT-1"
    expect((await told(SALES, "ctr-next-1")).some((t) => titles("approval_requested", title).includes(t))).toBe(true)
    as(SALES, "sales")
    expect(await decide("ctr-next-1", 2, "reject")).toMatchObject({ status: 200, body: { data: { chainRejected: true } } })
    expect((await told(SALES_2, "ctr-next-1")).some((t) => titles("rejected", title).includes(t))).toBe(true)
  })

  it("a rule's stage is not replaced by a submitted stage of the same name, and the simple view applies no rules", async () => {
    await bypass(async () => {
      await prisma.organization.update({ where: { id: ORG }, data: { settings: { contracts: { simpleView: false } } } })
      await prisma.contractApprovalRule.create({
        data: {
          organizationId: ORG,
          name: "Hüquqşünas mütləqdir",
          conditions: [],
          actions: { create: [{ actionType: "add_stage", stageLabel: "Hüquq", assigneeUserId: ADMIN }] },
        },
      })
    })
    try {
      await make("ctr-rule-1", "RULE-1", "draft")
      as(MANAGER, "manager")
      // the submitter names a colleague under the very label the rule adds
      expect((await send("ctr-rule-1", [{ label: "Hüquq", assigneeUserId: MANAGER_2 }])).status).toBe(200)
      const full = await chain("ctr-rule-1")
      expect(full.map((s: { label: string }) => s.label)).toEqual(["Hüquq", "Hüquq"])
      // the rule's own approver is in the chain — it used to come out as the submitter's colleague twice
      expect(full.map((s: { assigneeUserId: string | null }) => s.assigneeUserId).sort()).toEqual([ADMIN, MANAGER_2].sort())

      // the simple view (no setting — on): one press, one stage, no rules
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: {} } }))
      await make("ctr-rule-2", "RULE-2", "draft")
      expect((await send("ctr-rule-2", [{ label: "Direktor", assigneeRole: "admin" }])).status).toBe(200)
      expect((await chain("ctr-rule-2")).map((s: { label: string }) => s.label)).toEqual(["Direktor"])
    } finally {
      await bypass(async () => {
        await prisma.contractApprovalRule.deleteMany({ where: { organizationId: ORG } })
        await prisma.organization.update({ where: { id: ORG }, data: { settings: {} } })
      })
    }
  })

  it("the other side and the number are terms: approved — back to draft, signed — the administrator's, and the journal names both sides", async () => {
    await bypass(async () => {
      await prisma.company.create({ data: { id: "co-safe-a", organizationId: ORG, name: "Alfa MMC" } })
      await prisma.company.create({ data: { id: "co-safe-b", organizationId: ORG, name: "Beta MMC" } })
    })
    await make("ctr-party-1", "PARTY-1", "approved", { companyId: "co-safe-a" })
    await make("ctr-party-2", "PARTY-2", "active", { companyId: "co-safe-a", signedAt: day("2026-01-01"), signedBy: "paper:x" })
    const put = (id: string, payload: unknown) => call(contract.PUT(req(`/api/v1/contracts/${id}`, "PUT", payload), ctx(id)))

    as(MANAGER, "manager")
    expect(await put("ctr-party-1", { companyId: "co-safe-b" })).toMatchObject({ status: 409, body: { code: "REAPPROVAL_REQUIRED", fields: ["companyId"] } })
    expect(await put("ctr-party-1", { contractNumber: "PARTY-1A" })).toMatchObject({ status: 409, body: { code: "REAPPROVAL_REQUIRED", fields: ["contractNumber"] } })
    // the same party sent again is not a change of the party, and the title stays free
    expect((await put("ctr-party-1", { companyId: "co-safe-a", contractNumber: "PARTY-1", title: "Yeni ad" })).status).toBe(200)
    expect(await bypass(() => prisma.contract.findUnique({ where: { id: "ctr-party-1" }, select: { status: true, companyId: true, contractNumber: true } })))
      .toEqual({ status: "approved", companyId: "co-safe-a", contractNumber: "PARTY-1" })

    expect(await put("ctr-party-1", { companyId: "co-safe-b", confirmReapproval: true })).toMatchObject({ status: 200, body: { returnedToDraft: true } })
    expect(await bypass(() => prisma.contract.findUnique({ where: { id: "ctr-party-1" }, select: { status: true, companyId: true } })))
      .toEqual({ status: "draft", companyId: "co-safe-b" })
    expect((await journal("ctr-party-1"))[0]).toMatchObject({ userId: MANAGER, oldValue: { counterparty: { old: "Alfa MMC", new: "Beta MMC" } } })

    // signed: nobody but an administrator re-points it or renumbers it
    expect(await put("ctr-party-2", { companyId: "co-safe-b" })).toMatchObject({ status: 403, body: { code: "SIGNED_EDIT_ADMIN_ONLY", fields: ["companyId"] } })
    expect(await put("ctr-party-2", { contractNumber: "PARTY-2A" })).toMatchObject({ status: 403, body: { code: "SIGNED_EDIT_ADMIN_ONLY", fields: ["contractNumber"] } })
    expect(await bypass(() => prisma.contract.findUnique({ where: { id: "ctr-party-2" }, select: { companyId: true, contractNumber: true } })))
      .toEqual({ companyId: "co-safe-a", contractNumber: "PARTY-2" })
    as(ADMIN, "admin")
    expect((await put("ctr-party-2", { companyId: "co-safe-b", contractNumber: "PARTY-2A" })).status).toBe(200)
    expect((await journal("ctr-party-2"))[0]).toMatchObject({
      userId: ADMIN,
      oldValue: { counterparty: { old: "Alfa MMC", new: "Beta MMC" }, contractNumber: { old: "PARTY-2", new: "PARTY-2A" } },
    })
  })

  it("/amend asks what the editor asks: a signed text is the administrator's, and the editor's copy does not contradict the new text", async () => {
    await make("ctr-amend-1", "AMEND-1", "active", { signedAt: day("2026-01-01"), signedBy: "paper:x", renderedBody: "imzalanmış mətn", bodyHtml: "<p>imzalanmış mətn</p>" })
    const post = (payload: unknown) => call(amend.POST(req("/api/v1/contracts/ctr-amend-1/amend", "POST", payload), ctx("ctr-amend-1")))
    const text = () => bypass(() => prisma.contract.findUnique({ where: { id: "ctr-amend-1" }, select: { renderedBody: true, bodyHtml: true } }))

    as(MANAGER, "manager")
    expect(await post({ renderedBody: "başqa mətn" })).toMatchObject({ status: 403, body: { code: "SIGNED_EDIT_ADMIN_ONLY" } })
    expect(await text()).toEqual({ renderedBody: "imzalanmış mətn", bodyHtml: "<p>imzalanmış mətn</p>" })
    expect(await bypass(() => prisma.contractVersion.count({ where: { contractId: "ctr-amend-1" } }))).toBe(0)
    // the editor's ceiling, 1 MB
    expect((await post({ renderedBody: "x".repeat(1_000_001) })).status).toBe(400)

    as(ADMIN, "admin")
    expect((await post({ renderedBody: "düzəliş edilmiş mətn" })).status).toBeLessThan(300)
    // the rich copy is cleared: the editor seeds itself from the text again instead of showing the old words
    expect(await text()).toEqual({ renderedBody: "düzəliş edilmiş mətn", bodyHtml: null })
  })

  it("a contract with a signed document or an invoice that went out is not deleted; its never-sent draft invoices go with it, and the journal names who", async () => {
    const del = (id: string) => call(contract.DELETE(req(`/api/v1/contracts/${id}`, "DELETE"), ctx(id)))
    const document = (id: string, contractId: string, status: string) => prisma.contractDocument.create({
      data: { id, organizationId: ORG, contractId, kind: "price_protocol", number: 1, status, documentDate: day("2026-02-01"), ...(status === "signed" ? { signedAt: day("2026-02-02") } : {}) },
    })
    const invoice = (id: string, contractId: string, status: string, extra: Record<string, unknown> = {}) => prisma.invoice.create({
      data: { id, organizationId: ORG, invoiceNumber: id.toUpperCase(), title: id, status, contractId, totalAmount: 118, balanceDue: 118, ...extra },
    })
    for (const [id, number] of [["ctr-del-1", "DEL-1"], ["ctr-del-2", "DEL-2"], ["ctr-del-3", "DEL-3"], ["ctr-del-4", "DEL-4"], ["ctr-del-5", "DEL-5"]] as const) {
      await make(id, number, "draft")
    }
    await bypass(async () => {
      await document("doc-del-1", "ctr-del-1", "signed")
      await document("doc-del-2", "ctr-del-2", "in_signing")
      await invoice("inv-del-3", "ctr-del-3", "sent", { sentAt: new Date() })
      // a draft that was mailed once is not «never sent»
      await invoice("inv-del-4", "ctr-del-4", "draft", { sentAt: new Date() })
      await document("doc-del-5", "ctr-del-5", "draft")
      await invoice("inv-del-5-draft", "ctr-del-5", "draft")
      await invoice("inv-del-5-cancelled", "ctr-del-5", "cancelled")
      await prisma.paymentRegistryEntry.create({
        data: { organizationId: ORG, direction: "incoming", amount: 1, counterpartyName: "Alfa", sourceType: "invoice_payment", sourceId: "pay-x", invoiceId: "inv-del-5-draft", paymentDate: new Date() },
      })
    })

    as(ADMIN, "admin")
    expect(await del("ctr-del-1")).toMatchObject({ status: 409, body: { code: "CONTRACT_HAS_SIGNED_DOCUMENTS" } })
    expect(await del("ctr-del-2")).toMatchObject({ status: 409, body: { code: "CONTRACT_HAS_SIGNED_DOCUMENTS" } })
    expect(await del("ctr-del-3")).toMatchObject({ status: 409, body: { code: "CONTRACT_HAS_INVOICES" } })
    expect(await del("ctr-del-4")).toMatchObject({ status: 409, body: { code: "CONTRACT_HAS_INVOICES" } })
    for (const id of ["ctr-del-1", "ctr-del-2", "ctr-del-3", "ctr-del-4"]) expect(await read(id), id).not.toBeNull()
    expect(await bypass(() => prisma.contractDocument.count({ where: { id: { in: ["doc-del-1", "doc-del-2"] } } }))).toBe(2)
    expect(await bypass(() => prisma.invoice.findMany({ where: { id: { in: ["inv-del-3", "inv-del-4"] } }, select: { contractId: true }, orderBy: { id: "asc" } })))
      .toEqual([{ contractId: "ctr-del-3" }, { contractId: "ctr-del-4" }])

    expect(await del("ctr-del-5")).toMatchObject({ status: 200, body: { data: { deleted: "ctr-del-5", draftInvoicesDeleted: 1 } } })
    expect(await read("ctr-del-5")).toBeNull()
    // the draft invoice went with the contract, with its row of the payments registry; the cancelled one is history
    expect(await bypass(() => prisma.invoice.findMany({ where: { id: { startsWith: "inv-del-5" } }, select: { id: true, contractId: true } })))
      .toEqual([{ id: "inv-del-5-cancelled", contractId: null }])
    expect(await bypass(() => prisma.paymentRegistryEntry.count({ where: { invoiceId: "inv-del-5-draft" } }))).toBe(0)
    expect((await journal("ctr-del-5"))[0]).toMatchObject({ userId: ADMIN, action: "delete", newValue: { draftInvoicesDeleted: 1 } })
  })

  it("the list is bounded, and a contract made through the API has an author and readable dates", async () => {
    as(MANAGER, "manager")
    const list = (query: string) => call(contracts.GET(req(`/api/v1/contracts${query}`, "GET")))
    expect(await list("?limit=abc&page=-3")).toMatchObject({ status: 200, body: { data: { page: 1, limit: 50 } } })
    expect(await list("?limit=0")).toMatchObject({ status: 200, body: { data: { limit: 1 } } })
    expect(await list("?limit=1000000")).toMatchObject({ status: 200, body: { data: { limit: 500 } } })

    const post = (payload: unknown) => call(contracts.POST(req("/api/v1/contracts", "POST", payload)))
    expect(await post({ contractNumber: "API-1", title: "API", startDate: "not a date" })).toMatchObject({ status: 400, body: { code: "INVALID_DATE" } })
    expect(await post({ contractNumber: "API-1", title: "API", startDate: "2026-06-01", endDate: "2026-05-01" })).toMatchObject({ status: 400, body: { code: "END_BEFORE_START" } })
    expect((await post({ contractNumber: "API-1", title: "A".repeat(256) })).status).toBe(400)
    expect(await bypass(() => prisma.contract.count({ where: { contractNumber: "API-1" } }))).toBe(0)
    // not JSON at all
    const raw = await contracts.POST(new NextRequest("http://localhost:3000/api/v1/contracts", { method: "POST", body: "{not json", headers: { "content-type": "application/json" } }))
    expect(raw.status).toBe(400)

    expect((await post({ contractNumber: "API-1", title: "API", startDate: "2026-06-01", endDate: "2027-05-31" })).status).toBeLessThan(300)
    expect(await bypass(() => prisma.contract.findFirst({ where: { contractNumber: "API-1" }, select: { createdBy: true, status: true } })))
      .toEqual({ createdBy: MANAGER, status: "draft" })
  })

  // An envelope made and never sent — the sending refused half-way, the dialog closed — stayed «created»
  // for ever, and while it did every edit of the text answered «a signature is in progress»
  // (lifecycle audit 2026-12-05). Nobody holds a link to it and no text is bound to it before it is sent.
  it("an envelope made and never sent does not close the contract's text; one out for signature does", async () => {
    await make("ctr-text-held", "TXT-1", "draft", { renderedBody: "Bənd 1. Köhnə mətn.", createdBy: MANAGER })
    await bypass(() => prisma.esignEnvelope.create({ data: { id: "env-never-sent", organizationId: ORG, contractId: "ctr-text-held", subject: "Müqavilə TXT-1", status: "created" } }))
    as(MANAGER, "manager")
    const edit = (html: string) => call(body.PUT(req("/api/v1/contracts/ctr-text-held/body", "PUT", { bodyHtml: html }), ctx("ctr-text-held")))
    const amendText = (text: string) => call(amend.POST(req("/api/v1/contracts/ctr-text-held/amend", "POST", { renderedBody: text }), ctx("ctr-text-held")))
    const text = async () => (await bypass(() => prisma.contract.findUnique({ where: { id: "ctr-text-held" }, select: { renderedBody: true } }))).renderedBody as string

    expect((await edit("<p>Bənd 1. Düzəldilmiş mətn.</p>")).status).toBe(200)
    expect(await text()).toContain("Düzəldilmiş mətn")
    expect((await amendText("Bənd 1. İkinci düzəliş.")).status).toBeLessThan(300)
    expect(await text()).toBe("Bənd 1. İkinci düzəliş.")

    // the same envelope once it is out for signature: somebody may be reading that text — it is held
    await bypass(() => prisma.esignEnvelope.update({ where: { id: "env-never-sent" }, data: { status: "sent", sentAt: new Date() } }))
    expect(await edit("<p>Bənd 1. Üçüncü.</p>")).toMatchObject({ status: 409, body: { code: "ENVELOPE_IN_FLIGHT" } })
    expect(await amendText("Bənd 1. Üçüncü.")).toMatchObject({ status: 409, body: { code: "ENVELOPE_IN_FLIGHT" } })
    expect(await text()).toBe("Bənd 1. İkinci düzəliş.")
  })

  // The organization's settings are one JSON value written back whole. «Вид раздела» read it, changed its
  // key and wrote it without a lock, so a change of another key landing in between was written over
  // (audit 2026-12-05). Hidden ready-made templates are such a key, and their route always locked the row.
  it("«Вид раздела» and another key of the same settings saved in the same instant: neither write loses the other", async () => {
    const viewSettings = await import("@/app/api/v1/contracts/view-settings/route")
    const starter = await import("@/app/api/v1/contract-templates/starters/[key]/route")
    const { hiddenStartersOf } = await import("@/lib/clm/template-library")
    const { contractsSimpleViewOf } = await import("@/lib/clm/simple-view")
    const settingsNow = async () => (await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))).settings
    const before = await settingsNow()
    as(ADMIN, "admin")
    const view = (simpleView: boolean) => call(viewSettings.PUT(req("/api/v1/contracts/view-settings", "PUT", { simpleView }), { params: Promise.resolve({}) } as never))
    const hide = (hidden: boolean) =>
      call(starter.PUT(req("/api/v1/contract-templates/starters/lease", "PUT", { hidden }), { params: Promise.resolve({ key: "lease" }) }))
    try {
      for (let round = 0; round < 8; round++) {
        const simpleView = round % 2 === 0
        const hidden = round % 3 !== 0
        const [a, b] = await Promise.all([view(simpleView), hide(hidden)])
        expect([a.status, b.status]).toEqual([200, 200])
        const settings = await settingsNow()
        expect({ round, simpleView: contractsSimpleViewOf(settings), hidden: hiddenStartersOf(settings).includes("lease") }).toEqual({ round, simpleView, hidden })
      }
    } finally {
      await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: before ?? {} } }))
    }
  })
})
