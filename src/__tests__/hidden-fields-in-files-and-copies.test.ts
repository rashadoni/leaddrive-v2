import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import ExcelJS from "exceljs"

/**
 * «Права на поля» hides a phone; the same number stood in the contact's further numbers, in an offer's PDF, in the
 * complaints file and in rows that call it `customer.phone` (2027-01-01). The real filter over the real routes.
 */
const db = vi.hoisted(() => ({ rules: [] as Array<{ entityType: string; fieldName: string; access: string }>, rows: {} as Record<string, unknown> }))
vi.mock("@/lib/prisma", () => {
  const model = (name: string) => new Proxy({}, { get: (_t, method: string) => async (args: { where?: Record<string, unknown> } = {}) => {
    if (name === "fieldPermission") return db.rules.filter((rule) => !args.where?.entityType || rule.entityType === args.where.entityType)
      .filter((rule) => !args.where?.access || rule.access === args.where.access)
    if (method === "count") return 0
    return db.rows[name] ?? (method === "findMany" ? [] : null)
  } })
  const prisma: Record<string, unknown> = new Proxy({}, { get: (_t, name: string) => name === "then" ? undefined : name.startsWith("$") ? async () => [] : model(name) })
  return { prisma, default: prisma }
})
const who = vi.hoisted(() => ({ orgId: "o", userId: "u", role: "sales", email: "", name: "" }))
vi.mock("@/lib/api-auth", () => ({
  getSession: async () => who, getOrgId: async () => who.orgId, requireAuth: async () => who, requireSessionAuth: async () => who,
  isAuthError: (value: unknown) => value instanceof Response,
}))
const printed = vi.hoisted(() => ({ lines: [] as string[] }))
vi.mock("jspdf", () => ({ default: class {
  internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 } }
  text(text: string | string[]) { printed.lines.push(...[text].flat()) }
  output() { return new ArrayBuffer(1) }
  constructor() { return new Proxy(this, { get: (target, key) => Reflect.get(target, key) ?? (() => []) }) }
} }))
vi.mock("@/lib/pdf/unicode-font", () => ({ registerUnicodeFont: () => "x" }))

import { columnsOfField, filterEntityFields, filterWritableFields, isFieldVisible } from "@/lib/field-filter"
import { fieldSight, withReachShown } from "@/lib/field-sight"
import { GET as offerPdf } from "@/app/api/v1/offers/[id]/pdf/route"
import { GET as complaints } from "@/app/api/v1/complaints/export-xlsx/route"
import { PUT as saveRules } from "@/app/api/v1/settings/field-permissions/route"

const PHONE = "+994501112233"
const hide = (...fields: Array<[string, string]>) => { db.rules = fields.map(([entityType, fieldName]) => ({ entityType, fieldName, access: "hidden" })) }
let org = 0
beforeEach(() => { who.orgId = `o${++org}`; who.role = "sales"; db.rules = []; db.rows = {}; printed.lines.length = 0 })

describe("a phone kept in a second column", () => {
  it("is hidden with the phone, and cannot be erased by a form that was not given it", () => {
    const rules = { phone: "hidden" }
    expect(filterEntityFields({ id: "c", phone: PHONE, phones: [PHONE], phoneWhatsApp: PHONE }, rules, "sales")).toEqual({ id: "c" })
    expect(filterWritableFields({ fullName: "A", phone: "", phones: [] }, rules, "sales")).toEqual({ fullName: "A" })
    expect(isFieldVisible(rules, "sales", "phones")).toBe(false)
    expect(filterEntityFields({ phones: [PHONE] }, rules, "admin")).toEqual({ phones: [PHONE] })
  })
  it("leaves every other column to its own rule", () => {
    expect(columnsOfField("phone").sort()).toEqual(["phone", "phoneWhatsApp", "phones"])
    expect(columnsOfField("email")).toEqual(["email"])
    expect(filterEntityFields({ email: "a@b", position: "x" }, { phone: "hidden" }, "sales")).toEqual({ email: "a@b", position: "x" })
  })
})

describe("files", () => {
  const offer = { id: "offer-1", offerNumber: "1", status: "draft", createdAt: new Date(), items: [], organization: { name: "We" }, currency: "AZN", totalAmount: 1, companyId: "co", contactId: "ct" }
  const people = { company: { name: "Client", address: "Street", email: "co@client.test", phone: PHONE }, contact: { fullName: "Person", email: "p@client.test", phone: PHONE } }
  const print = async () => { Object.assign(db.rows, people, { offer }); await offerPdf(new NextRequest("http://x/api/v1/offers/offer-1/pdf"), { params: Promise.resolve({ id: "offer-1" }) }); return printed.lines.join("\n") }
  it("an offer's PDF leaves out the hidden address and keeps the rest", async () => {
    hide(["company", "phone"], ["contact", "email"])
    const text = await print()
    expect(text).toContain("co@client.test")
    expect(text).not.toContain(PHONE)
    expect(text).not.toContain("p@client.test")
  })
  it("prints everything when nothing is hidden", async () => {
    expect(await print()).toContain(PHONE)
  })
  it("the complaints file has an empty cell in place of the hidden phone", async () => {
    db.rows.ticket = [{ createdAt: new Date(), source: "phone", description: "words", status: "open", priority: "high", comments: [], complaintMeta: {}, contact: { fullName: "Person", phone: PHONE } }]
    const read = async () => {
      const book = new ExcelJS.Workbook()
      await book.xlsx.load(await (await complaints(new NextRequest("http://x/api/v1/complaints/export-xlsx"))).arrayBuffer())
      return JSON.stringify(book.worksheets[0].getRow(2).values)
    }
    expect(await read()).toContain("994501112233")
    who.orgId = `o${++org}`
    hide(["contact", "phone"], ["ticket", "description"])
    const row = await read()
    expect(row).toContain("Person")
    expect(row).not.toContain("994501112233")
    expect(row).not.toContain("words")
  })
})

describe("rows that name the address themselves", () => {
  it("lose it when either record hides it, and only it", async () => {
    hide(["contact", "phone"])
    const sight = await fieldSight(who.orgId, "sales")
    const rows = { groups: [{ rows: [{ id: "i", total: 5, customer: { name: "Client", phone: PHONE, email: "a@b" } }] }] }
    expect(withReachShown(sight, rows)).toEqual({ groups: [{ rows: [{ id: "i", total: 5, customer: { name: "Client", phone: null, email: "a@b" } }] }] })
    expect(withReachShown(sight, { phone: PHONE }, "•••")).toEqual({ phone: "•••" })
    expect(withReachShown(sight, { phone: null }, "•••")).toEqual({ phone: null })
    expect(withReachShown(await fieldSight(who.orgId, "admin"), rows)).toBe(rows)
  })
})

it("a rule nothing enforces is not kept", async () => {
  who.role = "admin"
  const answer = await saveRules(new NextRequest("http://x/api/v1/settings/field-permissions", { method: "PUT", body: JSON.stringify([
    { roleId: "sales", entityType: "invoice", fieldName: "totalAmount", access: "hidden" },
  ]) }))
  expect(await answer.json()).toMatchObject({ updated: 0 })
})
