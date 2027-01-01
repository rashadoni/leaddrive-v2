import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const rows = vi.hoisted(() => ({ list: [] as Array<{ entityType: string; fieldName: string }>, fail: false, reads: 0 }))
vi.mock("@/lib/prisma", () => ({ prisma: { fieldPermission: { findMany: async () => { rows.reads++; if (rows.fail) throw new Error("down"); return rows.list } } } }))
const who = vi.hoisted(() => ({ auth: { orgId: "o", userId: "u", role: "sales", email: "", name: "" } as Record<string, unknown> }))
vi.mock("@/lib/api-auth", () => ({
  getSession: async () => who.auth, getOrgId: async () => who.auth.orgId, requireAuth: async () => who.auth, requireSessionAuth: async () => who.auth,
  isAuthError: (value: unknown) => value instanceof Response,
}))
import { stripEmbeddedFields } from "@/lib/embedded-field-privacy"
import { withRls, withRlsAuth } from "@/lib/with-rls"

const hidden = new Map([["contact", new Set(["phone"])], ["deal", new Set(["valueAmount", "stage"])]])
let org = 0
beforeEach(() => { rows.list = [{ entityType: "contact", fieldName: "phone" }]; rows.fail = false; rows.reads = 0; who.auth = { ...who.auth, role: "sales", orgId: `o${++org}`, principalType: undefined } })

describe("stripEmbeddedFields", () => {
  it("removes a hidden field of a carried record, however deep", () => {
    expect(stripEmbeddedFields({ data: { tickets: [{ id: "t", phone: "own", contact: { fullName: "A", phone: "1" } }] } }, hidden))
      .toEqual({ data: { tickets: [{ id: "t", phone: "own", contact: { fullName: "A" } }] } })
  })
  it("removes a flat copy of a hidden field, as the ticket list carries it", () => {
    expect(stripEmbeddedFields({ id: "t", requesterName: "A", requesterPhone: "1", contactPhone: "1", contactEmail: "a@b" }, hidden))
      .toEqual({ id: "t", requesterName: "A", contactEmail: "a@b" })
  })
  it("leaves counts per stage alone: they are not records", () => {
    const counts = { deals: [{ stage: "LEAD", count: 2 }] }
    expect(stripEmbeddedFields(counts, hidden)).toBe(counts)
    expect(stripEmbeddedFields({ deals: [{ id: "d", stage: "LEAD", valueAmount: 5 }] }, hidden)).toEqual({ deals: [{ id: "d" }] })
  })
})

describe("every wrapped route", () => {
  const body = { success: true, data: { contact: { id: "c", phone: "+994501234567" } } }
  const call = async (route: (req: NextRequest) => Promise<Response>) => (await route(new NextRequest("http://x/api/v1/contracts/1"))).json()
  it("hides the contact's phone from the role it is hidden from", async () => {
    expect(await call(withRls(async () => NextResponse.json(body)))).toEqual({ success: true, data: { contact: { id: "c" } } })
    expect(await call(withRlsAuth("contracts", "read", async () => NextResponse.json(body)))).toEqual({ success: true, data: { contact: { id: "c" } } })
    expect(rows.reads).toBe(1)
  })
  it("changes nothing for an administrator or an API key", async () => {
    who.auth = { ...who.auth, role: "admin" }
    expect(await call(withRls(async () => NextResponse.json(body)))).toEqual(body)
    who.auth = { ...who.auth, role: "sales", principalType: "api_key" }
    expect(await call(withRlsAuth("contracts", "read", async () => NextResponse.json(body)))).toEqual(body)
    expect(rows.reads).toBe(0)
  })
  it("keeps status and headers, files and streams", async () => {
    const answer = await withRls(async () => NextResponse.json(body, { status: 201, headers: { "x-a": "1" } }))(new NextRequest("http://x/api/v1/contracts/1"))
    expect([answer.status, answer.headers.get("x-a")]).toEqual([201, "1"])
    const file = new Response("phone", { headers: { "content-type": "application/pdf" } })
    expect(await withRls(async () => file)(new NextRequest("http://x/api/v1/contracts/1"))).toBe(file)
  })
  it("does not remember a failed read", async () => {
    rows.fail = true
    expect(await call(withRls(async () => NextResponse.json(body)))).toEqual(body)
    rows.fail = false
    expect((await call(withRls(async () => NextResponse.json(body)))).data.contact.phone).toBeUndefined()
  })
})
