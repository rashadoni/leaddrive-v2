/**
 * GET /api/v1/contacts/[id]/timeline — what the route itself decides: who may ask, and which questions it takes. What the
 * history holds, whose rights each kind is read with and how it is paged is proved on a real Postgres
 * (person-card-postgres.test.ts), and how rows are put together — in lib-person-card.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const session = vi.hoisted(() => ({ current: null as null | { orgId: string; userId: string; role: string; email: string; name: string } }))
const readContactFeed = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api-auth", async (importOriginal) => {
  const { NextResponse } = await import("next/server")
  return { ...(await importOriginal<object>()), requireAuth: vi.fn(async () => session.current ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 })), getOrgModuleContext: vi.fn(async () => null) }
})
vi.mock("@/lib/prisma", () => ({ prisma: { organization: { findFirst: vi.fn(async () => ({ settings: { timezone: "Asia/Baku" } })) } } }))
vi.mock("@/lib/person-card/feed", async (importOriginal) => ({ ...(await importOriginal<object>()), readContactFeed }))

import { GET } from "@/app/api/v1/contacts/[id]/timeline/route"

const ask = (query = "") => GET(new NextRequest(`http://localhost:3000/api/v1/contacts/c1/timeline${query}`), { params: Promise.resolve({ id: "c1" }) })

describe("GET /api/v1/contacts/[id]/timeline", () => {
  beforeEach(() => {
    session.current = { orgId: "org-1", userId: "u1", role: "manager", email: "m@x.test", name: "M" }
    readContactFeed.mockReset().mockResolvedValue({ items: [], next: null, groups: ["talk", "note"] })
  })

  it("refuses somebody who has not signed in, before anything is read", async () => {
    session.current = null
    expect((await ask()).status).toBe(401)
    expect(readContactFeed).not.toHaveBeenCalled()
  })

  it("passes the kind and the place to go on from, and reads as this person of this organisation", async () => {
    const response = await ask("?group=money&before=2026-12-01T10:00:00.000Z")
    expect(response.status).toBe(200)
    expect((await response.json()).data).toEqual({ items: [], next: null, groups: ["talk", "note"] })
    const [viewer, id, options] = readContactFeed.mock.calls[0]
    expect(viewer).toMatchObject({ orgId: "org-1", userId: "u1", role: "manager" })
    expect(id).toBe("c1")
    expect(options).toMatchObject({ group: "money", before: new Date("2026-12-01T10:00:00.000Z") })
    // A chat is folded by the organisation's day, not by the server's: half past midnight in Baku is already the next one.
    expect(options.day("2026-12-01T20:30:00.000Z")).toBe("2026-12-02")
  })

  it("answers a question it does not know with 400 and a contact that is not there with 404", async () => {
    expect((await ask("?group=anything")).status).toBe(400)
    expect((await ask("?before=yesterday")).status).toBe(400)
    expect(readContactFeed).not.toHaveBeenCalled()
    readContactFeed.mockResolvedValue(null)
    expect((await ask()).status).toBe(404)
  })
})
