/**
 * The words a quick-start template and the default tier ladder are written
 * with — in the organization's own language.
 *
 * Both used to be seeded in English whatever the company spoke: a café working
 * in Azerbaijani got the rule «1 point per $1 spent» (a dollar, in a shop that
 * counts in manats) on its POS and «Entry tier — every new member starts here»
 * on its tiers, and its customers saw «Bronze» where the dashboard said
 * «Bürünc» (owner's review, 2026-12-06). The names are stored on the rows in the
 * company's language — and shown in the READER's (`shownTier`, `shownRuleName`):
 * a company seeded in Russian read «Бронза» on its Azerbaijani screens (owner,
 * 2026-12-14). Words the company wrote itself are shown exactly as written.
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

const NUMBER_LOCALE: Record<SeedLanguage, string> = { az: "ru-RU", ru: "ru-RU", en: "en-US" }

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

const LANGUAGES: readonly SeedLanguage[] = ["az", "ru", "en"]

/** What a default description looks like in each language, whatever number it was stored with. */
const TIER_DESCRIPTIONS: Record<SeedLanguage, RegExp> = {
  az: /^(?:Başlanğıc səviyyə: hər yeni iştirakçı buradan başlayır\.|Ümumi [\d\s.,]+ xal toplayan iştirakçılar\.)$/u,
  ru: /^(?:Начальный уровень: с него начинает каждый новый участник\.|Участники, набравшие всего [\d\s.,]+ баллов\.)$/u,
  // The second line is what the ladder was seeded with before 2026-12-06, in every company.
  en: /^(?:Entry tier: every new member starts here\.|Members who have earned [\d\s.,]+ points in total\.|Entry tier — every new member starts here\.|(?:Engaged customers|Loyal customers|Top-tier customers|VIPs) \(≥[\d,]+ lifetime points\)\.(?: Concierge support\.)?)$/u,
}

export type StoredTier = { code: string; name: string; description?: string | null; minLifetimePoints: number }

/**
 * A tier's words for a reader of `language`. A default description is said in that language; the name too, but only
 * while name and description are still the pair one language was seeded with — a company that renamed «Qızıl» to
 * «Gold» keeps its «Gold».
 */
export function shownTier(tier: StoredTier, language: SeedLanguage): { name: string; description: string | null } {
  const description = tier.description ?? null
  const seeded = description === null ? undefined : LANGUAGES.find((candidate) => TIER_DESCRIPTIONS[candidate].test(description))
  if (!seeded) return { name: tier.name, description }
  const own = seedTierTexts(tier, language)
  return { name: TIER_NAMES[tier.code]?.[seeded] === tier.name ? own.name : tier.name, description: own.description }
}

/** Names an earn rule gets without anyone typing one: the quick start's, and those the rule form fills in. */
const DEFAULT_RULE_NAMES: ReadonlyArray<Record<SeedLanguage, string>> = [
  ...Object.values(RULE_NAMES),
  { az: "Alışlar üçün xal", ru: "Баллы за покупки", en: "Points for purchases" },
  { az: "Uğurlu sövdə bonusu", ru: "Бонус за выигранную сделку", en: "Deal won bonus" },
  { az: "Salamlama bonusu", ru: "Приветственный бонус", en: "Welcome bonus" },
  { az: "Tövsiyə bonusu", ru: "Бонус за рекомендацию", en: "Referral bonus" },
  { az: "Ad günü bonusu", ru: "Бонус на день рождения", en: "Birthday bonus" },
  { az: "Rəy mükafatı", ru: "Награда за отзыв", en: "Review reward" },
  { az: "Sorğu mükafatı", ru: "Награда за опрос", en: "Survey reward" },
  { az: "Xüsusi qazanma qaydası", ru: "Свое правило начисления", en: "Custom earning rule" },
]

/** What the quick start stored before 2026-12-06, whatever the company spoke. */
const OLD_PURCHASE_RULE_NAME = "1 point per $1 spent"

/** A rule's name for a reader of `language`: a default one is translated, a typed one is left alone. */
export function shownRuleName(name: string, language: SeedLanguage): string {
  if (name === OLD_PURCHASE_RULE_NAME) return RULE_NAMES["points-per-dollar"][language]
  const known = DEFAULT_RULE_NAMES.find((names) => LANGUAGES.some((candidate) => names[candidate] === name))
  // «Welcome bonus» is two defaults in English; a reader of the stored language sees what is stored.
  return !known || known[language] === name ? name : known[language]
}
