import { describe, expect, it } from "vitest"
import { seedLanguage, seedRuleName, seedTierTexts } from "@/lib/loyalty/seed-texts"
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
