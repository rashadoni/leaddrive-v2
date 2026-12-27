"use client"

/**
 * What a new company sees on «Bu gün» around its first steps (attendance-first-steps.tsx): the way back to them when
 * it left half-way, «it works» on the first morning, and what can wait — tiles that leave as each is done.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { formatTime } from "@/lib/format-date"
import { FIRST_STEP_PICTURE } from "@/components/mtm/attendance-first-steps"
import type { AttendanceLater, AttendanceSetup } from "@/lib/mtm/attendance-setup"

const LATER: Record<AttendanceLater, { href: string; picture: string }> = {
  company: { href: "/mtm/attendance/company", picture: FIRST_STEP_PICTURE.company },
  hours: { href: "/mtm/attendance/settings?tab=hours", picture: FIRST_STEP_PICTURE.hours },
  holidays: { href: "/mtm/attendance/settings?tab=holidays", picture: "/icons/documents/deadline.svg" },
  marking: { href: "/mtm/attendance/people?tab=branches", picture: FIRST_STEP_PICTURE.marking },
  screen: { href: "/mtm/attendance/settings?tab=qr", picture: "/icons/modules/module.svg" },
  consent: { href: "/mtm/attendance/settings?tab=location", picture: "/icons/documents/acquaintance.svg" },
  leave: { href: "/mtm/attendance/leave?tab=balances", picture: "/icons/kabinet/leave.svg" },
  contracts: { href: "/mtm/attendance/documents", picture: "/icons/documents/contract.svg" },
  pay: { href: "/mtm/attendance/payroll", picture: "/icons/kabinet/pay.svg" },
}
/** This tab is in the middle of the questions: a reload goes on with them, another day starts from «Davam et». */
const OPEN_KEY = "ld-attendance-first-steps"
const keepOpen = (open: boolean) => { try { if (open) sessionStorage.setItem(OPEN_KEY, "1"); else sessionStorage.removeItem(OPEN_KEY) } catch { /* private window */ } }
const wasOpen = () => { try { return sessionStorage.getItem(OPEN_KEY) === "1" } catch { return false } }

// Refused (a manager, not HR) or failed: the page is as it is for everybody else.
async function readSetup(): Promise<AttendanceSetup | null> {
  try {
    const response = await fetch("/api/v1/mtm/attendance/setup", { cache: "no-store" }), body = await response.json().catch(() => null)
    return response.ok && Array.isArray(body?.data?.steps) ? body.data as AttendanceSetup : null
  } catch { return null }
}

export function useAttendanceStart() {
  const [setup, setSetup] = useState<AttendanceSetup | null>(null), [open, setOpenState] = useState(false)
  const setOpen = useCallback((next: boolean) => { keepOpen(next); setOpenState(next) }, [])
  const reload = useCallback(async () => {
    const next = await readSetup()
    if (next) setSetup(next)
    return next
  }, [])
  useEffect(() => {
    let gone = false
    void readSetup().then(next => {
      if (gone || !next) return
      setSetup(next)
      // The very first visit opens the questions by itself; after that, only the tab that was answering them.
      if (next.phase === "first" && (wasOpen() || next.steps.every(step => !step.done))) { keepOpen(true); setOpenState(true) }
    })
    return () => { gone = true }
  }, [])
  return { setup, open, setOpen, reload }
}

export function MtmAttendanceContinue({ setup, onOpen }: { setup: AttendanceSetup; onOpen: () => void }) {
  const t = useTranslations("attendanceFirst")
  const next = setup.steps.find(step => !step.done)
  if (setup.phase !== "first" || !next) return null
  const done = setup.steps.filter(step => step.done).length
  return <section className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border border-border bg-card p-5" data-testid="attendance-first-continue">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={FIRST_STEP_PICTURE[next.key]} alt="" className="h-11 w-11" />
    <div className="min-w-0 flex-1 basis-60"><h2 className="text-lg font-semibold">{t("back.title", { step: t(`steps.${next.key}`) })}</h2><p className="text-sm text-muted-foreground">{t("back.text", { done, total: setup.steps.length })}</p>
      <div className="mt-2 flex gap-1.5" aria-hidden="true">{setup.steps.map((step, index) => <span key={step.key} className={`h-1.5 w-9 rounded-full ${index < done ? "bg-primary" : "bg-zinc-200 dark:bg-zinc-700"}`} />)}</div></div>
    <Button type="button" className="min-h-12 w-full rounded-full px-6 sm:w-auto" onClick={onOpen} data-testid="attendance-first-continue-go">{t("back.go")}</Button>
  </section>
}

/** Nobody to show yet: four zeros would say nothing. */
export function MtmAttendanceNobodyYet() {
  const back = useTranslations("attendanceFirst.back")
  return <section className="rounded-2xl border border-border bg-card px-5 py-12 text-center" data-testid="attendance-nobody-yet"><p className="text-lg font-semibold">{back("empty")}</p><p className="mt-1 text-sm text-muted-foreground">{back("emptyText")}</p></section>
}

export function MtmAttendanceWorks({ setup, timezone }: { setup: AttendanceSetup; timezone: string }) {
  const t = useTranslations("attendanceFirst"), locale = useLocale()
  if (setup.phase !== "ready" && !setup.firstMark) return null
  return <section className="rounded-2xl border border-l-4 border-border border-l-emerald-600 bg-card p-5" data-testid="attendance-works"><h2 className="text-lg font-semibold">{setup.firstMark
    ? t("works", { name: setup.firstMark.name, time: formatTime(setup.firstMark.at, locale, { hour: "2-digit", minute: "2-digit", timeZone: timezone }) }) : t("ready")}</h2><p className="text-sm text-muted-foreground">{t("worksText")}</p></section>
}

export function MtmAttendanceLater({ setup }: { setup: AttendanceSetup }) {
  const t = useTranslations("attendanceFirst")
  if (!setup.later.length) return null
  return <section className="space-y-3" aria-labelledby="attendance-later" data-testid="attendance-later"><h2 id="attendance-later" className="text-lg font-semibold">{t("laterTitle")}</h2>
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{setup.later.map(key => <li key={key} className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4" data-testid={`attendance-later-${key}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={LATER[key].picture} alt="" className="h-10 w-10 shrink-0" />
      <div className="min-w-0 flex-1"><p className="font-semibold">{t(`laterItems.${key}.title`)}</p><p className="mt-0.5 text-sm text-muted-foreground">{t(`laterItems.${key}.text`)}</p>
        <Button asChild variant="outline" className="mt-3 min-h-11 rounded-full px-5"><Link href={LATER[key].href} prefetch={false}>{t("open")}</Link></Button></div></li>)}</ul></section>
}
