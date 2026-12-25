/**
 * What a payment of a CRM invoice changes, and what taking it off gives back, on a real Postgres (ERP card 030): the
 * invoice's money and state, the payment registry, the reminder chain, the notice, the loyalty points. The two functions
 * after commit are the ones a payment document of «Бухгалтерия» will call (card 036), so this is their contract.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL
const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_payment_effects_${process.pid}_${Date.now()}`
  const db = new URL(admin)
  db.pathname = `/${name}`
  process.env.DATABASE_URL = db.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, db: db.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "erp-payment-effects"
const INVOICES = "http://localhost:3000/api/v1/invoices"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

describe.skipIf(!databaseUrl)("a payment of a CRM invoice and what follows it, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let payments!: typeof import("@/app/api/v1/invoices/[id]/payments/route")
  let payment!: typeof import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
  let folder = ""

  beforeAll(async () => {
    sql(databaseUrl!, `CREATE DATABASE "${scratch!.name}"`)
    folder = mkdtempSync(path.join(tmpdir(), "erp-schema-"))
    const schema = path.join(folder, "schema.prisma")
    writeFileSync(schema, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter((one) => !/Unsupported\("vector/.test(one)).join("\n"))
    cli(["db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.db, DIRECT_URL: scratch!.db })
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    payments = await import("@/app/api/v1/invoices/[id]/payments/route")
    payment = await import("@/app/api/v1/invoices/[id]/payments/[paymentId]/route")
    await rls.runWithRlsBypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: ORG, slug: ORG, plan: "enterprise", settings: { language: "ru", timezone: "Asia/Baku", loyaltyAutoEarn: true }, modules: { crm: true, finance: true, loyalty: true } } })
      await prisma.user.create({ data: { id: "accountant", organizationId: ORG, email: "accountant@example.test", name: "accountant", passwordHash: "x", role: "admin" } })
      await prisma.loyaltyEarnRule.create({ data: { organizationId: ORG, name: "За покупку", trigger: "purchase", pointsRate: 1, isActive: true } })
    })
    session.current = { user: { id: "accountant", organizationId: ORG, role: "admin", hiddenModules: [], email: "accountant@example.test", name: "accountant" } }
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (folder) rmSync(folder, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
  }, 60_000)

  let count = 0
  /** An invoice of 118,00 to a person, with its reminder chain running. */
  const billed = async (total = 118) => {
    const id = `invoice-${++count}`
    await rls.runWithRlsBypass(async () => {
      await prisma.contact.create({ data: { id: `contact-${count}`, organizationId: ORG, fullName: `Müştəri ${count}` } })
      await prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: `INV-${count}`, title: "Xidmət", status: "sent", currency: "AZN", totalAmount: total, balanceDue: total, recipientName: "Mağaza Şərq MMC", contactId: `contact-${count}` } })
      await prisma.journey.create({ data: { id: `journey-${count}`, organizationId: ORG, name: "Xatırlatma", triggerType: "invoice", activeCount: 1 } })
      await prisma.journeyEnrollment.create({ data: { organizationId: ORG, journeyId: `journey-${count}`, invoiceId: id, status: "active" } })
    })
    return { id, contactId: `contact-${count}`, journeyId: `journey-${count}`, number: `INV-${count}` }
  }
  const pay = async (id: string, amount: number) => {
    const answer = await payments.POST(new NextRequest(`${INVOICES}/${id}/payments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount, paymentDate: "2026-02-10" }) }), { params: Promise.resolve({ id }) })
    const body = await answer.json()
    expect(answer.status, JSON.stringify(body)).toBe(201)
    return body.data.id as string
  }
  const takeOff = async (id: string, paymentId: string) =>
    (await payment.DELETE(new NextRequest(`${INVOICES}/${id}/payments/${paymentId}`, { method: "DELETE" }), { params: Promise.resolve({ id, paymentId }) })).status
  /** Everything a payment touches, as it stands now. */
  const stands = (one: Awaited<ReturnType<typeof billed>>) => rls.runWithRlsBypass(async () => {
    const invoice = await prisma.invoice.findFirst({ where: { id: one.id } })
    const registry = await prisma.paymentRegistryEntry.findMany({ where: { invoiceId: one.id }, orderBy: { createdAt: "asc" } })
    const chain = await prisma.journeyEnrollment.findFirst({ where: { invoiceId: one.id } })
    const journey = await prisma.journey.findFirst({ where: { id: one.journeyId } })
    const member = await prisma.loyaltyAccount.findFirst({ where: { contactId: one.contactId } })
    return {
      money: [Number(invoice.paidAmount), Number(invoice.balanceDue), invoice.status, invoice.paidAt !== null],
      registry: registry.map((row: { amount: unknown; direction: string; sourceType: string; counterpartyName: string }) => [Number(row.amount), row.direction, row.sourceType, row.counterpartyName]),
      chain: [chain.status, journey.activeCount, journey.completedCount], points: member?.points ?? 0,
      notices: await prisma.notification.count({ where: { entityType: "invoice", entityId: one.id } }),
    }
  })

  it("a part of the money: the invoice is partly paid, the registry has the payment, and nothing that waits for the whole sum has happened", async () => {
    const one = await billed()
    await pay(one.id, 18)
    expect(await stands(one)).toEqual({ money: [18, 100, "partially_paid", false], registry: [[18, "incoming", "invoice_payment", "Mağaza Şərq MMC"]], chain: ["active", 1, 0], points: 0, notices: 0 })
  })

  it("the rest: paid, the chain is finished, one notice, the points for the whole invoice once; taken off, the money and the points go back", async () => {
    const one = await billed()
    await pay(one.id, 18)
    const last = await pay(one.id, 100)
    await vi.waitFor(async () => expect(await stands(one)).toMatchObject({ points: 118, notices: 1 }), { timeout: 15_000, interval: 200 })
    expect(await stands(one)).toMatchObject({ money: [118, 0, "paid", true], registry: [[18], [100]].map(([sum]) => [sum, "incoming", "invoice_payment", "Mağaza Şərq MMC"]), chain: ["completed", 0, 1] })
    expect(await takeOff(one.id, last)).toBe(200)
    await vi.waitFor(async () => expect((await stands(one)).points).toBe(0), { timeout: 15_000, interval: 200 })
    expect(await stands(one)).toMatchObject({ money: [18, 100, "partially_paid", false], registry: [[18, "incoming", "invoice_payment", "Mağaza Şərq MMC"]], notices: 1 })
    expect(await takeOff(one.id, last)).toBe(404)
  })

  it("two payments at once are both in the invoice", async () => {
    const one = await billed()
    await Promise.all([pay(one.id, 50), pay(one.id, 60)])
    const { money, registry } = await stands(one)
    expect([money, registry.map(([sum]: unknown[]) => sum).sort()]).toEqual([[110, 8, "partially_paid", false], [50, 60]])
  })
})
