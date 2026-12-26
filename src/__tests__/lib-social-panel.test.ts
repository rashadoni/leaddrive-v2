/** «Panel»: what it counts, and what it says of a place nobody searches. */
import { describe, expect, it } from "vitest"
import type { FindingFact } from "@/lib/social/findings/model"
import { panelFigures } from "@/lib/social/findings/panel"
import { placeStatus, type PlaceSource } from "@/lib/social/findings/places"

const now = new Date("2026-12-21T09:00:00Z")
const clock = { now, zone: "Asia/Baku" }
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)
const fact = (id: string, days: number, over: Partial<FindingFact> = {}): FindingFact => ({ id, own: false, brands: ["b1"], place: "youtube", tone: "neu", at: ago(days), createdAt: ago(days), text: id, author: "", shelf: "new", decision: null, ...over })
const read = (facts: FindingFact[], days: 7 | 30 = 7) => panelFigures(facts, { days }, clock, ["Nümunə Çay"], ["youtube"])

describe("the figures", () => {
  it("compares with the week before only when there was a search then", () => {
    const facts = [fact("a", 1, { tone: "bad" }), fact("b", 8, { tone: "bad" }), fact("c", 9, { tone: "bad" })]
    expect(read(facts).before).toBeNull()
    expect(read([...facts, fact("old", 20)]).before).toBe(2)
    expect(read([...facts, fact("old", 20)], 30).before).toBeNull()
  })
  it("a brand added this week has nothing to compare with, whatever was found about the others", () => {
    const facts = [fact("new", 1, { tone: "bad", brands: ["b2"] }), fact("old", 20), fact("older", 9, { tone: "bad" })]
    const of = (brand: string) => panelFigures(facts, { days: 7, brand }, clock, [], ["youtube"]).before
    expect([of("b2"), of("b1")]).toEqual([null, 1])
  })
  it("draws every day of the period, today last, by the organization's clock", () => {
    const { days } = read([fact("a", 0, { tone: "bad" }), fact("b", 6)])
    expect(days.map((one) => one.day)).toEqual(["15", "16", "17", "18", "19", "20", "21"].map((day) => `2026-12-${day}`))
    expect([days[0], days[6]]).toEqual([{ day: "2026-12-15", total: 1, bad: 0 }, { day: "2026-12-21", total: 1, bad: 1 }])
  })
  it("keeps an undecided unhappy one waiting however old, and the brand's own posts out of every figure", () => {
    const figures = read([fact("old", 25, { tone: "bad" }), fact("done", 1, { tone: "bad", shelf: "done", decision: "seen" }), fact("own", 1, { own: true, shelf: "own", tone: "good" })])
    expect(figures.waiting.map((one) => one.id)).toEqual(["old"])
    expect([figures.tones, figures.own]).toEqual([{ bad: 1, neu: 0, good: 0 }, 1])
  })
  it("names what the unhappy speak of, never the brand itself, a link or a hashtag", () => {
    const bad = (id: string, text: string) => fact(id, 1, { tone: "bad", text })
    const { topics } = read([bad("a", "Nümunə Çayın növbəsi uzundur https://site.example/novbe #sikayet"), bad("b", "Nümunə Çay, növbəsi bitmir https://site.example/x #sikayet"), fact("c", 1, { text: "növbəsi yoxdur" })])
    expect(topics).toEqual([{ word: "növbəsi", count: 2 }])
  })
})

describe("the words of the unhappy", () => {
  const words = (...texts: string[]) => read(texts.map((text, index) => fact(`t${index}`, 1, { tone: "bad", text }))).topics.map((topic) => topic.word)
  it("leaves out the city, the genre and what was merely done", () => {
    expect(words("Bakıda xəbər: əməkdaşı saxlanılıb, mənimsəmə ittiham edilib, bildirilir", "Xəbərlər, Bakı: mənimsəmə edilib, əməkdaşı saxlanılıb, bildirilir").sort()).toEqual(["mənimsəmə", "əməkdaşı"].sort())
  })
  it("keeps nouns that only look like such verbs", () => {
    expect(words("məktub gəlmədi, tələb rədd oldu, sahib yoxdur", "məktub itib, tələb qaldı, sahib danışmır").sort()).toEqual(["məktub", "sahib", "tələb"].sort())
    expect(words("kanalizasiya daşır, kanalımıza abunə olun", "kanalizasiya iyi, kanala baxın")).toEqual(["kanalizasiya"])
  })
})

describe("a place", () => {
  const source = (over: Partial<PlaceSource> = {}): PlaceSource => ({ place: "tiktok", brands: ["b1"], automatic: true, failed: false, overdue: false, createdAt: ago(30), checkedAt: ago(1), succeededAt: ago(1), ...over })
  const state = (sources: PlaceSource[], brands = ["b1"]) => placeStatus("tiktok", sources, brands, now).state
  it("is searched, stopped, failed, just begun or not connected — each said as it is", () => {
    expect(state([source()])).toBe("ok")
    expect(state([source({ automatic: false })])).toBe("paused")
    expect(state([source({ failed: true })])).toBe("fail")
    expect(state([source({ overdue: true })])).toBe("fail")
    expect(state([source({ checkedAt: null, createdAt: ago(0.1) })])).toBe("wait")
    expect(state([source({ checkedAt: null })])).toBe("fail")
    expect(state([source({ place: "youtube" })])).toBe("none")
  })
  it("one healthy search is enough for a brand, and the brands without one are named", () => {
    expect(state([source({ failed: true }), source()])).toBe("ok")
    expect(placeStatus("tiktok", [source()], ["b1", "b2"], now)).toMatchObject({ state: "part", missing: ["b2"] })
    expect(state([source({ brands: [] })], ["b1", "b2"])).toBe("ok")
  })
  it("a place that waits everywhere is not called searched", () => {
    expect(state([source({ brands: [], checkedAt: null, createdAt: ago(0.1) })], ["b1", "b2"])).toBe("wait")
  })
})
