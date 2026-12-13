"use client"

import { useCallback } from "react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { durationText } from "@/lib/tasks/time-entries"

/** «3 s 30 dəq» and «12 dekabr, şənbə» in the reader's language. */
export function useDuration() {
  const t = useTranslations("taskTime")
  const locale = useLocale()
  const duration = useCallback((minutes: number) => durationText(minutes, { h: t("h"), m: t("m") }), [t])
  // Noon UTC read in UTC: a calendar day has no zone to slip in.
  const day = useCallback((value: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" }) =>
    formatDate(`${value}T12:00:00Z`, locale, { ...options, timeZone: "UTC" }), [locale])
  return { duration, day }
}
