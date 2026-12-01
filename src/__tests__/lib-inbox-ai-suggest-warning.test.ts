/**
 * The line under the composer when a suggested AI reply broke a rule (lib/inbox/ai-suggest-warning).
 *
 * Owner 2026-12-01: under a «+» comment both suggestions said «a price or discount that is not in the
 * knowledge», with no price in them — the rule that fired was the promise of a time. The line names the
 * rule the reply broke and the sentence.
 */
import { describe, expect, it } from "vitest"
import { WARNING_SENTENCE_MAX, aiSuggestionWarning } from "@/lib/inbox/ai-suggest-warning"

const MORNING = "LeadDrive AI köməkçisi 24/7 işləyir və bütün yazışma səhər sizə danışır — heç bir zəng itmir."

describe("aiSuggestionWarning", () => {
  it("a promise of a time is called that, not a price", () => {
    const line = aiSuggestionWarning("az", { reasons: ["unconfirmed_time"], sentence: MORNING })
    expect(line).toBe(`Göndərməzdən əvvəl yoxlayın — AI cavabında vaxt vədi var: «${MORNING}»`)
    expect(line).not.toContain("qiymət")
  })

  it("a price the knowledge does not hold is still called a price", () => {
    expect(aiSuggestionWarning("ru", { reasons: ["ungrounded_offer"], sentence: "Курс стоит 150 AZN." }))
      .toBe("Проверьте перед отправкой — в ответе ИИ цена или скидка, которой нет в знаниях: «Курс стоит 150 AZN.»")
  })

  it("a claim that something is done is called that", () => {
    expect(aiSuggestionWarning("en", { reasons: ["unsupported_completion"], sentence: "Your request was forwarded." }))
      .toBe("Check before sending — the AI reply has a claim that something is already done: «Your request was forwarded.»")
  })

  it("several reasons are all named, in one order whatever order they came in", () => {
    expect(aiSuggestionWarning("ru", { reasons: ["unsupported_completion", "ungrounded_offer", "unconfirmed_time"], sentence: null }))
      .toBe("Проверьте перед отправкой — в ответе ИИ цена или скидка, которой нет в знаниях, обещание срока и слова о том, что что-то уже сделано")
    expect(aiSuggestionWarning("az", { reasons: ["unconfirmed_time", "ungrounded_offer"], sentence: null }))
      .toBe("Göndərməzdən əvvəl yoxlayın — AI cavabında biliklərdə olmayan qiymət və ya endirim və vaxt vədi var")
  })

  it("a long sentence is cut at a word, so the line stays a line", () => {
    const long = `${"bir iki üç dörd beş ".repeat(20)}səhər`
    const line = aiSuggestionWarning("az", { reasons: ["unconfirmed_time"], sentence: long })
    const quoted = line.slice(line.indexOf("«") + 1, line.lastIndexOf("»"))
    expect(quoted.endsWith("…")).toBe(true)
    expect(quoted.length).toBeLessThanOrEqual(WARNING_SENTENCE_MAX + 1)
    expect(long.startsWith(quoted.slice(0, -1))).toBe(true)
    expect(quoted.slice(0, -1).endsWith(" ")).toBe(false)
  })

  it("with no reason named it says only «check» — never «price»", () => {
    for (const reply of [null, undefined, { reasons: [], sentence: "x" }]) {
      expect(aiSuggestionWarning("az", reply)).toBe("Göndərməzdən əvvəl AI cavabını yoxlayın")
      expect(aiSuggestionWarning("ru", reply)).toBe("Проверьте ответ ИИ перед отправкой")
      expect(aiSuggestionWarning("en", reply)).toBe("Check the AI reply before sending")
    }
  })

  it("an unknown locale reads English", () => {
    expect(aiSuggestionWarning("de", { reasons: ["unconfirmed_time"], sentence: null }))
      .toBe("Check before sending — the AI reply has a promise of a time")
  })
})
