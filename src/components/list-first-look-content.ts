"use client"

/**
 * The words and example records `ListFirstLook` shows for each list. The examples are made here, on the screen:
 * invented names, the organisation's own currency, days counted from today — nothing is read from or written to
 * the database. A new list gets its texts in `firstLook.<list>` (az, ru, en) and a case here.
 */
import { useLocale, useTranslations } from "next-intl"
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import type { FirstLookExample } from "@/components/list-first-look"

export type FirstLookList = "deals" | "leads" | "contacts" | "companies"

const DAY_MS = 86_400_000
const ROWS = ["r1", "r2", "r3"] as const

export function useFirstLookContent(list: FirstLookList): {
  title: string
  text: string
  add: string
  /** Only lists that can be filled from a file have it. */
  importLabel?: string
  examples: FirstLookExample[]
} {
  const t = useTranslations("firstLook")
  const tDeals = useTranslations("deals")
  const tLeads = useTranslations("leads")
  const tCompanies = useTranslations("companies")
  const locale = useLocale()

  const sum = (amount: number) => `${new Intl.NumberFormat(locale === "en" ? "en-US" : "ru-RU").format(amount)} ${getCurrencySymbol()}`
  const day = (ahead: number) => formatDate(new Date(Date.now() + ahead * DAY_MS), locale, { day: "2-digit", month: "2-digit", year: "numeric" })
  const base = ROWS.map((row) => ({ name: t(`${list}.${row}.name`), about: t(`${list}.${row}.about`) }))

  const extras: Record<FirstLookList, Omit<FirstLookExample, "name" | "about">[]> = {
    deals: [
      { figure: sum(4800), when: day(22), state: tDeals("stageProposal"), progress: 3 },
      { figure: sum(1200), when: day(30), state: tDeals("stageNegotiation"), progress: 2 },
      { figure: sum(2400), when: day(43), state: tDeals("stageLead"), progress: 1 },
    ],
    leads: [
      { figure: sum(1500), state: tLeads("statusNew"), progress: 1 },
      { figure: sum(900), state: tLeads("statusContacted"), progress: 2 },
      { figure: sum(3200), state: tLeads("statusQualified"), progress: 3 },
    ],
    // numbers no one can be reached at
    contacts: [{ figure: "+994 50 000 00 01" }, { figure: "+994 50 000 00 02" }, { figure: "+994 50 000 00 03" }],
    companies: [
      { figure: t("contactsCount", { count: 3 }), state: tCompanies("categoryClient") },
      { figure: t("contactsCount", { count: 1 }), state: tCompanies("categoryProspect") },
      { figure: t("contactsCount", { count: 5 }), state: tCompanies("categoryPartner") },
    ],
  }

  return {
    title: t(`${list}.title`),
    text: t(`${list}.text`),
    add: t(`${list}.add`),
    importLabel: list === "contacts" ? t("contacts.import") : undefined,
    examples: base.map((row, index) => ({ ...row, ...extras[list][index] })),
  }
}
