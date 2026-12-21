import { describe, it, expect } from "vitest"
import {
  ACCESS_NONE, accessChoiceOf, accessManagerOptions, accessWrites, buildAccessRoster, type AccessCard, type AccessUser,
} from "@/lib/mtm/access-roster"

// The roster behind Route & Field → "Access & permissions". Field scope is the
// employee card linked to a login, so the rows and the writes below are the
// whole meaning of "give", "change" and "take away" on that page.

const user = (id: string, role: string, extra: Partial<AccessUser> = {}): AccessUser =>
  ({ id, name: id, email: `${id}@example.az`, role, isActive: true, hiddenModules: [], ...extra })
const card = (id: string, extra: Partial<AccessCard> = {}): AccessCard =>
  ({ id, name: id, email: null, role: "AGENT", status: "ACTIVE", userId: null, createdAt: "2026-09-01T00:00:00Z", ...extra })

describe("buildAccessRoster", () => {
  it("gives each login the scope the field resolver would give it", () => {
    const { rows } = buildAccessRoster(
      [user("admin", "admin"), user("boss", "manager"), user("rep", "sales"), user("nobody", "manager")],
      [card("c-boss", { userId: "boss", role: "MANAGER" }), card("c-rep", { userId: "rep" })],
    )

    expect(rows.map((row) => [row.user.id, row.kind, accessChoiceOf(row)])).toEqual([
      ["admin", "organization", null],
      ["boss", "card", "MANAGER"],
      ["nobody", "none", ACCESS_NONE],
      ["rep", "card", "AGENT"],
    ])
  })

  it("acts as the oldest active card and ignores inactive ones, like the resolver", () => {
    const { rows } = buildAccessRoster([user("boss", "manager")], [
      card("c-new", { userId: "boss", role: "ADMIN", createdAt: "2026-09-20T00:00:00Z" }),
      card("c-old", { userId: "boss", role: "SUPERVISOR", createdAt: "2026-09-01T00:00:00Z" }),
      card("c-off", { userId: "boss", role: "MANAGER", createdAt: "2026-08-01T00:00:00Z", status: "INACTIVE" }),
    ])

    expect(rows[0]).toMatchObject({ kind: "card", role: "SUPERVISOR", card: { id: "c-old" } })
  })

  // Owner, 2026-12-02: «показаны другие пользователи, которые не имеют отношение к модулю… надо их ограничить».
  it("leaves out the logins the section is closed to, and counts them", () => {
    const { rows, withoutAccess } = buildAccessRoster([
      user("admin", "admin", { hiddenModules: ["mtm"] }),
      user("office", "support", { hiddenModules: ["mtm"] }),
      // The timesheet card (EMPLOYEE) is not field work: still not this section's.
      user("marketing", "sales", { hiddenModules: ["mtm", "crm"] }),
      user("boss", "manager"),
      user("gone", "sales", { isActive: false, hiddenModules: ["mtm"] }),
    ], [card("c-marketing", { userId: "marketing", role: "EMPLOYEE" })])

    // An administrator is never masked; a switched-off login is not counted at all.
    expect(rows.map((row) => [row.user.id, row.kind])).toEqual([["admin", "organization"], ["boss", "none"]])
    expect(withoutAccess).toBe(2)
  })

  it("keeps a person who still works in the field on a card although their user card hides the section", () => {
    const { rows, withoutAccess } = buildAccessRoster(
      [user("rep", "sales", { hiddenModules: ["mtm"] })],
      [card("c-rep", { userId: "rep", role: "AGENT" })],
    )
    expect(rows[0].kind).toBe("hidden")
    expect(withoutAccess).toBe(0)
  })

  it("leaves out people who can no longer sign in", () => {
    expect(buildAccessRoster([user("gone", "sales", { isActive: false })], []).rows).toEqual([])
  })

  it("counts the cards that have no login, minus the ones it is about to reuse", () => {
    const { rows, mobileOnly } = buildAccessRoster([user("rep", "sales")], [
      card("c-same-person", { email: " REP@example.az" }),
      card("c-mobile-1", { email: "someone@example.az" }),
      card("c-mobile-2"),
      card("c-linked", { userId: "elsewhere" }),
    ])

    expect(rows[0]).toMatchObject({ kind: "none", reusable: { id: "c-same-person" } })
    expect(mobileOnly).toBe(2)
  })
})

