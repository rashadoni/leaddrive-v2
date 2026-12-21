/**
 * The rules of the conversation analysis («Söhbət analitikası», src/lib/call-quality) on conversations as they
 * are stored: what is counted, what is believed of the model's reading, and what is worked out from the
 * course of the conversation. No database and no model — the model's answer is written out by hand, including
 * the things a model gets wrong (a quote nobody said, a mood for the operator, a kind that does not exist).
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { CallReadingError, judgeCall, locateQuote, moodEnds, quoteInText, turningPointsOf, withinScript } from "@/lib/call-quality/derive"
import { LINE_SCRIPTED_SENTENCES, quotedSentences, scriptedSentencesFor } from "@/lib/call-quality/scripted"
import { ZEYTUN_INBOUND_CLOSING, ZEYTUN_LINE_PROMPT } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { PROMPT_TURNS_MAX, promptTurns, readingFromText } from "@/lib/call-quality/read"
import { isCallQualityMinute } from "@/lib/call-quality/tick"
import { enoughToJudge, handedToPerson, measureTurns, speaksForOperator, turnsOfTranscript, wordsOf } from "@/lib/call-quality/turns"
import {
  BOARD_FILTERS, CONFIDENCES, GOOD_KINDS, OUTCOMES, QUEUE_FILTERS, SIGNAL_KIND_LIST, SIGNAL_KINDS, TILE_SIGNALS, isBoardFilter,
  isTileFilter, signalFitsFilter, type RawCallReading,
} from "@/lib/call-quality/types"
import { choiceFromParams, insightsHref, placeInQueue } from "@/components/call-quality/queue-walk"

/** A bank's call that goes wrong: the third call about a blocked card. Turn numbers in the comments are from 1. */
const BLOCKED_CARD = [
  "AI operator: Salam, Nümunə Bank, sizə necə kömək edə bilərəm?", // 1
  "Müştəri: Salam. Kartım yenə bloklanıb, pulumu çıxara bilmirəm.", // 2
  "AI operator: Sistemdə heç nə görünmür, bir az gözləyin.", // 3
  "Müştəri: Üçüncü dəfədir zəng edirəm, hər dəfə eyni cavabı alıram!", // 4
  "AI operator: Mən sizə artıq dedim, bu bizim problemimiz deyil, filiala gedin.", // 5
  "Müştəri: Belə olmaz. Həll etməsəniz, Mərkəzi Banka şikayət yazacam.", // 6
  "AI operator: Başa düşdüm.", // 7
  "Müştəri: Sağ olun, çox pis xidmətdir.", // 8
].join("\n")

const reading = (over: Partial<RawCallReading> = {}): RawCallReading => ({
  moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }, { turn: 6, mood: -2 }, { turn: 8, mood: -2 }],
  signals: [
    { kind: "repeat_contact", turn: 4, quote: "üçüncü dəfədir zəng edirəm" },
    { kind: "complaint_intent", turn: 6, quote: "Həll etməsəniz Mərkəzi Banka şikayət yazacam" },
    { kind: "passes_responsibility", turn: 5, quote: "bu bizim problemimiz deyil, filiala gedin" },
  ],
  good: [],
  outcome: "unresolved",
  hadRequest: true,
  confidence: "high",
  ...over,
})

