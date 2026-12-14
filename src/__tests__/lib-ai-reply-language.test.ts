import { describe, expect, it } from "vitest"
import { languageOf, replyLocale } from "@/lib/ai/reply-language"

describe("the language Da Vinci answers in", () => {
  it.each([
    // The owner's own question, 2026-12-14, asked on an English screen.
    ["Satışlarda vəziyyət necədi", "az"],
    ["satislarda veziyyet necedi", "az"],
    ["Bu ay neçə lid gəlib?", "az"],
    ["kim borcludur", "az"],
    ["menim tapsiriqlarim hansilardir, goster", "az"],
    ["Proses axınını ümumiləşdir", "az"],
    ["Как дела с продажами?", "ru"],
    ["покажи deals Acme LLC", "ru"],
    ["Сводка по воронке продаж", "ru"],
    ["How are sales going?", "en"],
    ["Summarize my sales pipeline", "en"],
    ["Top clients by revenue", "en"],
    // A name is not the language of the sentence around it.
    ["show tasks of Əliyev", "en"],
    ["show deals of Ромашка", "en"],
    ["Ромашка ilə vəziyyət necədir", "az"],
    ["Что с Əliyev", "ru"],
  ])("%s → %s", (question, language) => {
    expect(languageOf(question)).toBe(language)
    for (const screen of ["az", "ru", "en"]) expect(replyLocale(question, [], screen)).toBe(language)
  })

  it.each(["Acme", "KPI?", "INV-2026-118", "", "👍"])("«%s» does not say, so the conversation and then the screen decide", (question) => {
    expect(languageOf(question)).toBeNull()
    expect(replyLocale(question, [
      { role: "user", content: "Satışlarda vəziyyət necədi" },
      { role: "assistant", content: "Here is the current sales snapshot" },
    ], "en")).toBe("az")
    expect(replyLocale(question, [], "en")).toBe("en")
    expect(replyLocale(question, undefined, undefined)).toBe("ru")
  })
})