describe("accessWrites", () => {
  const [none] = buildAccessRoster([user("saida", "manager")], []).rows
  const [reuse] = buildAccessRoster([user("rep", "sales")], [card("c-rep", { email: "rep@example.az" })]).rows
  const [held] = buildAccessRoster([user("boss", "manager")], [card("c-boss", { userId: "boss", role: "MANAGER" })]).rows
  const [admin] = buildAccessRoster([user("admin", "admin")], []).rows
  const [hidden] = buildAccessRoster([user("office", "support", { hiddenModules: ["mtm"] })], [card("c-office", { userId: "office" })]).rows

  it("creates a card for a person who has none", () => {
    expect(accessWrites(none, "ADMIN")).toEqual([
      { url: "/api/v1/mtm/agents", method: "POST", body: { name: "saida", role: "ADMIN", userId: "saida" } },
    ])
  })

  it("links the card that is plainly the same person", () => {
    expect(accessWrites(reuse, "AGENT")).toEqual([
      { url: "/api/v1/mtm/agents/c-rep", method: "PUT", body: { userId: "rep", role: "AGENT" } },
    ])
  })

  it("changes the role of the card a person already has, and unlinks it to take access away", () => {
    expect(accessWrites(held, "ADMIN")).toEqual([
      { url: "/api/v1/mtm/agents/c-boss", method: "PUT", body: { role: "ADMIN" } },
    ])
    expect(accessWrites(held, ACCESS_NONE)).toEqual([
      { url: "/api/v1/mtm/agents/c-boss", method: "PUT", body: { userId: null } },
    ])
  })

  it("writes nothing when nothing changes, for an administrator, or while the module is hidden", () => {
    expect(accessWrites(held, "MANAGER")).toEqual([])
    expect(accessWrites(none, ACCESS_NONE)).toEqual([])
    expect(accessWrites(admin, "AGENT")).toEqual([])
    expect(accessWrites(hidden, "AGENT")).toEqual([])
  })

  it("refuses a level the field engine does not know", () => {
    expect(accessWrites(none, "OWNER" as never)).toEqual([])
  })
})

describe("accessManagerOptions", () => {
  // Who a card may report to, in its row (owner 2026-12-03): leaders only,
  // never itself nor anyone under it — the server refuses a cycle.
  const cards = [
    card("bm", { name: "Bayram", role: "MANAGER" }),
    card("pm", { name: "Saida", role: "MANAGER", managerId: "bm" }),
    card("tn", { name: "Elina", role: "SUPERVISOR", managerId: "pm" }),
    card("agent", { name: "Afat", managerId: "tn" }),
    card("boss", { name: "Togrul", role: "ADMIN" }),
    card("gone", { name: "Former", role: "MANAGER", status: "INACTIVE" }),
    card("peer", { name: "Zaur" }),
  ]

  it("offers the active leaders, alphabetically", () => {
    expect(accessManagerOptions("agent", cards).map((option) => option.name)).toEqual(["Bayram", "Elina", "Saida", "Togrul"])
  })

  it("never offers the card itself or anyone in its line below", () => {
    expect(accessManagerOptions("pm", cards).map((option) => option.id)).toEqual(["bm", "boss"])
    expect(accessManagerOptions("bm", cards).map((option) => option.id)).toEqual(["boss"])
  })

  it("keeps the current manager offered whatever its role, so the select shows the truth", () => {
    const withAgentManager = [...cards, card("odd", { name: "Odd", managerId: "peer" })]
    expect(accessManagerOptions("odd", withAgentManager).map((option) => option.id)).toContain("peer")
  })
})
