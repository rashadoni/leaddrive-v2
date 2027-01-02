"use client"

/**
 * What the screens of «Vakansiyalar» share (docs/mockups/personnel-hiring, owner 2026-12-28 — «Давай, строй подбор»): the
 * drawings, the tile one presses, the hours by the company's clock, what a candidate waits for, a refusal in words.
 */
import { useCallback, useMemo, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { DOCUMENTS_API } from "@/components/mtm/attendance-document-parts"
import { getCurrencySymbol } from "@/lib/currency"
import { createDateFormatter } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { payText } from "@/lib/mtm/positions"
import type { HiringSource, HiringStage } from "@/lib/mtm/hiring"
import type { CandidateRow } from "@/lib/mtm/hiring-store"

export const HIRING_API = `${DOCUMENTS_API}/hiring`

const PICTURES = {
  call: "hiring/call", talk: "hiring/talk", offer: "hiring/offer", no: "hiring/no", drive: "hiring/drive", insta: "hiring/insta", site: "hiring/site", qr: "hiring/qr",
  hire: "documents/hire", ok: "documents/signed", wa: "documents/whatsapp", wait: "documents/waiting", day: "documents/deadline", contract: "documents/contract", salary: "documents/salary", add: "documents/add", archive: "documents/archive", pdf: "documents/pdf", dept: "documents/instruction",
  // «Şəxsi işlər» (attendance-file-requests.tsx) speaks with the same drawings and the same tile.
  idCard: "file/id-card", camera: "file/camera", sos: "file/emergency", family: "file/family", bank: "file/bank", military: "file/military", send: "file/send", check: "file/check", emasFile: "file/emas-file", compare: "file/compare", leaving: "documents/exit", change: "documents/change", leave: "documents/leave", home: "kabinet/home", school: "kabinet/education", ask: "kabinet/ask",
  team: "kabinet/colleagues", me: "kabinet/me", clock: "kabinet/clock", ad: "modules/marketing", sale: "modules/sales", store: "modules/warehouse", books: "modules/accounting", till: "modules/pos", work: "modules/hrm",
} as const
export type HiringPictureName = keyof typeof PICTURES
export function HiringPicture({ name, className }: { name: HiringPictureName; className?: string }) {
  return <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white shadow-sm ring-1 ring-black/5", className)} aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/icons/${PICTURES[name]}.svg`} alt="" className="h-[74%] w-[74%]" /></span>
}
export const STAGE_PICTURE: Record<HiringStage, HiringPictureName> = { new: "hire", call: "call", meet: "talk", offer: "offer", hired: "ok" }
export const SOURCE_PICTURE: Record<HiringSource, HiringPictureName> = { insta: "insta", site: "site", wa: "wa", qr: "qr", team: "team", hand: "me" }

export function HiringTile({ picture, title, text, onClick, href, download, pressed, loud, disabled, testId }: { picture: HiringPictureName; title: ReactNode; text?: ReactNode; onClick?: () => void; href?: string; download?: boolean; /** One of several to choose from. */ pressed?: boolean; /** Waits for the person first. */ loud?: boolean; disabled?: boolean; testId?: string }) {
  const look = cn("flex min-h-[5.25rem] w-full min-w-0 items-center gap-3.5 rounded-2xl border-2 p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
    pressed ? "border-foreground bg-card" : loud ? "border-orange-600/50 bg-card hover:border-orange-600" : "border-transparent bg-muted/60 hover:border-border hover:bg-card")
  const inside = <><HiringPicture name={picture} /><span className="min-w-0 flex-1"><span className="block break-words font-bold leading-snug first-letter:uppercase">{title}</span>{text ? <span className="mt-0.5 block break-words text-sm leading-snug text-muted-foreground">{text}</span> : null}</span>
    {pressed ? <Check className="h-5 w-5 shrink-0" aria-hidden="true" /> : null}</>
  if (href) return /^(?:https?:|tel:)/.test(href) || download ? <a href={href} className={look} data-testid={testId} onClick={onClick} {...(download ? { download: true } : href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{inside}</a>
    : <Link href={href} prefetch={false} className={look} data-testid={testId} onClick={onClick}>{inside}</Link>
  return <button type="button" className={look} data-testid={testId} disabled={disabled} aria-pressed={pressed} onClick={onClick}>{inside}</button>
}
export const TILES = "grid gap-2.5 @[34rem]:grid-cols-2"
export const QUIET_LINK = "min-h-10 text-left text-[15px] font-semibold text-orange-700 underline-offset-4 hover:underline disabled:opacity-50 dark:text-orange-300"

/** «1 000–1 300 ₼», «900 ₼-dən»: whole manats without their «,00». */
export function payRange(pay: { fromCents: number | null; toCents: number | null; currency: string }, locale: string, words: (key: string, values: Record<string, string>) => string): string {
  const say = (cents: number) => payText(cents, locale).replace(/[.,]00$/, ""), symbol = getCurrencySymbol(pay.currency), { fromCents: from, toCents: to } = pay
  if (from && to) return from === to ? `${say(from)} ${symbol}` : `${say(from)}–${say(to)} ${symbol}`
  return from ? words("payFrom", { sum: `${say(from)} ${symbol}` }) : words("payTo", { sum: `${say(to ?? 0)} ${symbol}` })
}

/** Days and hours by the company's clock, wherever the reader sits. `slot` — «2026-12-29T11:00», an hour of the company as it is written. */
export function useHiringTime(timezone: string, today: string) {
  const locale = useLocale(), t = useTranslations("personnelHiring")
  return useMemo(() => {
    const day = createDateFormatter(locale, { timeZone: timezone, day: "numeric", month: "long" }), clock = createDateFormatter(locale, { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    const plain = createDateFormatter(locale, { timeZone: "UTC", day: "numeric", month: "long" })
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    const near = (of: string, words: string) => (of === today ? t("today") : of === tomorrow ? t("tomorrow") : words)
    const at = (iso: string) => { const when = new Date(iso); return `${near(currentDateKey(when, timezone), day.format(when))}, ${clock.format(when)}` }
    return {
      at, day: (iso: string) => near(currentDateKey(new Date(iso), timezone), day.format(new Date(iso))),
      /** In a sentence, or a message that is read tomorrow: the day itself, not «today». */
      full: (iso: string) => `${day.format(new Date(iso))}, ${clock.format(new Date(iso))}`,
      slot: (local: string) => `${near(local.slice(0, 10), plain.format(new Date(`${local.slice(0, 10)}T00:00:00Z`)))}, ${local.slice(11)}`,
    }
  }, [locale, t, timezone, today])
}

/** What a candidate waits for, in a line; `urgent` — it is on us. */
export function useTodoWords(time: ReturnType<typeof useHiringTime>) {
  const t = useTranslations("personnelHiring")
  return useCallback((row: CandidateRow): { text: string; urgent: boolean } => {
    if (row.todo === "rejected") return { text: t(`reasons.${row.rejectReason ?? "other"}`), urgent: false }
    if (row.todo === "meeting" && row.meetAt) return { text: t("todo.meeting", { when: time.at(row.meetAt) }), urgent: false }
    if (row.todo === "later" && row.nextAt) return { text: t("todo.later", { when: time.day(row.nextAt) }), urgent: false }
    return { text: t(`todo.${row.todo}`), urgent: ["call", "recall", "met", "agreed"].includes(row.todo) }
  }, [t, time])
}

type Refusal = { code?: string; problem?: string; detail?: { candidateId?: string } } | null
/** At a field, or a line under the buttons. `stale` — somebody else has moved the card: what stands now is shown. */
export function useHiringRefusal() {
  const t = useTranslations("personnelHiring")
  return useCallback((body: Refusal): { field: string | null; text: string; stale: boolean; candidateId: string | null } => {
    const code = body?.code ?? "", [field, what] = (body?.problem ?? "").split(":"), stale = ["MTM_ATTENDANCE_CANDIDATE_MOVED", "MTM_ATTENDANCE_CANDIDATE_DECIDED"].includes(code), candidateId = body?.detail?.candidateId ?? null
    if (field && what && (code === "MTM_ATTENDANCE_VACANCY_INVALID" || code === "MTM_ATTENDANCE_CANDIDATE_INVALID")) return { field, text: t.has(`problems.${field}.${what}`) ? t(`problems.${field}.${what}`) : t("errors.failed"), stale, candidateId }
    return { field: code === "MTM_ATTENDANCE_EMPLOYEE_PHONE_INVALID" ? "phone" : null, text: t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.failed"), stale, candidateId }
  }, [t])
}

export const digits = (phone: string) => phone.replace(/\D/g, "")
export const whatsapp = (phone: string, text = "") => `https://wa.me/${digits(phone)}${text ? `?text=${encodeURIComponent(text)}` : ""}`
/** «+994501234567» → «+994 50 123 45 67»; another country's number stays as it is. */
export const saidPhone = (phone: string) => phone.replace(/^\+994(\d{2})(\d{3})(\d{2})(\d{2})$/, "+994 $1 $2 $3 $4")
