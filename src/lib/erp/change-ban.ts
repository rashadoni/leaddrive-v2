/**
 * «Даты запрета изменения» (ERP card 046; rules D-1.6, D-6.1–D-6.6): up to which day nobody changes the documents of an organization. What holds is held by the
 * database (`erp_banned_until`); here is the same rule for the screens, and who may be let through. Pure.
 */
import { z } from "zod"
import { MONTH_OPERATION_KIND, OPERATION_KIND, VAT_OFFSET_KIND } from "@/lib/erp/documents"
import { lastDayOf } from "@/lib/erp/vat-offset"

/** "" — every document: «общая дата». */
export const BAN_SECTIONS = ["", "operations", "accounting"] as const
export type BanSection = (typeof BAN_SECTIONS)[number]
/** «all» — everyone, «others» — everyone but whoever closes the months, «user» — one person. */
export const BAN_SCOPES = ["all", "others", "user"] as const
export type BanScope = (typeof BAN_SCOPES)[number]
/** «Бухгалтерский учет»; all the others are of «Оперативный учет». The one list, with `erp_ban_section` of the database (rule D-6.2a waits for a look). */
export const ACCOUNTING_SECTION_KINDS: readonly string[] = [VAT_OFFSET_KIND, OPERATION_KIND, MONTH_OPERATION_KIND]
export const sectionOf = (kind: string): Exclude<BanSection, ""> => (ACCOUNTING_SECTION_KINDS.includes(kind) ? "accounting" : "operations")

export interface Ban { section: BanSection; scope: BanScope; userId: string; until: string }
const latest = (days: readonly string[]) => [...days].sort().at(-1) ?? null
/** The general date of the books: up to it the entries are pinned (rule D-6.5). */
export const pinnedUntil = (bans: readonly Ban[]) => latest(bans.filter((one) => one.scope === "all" && one.section !== "operations").map((one) => one.until))

/** Who may still change a month, in one word: the three answers of the screen; null — everyone, or something finer that only the form says. */
export const BAN_CHOICES = ["nobody", "chief", "books"] as const
export type BanChoice = (typeof BAN_CHOICES)[number]
export function choiceOf(bans: readonly Ban[], month: string): BanChoice | null {
  const end = lastDayOf(month), holds = (section: BanSection, scope: BanScope) => bans.some((one) => one.section === section && one.scope === scope && one.until >= end)
  if (holds("", "all") || holds("accounting", "all")) return "nobody"
  return holds("", "others") ? "chief" : holds("operations", "all") ? "books" : null
}
/** What each answer sets. */
export const BAN_OF_CHOICE: Record<BanChoice, Pick<Ban, "section" | "scope">> = { nobody: { section: "", scope: "all" }, chief: { section: "", scope: "others" }, books: { section: "operations", scope: "all" } }
/** Moved back, or taken away: why has to be said (rule D-6.10). */
export const movesBack = (before: string | null, after: string | null) => before !== null && (after === null || after < before)
/** The dates that pin the entries stand on the last day of a month. */
export const pins = (ban: Pick<Ban, "section" | "scope">) => ban.scope === "all" && ban.section !== "operations"

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value })
export const banSchema = z.object({
  legalEntityId: z.string().min(1).max(64), section: z.enum(BAN_SECTIONS), scope: z.enum(BAN_SCOPES), userId: z.string().max(64).default(""), until: day.nullable(), reason: z.string().trim().max(500).default(""),
}).strict().refine((asked) => (asked.scope === "user") === (asked.userId !== "") && (asked.scope !== "others" || asked.section === ""))
export type BanInput = z.infer<typeof banSchema>

/** What the database says when a day is closed: `erp_refuse_banned`. */
export function readBanError(text: string): { until: string; section: BanSection; day: string } | null {
  const found = /ERP_PERIOD_CLOSED until=(\d{4}-\d{2}-\d{2}) section=(operations|accounting) day=(\d{4}-\d{2}-\d{2})/.exec(text)
  return found && { until: found[1], section: found[2] as BanSection, day: found[3] }
}

/** The last closed day for a document of a kind and a person: `erp_banned_until` of the base says the same (the test holds them together). `closes` — whoever closes the months. */
export function bannedUntil(bans: readonly (Ban & { setById?: string })[], kind: string, who: { userId: string; closes: boolean }): string | null {
  const own = (ACCOUNTING_SECTION_KINDS as readonly string[]).includes(kind) ? "accounting" : "operations"
  const holds = ({ section, scope, userId, setById }: Ban & { setById?: string }) =>
    scope === "all" ? section === "" || section === "accounting" || section === own : scope === "user" ? (section === "" || section === own) && userId === who.userId : who.userId !== "" && who.userId !== setById && !who.closes
  return bans.filter(holds).map((one) => one.until).sort().at(-1) ?? null
}
