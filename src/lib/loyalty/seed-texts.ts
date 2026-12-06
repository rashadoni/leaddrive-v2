/**
 * The words a quick-start template and the default tier ladder are written
 * with — in the organization's own language.
 *
 * Both used to be seeded in English whatever the company spoke: a café working
 * in Azerbaijani got the rule «1 point per $1 spent» (a dollar, in a shop that
 * counts in manats) on its POS and «Entry tier — every new member starts here»
 * on its tiers, and its customers saw «Bronze» where the dashboard said
 * «Bürünc» (owner's review, 2026-12-06). The names are stored on the rows, so
 * the language is chosen once, at seeding; the company can rename them after.
 *
 * Pure: no Prisma, safe for client code.
 */
export type SeedLanguage = "az" | "ru" | "en"

export function seedLanguage(value: unknown): SeedLanguage {
  return value === "az" || value === "ru" || value === "en" ? value : "az"
}

const RULE_NAMES: Record<string, Record<SeedLanguage, string>> = {
  "points-per-dollar": { az: "Hər alışa görə xal", ru: "Баллы за каждую покупку", en: "Points for every purchase" },
  "welcome-bonus": { az: "Xoş gəldin hədiyyəsi", ru: "Подарок за вступление", en: "Welcome bonus" },
  "birthday-bonus": { az: "Ad günü hədiyyəsi", ru: "Подарок на день рождения", en: "Birthday bonus" },
  "referral-reward": { az: "Dost gətirənə hədiyyə", ru: "Подарок за приглашённого друга", en: "Referral reward" },
}

/** The name a template's earn rule is stored with; the template's own English name when the template is unknown. */
export function seedRuleName(templateId: string, fallback: string, language: SeedLanguage): string {
  return RULE_NAMES[templateId]?.[language] ?? fallback
}

const TIER_NAMES: Record<string, Record<SeedLanguage, string>> = {
  bronze: { az: "Bürünc", ru: "Бронза", en: "Bronze" },
  silver: { az: "Gümüş", ru: "Серебро", en: "Silver" },
  gold: { az: "Qızıl", ru: "Золото", en: "Gold" },
  platinum: { az: "Platin", ru: "Платина", en: "Platinum" },
  diamond: { az: "Brilyant", ru: "Бриллиант", en: "Diamond" },
}

const NUMBER_LOCALE: Record<SeedLanguage, string> = { az: "az-AZ", ru: "ru-RU", en: "en-US" }

/** A default tier's name and one-line description, the threshold written the way the language writes numbers. */
export function seedTierTexts(
  tier: { code: string; name: string; minLifetimePoints: number },
  language: SeedLanguage,
): { name: string; description: string } {
  const name = TIER_NAMES[tier.code]?.[language] ?? tier.name
  if (tier.minLifetimePoints <= 0) {
    return {
      name,
      description: {
        az: "Başlanğıc səviyyə: hər yeni iştirakçı buradan başlayır.",
        ru: "Начальный уровень: с него начинает каждый новый участник.",
        en: "Entry tier: every new member starts here.",
      }[language],
    }
  }
  const points = new Intl.NumberFormat(NUMBER_LOCALE[language]).format(tier.minLifetimePoints)
  return {
    name,
    description: {
      az: `Ümumi ${points} xal toplayan iştirakçılar.`,
      ru: `Участники, набравшие всего ${points} баллов.`,
      en: `Members who have earned ${points} points in total.`,
    }[language],
  }
}
