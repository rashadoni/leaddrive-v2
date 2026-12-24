/**
 * A lead linked to a company card, on a real Postgres (owner 2026-12-06: «я создаю лида не могу
 * привязать к компании», src/lib/leads/lead-company.ts).
 *
 * Proved through the real routes, on rows in a database:
 *  - a lead is created linked to a card, takes the card's name, and the company's «Лиды» lists it;
 *  - the link is changed and taken off on the lead; taking it off keeps the name;
 *  - another organization's company is refused, nothing written;
 *  - conversion gives the deal and the contact the card the person chose, the card the lead is linked
 *    to, or a company found or made by a typed name — and the lead keeps the card it was converted with;
 *  - a role that does not see the lead's company field does not see the link, cannot change it, and
 *    cannot list a company's leads.
 *
 * Runs on CRM_LIST_VIEW_TEST_DATABASE_URL, in the same CI step as the list-view gate.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CRM_LIST_VIEW_TEST_DATABASE_URL
if (!adminUrl && process.env.CRM_LIST_VIEW_DB_GATE === "required") {
  throw new Error("CRM_LIST_VIEW_TEST_DATABASE_URL is required by the CRM list view database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || "lead-company-link-test-secret"
  const admin = process.env.CRM_LIST_VIEW_TEST_DATABASE_URL
  if (!admin) return null
  const name = `lead_company_link_${process.pid}`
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
const ORG = "org-leadco"
const OTHER_ORG = "org-leadco-other"
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")

function prismaCli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`)
}

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const stripped = schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  if (stripped === schema) throw new Error("no pgvector column found — this workaround can be deleted")
  const directory = mkdtempSync(path.join(tmpdir(), "lead-company-link-schema-"))
  const file = path.join(directory, "schema.prisma")
  writeFileSync(file, stripped)
  return file
}

function signIn(role: string) {
  session.current = { user: { id: `${role}-${ORG}`, organizationId: ORG, role, email: `${role}@${ORG}.test`, name: role } }
}

const request = (url: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
})

const pgDescribe = scratch ? describe : describe.skip

pgDescribe("a lead linked to a company card on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  let leads!: typeof import("@/app/api/v1/leads/route")
  let lead!: typeof import("@/app/api/v1/leads/[id]/route")
  let convert!: typeof import("@/app/api/v1/leads/[id]/convert/route")
  let nurId = ""
  let pashaId = ""
  let theirsId = ""

  const params = (id: string) => ({ params: Promise.resolve({ id }) })
  const call = async (res: Response) => ({ status: res.status, body: await res.json() })
  const create = async (body: Record<string, unknown>) => call(await leads.POST(request("/api/v1/leads", "POST", body)))
  const update = async (id: string, body: Record<string, unknown>) => call(await lead.PUT(request(`/api/v1/leads/${id}`, "PUT", body), params(id)))
  const read = async (id: string) => call(await lead.GET(request(`/api/v1/leads/${id}`), params(id)))
  const ofCompany = async (companyId: string) => call(await leads.GET(request(`/api/v1/leads?companyId=${companyId}&includeConverted=true`)))
  const convertLead = async (id: string, body: Record<string, unknown>) =>
    call(await convert.POST(request(`/api/v1/leads/${id}/convert`, "POST", body), params(id)))
  const row = (id: string) => bypass(() => prisma.lead.findUniqueOrThrow({ where: { id } }))
  const dealOf = (title: string) => bypass(async () => {
    const deal = await prisma.deal.findFirstOrThrow({ where: { organizationId: ORG, name: title } })
    const contact = await prisma.contact.findUniqueOrThrow({ where: { id: deal.contactId! } })
    return { deal, contact }
  })

  beforeAll(async () => {
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `CREATE DATABASE "${scratch!.name}"`)
    prismaCli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.url })
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass
    leads = await import("@/app/api/v1/leads/route")
    lead = await import("@/app/api/v1/leads/[id]/route")
    convert = await import("@/app/api/v1/leads/[id]/convert/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER_ORG]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, modules: { crm: true, sales: true } } })
        for (const role of ["admin", "sales", "manager"]) {
          await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.test`, name: role, passwordHash: "-", role } })
        }
      }
      const pipeline = await prisma.pipeline.create({ data: { organizationId: ORG, name: "Sales", isDefault: true } })
      for (const [sortOrder, name] of ["LEAD", "QUALIFIED"].entries()) {
        await prisma.pipelineStage.create({ data: { organizationId: ORG, pipelineId: pipeline.id, name, displayName: name, sortOrder, probability: 10 + sortOrder * 15 } })
      }
      nurId = (await prisma.company.create({ data: { organizationId: ORG, name: "Nur Ticarət MMC" } })).id
      pashaId = (await prisma.company.create({ data: { organizationId: ORG, name: "Paşa Holding" } })).id
      theirsId = (await prisma.company.create({ data: { organizationId: OTHER_ORG, name: "Their Company" } })).id
      // The manager role may not see a lead's company in this organization.
      await prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "lead", fieldName: "companyName", access: "hidden" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (scratch) prismaCli(["db", "execute", "--url", adminUrl!, "--stdin"], process.env, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE);`)
  }, 60_000)

  beforeEach(() => signIn("admin"))

  it("creates a lead linked to a card, with the card's name, and the company lists it", async () => {
    const created = await create({ contactName: "Rauf Zeynalov", companyName: "nur ticaret", companyId: nurId })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const stored = await row(created.body.data.id)
    expect(stored).toMatchObject({ companyId: nurId, companyName: "Nur Ticarət MMC" })

    const shown = await read(stored.id)
    expect(shown.body.data.company).toEqual({ id: nurId, name: "Nur Ticarət MMC" })

    const listed = await ofCompany(nurId)
    expect(listed.body.data.leads.map((l: { id: string }) => l.id)).toEqual([stored.id])
    expect((await ofCompany(pashaId)).body.data.leads).toEqual([])
  })

  it("refuses another organization's company and writes nothing", async () => {
    const before = await bypass(() => prisma.lead.count({ where: { organizationId: ORG } }))
    const created = await create({ contactName: "Someone", companyId: theirsId })
    expect(created.status).toBe(400)
    expect(created.body.code).toBe("company_not_found")
    expect(await bypass(() => prisma.lead.count({ where: { organizationId: ORG } }))).toBe(before)

    const plain = await create({ contactName: "Aynur", companyName: "Paşa" })
    const refused = await update(plain.body.data.id, { companyId: theirsId })
    expect(refused.status).toBe(400)
    expect(await row(plain.body.data.id)).toMatchObject({ companyId: null, companyName: "Paşa" })
  })

  it("links, changes and takes off the card on an existing lead; taking it off keeps the name", async () => {
    const plain = await create({ contactName: "Leyla", companyName: "Pasha" })
    const id = plain.body.data.id
    expect((await update(id, { companyId: pashaId })).status).toBe(200)
    expect(await row(id)).toMatchObject({ companyId: pashaId, companyName: "Paşa Holding" })

    expect((await update(id, { companyId: null })).status).toBe(200)
    expect(await row(id)).toMatchObject({ companyId: null, companyName: "Paşa Holding" })
  })

  it("converts with the card chosen in the dialog, over the lead's own", async () => {
    const created = await create({ contactName: "Kamran", email: "kamran@nur.az", companyId: nurId })
    const id = created.body.data.id
    const converted = await convertLead(id, { dealTitle: "Kamran deal", companyId: pashaId })
    expect(converted.status, JSON.stringify(converted.body)).toBe(201)
    const { deal, contact } = await dealOf("Kamran deal")
    expect(deal.companyId).toBe(pashaId)
    expect(contact.companyId).toBe(pashaId)
    expect(await row(id)).toMatchObject({ status: "converted", companyId: pashaId, companyName: "Paşa Holding" })
  })

  it("converts with the linked card when nothing is chosen — even if the name was typed differently", async () => {
    const created = await create({ contactName: "Nigar", email: "nigar@nur.az", companyId: nurId })
    const id = created.body.data.id
    expect((await convertLead(id, { dealTitle: "Nigar deal" })).status).toBe(201)
    const { deal, contact } = await dealOf("Nigar deal")
    expect([deal.companyId, contact.companyId]).toEqual([nurId, nurId])
  })

  it("a typed name finds the company by that name, else makes it, and the lead keeps it", async () => {
    const first = await create({ contactName: "Elvin", email: "elvin@x.az", companyName: "Old Name" })
    expect((await convertLead(first.body.data.id, { dealTitle: "Elvin deal", createCompany: true, companyName: "paşa holding" })).status).toBe(201)
    expect((await dealOf("Elvin deal")).deal.companyId).toBe(pashaId)
    expect(await row(first.body.data.id)).toMatchObject({ companyId: pashaId })

    const second = await create({ contactName: "Samir", email: "samir@x.az", companyName: "Brand New Ltd" })
    expect((await convertLead(second.body.data.id, { dealTitle: "Samir deal" })).status).toBe(201)
    const made = await bypass(() => prisma.company.findMany({ where: { organizationId: ORG, name: "Brand New Ltd" } }))
    expect(made).toHaveLength(1)
    expect(await row(second.body.data.id)).toMatchObject({ companyId: made[0].id })

    const none = await create({ contactName: "Tural", email: "tural@x.az", companyId: nurId })
    expect((await convertLead(none.body.data.id, { dealTitle: "Tural deal", createCompany: false })).status).toBe(201)
    expect((await dealOf("Tural deal")).deal.companyId).toBeNull()
  })

  it("the deal starts in the organization's currency, the WhatsApp number is the contact's, and the lead leads to its deal", async () => {
    await bypass(() => prisma.organization.update({ where: { id: ORG }, data: { settings: { invoice: { defaultCurrency: "EUR" } } } }))
    const created = await create({ contactName: "Nazmiyə", phoneWhatsApp: "+994501112233", estimatedValue: 900 })
    const id = created.body.data.id
    expect((await read(id)).body.data.convertedDeal).toBeNull()
    const converted = await convertLead(id, { dealTitle: "Nazmiyə deal" })
    expect(converted.status, JSON.stringify(converted.body)).toBe(201)
    const { deal, contact } = await dealOf("Nazmiyə deal")
    expect(converted.body.data.deal.id).toBe(deal.id)
    expect(deal.currency).toBe("EUR")
    expect(contact.phone).toBe("+994501112233")

    // The journal row is written after the answer.
    await vi.waitFor(async () => {
      expect((await read(id)).body.data.convertedDeal).toEqual({ id: deal.id, name: "Nazmiyə deal" })
    })
    await bypass(() => prisma.deal.delete({ where: { id: deal.id } }))
    expect((await read(id)).body.data.convertedDeal).toBeNull()
  })

  it("refuses another organization's company at conversion and converts nothing", async () => {
    const created = await create({ contactName: "Orxan", email: "orxan@x.az" })
    const refused = await convertLead(created.body.data.id, { dealTitle: "Orxan deal", companyId: theirsId })
    expect(refused.status).toBe(400)
    expect(refused.body.code).toBe("company_not_found")
    expect(await row(created.body.data.id)).toMatchObject({ status: "new", companyId: null })
  })

  it("a channel lead goes to «SMM» only where the company keeps that pipeline switched on (owner 2026-12-24)", async () => {
    const pipelineOf = async (title: string) => (await dealOf(title)).deal.pipelineId
    const fromInstagram = async (contactName: string) => {
      const made = await create({ contactName, source: "instagram" })
      expect(made.status, JSON.stringify(made.body)).toBe(201)
      return made.body.data.id as string
    }
    const make = (name: string) => bypass(async () => {
      const made = await prisma.pipeline.create({ data: { organizationId: ORG, name } })
      for (const [sortOrder, stage] of ["LEAD", "QUALIFIED"].entries()) {
        await prisma.pipelineStage.create({ data: { organizationId: ORG, pipelineId: made.id, name: stage, displayName: stage, sortOrder, probability: 10 + sortOrder * 15 } })
      }
      return made.id as string
    })
    const corporate = await make("Korporativ")

    // No «SMM» in the company: the pipeline a person chose in the window is the deal's.
    const chosen = await convertLead(await fromInstagram("Aytən"), { dealTitle: "Aytən deal", dealStage: "QUALIFIED", pipelineId: corporate })
    expect(chosen.status, JSON.stringify(chosen.body)).toBe(201)
    expect(await pipelineOf("Aytən deal")).toBe(corporate)

    // It has one: the lead goes there, whatever was sent.
    const smm = await make("SMM")
    expect((await convertLead(await fromInstagram("Fidan"), { dealTitle: "Fidan deal", dealStage: "QUALIFIED", pipelineId: corporate })).status).toBe(201)
    expect(await pipelineOf("Fidan deal")).toBe(smm)

    // Switched off, it is no pipeline any more — and sending it, as the window did, is refused.
    await bypass(() => prisma.pipeline.update({ where: { id: smm }, data: { isActive: false } }))
    const id = await fromInstagram("Gülnar")
    expect((await convertLead(id, { dealTitle: "Gülnar deal", dealStage: "QUALIFIED", pipelineId: smm })).status).toBe(400)
    expect((await convertLead(id, { dealTitle: "Gülnar deal", dealStage: "QUALIFIED", pipelineId: corporate })).status).toBe(201)
    expect(await pipelineOf("Gülnar deal")).toBe(corporate)
  })

  it("a role that does not see the lead's company sees no link, cannot change it and cannot list by it", async () => {
    const created = await create({ contactName: "Hidden", companyId: nurId })
    signIn("manager")
    const shown = await read(created.body.data.id)
    expect(shown.status).toBe(200)
    expect(shown.body.data).not.toHaveProperty("companyName")
    expect(shown.body.data).not.toHaveProperty("companyId")
    expect(shown.body.data).not.toHaveProperty("company")

    const changed = await update(created.body.data.id, { companyId: pashaId })
    expect(changed.status).toBe(403)
    expect(await row(created.body.data.id)).toMatchObject({ companyId: nurId })

    expect((await ofCompany(nurId)).body.data).toMatchObject({ leads: [], total: 0 })
  })
})
