/**
 * The words the server writes itself: the phone's PDF, the agent's notice and
 * the tasks a check gives. Screens have theirs in messages/*.json.
 */
export type PlanogramLocale = "az" | "ru" | "en"

export function planogramLocale(value: unknown): PlanogramLocale {
  return value === "ru" || value === "en" ? value : "az"
}

/** «3-cü», «6-cı», «1-ci»: the ending follows the number's last word. */
export function azOrdinal(value: number): string {
  const one = value % 10
  const ending = one ? ["", "ci", "ci", "cü", "cü", "ci", "cı", "ci", "ci", "cu"][one] : ["cu", "cu", "ci", "cu", "cı", "ci", "cı", "ci", "ci", "cı"][(value / 10) % 10]
  return `${value}-${ending}`
}

export function shelfName(locale: PlanogramLocale, number: number): string {
  if (locale === "ru") return `Полка ${number}`
  if (locale === "en") return `Shelf ${number}`
  return `${azOrdinal(number)} rəf`
}

const ruPlural = (count: number, one: string, few: string, many: string) => {
  const tens = count % 100, last = count % 10
  return tens >= 11 && tens <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many
}

const WORDS = {
  az: {
    group: "Planoqramlar",
    groupHint: "Rəflərin necə düzülməli olduğu",
    pdfSubtitle: (number: number, day: string) => `Versiya ${number}, ${day}`,
    facings: (count: number) => `${count} feysinq`,
    packs: (count: number) => `dolu rəfdə ${count} ədəd`,
    publishedTitle: (name: string) => `Yeni planoqram: ${name}`,
    updatedTitle: (name: string) => `Planoqram yeniləndi: ${name}`,
    publishedBody: "Ziyarət zamanı təqdimatların içində açın.",
    fixTitle: (name: string) => `Rəfi düzəldin: ${name}`,
    photoTitle: (name: string) => `Rəfin fotosunu yenidən çəkin: ${name}`,
    missing: (name: string) => `${name}: yoxdur`,
    few: (name: string, present: number, planned: number) => `${name}: ${planned} əvəzinə ${present}`,
    other: (name: string) => `${name}: yerində başqa məhsul var`,
    missingTask: (name: string) => `Rəfə qoyun: ${name}`,
    missingTaskNote: (planogram: string) => `«${planogram}» planoqramına görə bu məhsul rəfdə olmalıdır.`,
    missingTaskMany: (name: string, stores: number) => `Rəfə qoyun: ${name} (${stores} mağaza)`,
  },
  ru: {
    group: "Планограммы",
    groupHint: "Как должна стоять полка",
    pdfSubtitle: (number: number, day: string) => `Версия ${number}, ${day}`,
    facings: (count: number) => `${count} ${ruPlural(count, "фейсинг", "фейсинга", "фейсингов")}`,
    packs: (count: number) => `на полной полке ${count} шт.`,
    publishedTitle: (name: string) => `Новая планограмма: ${name}`,
    updatedTitle: (name: string) => `Планограмма обновлена: ${name}`,
    publishedBody: "Откройте её на визите среди презентаций.",
    fixTitle: (name: string) => `Поправьте полку: ${name}`,
    photoTitle: (name: string) => `Снимите полку ещё раз: ${name}`,
    missing: (name: string) => `${name}: нет на полке`,
    few: (name: string, present: number, planned: number) => `${name}: ${present} вместо ${planned}`,
    other: (name: string) => `${name}: на этом месте другой товар`,
    missingTask: (name: string) => `Поставьте на полку: ${name}`,
    missingTaskNote: (planogram: string) => `По планограмме «${planogram}» этот товар должен стоять на полке.`,
    missingTaskMany: (name: string, stores: number) => `Поставьте на полку: ${name} (магазинов: ${stores})`,
  },
  en: {
    group: "Planograms",
    groupHint: "How the shelf has to stand",
    pdfSubtitle: (number: number, day: string) => `Version ${number}, ${day}`,
    facings: (count: number) => `${count} ${count === 1 ? "facing" : "facings"}`,
    packs: (count: number) => `${count} pcs on a full shelf`,
    publishedTitle: (name: string) => `New planogram: ${name}`,
    updatedTitle: (name: string) => `Planogram updated: ${name}`,
    publishedBody: "Open it on a visit, among the presentations.",
    fixTitle: (name: string) => `Fix the shelf: ${name}`,
    photoTitle: (name: string) => `Take the shelf photo again: ${name}`,
    missing: (name: string) => `${name}: missing`,
    few: (name: string, present: number, planned: number) => `${name}: ${present} instead of ${planned}`,
    other: (name: string) => `${name}: another product is in its place`,
    missingTask: (name: string) => `Put on the shelf: ${name}`,
    missingTaskNote: (planogram: string) => `By the planogram “${planogram}” this product has to be on the shelf.`,
    missingTaskMany: (name: string, stores: number) => `Put on the shelf: ${name} (${stores} stores)`,
  },
} as const

export const planogramWords = (locale: PlanogramLocale) => WORDS[locale]
