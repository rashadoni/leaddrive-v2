"use client"

import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"

const NAMES: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", twitter: "X", telegram: "Telegram", vkontakte: "VK" }
const LOOK: Record<string, { bg: string; sign: ReactNode }> = {
  instagram: { bg: "#c4357c", sign: <><rect x="4" y="4" width="16" height="16" rx="5" /><circle cx="12" cy="12" r="3.6" /></> },
  facebook: { bg: "#3373d9", sign: <path d="M15 4h-1.5A3.5 3.5 0 0 0 10 7.5V21M7 12h7" /> },
  tiktok: { bg: "#2b2725", sign: <path d="M14 4v11a4 4 0 1 1-4-4M14 4c.5 3 2.5 4.500 5 4.500" /> },
  youtube: { bg: "#d1302a", sign: <path d="m9 6 9 6-9 6z" fill="currentColor" /> },
  telegram: { bg: "#2483b8", sign: <path d="M21 4 3 11.500l5.500 2L18 7l-7 8.500V20l3-3.200 3.500 2.700z" /> },
  web: { bg: "#7a5a2e", sign: <path d="M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5" /> },
}
const OTHER = { bg: "#5f5750", sign: <><circle cx="12" cy="12" r="8" /><path d="M4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16" /></> }

/** The name of the place as people say it: a site is «Xəbər saytları», the rest are their own names. */
export function usePlaceName(): (place: string) => string {
  const t = useTranslations("socialFindings")
  return (place) => (place === "web" ? t("webPlace") : NAMES[place] ?? place)
}

/** Always beside its name in words: a sign alone says nothing to whoever does not know it. */
export function PlaceSign({ place, className }: { place: string; className?: string }) {
  const { bg, sign } = LOOK[place] ?? OTHER
  return (
    <span aria-hidden className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white", className)} style={{ background: bg }}>
      <svg viewBox="0 0 24 24" className="h-[58%] w-[58%]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{sign}</svg>
    </span>
  )
}
