"use client"

/**
 * «Ad günləri» over the client list — owner 2026-12-13 («завтра, если, например, поздравить»), mockup
 * «Давай». Who has a birthday within a week, and «Təbrik et»: WhatsApp opens with the organisation's own
 * text and the client's name in it; a person presses send. The press is kept, so two colleagues do not
 * wish the same client twice. Nothing is drawn until somebody's birthday is known.
 */
import { lazy, Suspense, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Cake, Check, MessageCircle, PencilLine } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CrmSection } from "@/components/ui/crm-section"
import { birthdayText } from "@/lib/contacts/birthday"
import { birthdayGreeting, greetingLink } from "@/lib/booking/birthday-greeting"
import type { Locale } from "@/i18n/routing"
import type { BookingBirthday } from "@/lib/booking/birthdays"
import { avatarStyle, initials } from "./booking-client-face"

/** The text editor comes with it, and most people never open it. */
const GreetingDialog = lazy(() => import("./booking-greeting-dialog").then((module) => ({ default: module.GreetingDialog })))

export interface BirthdayBoard {
  items: BookingBirthday[]
  known: boolean
  text: string
  textLocale: Locale
  textIsDefault: boolean
  mayEditText: boolean
}

export const BOARD_URL = "/api/v1/bookings/clients/birthdays"
export const BIRTHDAYS_KEY = ["booking-birthdays"]
const FIRST_SHOWN = 4

export async function boardOf(response: Response): Promise<BirthdayBoard> {
  const body = await response.json().catch(() => null) as { data?: BirthdayBoard } | null
  if (!response.ok || !body?.data) throw new Error(String(response.status))
  return body.data
}

export function BookingBirthdays({ onOpen }: { onOpen: (client: { type: "contact"; id: string }) => void }) {
  const t = useTranslations("booking")
  const locale = useLocale()
  const queryClient = useQueryClient()
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState(false)
  const board = useQuery({ queryKey: BIRTHDAYS_KEY, retry: false, queryFn: ({ signal }) => fetch(BOARD_URL, { signal, cache: "no-store" }).then(boardOf) })
  if (!board.data?.known) return null
  const { items, text, mayEditText } = board.data
  const shown = all ? items : items.slice(0, FIRST_SHOWN)

  async function mark(item: BookingBirthday, greeted: boolean) {
    const put = (greetedAt: string | null) => queryClient.setQueryData<BirthdayBoard>(BIRTHDAYS_KEY, (current) => current && { ...current, items: current.items.map((row) => row.id === item.id ? { ...row, greetedAt } : row) })
    put(greeted ? new Date().toISOString() : null)
    const response = await fetch(`/api/v1/bookings/clients/contact/${encodeURIComponent(item.id)}/greet`, { method: greeted ? "POST" : "DELETE" }).catch(() => null)
    if (!response?.ok) { put(item.greetedAt); toast.error(t("birthdaysFailed")) }
  }
  const when = (days: number) => days === 0 ? t("birthdaysToday") : days === 1 ? t("birthdaysTomorrow") : t("birthdaysIn", { count: days })

  return (
    <CrmSection className="p-0 sm:p-0" data-testid="booking-birthdays" aria-label={t("birthdaysTitle")}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Cake aria-hidden="true" className="h-4 w-4 text-primary" />{t("birthdaysTitle")}<span className="font-normal text-muted-foreground">· {t("birthdaysDays")}</span></h2>
        {mayEditText ? <Button variant="ghost" size="sm" onClick={() => setEditing(true)}><PencilLine aria-hidden="true" className="h-4 w-4" />{t("birthdaysText")}</Button> : null}
      </div>
      {items.length === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">{t("birthdaysNone")}</p> : (
        <ul className="divide-y divide-border">
          {shown.map((item) => {
            const link = greetingLink(item.phone, birthdayGreeting(text, item.name))
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="booking-birthday">
                <button type="button" onClick={() => onOpen({ type: "contact", id: item.id })} className="flex min-w-0 flex-1 basis-52 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${avatarStyle(item.id)}`}>{initials(item.name)}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{birthdayText({ day: item.day, month: item.month, year: null }, locale)}{item.turns ? ` · ${t("birthdaysTurns", { age: item.turns })}` : ""}</span>
                  </span>
                </button>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.inDays <= 1 ? "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300" : "bg-muted text-muted-foreground"}`}>{when(item.inDays)}</span>
                {item.greetedAt ? (
                  <span className="flex items-center gap-2 text-sm">
                    <span className="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400"><Check aria-hidden="true" className="h-4 w-4" />{t("birthdaysGreeted")}</span>
                    <Button variant="ghost" size="sm" onClick={() => void mark(item, false)}>{t("birthdaysUndo")}</Button>
                  </span>
                ) : link ? (
                  <Button variant="outline" size="sm" asChild><a href={link} target="_blank" rel="noopener noreferrer" onClick={() => void mark(item, true)}><MessageCircle aria-hidden="true" className="h-4 w-4" />{t("birthdaysGreet")}</a></Button>
                ) : <span className="text-xs text-muted-foreground">{t("birthdaysNoPhone")}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {items.length > FIRST_SHOWN && !all ? <div className="border-t border-border px-4 py-2"><Button variant="ghost" size="sm" onClick={() => setAll(true)}>{t("birthdaysAll", { count: items.length })}</Button></div> : null}
      {editing ? <Suspense fallback={null}><GreetingDialog board={board.data} onClose={() => setEditing(false)} onSaved={(next) => { queryClient.setQueryData(BIRTHDAYS_KEY, next); setEditing(false); toast.success(t("birthdaysTextSaved")) }} /></Suspense> : null}
    </CrmSection>
  )
}
