"use client"

/**
 * A payslip in the words of whoever reads it: the name of each line and how it came out (src/lib/mtm/payroll.ts). One set
 * for «Əmək haqqı» in the CRM and «Maaşım» of the employee: HR and the person look at the same lines.
 */
import { useMemo } from "react"
import { useLocale, useTranslations } from "next-intl"
import { getCurrencySymbol } from "@/lib/currency"
import { createDateFormatter } from "@/lib/format-date"
import { payText } from "@/lib/mtm/positions"
import type { PayrollLine } from "@/lib/mtm/payroll"

export function usePayslipWords() {
  const t = useTranslations("payslip"), locale = useLocale()
  return useMemo(() => {
    const day = createDateFormatter(locale, { timeZone: "UTC", day: "numeric", month: "long" }), monthYear = createDateFormatter(locale, { timeZone: "UTC", month: "long", year: "numeric" }), month = createDateFormatter(locale, { timeZone: "UTC", month: "long" })
    const at = (value: string) => new Date(`${value}T00:00:00Z`)
    const sum = (cents: number) => payText(cents, locale), money = (cents: number, currency: string) => `${sum(cents)}\u00a0${getCurrencySymbol(currency)}`
    const hours = (minutes: number) => { const whole = Math.floor(minutes / 60), rest = minutes % 60; return [whole || !rest ? t("hours", { count: whole }) : "", rest ? t("minutes", { count: rest }) : ""].filter(Boolean).join(" ") }
    const dayOf = (value: string) => day.format(at(value)), monthOf = (value: string) => month.format(at(`${value}-01`)), monthYearOf = (value: string) => monthYear.format(at(`${value}-01`))
    /** «14–20 dekabr»; over the end of a month both are said. */
    const span = (from: string, to: string) => {
      if (from === to) return dayOf(from)
      if (from.slice(0, 7) !== to.slice(0, 7)) return `${dayOf(from)} – ${dayOf(to)}`
      const last = dayOf(to), first = Number(from.slice(8))
      return /^\d/.test(last) ? `${first}–${last}` : `${dayOf(from)}–${Number(to.slice(8))}`
    }
    /** Days one after another become one span. */
    const days = (list: readonly string[]) => {
      const spans: Array<[string, string]> = []
      for (const one of list) { const last = spans.at(-1); if (last && Date.parse(one) - Date.parse(last[1]) === 86_400_000) last[1] = one; else spans.push([one, one]) }
      return spans.map(([from, to]) => span(from, to)).join(", ")
    }
    const name = (line: PayrollLine) => {
      if (line.name) return line.name
      const [root, rest] = line.key.split(".")
      return root === "adjust" ? t("lines.adjust", { month: monthOf(rest) }) : t(`lines.${root}` as "lines.salary")
    }
    const how = (line: PayrollLine, currency: string): string | null => {
      const about = line.how, m = (cents: number) => money(cents, currency).replace(/ /g, "\u00a0")
      if (!about) return line.hand && line.section === "withheld" ? t("byHand") : null
      switch (about.kind) {
        case "salary": return about.worked === about.of && !about.changed ? t("how.salaryFull", { count: about.of }) : t(about.changed ? "how.salaryChanged" : "how.salary", { monthly: m(about.monthly), of: about.of, worked: about.worked })
        case "leave": case "leaveFloor": {
          const mean = t("how.leave", { monthly: m(about.monthly), count: about.days }), by = about.compared
          if (!by) return mean
          const own = by.last === null ? t("how.leaveSalarySum", { count: by.workDays, sum: m(by.floor) }) : t("how.leaveSalary", { monthly: m(by.last), of: by.of, worked: by.workDays, sum: m(by.floor) })
          // Each sum on a line of its own: on a phone one sentence of the three is not read.
          return `${mean} = ${m(by.average)}\n${own}\n${about.kind === "leaveFloor" ? t("how.leaveTopUp", { sum: m(line.cents - by.average) }) : t("how.leaveMore")}`
        }
        case "trip": return t("how.trip", { earned: m(about.earned), of: about.workDays, count: about.days })
        case "sick": return t("how.sick", { daily: m(about.daily), count: about.days })
        case "overtime": return t("how.overtime", { hours: hours(about.minutes), norm: hours(about.norm) })
        case "offday": return about.within && about.over ? t("how.offdayBoth", { within: hours(about.within), over: hours(about.over) }) : t(about.over ? "how.offdayOver" : "how.offdayWithin", { hours: hours(about.within + about.over) })
        case "night": return t("how.night", { hours: hours(about.minutes), rate: about.rate })
        case "tax": return about.relief ? t("how.tax", { base: m(about.base), relief: m(about.relief) }) : t("how.taxPlain", { base: m(about.base) })
        case "share": return t("how.share", { percent: String(about.percent).replace(".", locale === "en" ? "." : ","), of: m(about.of) })
        case "order": return about.number ? t("how.order", { number: about.number }) : null
        case "on": return dayOf(about.day)
        case "adjust": return t("how.adjust", { gross: m(about.gross), withheld: m(about.withheld) })
      }
    }
    return { sum, money, hours, day: dayOf, month: monthOf, monthYear: monthYearOf, span, days, name, how }
  }, [locale, t])
}
export type PayslipWords = ReturnType<typeof usePayslipWords>
