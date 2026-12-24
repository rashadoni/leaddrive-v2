/**
 * GET /api/v1/mtm/locations/zones/boundaries — «Rayon və ya şəhər tap» on the
 * live map (owner, 2026-12-24: the regions of other cities as zones, «как в
 * гугле поищи»). The real route behind the real Route & Field wrapper; the
 * map search answers what Nominatim answered for these names that day
 * (fixtures/nominatim-*.json). Only authentication, the database and the
 * outside service are stubbed.
 */
import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/prisma", async () => {
  const { makeMtmPrismaMock } = await import("./mocks/mtm-prisma")
  return { prisma: makeMtmPrismaMock() }
})

vi.mock("@/lib/api-auth", () => ({
  getOrgId: vi.fn(),
  getSession: vi.fn().mockResolvedValue(null),
  requireAuth: vi.fn(),
  isAuthError: (value: unknown) => value instanceof Response,
}))

vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

vi.mock("@/lib/mtm/route-permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mtm/route-permissions")>()),
  resolveMtmRouteActor: vi.fn(),
}))

import { GET } from "@/app/api/v1/mtm/locations/zones/boundaries/route"
import { prisma } from "@/lib/prisma"
import { getOrgId, requireAuth } from "@/lib/api-auth"
import { getMobileAuth, resolveMobileAuth } from "@/lib/mobile-auth"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { resetGeocodeStateForTests } from "@/lib/mtm/geocode"
import { resetZoneBoundaryCacheForTests } from "@/lib/mtm/zone-boundaries"
import { liveMapZoneRing, liveMapZoneRingProblem } from "@/lib/mtm/live-map-zones"
import { resetRateLimit } from "@/lib/rate-limit"

const ORG = "org-1"
const USER = "user-manager"
const fetchMock = vi.fn()
const fixture = (name: string) => JSON.parse(readFileSync(`src/__tests__/fixtures/${name}`, "utf8"))

const request = (query: string) => new NextRequest(new URL(`http://localhost:3000/api/v1/mtm/locations/zones/boundaries${query}`))
const asked = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)))
const signedIn = (over: Record<string, unknown> = {}) =>
  ({ orgId: ORG, userId: USER, role: "manager", email: "manager@example.com", name: "Manager", principalType: "session", ...over })
function asCard(role: "ADMIN" | "MANAGER" | "SUPERVISOR" | "AGENT") {
  vi.mocked(resolveMtmRouteActor).mockResolvedValue({ agentId: role === "ADMIN" ? null : "card-1", role, scopedAgentIds: role === "ADMIN" ? null : ["agent-1"] } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  resetGeocodeStateForTests()
  resetZoneBoundaryCacheForTests()
  resetRateLimit(`mtm-zone-boundaries:${ORG}:${USER}`)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.mocked(getOrgId).mockResolvedValue(ORG)
  vi.mocked(getMobileAuth).mockReturnValue(null)
  vi.mocked(resolveMobileAuth).mockResolvedValue(null)
  vi.mocked(requireAuth).mockResolvedValue(signedIn() as never)
  asCard("MANAGER")
  vi.mocked(prisma.organization.findUnique).mockResolvedValue({ plan: "pro", addons: [], features: ["mtm"], modules: { mtm: true } } as never)
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => fixture("nominatim-sumqayit.json") })
  vi.stubGlobal("fetch", fetchMock)
})

describe("GET /api/v1/mtm/locations/zones/boundaries", () => {
  it("finds Sumqayıt with its boundary cut at the shore, as zones the server would keep — and asks the map search only for the name", async () => {
    const response = await GET(request("?q=Sumqay%C4%B1t&lang=az&lat=40.4&lng=49.8"))
    expect(response.status).toBe(200)
    const results = (await response.json()).data.results as Array<{ name: string; label: string; outline: Array<{ latitude: number; longitude: number }>; cutAtSea: boolean; areaSquareMeters: number }>
    expect(results.length).toBeGreaterThanOrEqual(1)
    // The city named twice by the map (city and municipality, the same outline) is one place.
    expect(new Set(results.map((hit) => `${hit.outline.length}:${hit.areaSquareMeters}`)).size).toBe(results.length)
    expect(results[0]).toMatchObject({ name: "Sumqayıt", label: "Sumqayıt, Azərbaycan", cutAtSea: true })
    for (const hit of results) expect(liveMapZoneRingProblem(liveMapZoneRing(hit.outline))).toBeNull()

    const [url] = asked()
    expect(url.hostname).toBe("nominatim.openstreetmap.org")
    expect(url.searchParams.get("q")).toBe("Sumqayıt")
    expect(url.searchParams.get("polygon_geojson")).toBe("1")
    expect(url.searchParams.get("accept-language")).toBe("az")
    // Nothing of the organization or the person leaves the server.
    expect(url.toString()).not.toContain(ORG)
    expect(url.toString()).not.toContain(USER)
    // Nothing is written.
    expect(prisma.mtmMapZone.create).not.toHaveBeenCalled()
    expect(prisma.mtmMapZone.updateMany).not.toHaveBeenCalled()
  })

  it("remembers what was asked: the same name a second time does not go to the map search again", async () => {
    await GET(request("?q=Sumqay%C4%B1t&lang=az"))
    await GET(request("?q=Sumqay%C4%B1t&lang=az"))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("is for those who draw zones: a supervisor and an integration key are refused, and nothing is asked outside", async () => {
    asCard("SUPERVISOR")
    expect((await GET(request("?q=Gence"))).status).toBe(403)
    asCard("MANAGER")
    vi.mocked(requireAuth).mockResolvedValue(signedIn({ principalType: "api_key", role: "admin" }) as never)
    expect((await GET(request("?q=Gence"))).status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("says a name too short is too short, and that the search is down when it is", async () => {
    const short = await GET(request("?q=a"))
    expect(short.status).toBe(400)
    expect((await short.json()).code).toBe("MTM_ZONE_BOUNDARY_QUERY_INVALID")
    fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => null })
    const down = await GET(request("?q=Gence"))
    expect(down.status).toBe(502)
    expect((await down.json()).code).toBe("MTM_ZONE_BOUNDARY_UNAVAILABLE")
  })

  it("passes over places that have no boundary drawn — a village that is only a point", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ name: "Kənd", display_name: "Kənd, Azərbaycan", addresstype: "village", geojson: { type: "Point", coordinates: [47.1, 40.2] } }, ...fixture("nominatim-gence.json")],
    })
    const results = (await (await GET(request("?q=G%C9%99nc%C9%99"))).json()).data.results as Array<{ name: string; cutAtSea: boolean }>
    expect(results.map((hit) => hit.name)).not.toContain("Kənd")
    expect(results[0].cutAtSea).toBe(false)
  })
})
