import { describe, expect, it } from "vitest"
import {
  APIDOJO_INSTAGRAM_ACTOR, APIDOJO_TIKTOK_ACTOR, apidojoActorForSource, apidojoInput, apidojoMainPhraseSaturated, apidojoPlan, readApidojoAnswer,
} from "@/lib/social/apidojo-supplier"
import { DEFAULT_APIFY_SEARCH_ACTORS } from "@/lib/social/monitoring-settings"
import type { MonitoringSourceForRun } from "@/lib/social/monitoring-collector"

const source = (overrides: Record<string, unknown> = {}) => ({
  platform: "tiktok", sourceType: "keyword", url: null,
  settings: { canonicalBrandQuery: true, scenarioLinks: [{ subjectId: "a" }] }, ...overrides,
}) as unknown as MonitoringSourceForRun
const actor = (one: MonitoringSourceForRun, switched = ["a"], capability = "DISCOVER_POSTS", actors: Record<string, string> = DEFAULT_APIFY_SEARCH_ACTORS) =>
  apidojoActorForSource(one, capability, switched, actors as never)

const post = (id: string, overrides: Record<string, unknown> = {}) => ({
  inputSource: "yanğın hadisəsi", type: "post", id, code: `C${id}`, url: `https://www.instagram.com/p/C${id}/`,
  createdAt: "2026-12-25T10:00:00.000Z", likeCount: 5, commentCount: 1, caption: "yanğın", isCarousel: false, isVideo: false,
  owner: { username: "xeber", fullName: "Xəbər" }, image: { url: "https://cdn.test/i.jpg" }, ...overrides,
})
const read = (items: unknown[], phrases = ["yanğın hadisəsi"]) => readApidojoAnswer(APIDOJO_INSTAGRAM_ACTOR, items, phrases)

describe("who searches with the cheap supplier", () => {
  it("only the word search of a switched brand, and a shared source only when all its brands are switched", () => {
    expect(actor(source())).toBe(APIDOJO_TIKTOK_ACTOR)
    expect(actor(source({ platform: "instagram" }))).toBe(APIDOJO_INSTAGRAM_ACTOR)
    expect(actor(source(), [])).toBeNull()
    expect(actor(source({ platform: "facebook" }))).toBeNull()
    expect(actor(source({ sourceType: "profile" }))).toBeNull()
    expect(actor(source(), ["a"], "READ_EXTERNAL_COMMENTS")).toBeNull()
    expect(actor(source({ settings: { canonicalBrandQuery: true, scenarioLinks: [{ subjectId: "a" }, { subjectId: "b" }] } }))).toBeNull()
    expect(actor(source({ settings: { canonicalBrandQuery: true, scenarioLinks: [] } }))).toBeNull()
    expect(actor(source({ routeExecution: { previousSupplier: true } }))).toBeNull()
    expect(actor(source(), ["a"], "DISCOVER_POSTS", { ...DEFAULT_APIFY_SEARCH_ACTORS, tiktokSearch: "own/actor" })).toBeNull()
  })
})

describe("what a pass asks and may cost", () => {
  it("never more than the previous supplier at the same post cap", () => {
    for (const cap of [1, 7, 30, 50, 100]) for (const count of [1, 7, 10]) {
      const phrases = Array.from({ length: count }, (_, index) => `p${index}`)
      const tiktok = apidojoPlan("tiktok", phrases, cap)
      if (tiktok.rowsPerPhrase > 1) expect(tiktok.maxItems * 0.0003).toBeLessThanOrEqual(cap * 0.003)
      const instagram = apidojoPlan("instagram", phrases, cap)
      if (instagram.rowsPerPhrase > 1) expect(instagram.maxItems * 0.0005).toBeLessThanOrEqual(cap * 0.0023)
    }
    expect(apidojoPlan("tiktok", Array(7).fill("p"), 50)).toMatchObject({ rowsPerPhrase: 25, maxItems: 175 })
    expect(apidojoPlan("instagram", Array(8).fill("p"), 50)).toMatchObject({ rowsPerPhrase: 20, maxItems: 160 })
  })

  it("reaches as far back as the window does", () => {
    const until = new Date("2026-12-25T12:00:00Z")
    const back = (days: number) => ({ since: new Date(until.getTime() - days * 86_400_000), until })
    const plan = apidojoPlan("tiktok", ["fhn"], 50)
    expect([1, 7, 20, 60, 120, 400].map(days => apidojoInput("tiktok", plan, back(days)).dateRange))
      .toEqual(["THIS_WEEK", "THIS_WEEK", "THIS_MONTH", "LAST_THREE_MONTHS", "LAST_SIX_MONTHS", "ALL_TIME"])
    expect([1, 4].map(days => apidojoInput("instagram", plan, back(days)).until)).toEqual(["3 days", "4 days"])
  })
})

describe("reading the answer", () => {
  it("names the phrases that gave nothing and does not take their paid row for a post", () => {
    expect(read([post("1"), { noResults: true }], ["yanğın hadisəsi", "fhn"])).toMatchObject({ emptyPhrases: ["fhn"], broken: false, missingFigures: [] })
    expect(read([{ noResults: true }]).rows).toEqual([])
  })

  it("leaves out an Instagram post without words; a few of them are not a changed answer", () => {
    const answer = read([...["1", "2", "3", "4", "5"].map(id => post(id)), post("6", { caption: null })])
    expect(answer.rows).toHaveLength(5)
    expect(answer.broken).toBe(false)
  })

  it.each([
    ["the text moved to another field", { caption: undefined }],
    ["the address changed", { url: "https://www.instagram.com/xeber/" }],
    ["the day is no longer a date", { createdAt: "yesterday" }],
    ["the phrase is not one that was asked", { inputSource: "trending" }],
    ["the author is gone", { owner: null }],
  ])("sees that %s", (_name, change) => {
    expect(read([post("1", change), post("2", change)])).toMatchObject({ broken: true, rows: [{}, {}] })
  })

  it("sees texts and figures that stopped coming", () => {
    const ids = ["1", "2", "3", "4", "5"]
    expect(read(ids.map(id => post(id, { caption: "" }))).broken).toBe(true)
    expect(read(ids.map(id => post(id, { likeCount: undefined })))).toMatchObject({ broken: false, missingFigures: ["likes"] })
  })

  it("counts the main phrase as cut short only when newest-first rows stop before the window's start", () => {
    const rows = ["2026-12-25T10:00:00Z", "2026-12-24T10:00:00Z"].map(createTimeISO => ({ searchQuery: "fhn", createTimeISO }))
    expect(apidojoMainPhraseSaturated(APIDOJO_TIKTOK_ACTOR, rows, "fhn", 2, new Date("2026-12-23T00:00:00Z"))).toBe(true)
    expect(apidojoMainPhraseSaturated(APIDOJO_TIKTOK_ACTOR, rows, "fhn", 2, new Date("2026-12-24T12:00:00Z"))).toBe(false)
    expect(apidojoMainPhraseSaturated(APIDOJO_TIKTOK_ACTOR, rows, "fhn", 3, new Date("2026-12-23T00:00:00Z"))).toBe(false)
  })
})
