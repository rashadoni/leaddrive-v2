import { useLocale, useTranslations } from "next-intl"
import { formatDate, formatTime } from "@/lib/format-date"

/** «bu gün 10:42», «dünən 18:05», «3 dekabr 09:10». */
export function useDayTime(): (value: string) => string {
  const t = useTranslations("mtmPlanograms")
  const locale = useLocale()
  return (value) => {
    const at = new Date(value)
    const time = formatTime(at, locale)
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000)
    if (days === 0) return t("todayAt", { time })
    if (days === 1) return t("yesterdayAt", { time })
    return `${formatDate(at, locale, { day: "numeric", month: "long" })} ${time}`
  }
}
