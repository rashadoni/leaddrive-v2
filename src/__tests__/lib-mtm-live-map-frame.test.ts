import { describe, expect, it } from "vitest"
import { framedOnLiveMap } from "@/lib/mtm/live-map-frame"

const at = (id: string, latitude: number, longitude: number, freshness = "STALE") => ({ id, latitude, longitude, freshness })
const ids = (agents: { id: string }[]) => agents.map((agent) => agent.id)
const BAKU = [at("a", 40.37, 49.83), at("b", 40.41, 49.95), at("c", 40.43, 49.82)]
const california = (id: string, freshness?: string) => at(id, 39.24, -123.15, freshness)

describe("framedOnLiveMap", () => {
  it("leaves out an old point far from the team, also when nobody is at work now", () => {
    expect(ids(framedOnLiveMap([...BAKU, california("x"), california("y")]))).toEqual(["a", "b", "c"])
    expect(ids(framedOnLiveMap([at("a", 40.37, 49.83, "ONLINE"), california("x"), california("y"), california("z")]))).toEqual(["a"])
  })
  it("keeps whoever is sending his position now, wherever he is", () => {
    expect(ids(framedOnLiveMap([...BAKU, at("a2", 40.4, 49.9, "ONLINE"), california("x", "DELAYED")]))).toContain("x")
  })
  it("keeps the old points of a team across the country and its neighbours", () => {
    const wide = [...BAKU, at("nakhchivan", 39.21, 45.41), at("tbilisi", 41.72, 44.78), at("ankara", 39.93, 32.86)]
    expect(framedOnLiveMap(wide)).toHaveLength(6)
  })
  it("does not choose between two old points, and passes by one that is no place", () => {
    expect(ids(framedOnLiveMap([BAKU[0], california("x")]))).toEqual(["a", "x"])
    expect(framedOnLiveMap([california("x")])).toHaveLength(1)
    expect(ids(framedOnLiveMap([at("nowhere", Number.NaN, 49), ...BAKU]))).toEqual(["a", "b", "c"])
    expect(framedOnLiveMap([])).toEqual([])
  })
})