describe("a stored transcript as turns", () => {
  it("reads who spoke from the labels the calls are stored with, and joins a line with no label to the turn before it", () => {
    const turns = turnsOfTranscript("Müştəri: Salam\nAI operator: Buyurun,\nsizi dinləyirəm\nOperator: Bəli\n\nMüştəri:   ")
    expect(turns).toEqual([
      { speaker: "customer", text: "Salam" },
      { speaker: "operator", text: "Buyurun, sizi dinləyirəm", ai: true },
      { speaker: "operator", text: "Bəli" },
    ])
  })

  it("in a call the AI handed to a person, the person is judged by their own words: a quote of the AI's is no quote of theirs", () => {
    const handed = turnsOfTranscript([
      "Müştəri: Salam, kartım bloklanıb, pulumu çıxara bilmirəm.",
      "AI operator: Bu bizim problemimiz deyil, başqa yerə zəng edin.",
      "Müştəri: Menecerlə danışmaq istəyirəm, xahiş edirəm.",
      "Operator: Salam, mən Aysel. Kartınızı indi yoxlayıram.",
      "Müştəri: Çox sağ olun, gözləyirəm.",
    ].join("\n"))
    expect(handedToPerson(handed)).toBe(true)
    expect(speaksForOperator(handed, handed[1])).toBe(false)
    expect(speaksForOperator(handed, handed[3])).toBe(true)
    // A call only the AI took: its words are the operator's, as before.
    const aiOnly = handed.filter((turn) => !(turn.speaker === "operator" && !turn.ai))
    expect(handedToPerson(aiOnly)).toBe(false)
    expect(speaksForOperator(aiOnly, aiOnly[1])).toBe(true)
    expect(locateQuote(handed, "operator", 1, "Bu bizim problemimiz deyil")).toBeNull()
    expect(locateQuote(aiOnly, "operator", 1, "Bu bizim problemimiz deyil")).toEqual({ turn: 1, quote: "Bu bizim problemimiz deyil" })
    expect(locateQuote(handed, "operator", 3, "Kartınızı indi yoxlayıram")).toMatchObject({ turn: 3 })
    // The customer's words and «whoever said it» are not narrowed.
    expect(locateQuote(handed, null, 1, "Bu bizim problemimiz deyil")).toEqual({ turn: 1, quote: "Bu bizim problemimiz deyil" })
  })

  it("gives no turns for a text that does not say who spoke: nobody's words are guessed", () => {
    expect(turnsOfTranscript("Salam, kartım bloklanıb. Bir az gözləyin.")).toEqual([])
    expect(turnsOfTranscript(null)).toEqual([])
  })

  it("counts words and turns of each side and the operator's share of the words", () => {
    const measured = measureTurns(turnsOfTranscript(BLOCKED_CARD))
    expect(measured).toEqual({ customerWords: 29, operatorWords: 27, operatorShare: 48, customerTurns: 4, operatorTurns: 4, longestOperatorWords: 10 })
    expect(wordsOf("— 966-ya, yazacam!  ")).toBe(2)
  })

  it("calls a conversation too short to judge when the customer said a few words or spoke once", () => {
    expect(enoughToJudge(measureTurns(turnsOfTranscript("AI operator: Salam\nMüştəri: Alo\nMüştəri: Səhv düşmüşəm")))).toBe(false)
    expect(enoughToJudge(measureTurns(turnsOfTranscript("AI operator: Salam\nMüştəri: Mənim kartım bloklanıb, pulumu çıxara bilmirəm, kömək edin")))).toBe(false)
    expect(enoughToJudge(measureTurns(turnsOfTranscript("Müştəri: Mənim kartım bloklanıb, pulumu çıxara bilmirəm\nMüştəri: Kömək edin, xahiş edirəm")))).toBe(false)
    expect(enoughToJudge(measureTurns(turnsOfTranscript(BLOCKED_CARD)))).toBe(true)
  })
})

