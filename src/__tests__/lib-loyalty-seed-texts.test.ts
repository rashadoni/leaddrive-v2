import { describe, expect, it } from "vitest"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"
import { seedLanguage, seedRuleName, seedTierTexts, shownRuleName, shownTier } from "@/lib/loyalty/seed-texts"
import { LOYALTY_TEMPLATES } from "@/lib/loyalty/templates"

describe("what a quick start writes into the program", () => {
  it("every template's rule has a name in each language, and none of them speaks of dollars", () => {
    for (const template of LOYALTY_TEMPLATES) {
      for (const language of ["az", "ru", "en"] as const) {
        const name = seedRuleName(template.id, template.earnRules[0].name, language)
        expect(name, `${template.id} ${language}`).not.toMatch(/\$/)
        if (language !== "en") expect(name, `${template.id} ${language}`).not.toBe(template.earnRules[0].name)
      }
    }
  })

  it("a tier is named and described in the company's language, with its own threshold", () => {
    expect(seedTierTexts({ code: "bronze", name: "Bronze", minLifetimePoints: 0 }, "az")).toEqual({
      name: "Bürünc",
      description: "Başlanğıc səviyyə: hər yeni iştirakçı buradan başlayır.",
    })
    const gold = seedTierTexts({ code: "gold", name: "Gold", minLifetimePoints: 10000 }, "ru")
    expect(gold.name).toBe("Золото")
    expect(gold.description).toMatch(/10\s000 баллов/)
    expect(seedTierTexts({ code: "silver", name: "Silver", minLifetimePoints: 1000 }, "en").description).toBe("Members who have earned 1,000 points in total.")
  })

  it("a tier or template the list does not know keeps its own name", () => {
    expect(seedTierTexts({ code: "vip", name: "VIP", minLifetimePoints: 5 }, "az").name).toBe("VIP")
    expect(seedRuleName("unknown", "Own rule", "az")).toBe("Own rule")
  })

  it("a language the product does not speak falls back to Azerbaijani", () => {
    expect(seedLanguage("de")).toBe("az")
    expect(seedLanguage(undefined)).toBe("az")
    expect(seedLanguage("ru")).toBe("ru")
  })
})

// Owner, 2026-12-14: «Бронза», «Серебро» on an Azerbaijani screen — the words were stored once, in the company's language.
describe("default words are said in the reader's language, typed ones as typed", () => {
  const LADDER = [["bronze", 0], ["silver", 1000], ["gold", 10000], ["platinum", 50000], ["diamond", 250000]] as const
  const LANGS = ["az", "ru", "en"] as const

  it("a ladder seeded in any language reads in any other", () => {
    for (const [code, minLifetimePoints] of LADDER) {
      for (const stored of LANGS) {
        const row = { code, minLifetimePoints, ...seedTierTexts({ code, name: code, minLifetimePoints }, stored) }
        for (const reader of LANGS) {
          expect(shownTier(row, reader), `${code} ${stored}→${reader}`).toEqual(seedTierTexts({ code, name: code, minLifetimePoints }, reader))
        }
      }
    }
    expect(shownTier({ code: "silver", name: "Серебро", description: "Участники, набравшие всего 1 000 баллов.", minLifetimePoints: 1000 }, "az").name).toBe("Gümüş")
  })

  it("the English ladder every company got before December 2026 is a default one too", () => {
    const old = { code: "gold", name: "Gold", description: "Loyal customers (≥10,000 lifetime points).", minLifetimePoints: 10000 }
    expect(shownTier(old, "az").name).toBe("Qızıl")
    expect(shownTier({ code: "bronze", name: "Bronze", description: "Entry tier — every new member starts here.", minLifetimePoints: 0 }, "ru").name).toBe("Бронза")
  })

  it("a default description follows a threshold the company moved", () => {
    const row = { code: "silver", name: "Gümüş", description: "Ümumi 1 000 xal toplayan iştirakçılar.", minLifetimePoints: 2000 }
    expect(shownTier(row, "az").description).toMatch(/2\s000 xal/)
  })

  it("a name the company chose stays, even when it is another language's default", () => {
    const azWords = seedTierTexts({ code: "gold", name: "Gold", minLifetimePoints: 10000 }, "az").description
    expect(shownTier({ code: "gold", name: "Gold", description: azWords, minLifetimePoints: 10000 }, "az").name).toBe("Gold")
    expect(shownTier({ code: "gold", name: "Gold", description: null, minLifetimePoints: 10000 }, "az")).toEqual({ name: "Gold", description: null })
    expect(shownTier({ code: "vip", name: "Золото", description: "Наши лучшие", minLifetimePoints: 1 }, "az")).toEqual({ name: "Золото", description: "Наши лучшие" })
  })

  it("a rule named by the quick start or by the form is translated, a typed one is not", () => {
    expect(shownRuleName("Баллы за каждую покупку", "az")).toBe("Hər alışa görə xal")
    expect(shownRuleName("1 point per $1 spent", "az")).toBe("Hər alışa görə xal")
    expect(shownRuleName("1 point per $1 spent", "en")).toBe("Points for every purchase")
    expect(shownRuleName("Qəhvə günü", "ru")).toBe("Qəhvə günü")
    const names = (catalogue: typeof az) => catalogue.slice2.loyaltyEarnRules.defaultRuleNames as Record<string, string>
    for (const key of Object.keys(names(az))) {
      expect(shownRuleName(names(az)[key], "ru"), key).toBe(names(ru as unknown as typeof az)[key])
      if (key !== "signup" && key !== "birthday") expect(shownRuleName(names(en as unknown as typeof az)[key], "az"), key).toBe(names(az)[key])
    }
  })
})
