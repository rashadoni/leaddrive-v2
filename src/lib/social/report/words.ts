import { createTranslator } from "next-intl"
import { locales, type Locale } from "@/i18n/routing"
import type { FindingDecision, FindingTone } from "@/lib/social/findings/model"
import type { Say } from "./sentences"

const NAMES: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", twitter: "X", telegram: "Telegram", vkontakte: "VK" }
export interface ReportWords { t: Say; place: (place: string) => string; tone: (tone: FindingTone) => string; decision: (decision: FindingDecision | null) => string }

export const localeOf = (asked: string | null | undefined, otherwise: Locale = "az"): Locale => ((locales as readonly string[]).includes(asked ?? "") ? (asked as Locale) : otherwise)

export async function reportWords(locale: Locale): Promise<ReportWords> {
  const messages = (await import(`../../../../messages/${locale}.json`)).default
  const of = (namespace: string) => createTranslator({ locale, messages, namespace }) as unknown as Say
  const t = of("socialReport"), findings = of("socialFindings")
  return { t, place: (place) => (place === "web" ? findings("webPlace") : NAMES[place] ?? place), tone: (tone) => findings(`tones.${tone}`), decision: (decision) => t(`decision.${decision ?? "none"}`) }
}

export { reportLead, reportTitle } from "./sentences"