describe("what a company told its AI to say word for word", () => {
  it("keeps the order line's sentences as the line's own rules say them", () => {
    expect(ZEYTUN_LINE_PROMPT).toContain(`"${LINE_SCRIPTED_SENTENCES[0]}"`)
    expect(LINE_SCRIPTED_SENTENCES[1]).toBe(ZEYTUN_INBOUND_CLOSING)
  })

  it("takes the sentences a rule puts in quotes, never a tool's word", () => {
    expect(quotedSentences("Soruşanda de: «Qiyməti menecer bildirəcək.» Axtarışa \"history:\" yaz. Və “bir də deyin zəhmət olmasa”."))
      .toEqual(["Qiyməti menecer bildirəcək.", "bir də deyin zəhmət olmasa"])
  })

  it("collects the line's sentences for a line call, and the channel's greetings and quoted sentences for any AI call", () => {
    const organizationSettings = { pharmacyPhoneOrders: { lineSpeech: { greeting: "Aptek xətti, salam!", closing: "Xoş günlər!",
      manner: "", knowledge: "", rules: "Gecikmə olsa de: «Sifarişiniz sabah çatacaq.»" } } }
    const channelSettings = { voiceAgentInboundGreeting: "Salam, buyurun.", voiceAgentPrompt: "Həmişə de: «Sizi menecerlə birləşdirirəm.»" }
    expect(scriptedSentencesFor({ orderLine: true, organizationSettings, channelSettings })).toEqual([
      ...LINE_SCRIPTED_SENTENCES, "Aptek xətti, salam!", "Xoş günlər!", "Sifarişiniz sabah çatacaq.", "Salam, buyurun.", "Sizi menecerlə birləşdirirəm.",
    ])
    // Not a line call: the organization's line speech is not this AI's.
    expect(scriptedSentencesFor({ orderLine: false, organizationSettings, channelSettings })).toEqual(["Salam, buyurun.", "Sizi menecerlə birləşdirirəm."])
    expect(scriptedSentencesFor({ orderLine: false, organizationSettings: null, channelSettings: null })).toEqual([])
  })
})

describe("a quote is the transcript's own words or nothing", () => {
  const said = "Belə olmaz. Həll etməsəniz, Mərkəzi Banka şikayət yazacam."

  it("finds the words whatever the model did to case, punctuation and the dotted letters, and returns them as they were said", () => {
    expect(quoteInText(said, "hell etmeseniz merkezi banka sikayet yazacam")).toBe("Həll etməsəniz, Mərkəzi Banka şikayət yazacam.")
    expect(quoteInText(said, "HƏLL ETMƏSƏNİZ — MƏRKƏZİ BANKA")).toBe("Həll etməsəniz, Mərkəzi Banka")
  })

  it("looks a stitched quote up by its longest part", () => {
    expect(quoteInText(said, "Belə olmaz… Mərkəzi Banka şikayət yazacam")).toBe("Mərkəzi Banka şikayət yazacam.")
  })

  it("keeps its place after a character outside the basic plane, and never cuts a quote through the middle of one", () => {
    // Mathematical digits are two units long each: the words after them must still come out whole.
    expect(quoteInText("𝟏𝟐𝟑 hesab, mən şikayət edəcəyəm! sonra danışarıq", "mən şikayət edəcəyəm")).toBe("mən şikayət edəcəyəm!")
    expect(quoteInText("𝐀𝐁 bankı haqqında mən şikayət edəcəyəm", "𝐀𝐁 bankı haqqında")).toBe("𝐀𝐁 bankı haqqında")
    const long = `${"söz ".repeat(59)}abc😀 davamı var və bu cümlə çox uzundur`
    const found = quoteInText(long, long)!
    expect(found.endsWith("…")).toBe(true)
    // No half of a character at the cut: the text survives a round trip through UTF-8.
    expect(Buffer.from(found, "utf8").toString("utf8")).toBe(found)
    expect(found).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
  })

  it("does not find what was not said, and does not look up a word that would be in any conversation", () => {
    expect(quoteInText(said, "Məhkəməyə verəcəm sizi")).toBeNull()
    expect(quoteInText(said, "olmaz")).toBeNull()
    expect(quoteInText(said, "")).toBeNull()
  })
})

