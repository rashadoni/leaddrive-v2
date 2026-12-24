/** The answers' screen as rules (src/lib/surveys/results.ts, topics.ts): moods, the one number, the order, the words. */
import { describe, expect, it } from "vitest"
import { inOrder, moodOf, surveyFigure, type SurveyAnswer } from "@/lib/surveys/results"
import { surveyTopics, type AnswerMood } from "@/lib/surveys/topics"

const now = new Date("2026-12-24T12:00:00Z")
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)

describe("how an answer is read", () => {
  it("calls the bottom of every scale unhappy and its top happy", () => {
    expect([0, 6, 7, 8, 9, 10].map((score) => moodOf("nps", score))).toEqual(["bad", "bad", "mid", "mid", "good", "good"])
    expect([1, 2, 3, 4, 5].map((score) => moodOf("csat", score))).toEqual(["bad", "bad", "mid", "good", "good"])
    expect([1, 3, 4, 6, 7].map((score) => moodOf("ces", score))).toEqual(["bad", "bad", "mid", "good", "good"])
    expect(moodOf("nps", null)).toBeNull()
  })

  it("makes one number of the scores: NPS only for the recommendation question, never out of nothing", () => {
    const at = ago(1)
    expect(surveyFigure("nps", [10, 9, 7, 2].map((score) => ({ score, at })), now)).toEqual({ kind: "nps", value: 25, change: null })
    expect(surveyFigure("csat", [5, 4, 4].map((score) => ({ score, at })), now)).toEqual({ kind: "average", value: 4.3, change: null })
    expect(surveyFigure("nps", [], now)).toBeNull()
    expect(surveyFigure("nps", [{ score: null, at }], now)).toBeNull()
  })

  it("speaks of a change only when both months have enough answers", () => {
    const month = (scores: number[], days: number) => scores.map((score) => ({ score, at: ago(days) }))
    expect(surveyFigure("nps", [...month([10, 10, 10, 8, 2], 5), ...month([10, 8, 8, 2, 2], 40)], now)).toMatchObject({ change: 60 })
    expect(surveyFigure("nps", [...month([10, 10, 10, 8, 2], 5), ...month([10, 2], 40)], now)).toMatchObject({ change: null })
  })

  it("puts those who wait for a call first — the unhappiest, then the longest waiting — and the rest by time", () => {
    const answer = (id: string, score: number, days: number, call: SurveyAnswer["call"] = null): SurveyAnswer => ({ id, score, mood: "bad", comment: null, at: ago(days).toISOString(), channel: null, person: { id, name: id, phone: null, phones: [] }, ticket: null, call, answers: [] })
    const waiting = { state: "waiting" } as const
    expect(inOrder([answer("new", 9, 0), answer("w5", 5, 1, waiting), answer("w2-late", 2, 1, waiting), answer("w2-early", 2, 4, waiting), answer("done", 1, 2, { state: "done", at: ago(1).toISOString(), by: null })]).map((one) => one.id)).toEqual(["w2-early", "w2-late", "w5", "new", "done"])
  })
})

describe("what the comments speak about", () => {
  const rows = (...comments: Array<[string | null, AnswerMood | null]>) => comments.map(([comment, mood], index) => ({ id: `r${index}`, comment, mood }))

  it("counts people, not words, and takes the forms of one word together", () => {
    const [first, second, ...rest] = surveyTopics(rows(
      ["Müəllim gəlmədi. Müəllim, müəllim!", "bad"], ["Müəllimin səsi eşidilmir", "bad"], ["Müəllimlər əladır, cədvəl rahatdır", "good"], ["Cədvəli dəyişin", "mid"], ["Otaq", "bad"],
    ))
    expect(first).toEqual({ word: "müəllim", total: 3, good: 1, bad: 2, answers: ["r0", "r1", "r2"] })
    expect(second).toMatchObject({ word: "cədvəl", total: 2, good: 1, bad: 0 })
    // One person's word is not what people speak about.
    expect(rest).toEqual([])
  })

  it("understands Russian endings and the Azerbaijani «İ», and leaves praise and small words out", () => {
    expect(surveyTopics(rows(["Учитель опоздал", "bad"], ["Учителя хорошие, очень хорошо", "good"], ["Всё очень хорошо", "good"])).map((topic) => topic.word)).toEqual(["учитель"])
    expect(surveyTopics(rows(["İnternet zəifdir", "bad"], ["internet yoxdur", "bad"], ["çox yaxşı", "good"], ["Çox yaxşı!", "good"])).map((topic) => topic.word)).toEqual(["internet"])
    expect(surveyTopics(rows([null, "good"], ["", null]))).toEqual([])
  })
})
