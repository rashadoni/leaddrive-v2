import { createTranslator } from "next-intl"
import type { Locale } from "@/i18n/routing"

export type BuilderWords = (key: string, values?: Record<string, string | number>) => string

/** The builder's words in one language: a report is written by the server, on the screen and in the file alike. */
export async function reportWords(locale: Locale): Promise<BuilderWords> {
  const messages = (await import(`../../../messages/${locale}.json`)).default
  return createTranslator({ locale, messages, namespace: "reportBuilder" }) as unknown as BuilderWords
}