describe("what is believed of the model's reading", () => {
  const turns = turnsOfTranscript(BLOCKED_CARD)

  it("keeps a signal with the transcript's own words, under the turn they were said in", () => {
    const verdict = judgeCall(turns, reading())
    expect(verdict.status).toBe("analysed")
    expect(verdict.signals.find((signal) => signal.kind === "complaint_intent")).toEqual({
      kind: "complaint_intent", area: "customer", severity: "critical", speaker: "customer",
      quote: "Həll etməsəniz, Mərkəzi Banka şikayət yazacam.", turnIndex: 5,
    })
    expect(verdict.signals.find((signal) => signal.kind === "passes_responsibility")).toMatchObject({ area: "operator", speaker: "operator", turnIndex: 4 })
    expect(verdict.signals.find((signal) => signal.kind === "repeat_contact")).toMatchObject({ quote: "Üçüncü dəfədir zəng edirəm", turnIndex: 3 })
  })

  it("drops a signal whose quote nobody said, and one that quotes the other speaker's words", () => {
    const verdict = judgeCall(turns, reading({
      signals: [
        { kind: "leaving_intent", turn: 6, quote: "Hesabımı bağlayıb başqa banka keçəcəm" },
        // The customer said it; the operator is not marked for the customer's words.
        { kind: "rude_language", turn: 8, quote: "çox pis xidmətdir" },
        { kind: "complaint_intent", turn: 6, quote: "Mərkəzi Banka şikayət yazacam" },
      ],
    }))
    expect(verdict.signals.map((signal) => signal.kind).sort()).toEqual(["complaint_intent", "left_upset", "no_solution"])
  })

  it("finds the quote in another turn of the same speaker when the model named the wrong turn", () => {
    const verdict = judgeCall(turns, reading({ signals: [{ kind: "complaint_intent", turn: 2, quote: "Mərkəzi Banka şikayət yazacam" }] }))
    expect(verdict.signals.find((signal) => signal.kind === "complaint_intent")?.turnIndex).toBe(5)
  })

  it("takes one signal of a kind, ignores a kind that does not exist and a kind only the code may derive", () => {
    const verdict = judgeCall(turns, reading({
      moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: 0 }, { turn: 6, mood: 0 }, { turn: 8, mood: 0 }],
      outcome: "resolved",
      signals: [
        { kind: "repeat_contact", turn: 4, quote: "Üçüncü dəfədir zəng edirəm" },
        { kind: "repeat_contact", turn: 4, quote: "hər dəfə eyni cavabı alıram" },
        { kind: "fraud", turn: 4, quote: "Üçüncü dəfədir zəng edirəm" },
        { kind: "saved_call", turn: 7, quote: "Başa düşdüm" },
        { kind: "left_upset", turn: 8, quote: "çox pis xidmətdir" },
      ],
    }))
    expect(verdict.signals.map((signal) => signal.kind)).toEqual(["repeat_contact"])
  })

  it("keeps a mood only for a turn the customer spoke, once, on the scale", () => {
    const verdict = judgeCall(turns, reading({
      moods: [{ turn: 2, mood: -1 }, { turn: 3, mood: 2 }, { turn: 4, mood: -5 }, { turn: 4, mood: -2 }, { turn: 4, mood: 1 }, { turn: 99, mood: 0 }, { turn: 8, mood: -2 }],
    }))
    expect(verdict.result?.moods).toEqual([{ turn: 1, mood: -1 }, { turn: 3, mood: -2 }, { turn: 7, mood: -2 }])
  })

  it("refuses a reading with nothing to use, so the attempt is counted as failed and not stored as a calm call", () => {
    expect(() => judgeCall(turns, null)).toThrow(CallReadingError)
    expect(() => judgeCall(turns, reading({ moods: [{ turn: 3, mood: 1 }] }))).toThrow(/no_moods/)
  })

  it("does not ask the reading at all when too little was said: «not enough» is a verdict, not a low mark", () => {
    const short = turnsOfTranscript("AI operator: Salam, buyurun\nMüştəri: Alo\nMüştəri: Səhv düşmüşəm")
    expect(judgeCall(short, null)).toEqual({ status: "not_enough", moodStart: null, moodEnd: null, moodWorst: null, outcome: null, result: null, signals: [] })
  })

  it("drops a signal about the operator that quotes what the company told its AI to say, and nothing else", () => {
    const line = turnsOfTranscript([
      "AI operator: Satış şöbəsi, salam!",
      "Müştəri: Siz robotsunuz? Mən şikayət etmək istəyirəm, bu nə xidmətdir.",
      "AI operator: Mən yalnız sifariş qəbul edirəm, nə əlavə edək?",
      "Müştəri: Yaxşı, iki qutu Nurofen yazın zəhmət olmasa.",
    ].join("\n"))
    const offTopic = reading({
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: 0 }],
      signals: [
        { kind: "complaint_intent", turn: 2, quote: "Mən şikayət etmək istəyirəm" },
        { kind: "rude_language", turn: 3, quote: "Mən yalnız sifariş qəbul edirəm" },
      ],
      outcome: "resolved",
    })
    const scripted = judgeCall(line, offTopic, null, LINE_SCRIPTED_SENTENCES)
    expect(scripted.signals.map((signal) => signal.kind)).toEqual(["complaint_intent"])
    // Not a made-up quote: the reading is trusted as before.
    expect(scripted.result?.confidence).toBe("high")
    // Without the script — a person's call — the same words are judged as said.
    expect(judgeCall(line, offTopic).signals.map((signal) => signal.kind)).toEqual(["complaint_intent", "rude_language"])
    // A customer's words are never anyone's script, whatever sentence they repeat.
    expect(judgeCall(line, offTopic, null, ["Siz robotsunuz? Mən şikayət etmək istəyirəm, bu nə xidmətdir."]).signals.map((signal) => signal.kind))
      .toEqual(["complaint_intent", "rude_language"])
  })

  it("calls a quote the script's only when all of it lies within one sentence, and not a word or two of one", () => {
    const sentences = ["Mən yalnız sifariş qəbul edirəm, nə əlavə edək?"]
    expect(withinScript("mən yalnız SİFARİŞ qəbul edirəm", sentences)).toBe(true)
    expect(withinScript("Mən yalnız sifariş qəbul edirəm, nə əlavə edək?", sentences)).toBe(true)
    // More than the sentence: what was said around it may be the fault.
    expect(withinScript("Axmaq sualdır. Mən yalnız sifariş qəbul edirəm", sentences)).toBe(false)
    expect(withinScript("nə əlavə", sentences)).toBe(false)
    expect(withinScript("Mən yalnız sifariş qəbul edirəm", [])).toBe(false)
  })

  it("lowers its confidence when most of what the model quoted was not in the conversation", () => {
    const verdict = judgeCall(turns, reading({
      signals: [
        { kind: "leaving_intent", turn: 6, quote: "Hesabımı bağlayıb başqa banka keçəcəm" },
        { kind: "supervisor_requested", turn: 6, quote: "Rəhbərinizi çağırın, onunla danışacam" },
        { kind: "complaint_intent", turn: 6, quote: "Mərkəzi Banka şikayət yazacam" },
      ],
    }))
    expect(verdict.result?.confidence).toBe("low")
    expect(judgeCall(turns, reading()).result?.confidence).toBe("high")
  })
})

