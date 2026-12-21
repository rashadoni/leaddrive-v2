import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

/**
 * A person's name is not an e-mail address (src/lib/user-name.ts). Zeytun,
 * 2026-12-02: wanting a new employee, an admin typed the newcomer's e-mail into
 * a colleague's name, and the colleague's account (557 tasks, 378 messages) was
 * renamed. The server refuses an address as a name on create and on rename —
 * but a card whose name already is one can still be saved, and named again.
 */

type Target = { id: string; organizationId: string; name: string; email: string; role: string; isActive: boolean; anonymizedAt: null }
const state: { target: Target | null; updates: Record<string, unknown>[] } = { target: null, updates: [] }

vi.mock("@/lib/api-auth", () => {
  const auth = { userId: "admin_1", orgId: "org_1", role: "admin", email: "a@b.com", name: "A", principalType: "session" }
  return {
    getSession: vi.fn(async () => auth),
    requireAuth: vi.fn(async () => auth),
    requireSessionAuth: vi.fn(async () => auth),
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
    isAuthError: vi.fn((x: unknown) => x instanceof NextResponse),
  }
})
vi.mock("@/lib/deal-stage-vocabulary", () => ({ orgStageVocabulary: vi.fn(async () => ({ closedStages: [] })) }))
vi.mock("@/lib/prisma", () => {
  const user = {
    findFirst: vi.fn(async () => state.target),
    findUnique: vi.fn(async () => null),
    count: vi.fn(async () => 1),
    create: vi.fn(async () => { throw new Error("must not create") }),
    update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      state.updates.push(data)
      return { ...state.target, ...data }
    }),
  }
  const mtmAgent = { updateMany: vi.fn(async () => ({ count: 0 })), findFirst: vi.fn(async () => null) }
  return {
    logAudit: vi.fn(),
    prisma: { user, mtmAgent, $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work({ user, mtmAgent })) },
  }
})

import { PUT } from "@/app/api/v1/users/[id]/route"
import { POST } from "@/app/api/v1/users/route"

const put = async (body: unknown) => {
  const res = await PUT(
    new NextRequest("https://example.com/api/v1/users/gullu", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: "gullu" }) },
  )
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  state.updates = []
  state.target = { id: "gullu", organizationId: "org_1", name: "Gullu Alekberova", email: "gulu.alakbarova@zeytunpharma.az", role: "sales", isActive: true, anonymizedAt: null }
})

describe("a person's name is not an e-mail address", () => {
  it("renaming a person to an address is refused and nothing is written", async () => {
    const res = await put({ name: "sabina.f.hasanova@zeytunpharma.az" })
    expect(res.status).toBe(400)
    expect(res.body.code).toBe("NAME_IS_EMAIL")
    expect(state.updates).toEqual([])
  })

  it("a card already named by an address is saved for its other fields, and takes its real name back", async () => {
    state.target!.name = "sabina.f.hasanova@zeytunpharma.az"
    expect((await put({ name: "sabina.f.hasanova@zeytunpharma.az", boardReportsHidden: true })).status).toBe(200)
    const back = await put({ name: "Gullu Alekberova" })
    expect(back.status).toBe(200)
    expect(state.updates.at(-1)).toMatchObject({ name: "Gullu Alekberova" })
  })

  it("a new person named by an address is refused before anything is made", async () => {
    const res = await POST(new NextRequest("https://example.com/api/v1/users", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "sabina.f.hasanova@zeytunpharma.az", email: "sabina.f.hasanova@zeytunpharma.az", password: "S3cret-pass!", role: "sales" }),
    }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("A name cannot be an e-mail address")
  })
})
