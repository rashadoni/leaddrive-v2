/**
 * One number, a card in each module (owner, 2026-12-08: «в компании эти модули
 * должны работать отдельно друг от друга»). The owner had an office card in
 * Personnel and created himself an agent in Route & Field: the agent form
 * refused his number as taken, and Route Field opened his office card.
 *
 * Each app now opens its own card of the number, and a number is taken only by
 * another card of the same module. The full sign-in over a real Postgres is in
 * mtm-mobile-login-code-postgres.test.ts; here, the rule itself, against a
 * stand-in that answers the two reads the lookup makes.
 */
import { describe, expect, it } from "vitest"
import { checkSignInPhone, findPhoneOwner, phoneTakenInModule } from "@/lib/mtm/mobile-login-phone"

type Card = { id: string; phone: string | null; userId: string | null; role: string; attendanceParticipant: boolean }

function company(cards: Card[]) {
  return {
    mtmAgent: { findMany: async () => cards },
    user: { findMany: async () => [] as Array<{ id: string; phone: string | null }> },
  }
}

const OWNER = "+994503334455"
const office: Card = { id: "office-card", phone: OWNER, userId: "owner-user", role: "EMPLOYEE", attendanceParticipant: true }
const agent: Card = { id: "agent-card", phone: OWNER, userId: null, role: "AGENT", attendanceParticipant: false }

describe("one number, its own card in each app", () => {
  it("opens the agent card in Route Field and the office card in Time", async () => {
    const both = company([office, agent])
    expect(await findPhoneOwner(both, "org", OWNER, "ROUTE_FIELD")).toEqual({ kind: "found", agentId: "agent-card", sendTo: OWNER })
    expect(await findPhoneOwner(both, "org", OWNER, "TIME")).toEqual({ kind: "found", agentId: "office-card", sendTo: OWNER })
  })

  it("leaves an app that does not say which it is where it was: two cards, nobody's code", async () => {
    expect(await findPhoneOwner(company([office, agent]), "org", OWNER)).toEqual({ kind: "ambiguous", agentIds: ["agent-card", "office-card"] })
  })

  it("does not open an office card in Route Field, nor a field agent's in Time", async () => {
    expect(await findPhoneOwner(company([office]), "org", OWNER, "ROUTE_FIELD")).toEqual({ kind: "none" })
    expect(await findPhoneOwner(company([agent]), "org", OWNER, "TIME")).toEqual({ kind: "none" })
  })

  it("keeps a manager who marks his day in Time on his own card, and gives Time the office card when HR made one", async () => {
    const manager: Card = { id: "manager-card", phone: OWNER, userId: "owner-user", role: "MANAGER", attendanceParticipant: true }
    expect(await findPhoneOwner(company([manager]), "org", OWNER, "TIME")).toMatchObject({ kind: "found", agentId: "manager-card" })
    expect(await findPhoneOwner(company([manager, office]), "org", OWNER, "TIME")).toMatchObject({ kind: "found", agentId: "office-card" })
    expect(await findPhoneOwner(company([manager, office]), "org", OWNER, "ROUTE_FIELD")).toMatchObject({ kind: "found", agentId: "manager-card" })
  })

  it("still refuses two people with one number in one module", async () => {
    const twin: Card = { ...agent, id: "twin-card" }
    expect(await findPhoneOwner(company([agent, twin]), "org", OWNER, "ROUTE_FIELD")).toEqual({ kind: "ambiguous", agentIds: ["agent-card", "twin-card"] })
  })
})

describe("a number is taken only within its module", () => {
  it("lets the agent form write the number of the same person's office card", async () => {
    expect(await checkSignInPhone(company([office]), "org", "+994 50 333 44 55", undefined, "AGENT")).toEqual({ ok: true, phone: OWNER })
    expect(await checkSignInPhone(company([office, agent]), "org", OWNER, "agent-card", "AGENT")).toEqual({ ok: true, phone: OWNER })
  })

  it("refuses it when another field card holds it", async () => {
    expect(await checkSignInPhone(company([agent]), "org", OWNER, undefined, "MANAGER")).toMatchObject({ ok: false, code: "MTM_AGENT_PHONE_TAKEN" })
  })

  it("lets Personnel keep an office card's number that a field card also has, and refuses another office card's", async () => {
    expect(await phoneTakenInModule(company([office, agent]), "org", OWNER, "office-card", "EMPLOYEE")).toBe(false)
    expect(await phoneTakenInModule(company([office, { ...office, id: "other-office" }]), "org", OWNER, "office-card", "EMPLOYEE")).toBe(true)
  })

  it("counts every card when the role is not given, as before", async () => {
    expect(await checkSignInPhone(company([office]), "org", OWNER)).toMatchObject({ ok: false, code: "MTM_AGENT_PHONE_TAKEN" })
  })
})