describe("what follows from the course of the conversation", () => {
  const turns = turnsOfTranscript(BLOCKED_CARD)

  it("says the customer left upset — urgently when they ended very upset — with their last unhappy words", () => {
    const upset = judgeCall(turns, reading()).signals.find((signal) => signal.kind === "left_upset")
    expect(upset).toMatchObject({ severity: "critical", quote: "Sağ olun, çox pis xidmətdir.", turnIndex: 7 })
    const mild = judgeCall(turns, reading({ moods: [{ turn: 2, mood: 0 }, { turn: 4, mood: -1 }, { turn: 6, mood: -1 }, { turn: 8, mood: -1 }] }))
    expect(mild.signals.find((signal) => signal.kind === "left_upset")?.severity).toBe("warning")
  })

  it("reads the beginning and the end from a third of what the customer said, not from one polite goodbye", () => {
    const points = [-2, -2, -1, -2, -2, 1].map((mood, turn) => ({ turn, mood: mood as -2 | -1 | 0 | 1 | 2 }))
    expect(moodEnds(points)).toEqual({ start: -2, end: 0, worst: -2 })
    // Half-way goes toward neutral: [-1, 0] is not an alarm.
    expect(moodEnds([{ turn: 0, mood: -1 }, { turn: 1, mood: 0 }, { turn: 2, mood: 0 }, { turn: 3, mood: 0 }, { turn: 4, mood: 0 }, { turn: 5, mood: -1 }]).end).toBe(0)
  })

  it("names the turning points with what the operator had said just before", () => {
    const points = judgeCall(turns, reading()).result!.turningPoints
    expect(points).toEqual([{
      turn: 3, direction: "down", from: -1, to: -2,
      customerQuote: "Üçüncü dəfədir zəng edirəm, hər dəfə eyni cavabı alıram!",
      operatorBefore: { turn: 2, quote: "Sistemdə heç nə görünmür, bir az gözləyin." },
    }])
    // No more than four, the largest moves, told in order.
    const many = turningPointsOf([0, -1, 0, -2, 0, 1, 2, 0].map((mood, index) => ({ turn: index, mood: mood as -2 | -1 | 0 | 1 | 2 })),
      Array.from({ length: 8 }, () => ({ speaker: "customer" as const, text: "söz" })))
    expect(many.map((point) => point.turn)).toEqual([3, 4, 7, 1].sort((a, b) => a - b))
  })

  it("marks a call with a request that ended with neither a solution nor a next step — unless the operator named a next step", () => {
    expect(judgeCall(turns, reading()).signals.some((signal) => signal.kind === "no_solution")).toBe(true)
    expect(judgeCall(turns, reading({ hadRequest: false })).signals.some((signal) => signal.kind === "no_solution")).toBe(false)
    expect(judgeCall(turns, reading({ outcome: "next_step" })).signals.some((signal) => signal.kind === "no_solution")).toBe(false)
  })

  it("calls a call saved when it began upset and ended pleased, with the operator's words before the turn upward", () => {
    const saved = turnsOfTranscript([
      "AI operator: Salam, sizə necə kömək edə bilərəm?",
      "Müştəri: Hesabımdan iki dəfə komissiya tutulub, bu nə biabırçılıqdır!",
      "AI operator: Üzr istəyirəm, haqlısınız. İndi özüm yoxlayıram.",
      "Müştəri: Yaxşı, gözləyirəm, amma çox əsəbiyəm.",
      "AI operator: Artıq komissiya bu gün hesabınıza qaytarılacaq.",
      "Müştəri: Çox sağ olun, bunu gözləmirdim, təşəkkür edirəm!",
    ].join("\n"))
    const verdict = judgeCall(saved, {
      moods: [{ turn: 2, mood: -2 }, { turn: 4, mood: -1 }, { turn: 6, mood: 2 }],
      signals: [],
      good: [
        { kind: "empathy", turn: 3, quote: "Üzr istəyirəm, haqlısınız" },
        { kind: "ownership", turn: 3, quote: "İndi özüm yoxlayıram" },
        { kind: "next_step", turn: 5, quote: "komissiya bu gün hesabınıza qaytarılacaq" },
        { kind: "kindness", turn: 3, quote: "Üzr istəyirəm, haqlısınız" },
      ],
      outcome: "resolved", hadRequest: true, confidence: "high",
    })
    expect(verdict).toMatchObject({ moodStart: -2, moodEnd: 2, moodWorst: -2, outcome: "resolved" })
    expect(verdict.signals).toEqual([{
      kind: "saved_call", area: "good", severity: "good", speaker: "operator",
      quote: "Üzr istəyirəm, haqlısınız. İndi özüm yoxlayıram.", turnIndex: 2,
    }])
    expect(verdict.result?.good.map((item) => [item.kind, item.turn])).toEqual([["empathy", 2], ["ownership", 2], ["next_step", 4]])
  })
})

