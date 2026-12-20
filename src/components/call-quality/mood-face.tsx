"use client"

/**
 * The customer's mood as a face (owner 2026-12-20: «сделай панель более дружелюбной»): a face reads at a
 * glance where «çox narazı» needs reading. The word stays next to it — the face alone is not enough for a
 * screen reader or for someone who does not know which face means what.
 */
import { Angry, Frown, Laugh, Meh, Smile, type LucideIcon } from "lucide-react"
import type { Mood } from "@/lib/call-quality/types"
import { MOOD_TONE } from "./words"

const FACES: Record<Mood, LucideIcon> = { [-2]: Angry, [-1]: Frown, 0: Meh, 1: Smile, 2: Laugh }

/** The soft circle a face sits in — how the customer left, at the start of a row. */
export const MOOD_CIRCLE: Record<Mood, string> = {
  [-2]: "bg-red-50 text-red-600 ring-red-200 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900",
  [-1]: "bg-amber-50 text-amber-600 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900",
  0: "bg-muted text-muted-foreground ring-border",
  1: "bg-emerald-50 text-emerald-600 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900",
  2: "bg-emerald-50 text-emerald-600 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900",
}

export function MoodFace({ mood, className = "w-4 h-4" }: { mood: Mood; className?: string }) {
  const Face = FACES[mood]
  return <Face className={`${className} shrink-0`} aria-hidden="true" />
}

/** A face with its word: «😞 narazı». */
export function MoodWord({ mood, word, strong = false }: { mood: Mood; word: string; strong?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 ${MOOD_TONE[mood]} ${strong ? "font-medium" : ""}`}>
      <MoodFace mood={mood} className="w-3.5 h-3.5" />
      {word}
    </span>
  )
}
