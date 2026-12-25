/** Date presets of the report builder («last month», «this quarter»…). Running a report — lib/reports/run-report. */

/**
 * Date-range preset keys understood by the `date_range` filter operator
 * (and exposed to UI via `getDateRangePresets()`). Resolved at query-time
 * relative to the server clock + optional fiscal-year start month.
 */
export type DateRangePreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_week"
  | "last_7_days"
  | "last_14_days"
  | "last_30_days"
  | "last_90_days"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "last_quarter"
  | "this_year"
  | "last_year"
  | "this_fiscal_year"
  | "last_fiscal_year"

// `satisfies readonly DateRangePreset[]` makes the compiler enforce that every
// member of DateRangePreset appears here (and only those). Drift-proof.
export const DATE_RANGE_PRESETS = [
  "today", "yesterday",
  "this_week", "last_week",
  "last_7_days", "last_14_days", "last_30_days", "last_90_days",
  "this_month", "last_month",
  "this_quarter", "last_quarter",
  "this_year", "last_year",
  "this_fiscal_year", "last_fiscal_year",
] as const satisfies readonly DateRangePreset[]

/** Catalog of presets with human labels, for UI dropdowns. */
export function getDateRangePresets(): { key: DateRangePreset; label: string }[] {
  return [
    { key: "today", label: "Today" },
    { key: "yesterday", label: "Yesterday" },
    { key: "this_week", label: "This week" },
    { key: "last_week", label: "Last week" },
    { key: "last_7_days", label: "Last 7 days" },
    { key: "last_14_days", label: "Last 14 days" },
    { key: "last_30_days", label: "Last 30 days" },
    { key: "last_90_days", label: "Last 90 days" },
    { key: "this_month", label: "This month" },
    { key: "last_month", label: "Last month" },
    { key: "this_quarter", label: "This quarter" },
    { key: "last_quarter", label: "Last quarter" },
    { key: "this_year", label: "This year" },
    { key: "last_year", label: "Last year" },
    { key: "this_fiscal_year", label: "This fiscal year" },
    { key: "last_fiscal_year", label: "Last fiscal year" },
  ]
}

/**
 * Resolve a date-range preset to a concrete `{ from, to }` window relative to
 * the supplied `now` (defaults to current time). Returns inclusive bounds —
 * `from` is start-of-day, `to` is end-of-day (23:59:59.999), so callers can
 * apply `gte from, lte to` directly.
 *
 * Pure function, deterministic given (preset, now, fiscalYearStartMonth).
 */
export function resolveDatePreset(
  preset: DateRangePreset,
  now: Date = new Date(),
  fiscalYearStartMonth: number = 1
): { from: Date; to: Date } {
  // NOTE: All Date constructions use local-time `new Date(y, m, d)` form. On a
  //   server running in a DST-observing timezone, the spring-forward day will
  //   shift the start-of-day by +1h once a year. Hetzner production is UTC, so
  //   no impact in prod. Local dev in CET/PST may see 1 flaky hour per year.
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const endOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999)

  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)
  const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

  switch (preset) {
    case "today":
      return { from: today, to: endOfToday }
    case "yesterday": {
      const y = addDays(today, -1)
      return { from: startOfDay(y), to: endOfDay(y) }
    }
    case "last_7_days":
      return { from: startOfDay(addDays(today, -6)), to: endOfToday }
    case "last_14_days":
      return { from: startOfDay(addDays(today, -13)), to: endOfToday }
    case "last_30_days":
      return { from: startOfDay(addDays(today, -29)), to: endOfToday }
    case "last_90_days":
      return { from: startOfDay(addDays(today, -89)), to: endOfToday }
    case "this_week": {
      // ISO week: Monday = 0. JS Date.getDay() returns 0=Sunday, 1=Monday…6=Saturday.
      const dow = (today.getDay() + 6) % 7 // 0=Mon, 6=Sun
      const mon = addDays(today, -dow)
      return { from: startOfDay(mon), to: endOfToday }
    }
    case "last_week": {
      const dow = (today.getDay() + 6) % 7
      const thisMon = addDays(today, -dow)
      const lastMon = addDays(thisMon, -7)
      const lastSun = addDays(thisMon, -1)
      return { from: startOfDay(lastMon), to: endOfDay(lastSun) }
    }
    case "this_month":
      return {
        from: new Date(today.getFullYear(), today.getMonth(), 1),
        to: endOfToday,
      }
    case "last_month": {
      const firstOfThisMonth = new Date(today.getFullYear(), today.getMonth(), 1)
      const firstOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1)
      const lastDayOfLastMonth = new Date(firstOfThisMonth.getTime() - 1)
      return { from: firstOfLastMonth, to: lastDayOfLastMonth }
    }
    case "this_quarter": {
      const qStartMonth = Math.floor(today.getMonth() / 3) * 3
      return {
        from: new Date(today.getFullYear(), qStartMonth, 1),
        to: endOfToday,
      }
    }
    case "last_quarter": {
      const thisQStart = Math.floor(today.getMonth() / 3) * 3
      const lastQStart = thisQStart - 3
      const fromYear = lastQStart < 0 ? today.getFullYear() - 1 : today.getFullYear()
      const fromMonth = lastQStart < 0 ? lastQStart + 12 : lastQStart
      const from = new Date(fromYear, fromMonth, 1)
      const toExclusive = new Date(today.getFullYear(), thisQStart, 1)
      return { from, to: new Date(toExclusive.getTime() - 1) }
    }
    case "this_year":
      return { from: new Date(today.getFullYear(), 0, 1), to: endOfToday }
    case "last_year":
      return {
        from: new Date(today.getFullYear() - 1, 0, 1),
        to: new Date(today.getFullYear() - 1, 11, 31, 23, 59, 59, 999),
      }
    case "this_fiscal_year": {
      const fyMonth = clampFiscalMonth(fiscalYearStartMonth) - 1 // 1-based → 0-based
      const fyStartThisYear = new Date(today.getFullYear(), fyMonth, 1)
      const from = today < fyStartThisYear
        ? new Date(today.getFullYear() - 1, fyMonth, 1)
        : fyStartThisYear
      return { from, to: endOfToday }
    }
    case "last_fiscal_year": {
      const fyMonth = clampFiscalMonth(fiscalYearStartMonth) - 1
      const fyStartThisYear = new Date(today.getFullYear(), fyMonth, 1)
      const fyStartThis = today < fyStartThisYear
        ? new Date(today.getFullYear() - 1, fyMonth, 1)
        : fyStartThisYear
      const fyStartLast = new Date(fyStartThis.getFullYear() - 1, fyMonth, 1)
      const fyEndLast = new Date(fyStartThis.getTime() - 1)
      return { from: fyStartLast, to: fyEndLast }
    }
    default: {
      // Exhaustiveness check — compile error if a preset key is missed above.
      const _exhaustive: never = preset
      void _exhaustive
      return { from: today, to: endOfToday }
    }
  }
}

function clampFiscalMonth(m: number): number {
  if (!Number.isFinite(m) || m < 1) return 1
  if (m > 12) return 12
  return Math.floor(m)
}
