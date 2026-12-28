"use client"

/** The words of «Hər ay»: days and months as people say them, and what the server refuses in the reader's own language. */
import { useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { byMonth, type MonthlyRow } from "@/lib/invoices/monthly"
import { daysBetween } from "@/lib/invoices/reminder-plan"
import { askInvoices, dayText, InvoiceRefused, localDay, useInvoiceWords } from "../board/kit"

const REFUSED = new Set(["NOT_FOUND", "NOT_RUNNING", "NOT_A_RUN", "LAST_RUN", "NO_PRICE", "PRICE", "MONTH", "AUTO_SEND_NEEDS_EMAIL"])
/** Farther than this the year is named: the January of next month needs none. */
const NEAR_DAYS = 300

export function useMonthlyWords() {
  const t = useTranslations("invoiceMonthly")
  const words = useInvoiceWords()
  const { locale, money } = words
  const month = (day: string) => String(Number(day.slice(5, 7)) - 1)
  const near = (day: string) => Math.abs(daysBetween(localDay(), day)) < NEAR_DAYS
  const at = (day: string) => new Date(`${day}T00:00:00.000Z`)
  /** «1 yanvar», with its year when it is far. */
  const day = (value: string) => (near(value) ? formatDate(at(value), locale, { day: "numeric", month: "long", timeZone: "UTC" }) : dayText(value, locale))
  const monthName = (value: string) => formatDate(at(value), locale, { month: "long", timeZone: "UTC" })
  /** A name that begins a sentence. */
  const up = (text: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
  return {
    t, /** The words «Счета» already has: the same question reads the same in both forms. */ invoice: words.t, locale, money, day, monthName, up,
    /** «354 ₼» for a figure that is looked at, not copied. */
    round: (amount: number, currency: string) => money(amount, currency).replace(/[.,]00(?=\u00a0)/, ""),
    /** «1 yanvar 2027»: a day in a list of days, its year always said. */
    full: (value: string) => formatDate(at(value), locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(/\s*г\.$/, ""),
    /** «1 yanvarda» / «1 января»; English puts the month first, as its dates do everywhere else. */
    inDay: (value: string) => (locale === "en" ? day(value) : `${Number(value.slice(8))}\u00a0${t("monthIn", { month: month(value) })}`),
    during: (value: string) => t("monthDuring", { month: month(value) }),
    from: (value: string) => t("monthFrom", { month: month(value) }),
    it: (value: string) => t("monthIt", { month: month(value) }),
    per: (row: Pick<MonthlyRow, "frequency" | "intervalCount">) => t(`per.${row.frequency}`, { count: Math.max(1, row.intervalCount) }),
    /** «Dekabr hesabı», or the day of it where a schedule is not one of months. */
    bill: (row: Pick<MonthlyRow, "frequency">, value: string) => (byMonth(row) ? up(t("row.ofMonth", { month: monthName(value) })) : up(t("row.ofDay", { day: day(value) }))),
    refusal: (error: unknown) => (error instanceof InvoiceRefused && error.code && REFUSED.has(error.code) ? t(`refused.${error.code}`) : words.refusal(error)),
  }
}
export type MonthlyWords = ReturnType<typeof useMonthlyWords>

/** Turns a stopped one on again. An invoice due today is made at once: the job that makes them comes four times a day. */
export async function resume(id: string): Promise<{ next: string | null; today: boolean }> {
  const saved = await askInvoices<{ nextRunDate: string | null }>(`/api/v1/recurring-invoices/${id}`, "PUT", { isActive: true })
  const next = saved.nextRunDate?.slice(0, 10) ?? null
  return { next, today: await makeDue(next) }
}

/** Makes the invoices whose day has come, when this one's has. A refusal is not the person's: the job makes them within hours. */
export async function makeDue(first: string | null): Promise<boolean> {
  if (!first || first > localDay()) return false
  return askInvoices("/api/v1/recurring-invoices/generate", "POST").then(() => true, () => false)
}
