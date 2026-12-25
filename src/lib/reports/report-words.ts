import { createTranslator } from "next-intl"
import type { Locale } from "@/i18n/routing"

export type BuilderWords = (key: string, values?: Record<string, string | number>) => string

/** The builder's words in one language: a report is written by the server, on the screen and in the file alike. */
export async function reportWords(locale: Locale): Promise<BuilderWords> {
  const messages = (await import(`../../../messages/${locale}.json`)).default
  return createTranslator({ locale, messages, namespace: "reportBuilder" }) as unknown as BuilderWords
}

type Codes = Record<string, string>
const codesOf = async (locale: Locale): Promise<Codes> => (await import(`../../../messages/${locale}.json`)).default.analyticsHome.code

/** Where a customer came from and what a request is about are kept as codes («website»); «Analytics» has the words for them. */
export async function codeWords(locale: Locale): Promise<{ shown: (code: string) => string; kept: (typed: string) => string[] }> {
  const [own, ...all] = await Promise.all([locale, "az", "ru", "en"].map((each) => codesOf(each as Locale)))
  return {
    shown: (code) => own[code.toLowerCase()] ?? code,
    // A condition is written as the report shows it, in whichever language it was saved, or as the code itself.
    kept: (typed) => [...new Set([typed, ...all.flatMap((codes) => Object.keys(codes).filter((code) => codes[code].toLowerCase() === typed.toLowerCase()))])],
  }
}
