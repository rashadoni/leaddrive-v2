import { describe, expect, it } from "vitest"
import {
  READY_TEMPLATES,
  draftFromReady,
  draftPlaceholders,
  draftPreview,
  draftProblems,
  emptyDraft,
  templateNameFrom,
  type TemplateDraft,
} from "@/lib/whatsapp-template-draft"

/**
 * Writing a template without knowing Meta's rules (the owner, 2026-12-20: «шаблоны формы я не нашёл…
 * надо максимально упрощённо»).
 *
 * Two of those rules must never reach the person as a Graph refusal: the name Meta accepts, and the
 * example every gap needs. The ready-made texts carry both already, so pressing one and pressing
 * «send» has to be a complete draft — that is what is asserted here.
 */

describe("the ready-made texts", () => {
  it("are complete drafts: a legal name, an example per gap, and words in every language", () => {
    for (const ready of READY_TEMPLATES) {
      for (const locale of ["az", "ru", "en"] as const) {
        const draft = draftFromReady(ready, locale)
        expect(draft.bodyText.trim(), `${ready.key} ${locale}`).not.toBe("")
        expect(ready.title[locale], `${ready.key} ${locale}`).not.toBe("")
        expect(ready.about[locale], `${ready.key} ${locale}`).not.toBe("")
        // Nothing left to fill in: the person may press «send» at once.
        expect(draftProblems(draft), `${ready.key} ${locale}`).toEqual([])
        expect(draft.sampleValues).toHaveLength(draftPlaceholders(draft.bodyText).length)
        expect(draft.language).toBe(locale)
      }
      // Service templates: Meta prices MARKETING four times higher and the starters must not drift.
      expect(ready.category).toBe("UTILITY")
      expect(ready.name).toMatch(/^[a-z0-9_]{1,512}$/)
    }
  })

  it("preview the sentence with the examples in place", () => {
    const order = READY_TEMPLATES.find((ready) => ready.key === "order_ready")!
    expect(draftPreview(draftFromReady(order, "ru")))
      .toBe("Здравствуйте, Нармин! Ваш заказ 10 упаковок готов. Если есть вопросы, ответьте на это сообщение.")
  })
})

describe("the name Meta accepts", () => {
  it("is made from the words, in any alphabet", () => {
    expect(templateNameFrom("Sifariş hazırdır")).toBe("sifaris_hazirdir")
    expect(templateNameFrom("Ответ на вопрос")).toBe("otvet_na_vopros")
    expect(templateNameFrom("Order is ready!")).toBe("order_is_ready")
    expect(templateNameFrom("  Salam, {{1}}!  ")).toBe("salam_1")
  })

  it("never comes back empty, and never comes back illegal", () => {
    expect(templateNameFrom("!!!")).toBe("sablon")
    expect(templateNameFrom("")).toBe("sablon")
    for (const words of ["Şəkil göndər", "Привет, {{1}}", "a".repeat(200)]) {
      expect(templateNameFrom(words)).toMatch(/^[a-z0-9_]{1,512}$/)
    }
  })
})

describe("what is still missing", () => {
  const own = (patch: Partial<TemplateDraft> = {}): TemplateDraft => ({ ...emptyDraft("az"), ...patch })

  it("names each thing, instead of a button that does nothing", () => {
    expect(draftProblems(own())).toEqual(["name", "body"])
    expect(draftProblems(own({ name: "operator_reply", bodyText: "Salam, {{1}}!" }))).toEqual(["samples"])
    expect(draftProblems(own({ name: "operator_reply", bodyText: "Salam, {{1}}!", sampleValues: ["Nərmin"] }))).toEqual([])
    expect(draftProblems(own({ name: "Operator Reply", bodyText: "Salam" }))).toEqual(["name"])
    expect(draftProblems(own({ name: "ok", bodyText: "a".repeat(1100) }))).toContain("bodyTooLong")
    expect(draftProblems(own({ name: "ok", bodyText: "Salam", footerText: "f".repeat(61) }))).toContain("footerTooLong")
  })

  it("counts the gaps as the body declares them", () => {
    expect(draftPlaceholders("Salam, {{1}}! {{2}} hazırdır.")).toEqual(["1", "2"])
    expect(draftPlaceholders("Heç bir boşluq yoxdur.")).toEqual([])
  })
})
