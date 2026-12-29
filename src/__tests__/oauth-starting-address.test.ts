import { describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { handOverToStartingAddress, programOrigin, startingHost } from "@/lib/oauth-starting-address"
import { signCalendarState, readCalendarState } from "@/lib/calendar/oauth-state"
import { isSignupReturnOrigin } from "@/lib/whatsapp-signup-window"
import { isOriginAllowed } from "@/lib/widget-cors"

vi.mock("@/lib/api-auth", () => ({ getOrgId: async () => null }))

const at = (host: string, path = "/") => new NextRequest(`https://${host}${path}`, { headers: { host } })
const social = (extra: object) => Buffer.from(`${JSON.stringify({ orgId: "o1", state: "s", ts: 1, ...extra })}.abc123`).toString("base64url")
const back = (state: string, host = "app.leaddrivecrm.org") => at(host, `/api/v1/social/oauth/facebook/callback?code=c%2B1&state=${state}`)

describe("an account connected from <company>.leaddrive.app", () => {
  it("the answer Meta sends to the registered address goes on to where the person started, code and all", () => {
    const state = social(startingHost(at("numune.leaddrive.app")))
    expect(handOverToStartingAddress(back(state))?.headers.get("location"))
      .toBe(`https://numune.leaddrive.app/api/v1/social/oauth/facebook/callback?code=c%2B1&state=${state}`)
    // …and stays there.
    expect(handOverToStartingAddress(back(state, "numune.leaddrive.app"))).toBeNull()
  })
  it("changes nothing for the addresses on leaddrivecrm.org", () => {
    expect(startingHost(at("numune.leaddrivecrm.org"))).toEqual({})
    expect(handOverToStartingAddress(back(social({})))).toBeNull()
  })
  it("leads to no address but ours", () => {
    for (const home of ["evil.com", "leaddrive.app.evil.com", "evil.com/.leaddrive.app", "evil.com#.leaddrive.app", "x@evil.com:1.leaddrive.app", 5, null])
      expect(handOverToStartingAddress(back(social({ home })))).toBeNull()
    for (const junk of ["", "x", "ldd.abc.def", "%7B"]) expect(handOverToStartingAddress(back(junk))).toBeNull()
  })
  it("works for the calendars, whose state is signed another way", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "s".repeat(32))
    const state = signCalendarState("u1", "o1", startingHost(at("numune.leaddrive.app")))
    expect(readCalendarState(state)).toEqual({ userId: "u1", orgId: "o1" })
    expect(handOverToStartingAddress(back(state))?.headers.get("location")).toContain("https://numune.leaddrive.app/")
    vi.unstubAllEnvs()
  })
  it.each(["facebook", "instagram", "tiktok", "youtube", "twitter", "tiktok-business"])("%s hands over before it asks for a session", async (name) => {
    const { GET } = await import(`@/app/api/v1/social/oauth/${name}/callback/route`)
    const answer = await GET(back(social({ home: "numune.leaddrive.app" })))
    expect(answer.headers.get("location")).toMatch(/^https:\/\/numune\.leaddrive\.app\/api\/v1\/social\/oauth\//)
  })
  it("lets the WhatsApp window and the chat preview answer it", () => {
    expect(isSignupReturnOrigin("https://numune.leaddrive.app", "https://app.leaddrivecrm.org")).toBe(true)
    expect(isSignupReturnOrigin("https://leaddrive.app.evil.com", "https://app.leaddrivecrm.org")).toBe(false)
    expect(isOriginAllowed("https://numune.leaddrive.app", ["https://client.az"])).toBe(true)
    expect(isOriginAllowed("https://evilleaddrive.app", ["https://client.az"])).toBe(false)
    expect(programOrigin(at("numune.leaddrive.app"))).toBe("https://numune.leaddrive.app")
  })
})