describe("the model's answer as text", () => {
  it("takes the JSON object out of whatever stands around it, and only the kinds that exist", () => {
    const raw = readingFromText(`Here is the reading:\n{"moods":[[2,-1],{"turn":4,"mood":-2}],"signals":[{"kind":"complaint_intent","turn":6,"quote":"966-ya yazacam"},{"kind":"left_upset","turn":8,"quote":"x"},{"kind":"complaint_intent","turn":6}],"good":[{"kind":"empathy","turn":3,"quote":"Üzr istəyirəm"}],"outcome":"unresolved","hadRequest":true,"confidence":"medium"}\nDone.`)
    expect(raw).toEqual({
      moods: [{ turn: 2, mood: -1 }, { turn: 4, mood: -2 }],
      signals: [{ kind: "complaint_intent", turn: 6, quote: "966-ya yazacam" }],
      good: [{ kind: "empathy", turn: 3, quote: "Üzr istəyirəm" }],
      outcome: "unresolved", hadRequest: true, confidence: "medium",
      // No checklist in the answer: none was asked, and none is made up (lib-call-quality-checklist.test.ts).
      checklist: null,
    })
  })

  it("puts back what was masked before the conversation left, so the quote is looked up as it was said", () => {
    const raw = readingFromText(`{"moods":[[2,0]],"signals":[{"kind":"repeat_contact","turn":2,"quote":"[PHONE_1] nömrəsindən zəng etmişdim"}],"good":[],"outcome":"unclear","hadRequest":false,"confidence":"low"}`,
      (text) => text.replace("[PHONE_1]", "+994501234567"))
    expect(raw.signals[0].quote).toBe("+994501234567 nömrəsindən zəng etmişdim")
  })

  it("refuses what is not an answer", () => {
    expect(() => readingFromText("I cannot help with that.")).toThrow(CallReadingError)
    expect(() => readingFromText("{moods: oops}")).toThrow(/not_an_answer/)
    expect(() => readingFromText("[1,2,3]")).toThrow(CallReadingError)
  })

  it("shows a very long conversation by its beginning and its end, under the numbers the turns really have", () => {
    const long = Array.from({ length: 400 }, (_, index) => ({ speaker: index % 2 ? ("customer" as const) : ("operator" as const), text: `söz ${index}` }))
    const shown = promptTurns(long)
    expect(shown).toHaveLength(PROMPT_TURNS_MAX)
    expect(shown[0].number).toBe(1)
    expect(shown[59].number).toBe(60)
    expect(shown[60].number).toBe(301)
    expect(shown.at(-1)?.number).toBe(400)
    expect(promptTurns(long.slice(0, 20))).toHaveLength(20)
  })
})

