"use client"

/** What the plan of touches looks like wherever it stands: the icon of a step, the day in words. */
import { useLocale, useTranslations } from "next-intl"
import { Mail, Phone, MessageCircle, MessageSquare, CheckSquare } from "lucide-react"
import { formatDate } from "@/lib/format-date"

export const KIND_ICON = { email: Mail, call: Phone, whatsapp: MessageCircle, sms: MessageSquare, task: CheckSquare } as const
export type TouchKind = keyof typeof KIND_ICON
export const kindOf = (type: string): TouchKind => (type in KIND_ICON ? (type as TouchKind) : "task")
/** Colours tell the kinds apart at a glance; the word always stands beside the icon. */
export const KIND_COLOR: Record<TouchKind, string> = {
  call: "text-blue-700 dark:text-blue-300",
  email: "text-violet-700 dark:text-violet-300",
  whatsapp: "text-emerald-700 dark:text-emerald-300",
  sms: "text-sky-700 dark:text-sky-300",
  task: "text-amber-700 dark:text-amber-300",
}

const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
/** Whole days from the viewer's today: 0 today, 1 tomorrow, -2 the day before yesterday. */
export const daysFromToday = (value: Date | string, now = new Date()) => Math.round((midnight(new Date(value)) - midnight(now)) / 86_400_000)

export function useDayWords() {
  const t = useTranslations("sequencesPage.personCard")
  const locale = useLocale()
  return {
    /** «bu gün», «sabah», «çərşənbə, 16 dekabr». */
    day: (value: Date | string | null) => {
      if (!value) return "—"
      const away = daysFromToday(value)
      if (away === 0) return t("today")
      if (away === 1) return t("tomorrow")
      return formatDate(value, locale, { weekday: "long", day: "numeric", month: "long" })
    },
    /** The same without the weekday, for a narrow place: «bu gün», «sabah», «16 dekabr». */
    shortDay: (value: Date | string | null) => {
      if (!value) return "—"
      const away = daysFromToday(value)
      return away === 0 ? t("today") : away === 1 ? t("tomorrow") : formatDate(value, locale, { day: "numeric", month: "long" })
    },
    date: (value: Date | string | null) => (value ? formatDate(value, locale, { day: "numeric", month: "long" }) : "—"),
  }
}
export const capital = (text: string, locale: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
