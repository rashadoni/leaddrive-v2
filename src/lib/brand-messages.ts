/**
 * The interface under StaffDrive's name: the same catalog, where the program calls itself StaffDrive instead of
 * «CRM» and «LeadDrive». Written once here rather than as a second set of sentences, so a new sentence of Personnel
 * needs nothing done for it. The employee's app keeps its own name, «LeadDrive Time», while the stores do.
 */
import type { Locale } from "@/i18n/routing"

type Catalog = { [key: string]: string | Catalog }

/** An Azerbaijani ending follows the word's last vowel: «CRM-dən» but «StaffDrive-dan», as «LeadDrive-dan» is. */
const HARD: Record<string, string> = { "ə": "a", "i": "ı", "e": "a" }

function named(text: string, locale: Locale): string {
  if (!text.includes("CRM") && !text.includes("LeadDrive")) return text
  // A sentence that already names StaffDrive tells the two apart («StaffDrive LeadDrive məhsuludur»).
  if (text.includes("StaffDrive")) return text
  return text
    .replace(/\bLeadDrive(?! Time)(?!\w)/g, "StaffDrive")
    .replace(/StaffDrive CRM/g, "StaffDrive")
    .replace(/(?<![\w{])CRM(?![\w}])(-[a-zəıöüğşç]+)?/g, (_, ending: string | undefined) =>
      `StaffDrive${ending ? (locale === "az" ? ending.replace(/[əie]/g, (vowel) => HARD[vowel]) : ending) : ""}`)
}

export function messagesUnderStaffDrive<T extends object>(catalog: T, locale: Locale): T {
  const walk = (part: Catalog): Catalog => Object.fromEntries(Object.entries(part).map(([key, value]) =>
    [key, typeof value === "string" ? named(value, locale) : value && typeof value === "object" && !Array.isArray(value) ? walk(value) : value]))
  return walk(catalog as Catalog) as T
}
