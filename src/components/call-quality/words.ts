/**
 * The words of «Söhbət analitikası» shared by the board and the call's card: what a mood, a signal and a
 * speaker are called. One place, so the queue and the card cannot name the same thing differently.
 */
import { AlertTriangle, Eye, Info, Star, type LucideIcon } from "lucide-react"
import type { Mood, Speaker, SignalKind, SignalSeverity } from "@/lib/call-quality/types"

type Words = (key: string, values?: Record<string, string | number>) => string

const MOOD_KEYS: Record<Mood, string> = { [-2]: "moodVeryUpset", [-1]: "moodUpset", 0: "moodNeutral", 1: "moodPleased", 2: "moodVeryPleased" }
const SEVERITY_KEYS: Record<SignalSeverity, string> = { critical: "sevCritical", warning: "sevWarning", info: "sevInfo", good: "sevGood" }

export const moodText = (t: Words, mood: Mood): string => t(MOOD_KEYS[mood])
export const severityText = (t: Words, severity: SignalSeverity): string => t(SEVERITY_KEYS[severity])
/** The signal as a sentence — the headline of a call in the queue. */
export const signalText = (t: Words, kind: SignalKind): string => t(`kinds.${kind}`)
/** The signal in two or three words — a chip, a row of the trust card. */
export const signalShort = (t: Words, kind: SignalKind): string => t(`kindsShort.${kind}`)

/**
 * Who spoke. A call the AI operator took has no person on the operator's side; a call it handed to a person
 * has both, and `ai` names the AI's turns.
 */
export function speakerText(t: Words, speaker: Speaker, callMode: string, ai?: boolean): string {
  if (speaker === "customer") return t("speakerCustomer")
  return callMode === "ai" || ai ? t("speakerAi") : t("speakerOperator")
}

export const SEVERITY_TONE: Record<SignalSeverity, { badge: string; edge: string; ring: string }> = {
  critical: { badge: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-200", edge: "border-l-red-500", ring: "ring-red-300 dark:ring-red-800" },
  warning: { badge: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200", edge: "border-l-amber-500", ring: "ring-amber-300 dark:ring-amber-800" },
  info: { badge: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200", edge: "border-l-slate-400", ring: "ring-slate-300 dark:ring-slate-700" },
  good: { badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200", edge: "border-l-emerald-500", ring: "ring-emerald-300 dark:ring-emerald-800" },
}

/** The badge of a severity: a word with its icon, in sentence case — «Təcili», not a shouted «TƏCİLİ». */
export const SEVERITY_ICON: Record<SignalSeverity, LucideIcon> = { critical: AlertTriangle, warning: Eye, info: Info, good: Star }
export const BADGE = "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"

export const MOOD_TONE: Record<Mood, string> = {
  [-2]: "text-red-700 dark:text-red-300",
  [-1]: "text-amber-700 dark:text-amber-300",
  0: "text-muted-foreground",
  1: "text-emerald-700 dark:text-emerald-300",
  2: "text-emerald-700 dark:text-emerald-300",
}

/** What a measured signal stands on, as a sentence: «müştərinin sözünü 5 dəfə kəsib», «34 saniyə heç kim danışmayıb». */
export const measureText = (t: Words, kind: SignalKind, value: number): string => t(`measures.${kind}`, { n: value })

/** A moment of a recording as the player shows it: 2:14. */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

/** «4 dəq 05 s» the way the page's language writes it. */
export function durationText(t: Words, seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "—"
  const whole = Math.round(seconds)
  if (whole < 60) return t("durationSeconds", { seconds: whole })
  return t("durationMinutes", { minutes: Math.floor(whole / 60), seconds: String(whole % 60).padStart(2, "0") })
}
