"use client"

/**
 * The films of a screen as one button in its own row, with a frame of the film: a screen whose top is full (the lead's
 * card, 2026-12-25) says it here instead of the strip above the page. The entry carries `ownButton`, and the launcher
 * then draws only its player; the player flies back into this button.
 */
import Image from "next/image"
import { useLocale } from "next-intl"
import { usePathname } from "next/navigation"
import { Play } from "lucide-react"
import { getHelpVideoAsset, getHelpVideoForPath, getHelpVideoPlaylist, isHelpVideoAvailable, normalizeHelpVideoLocale } from "@/content/help/video-assets"

const WORDS = {
  az: { one: "Video dərslik", many: (n: number) => `Video dərslik · ${n}` },
  ru: { one: "Видеоурок", many: (n: number) => `Видеоуроки · ${n}` },
  en: { one: "Video lesson", many: (n: number) => `Video lessons · ${n}` },
} as const

export function HelpVideoButton() {
  const locale = normalizeHelpVideoLocale(useLocale())
  const entry = getHelpVideoForPath(usePathname(), locale)
  if (!entry || !isHelpVideoAvailable(entry, locale)) return null
  const films = getHelpVideoPlaylist(entry, locale, entry)
  return (
    <button
      type="button" data-help-video-widget data-testid="help-video-button" onClick={() => window.dispatchEvent(new CustomEvent("leaddrive:open-help-video", { detail: {} }))}
      className="inline-flex min-h-10 items-center gap-2.5 rounded-lg border border-orange-200 bg-orange-50 py-1 pl-1 pr-3.5 text-sm font-semibold text-orange-800 transition-colors hover:border-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-200"
    >
      <span aria-hidden className="relative block aspect-video h-8 overflow-hidden rounded-md bg-zinc-950">
        <Image src={getHelpVideoAsset(films[0] ?? entry, locale).posterSrc} alt="" fill sizes="58px" unoptimized className="object-cover opacity-80" />
        <span className="absolute inset-0 grid place-items-center text-white"><Play className="h-3.5 w-3.5 fill-current drop-shadow" /></span>
      </span>
      {films.length > 1 ? WORDS[locale].many(films.length) : WORDS[locale].one}
    </button>
  )
}