describe("the schedule and the words", () => {
  it("runs on every fifth minute of the tick it rides", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 10, minute, 3))
    expect([0, 1, 2, 5, 6, 11, 56, 59].map((minute) => isCallQualityMinute(at(minute)))).toEqual([false, true, false, false, true, true, true, false])
  })

  it("has a name for every signal, outcome and good moment in the three languages", () => {
    for (const locale of ["en", "ru", "az"]) {
      const words = JSON.parse(readFileSync(path.join(process.cwd(), "messages", `${locale}.json`), "utf8")).slice2.callQuality
      for (const kind of SIGNAL_KIND_LIST) {
        expect(words.kinds[kind], `${locale} kinds.${kind}`).toBeTruthy()
        expect(words.kindsShort[kind], `${locale} kindsShort.${kind}`).toBeTruthy()
      }
      for (const outcome of OUTCOMES) expect(words.outcomes[outcome], `${locale} outcomes.${outcome}`).toBeTruthy()
      for (const good of GOOD_KINDS) expect(words.good[good], `${locale} good.${good}`).toBeTruthy()
      for (const confidence of CONFIDENCES) expect(words.confidences[confidence], `${locale} confidences.${confidence}`).toBeTruthy()
      for (const state of ["waiting", "not_enough", "failed", "unreadable", "outside"]) expect(words.states[state].title, `${locale} states.${state}`).toBeTruthy()
    }
  })

  it("derives by code exactly the signals that are about the course of a conversation", () => {
    expect(SIGNAL_KIND_LIST.filter((kind) => SIGNAL_KINDS[kind].from === "course").sort()).toEqual(["left_upset", "no_solution", "saved_call"])
  })
})

describe("what the queue shows and where a supervisor is in it", () => {
  const signalOf = (kind: keyof typeof SIGNAL_KINDS) => ({ kind, area: SIGNAL_KINDS[kind].area })

  it("opens with a tile the signals the tile is about, and with a part of the queue that part", () => {
    expect([...BOARD_FILTERS]).toEqual([...QUEUE_FILTERS, "left_upset", "complaint", "conduct"])
    // «Şikayət niyyəti» is one kind of customer signal, not all of them.
    expect(SIGNAL_KIND_LIST.filter((kind) => signalFitsFilter(signalOf(kind), "complaint"))).toEqual(["complaint_intent"])
    expect(SIGNAL_KIND_LIST.filter((kind) => signalFitsFilter(signalOf(kind), "left_upset"))).toEqual(["left_upset"])
    expect(SIGNAL_KIND_LIST.filter((kind) => signalFitsFilter(signalOf(kind), "conduct")).sort()).toEqual(["long_silence", "no_solution", "operator_interrupts", "passes_responsibility", "rude_language"])
    expect(SIGNAL_KIND_LIST.filter((kind) => signalFitsFilter(signalOf(kind), "good"))).toEqual(["saved_call"])
    expect(SIGNAL_KIND_LIST.filter((kind) => signalFitsFilter(signalOf(kind), "customer"))).toHaveLength(6)
    expect(SIGNAL_KIND_LIST.every((kind) => signalFitsFilter(signalOf(kind), "attention") && signalFitsFilter(signalOf(kind), "all"))).toBe(true)
    for (const filter of Object.keys(TILE_SIGNALS)) expect(isTileFilter(filter) && isBoardFilter(filter)).toBe(true)
    // Not a property of the table's prototype either.
    expect([isBoardFilter("everything"), isBoardFilter("toString"), isTileFilter("constructor"), isBoardFilter(null)]).toEqual([false, false, false, false])
  })

  it("reads the choice an address names and writes back only what is not the default", () => {
    const params = (text: string) => new URLSearchParams(text)
    expect(choiceFromParams(params("days=30&view=calls&filter=conduct"))).toEqual({ days: 30, view: "calls", filter: "conduct" })
    expect(choiceFromParams(params("days=5&view=charts&filter=everything"))).toEqual({ days: 7, view: "attention", filter: "attention" })
    expect(choiceFromParams(null)).toEqual({ days: 7, view: "attention", filter: "attention" })
    expect(insightsHref({ days: 7, view: "attention", filter: "attention" })).toBe("/voip/insights")
    expect(insightsHref({ days: 30, view: "attention", filter: "operator" })).toBe("/voip/insights?days=30&filter=operator")
    expect(insightsHref({ days: 90, view: "calls", filter: "attention" })).toBe("/voip/insights?days=90&view=calls")
    // What it would not read back it does not write.
    expect(insightsHref({ days: 5, filter: "everything" as never })).toBe("/voip/insights")
  })

  it("says where a call stands in the remembered queue — and nothing for a call that is not in it", () => {
    const queue = JSON.stringify(["a", "b", "c"])
    expect(placeInQueue(queue, "a")).toEqual({ position: 1, total: 3, previous: null, next: "b" })
    expect(placeInQueue(queue, "b")).toEqual({ position: 2, total: 3, previous: "a", next: "c" })
    expect(placeInQueue(queue, "c")).toEqual({ position: 3, total: 3, previous: "b", next: null })
    expect(placeInQueue(queue, "z")).toBeNull()
    // What the tab kept may be anything: nothing of it may throw or lead somewhere odd.
    expect([placeInQueue("", "a"), placeInQueue("not json", "a"), placeInQueue('{"a":1}', "a")]).toEqual([null, null, null])
    expect(placeInQueue(JSON.stringify(["a", 7, null, "b"]), "a")).toEqual({ position: 1, total: 2, previous: null, next: "b" })
  })
})
