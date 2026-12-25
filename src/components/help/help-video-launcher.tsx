"use client"

import Image from "next/image"
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type SyntheticEvent } from "react"
import { useLocale } from "next-intl"
import { usePathname } from "next/navigation"
import { Check, ChevronLeft, ChevronRight, Play, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  formatHelpVideoTitle,
  getHelpVideoAsset,
  getHelpVideoDurationSeconds,
  getHelpVideoForPath,
  getHelpVideoForSlug,
  getHelpVideoPlaylist,
  isHelpVideoAvailable,
  normalizeHelpVideoLocale,
  type HelpVideoEntry,
} from "@/content/help/video-assets"
import { flyToHelpVideoCard } from "@/components/help/fly-to-help-video-card"

type VideoMode = "expanded" | "thumbnail" | "hidden"

interface StoredVideoState {
  expandedSeen?: boolean
  thumbnailDismissed?: boolean
}

const LABELS = {
  az: {
    eyebrow: "Video dərslik",
    title: "Bu bölməyə qısa baxış",
    subtitle: "Lazım olanda açın — iş ekranını örtməyəcək.",
    play: "Videonu aç",
    minimize: "Kiçilt",
    close: "Bağla",
    dismissTitle: "Bu bölmədə videonu bir daha göstərməyək?",
    dismissBody: "Bəli seçsəniz, bu video yalnız bu bölmə üçün gizlədiləcək.",
    dismissYes: "Bəli",
    dismissNo: "Xeyr",
    unavailableTitle: "Video hələ yüklənməyib",
    unavailableBody:
      "Bu bölmə üçün mətn təlimatı artıq mövcuddur. Video faylı əlavə ediləndə burada oynadılacaq.",
    unavailableHint: "Hələlik Sənəd/Sorğu düyməsindəki addım-addım təlimatdan istifadə edin.",
    films: (n: number) => `${n} video`,
    playlist: "Bu bölmənin videoları",
    openAll: (n: number) => `Videoları aç · ${n}`,
    step: (i: number, n: number) => `Video ${i} / ${n}`,
    seenCount: (i: number, n: number) => `${i} / ${n} baxılıb`,
    nowPlaying: "İndi oynayır",
    seen: "Baxılıb",
    previous: "Əvvəlki",
    next: "Növbəti:",
    backToFirst: "Birinci videoya qayıt",
    upNext: "Növbəti video",
    watchNow: "İndi bax",
    cancel: "Ləğv et",
    autoIn: (s: number) => `${s} saniyəyə özü açılacaq`,
    allSeen: "Hamısına baxdınız",
    allSeenTitle: (n: number) => `${n} videonun hamısı`,
    restart: "Əvvəldən bax",
  },
  en: {
    eyebrow: "Video tutorial",
    title: "Quick guide for this section",
    subtitle: "Open it when needed — it will not cover your work by default.",
    play: "Open video",
    minimize: "Minimize",
    close: "Close",
    dismissTitle: "Do not show this video in this section again?",
    dismissBody: "Choose Yes to hide this video only for the current section.",
    dismissYes: "Yes",
    dismissNo: "No",
    unavailableTitle: "Video is not uploaded yet",
    unavailableBody:
      "The written step-by-step guide for this section is already available. When the video file is added, it will play here.",
    unavailableHint: "For now, open Help and follow the text tutorial.",
    films: (n: number) => `${n} videos`,
    playlist: "Videos for this section",
    openAll: (n: number) => `Open the videos · ${n}`,
    step: (i: number, n: number) => `Video ${i} of ${n}`,
    seenCount: (i: number, n: number) => `${i} of ${n} watched`,
    nowPlaying: "Now playing",
    seen: "Watched",
    previous: "Previous",
    next: "Next:",
    backToFirst: "Back to the first video",
    upNext: "Up next",
    watchNow: "Watch now",
    cancel: "Cancel",
    autoIn: (s: number) => `Starts by itself in ${s} s`,
    allSeen: "You have watched them all",
    allSeenTitle: (n: number) => `All ${n} videos`,
    restart: "Watch from the start",
  },
  ru: {
    eyebrow: "Видео-инструкция",
    title: "Короткий обзор раздела",
    subtitle: "Откройте при необходимости — по умолчанию не закрывает рабочий экран.",
    play: "Открыть видео",
    minimize: "Свернуть",
    close: "Закрыть",
    dismissTitle: "Больше не показывать видео в этом разделе?",
    dismissBody: "Если выбрать «Да», видео скроется только для текущего раздела.",
    dismissYes: "Да",
    dismissNo: "Нет",
    unavailableTitle: "Видео ещё не загружено",
    unavailableBody:
      "Текстовая пошаговая инструкция для этого раздела уже доступна. Когда видео-файл будет добавлен, он откроется здесь.",
    unavailableHint: "Пока откройте «Справка» и следуйте текстовому туториалу.",
    films: (n: number) => `${n} видео`,
    playlist: "Видео этого раздела",
    openAll: (n: number) => `Открыть видео · ${n}`,
    step: (i: number, n: number) => `Видео ${i} из ${n}`,
    seenCount: (i: number, n: number) => `просмотрено ${i} из ${n}`,
    nowPlaying: "Сейчас играет",
    seen: "Просмотрено",
    previous: "Предыдущее",
    next: "Следующее:",
    backToFirst: "К первому видео",
    upNext: "Следующее видео",
    watchNow: "Смотреть",
    cancel: "Отмена",
    autoIn: (s: number) => `Запустится само через ${s} с`,
    allSeen: "Вы посмотрели все",
    allSeenTitle: (n: number) => `Все ${n} видео`,
    restart: "Смотреть сначала",
  },
} as const

function readStoredState(key: string): StoredVideoState {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "{}") as StoredVideoState
  } catch {
    return {}
  }
}

function writeStoredState(key: string, value: StoredVideoState) {
  window.localStorage.setItem(key, JSON.stringify(value))
  window.dispatchEvent(new Event("leaddrive:help-video-state"))
}

function storageKey(entry: HelpVideoEntry, locale: string) {
  return `ld_help_video:v1:${entry.slug}:${locale}`
}

function modeFromStorage(key: string | null): VideoMode {
  if (!key || typeof window === "undefined") return "hidden"

  const stored = readStoredState(key)
  if (stored.thumbnailDismissed) return "hidden"
  return "thumbnail"
}

function subscribeToStoredState(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {}

  window.addEventListener("storage", onStoreChange)
  window.addEventListener("leaddrive:help-video-state", onStoreChange)
  return () => {
    window.removeEventListener("storage", onStoreChange)
    window.removeEventListener("leaddrive:help-video-state", onStoreChange)
  }
}

// Which films this browser has watched to the end, per language: the list marks them «Baxılıb ✓» (owner 2026-12-08 —
// the films under the player were not noticed; the list now says where one is in it).
const SEEN_KEY = (locale: string) => `ld_help_video_seen:v1:${locale}`
/** A film counts as watched once this share of it has played. */
const WATCHED_SHARE = 0.9
/** Seconds before the next film of the list starts by itself, after one ends. */
const AUTO_NEXT_SECONDS = 5

function readSeen(locale: string): string {
  try {
    return window.localStorage.getItem(SEEN_KEY(locale)) ?? "[]"
  } catch {
    return "[]"
  }
}

function markSeen(locale: string, slug: string) {
  try {
    const seen = new Set(JSON.parse(readSeen(locale)) as string[])
    if (seen.has(slug)) return
    seen.add(slug)
    window.localStorage.setItem(SEEN_KEY(locale), JSON.stringify([...seen]))
  } catch {
    return
  }
  window.dispatchEvent(new Event("leaddrive:help-video-state"))
}

function formatDuration(seconds: number | null) {
  if (seconds === null) return null
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

export function HelpVideoLauncher() {
  const pathname = usePathname()
  const rawLocale = useLocale()
  const locale = normalizeHelpVideoLocale(rawLocale)
  const routeEntry = useMemo(() => {
    if (pathname?.startsWith("/settings/channels")) return null
    return getHelpVideoForPath(pathname, locale)
  }, [pathname, locale])
  const [manualEntryState, setManualEntryState] = useState<{
    entry: HelpVideoEntry
    pathname: string | null
  } | null>(null)
  const manualEntry = manualEntryState?.pathname === pathname ? manualEntryState.entry : null
  const entry = manualEntry ?? routeEntry
  // A screen may have several films (HelpVideoEntry.more): its card is the screen's, the player plays one of them.
  const playlist = useMemo(() => (entry ? getHelpVideoPlaylist(entry, locale, routeEntry) : []), [entry, locale, routeEntry])
  const screen = playlist[0] ?? entry
  const [chosenFilm, setChosenFilm] = useState<{ key: string; slug: string } | null>(null)
  const [sessionMode, setSessionMode] = useState<{ key: string; mode: VideoMode } | null>(null)
  const [posterFailedKey, setPosterFailedKey] = useState<string | null>(null)
  const [videoFailedKey, setVideoFailedKey] = useState<string | null>(null)
  const [flyingKey, setFlyingKey] = useState<string | null>(null)
  const playerBackdropRef = useRef<HTMLDivElement>(null)
  const playerPanelRef = useRef<HTMLDivElement>(null)

  const labels = LABELS[locale]
  // Re-check availability instead of trusting `entry`: a manually opened entry
  // outlives a mid-session locale switch, and the target locale may not be
  // recorded — getHelpVideoAsset() throws on those.
  const assets = screen && isHelpVideoAvailable(screen, locale) ? getHelpVideoAsset(screen, locale) : null
  const title = screen ? formatHelpVideoTitle(screen.slug, locale) : labels.title
  const currentStorageKey = screen ? storageKey(screen, locale) : null
  const playing =
    (chosenFilm?.key === currentStorageKey ? playlist.find((film) => film.slug === chosenFilm.slug) : undefined) ??
    playlist.find((film) => film.slug === entry?.slug) ??
    screen
  const playingAssets = playing && isHelpVideoAvailable(playing, locale) ? getHelpVideoAsset(playing, locale) : null
  const playingTitle = playing ? formatHelpVideoTitle(playing.slug, locale) : title
  const storedMode = useSyncExternalStore(
    subscribeToStoredState,
    () => modeFromStorage(currentStorageKey),
    () => "hidden"
  )
  const mode = sessionMode?.key === currentStorageKey ? sessionMode.mode : storedMode
  const posterFailed = posterFailedKey === currentStorageKey
  const videoUnavailable = videoFailedKey === `${currentStorageKey}:${playing?.slug}`
  const seenJson = useSyncExternalStore(subscribeToStoredState, () => readSeen(locale), () => "[]")
  const seen = useMemo(() => {
    try {
      return new Set(JSON.parse(seenJson) as string[])
    } catch {
      return new Set<string>()
    }
  }, [seenJson])
  const playingIndex = playing ? playlist.findIndex((film) => film.slug === playing.slug) : -1
  const nextFilm = playingIndex >= 0 ? playlist[playingIndex + 1] ?? null : null
  const playingKey = `${currentStorageKey}:${playing?.slug}`
  // The film that just ended, and how many seconds are left before the next one starts by itself.
  const [ended, setEnded] = useState<{ key: string; left: number } | null>(null)
  const endedHere = ended?.key === playingKey ? ended : null
  const countingDown = Boolean(endedHere && nextFilm && endedHere.left > 0)

  const left = endedHere?.left ?? 0
  const nextSlug = nextFilm?.slug ?? null

  useEffect(() => {
    if (!countingDown || !currentStorageKey || !nextSlug) return
    const key: string = currentStorageKey
    const timer = window.setTimeout(() => {
      if (left > 1) {
        setEnded({ key: playingKey, left: left - 1 })
        return
      }
      setEnded(null)
      setChosenFilm({ key, slug: nextSlug })
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [countingDown, left, playingKey, currentStorageKey, nextSlug])

  useEffect(() => {
    function handleOpen(event: Event) {
      const detail = (event as CustomEvent<{ slug?: string }>).detail
      const nextEntry = detail?.slug ? getHelpVideoForSlug(detail.slug, locale) : routeEntry
      if (!nextEntry) return

      setManualEntryState({ entry: nextEntry, pathname })
      setChosenFilm(null)
      setSessionMode({ key: storageKey(getHelpVideoPlaylist(nextEntry, locale, routeEntry)[0] ?? nextEntry, locale), mode: "expanded" })
    }

    window.addEventListener("leaddrive:open-help-video", handleOpen)
    return () => window.removeEventListener("leaddrive:open-help-video", handleOpen)
  }, [locale, pathname, routeEntry])

  if (!entry || !screen || !assets || !playing || !playingAssets || mode === "hidden") {
    return null
  }

  // Closing the player flies it back up into the card it came from (owner,
  // 2026-11-11: «пусть поднимается на своё место вверх»), then the card is
  // all that is left.
  function minimize() {
    if (!currentStorageKey || flyingKey === currentStorageKey) return
    const key: string = currentStorageKey
    function land() {
      writeStoredState(key, { expandedSeen: true })
      setSessionMode((current) => (current?.key === key ? { key, mode: "thumbnail" } : current))
      setFlyingKey((current) => (current === key ? null : current))
    }
    playerPanelRef.current?.querySelector("video")?.pause()
    const flight = flyToHelpVideoCard(playerPanelRef.current, playerBackdropRef.current)
    if (!flight) return land()
    setFlyingKey(key)
    void flight.then(land)
  }

  // The card is now in-flow (not a floating overlay), so closing it no longer
  // needs a "hide forever?" confirmation — the X just dismisses this section's
  // card. It stays dismissed per section (localStorage) and can be reopened from
  // the Help button; `minimize` collapses the expanded modal back to the card.
  function close() {
    if (currentStorageKey) {
      writeStoredState(currentStorageKey, {
        ...readStoredState(currentStorageKey),
        expandedSeen: true,
        thumbnailDismissed: true,
      })
      setSessionMode({ key: currentStorageKey, mode: "hidden" })
    }
  }

  function markPosterFailed() {
    if (currentStorageKey) setPosterFailedKey(currentStorageKey)
  }

  function markVideoFailed() {
    if (currentStorageKey && playing) setVideoFailedKey(`${currentStorageKey}:${playing.slug}`)
  }

  function expand() {
    if (currentStorageKey) {
      writeStoredState(currentStorageKey, { expandedSeen: true })
      setSessionMode({ key: currentStorageKey, mode: "expanded" })
    }
  }

  function playFilm(slug: string) {
    if (!currentStorageKey) return
    setEnded(null)
    setChosenFilm({ key: currentStorageKey, slug })
  }

  function openFilm(slug: string) {
    playFilm(slug)
    expand()
  }

  function filmEnded() {
    if (!playing) return
    markSeen(locale, playing.slug)
    setEnded({ key: playingKey, left: AUTO_NEXT_SECONDS })
  }

  function filmProgress(event: SyntheticEvent<HTMLVideoElement>) {
    const film = event.currentTarget
    if (playing && film.duration > 0 && film.currentTime / film.duration >= WATCHED_SHARE) markSeen(locale, playing.slug)
  }

  // Inline, in-flow card at the top of the section (Vanta-style) — it pushes
  // the page content down instead of floating over it, so it never covers the
  // work area. Clicking the poster or "Open video" expands into a modal. The
  // card stays in place under the open player: the page does not jump, and the
  // closed player has somewhere to fly back to.
  const card = routeEntry?.ownButton ? null : (
      <aside className="mb-4" data-help-video-widget>
        <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
          <div className="flex items-center gap-3 p-3 sm:gap-4">
            <button
              type="button"
              onClick={expand}
              className="group relative aspect-video w-[112px] shrink-0 overflow-hidden rounded-lg text-left sm:w-[160px]"
              aria-label={labels.play}
            >
              {posterFailed ? (
                <span className="flex h-full w-full items-center justify-center bg-muted text-primary">
                  <Video className="h-6 w-6" />
                </span>
              ) : (
                <Image
                  src={assets.posterSrc}
                  alt=""
                  fill
                  sizes="160px"
                  unoptimized
                  onError={markPosterFailed}
                  className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                />
              )}
              <span className="absolute inset-0 bg-black/15 transition group-hover:bg-black/25" aria-hidden="true" />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm transition group-hover:scale-110">
                  <Play className="h-4 w-4 fill-current" />
                </span>
              </span>
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-primary">
                <Video className="h-3.5 w-3.5" />
                <span>{labels.eyebrow}</span>
              </div>
              <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold leading-5">
                <span className="line-clamp-1 break-words">{title || labels.title}</span>
                {playlist.length > 1 && (
                  <span
                    className="inline-flex shrink-0 items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary"
                    data-testid="help-video-film-count"
                  >
                    {labels.films(playlist.length)}
                  </span>
                )}
              </p>
              {playlist.length > 1 ? (
                // Every film of the list, a frame each: one press opens that film (owner 2026-12-08: the list under
                // the player was not noticed — the card now shows there are several).
                <ol className="mt-2 hidden flex-wrap gap-1.5 sm:flex" aria-label={labels.playlist}>
                  {playlist.map((film, index) => (
                    <li key={film.slug}>
                      <button
                        type="button"
                        onClick={() => openFilm(film.slug)}
                        aria-label={`${index + 1}. ${formatHelpVideoTitle(film.slug, locale)}`}
                        title={formatHelpVideoTitle(film.slug, locale)}
                        data-testid={`help-video-card-film-${film.slug}`}
                        className="relative block aspect-video w-[58px] overflow-hidden rounded-md border border-border bg-zinc-950 transition hover:ring-2 hover:ring-primary hover:ring-offset-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Image
                          src={getHelpVideoAsset(film, locale).posterSrc}
                          alt=""
                          fill
                          sizes="58px"
                          unoptimized
                          loading="lazy"
                          className="object-cover opacity-90"
                        />
                        <span className="absolute left-0.5 top-0.5 rounded bg-zinc-950/85 px-1 text-[10px] font-semibold leading-[15px] text-white tabular-nums">
                          {index + 1}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-0.5 line-clamp-1 hidden text-xs text-muted-foreground sm:block">{labels.subtitle}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="hidden h-8 gap-1.5 px-3 text-xs sm:inline-flex"
                onClick={expand}
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {playlist.length > 1 ? labels.openAll(playlist.length) : labels.play}
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={close}
                    aria-label={labels.close}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{labels.close}</TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      </aside>
  )

  if (mode === "thumbnail") return card

  // Expanded → a centered modal the user opened on purpose (backdrop click or
  // "minimize" returns to the inline card). It overlays deliberately, never by
  // default, so it doesn't get in the way of the work area.
  const flying = flyingKey === currentStorageKey
  const listed = playlist.length > 1
  const seenInList = playlist.filter((film) => seen.has(film.slug)).length
  return (
    <>
    {card}
    <div
      ref={playerBackdropRef}
      className={`fixed inset-0 z-[60] overflow-y-auto bg-black/60 backdrop-blur-sm${flying ? " pointer-events-none" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-video-player-title"
      onClick={minimize}
      data-flying={flying ? "true" : undefined}
    >
      {/* The window may be taller than the screen (the list below the film on a phone): the dimmed layer scrolls as a
          whole, nothing inside the window has a scroll of its own. */}
      <div className="flex min-h-full items-center justify-center p-2 sm:p-4">
      <div
        ref={playerPanelRef}
        className={`${listed ? "w-[min(1180px,100%)]" : "w-[min(900px,100%)]"} overflow-hidden rounded-2xl border border-border/70 bg-card shadow-2xl shadow-black/25`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b px-4 py-3">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2 text-xs font-medium text-primary">
              <Video className="h-3.5 w-3.5" />
              <span className="truncate">
                {labels.eyebrow}
                {listed && title ? ` · ${title}` : ""}
              </span>
            </div>
            <h2 id="help-video-player-title" className="line-clamp-2 break-words text-base font-semibold leading-5">
              {playingTitle || labels.title}
            </h2>
          </div>
          {/* Closing the player returns to the section's card — it never hides
              the card for good (2026-11-09: the X here used to, and the
              first-visit prompt promises the card stays to reopen the video).
              Only the card's own X dismisses the card. */}
          <div className="flex shrink-0 items-center gap-3">
            {listed && (
              <span className="hidden whitespace-nowrap text-xs tabular-nums text-muted-foreground sm:inline" data-testid="help-video-step">
                {labels.step(playingIndex + 1, playlist.length)}
              </span>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={minimize}
                  aria-label={labels.close}
                  data-testid="help-video-player-close"
                >
                  <X className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{labels.close}</TooltipContent>
            </Tooltip>
          </div>
        </div>
        <div className={listed ? "grid lg:grid-cols-[minmax(0,1fr)_340px]" : undefined}>
          <div className={listed ? "p-3 sm:p-4" : undefined}>
            <div className={`relative ${listed ? "overflow-hidden rounded-xl" : ""}`}>
              {videoUnavailable ? (
                <div className="flex aspect-video max-h-[70vh] w-full flex-col items-center justify-center gap-3 bg-muted/50 px-6 py-10 text-center">
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Video className="h-6 w-6" />
                  </span>
                  <div className="max-w-md">
                    <p className="text-sm font-semibold text-foreground">{labels.unavailableTitle}</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{labels.unavailableBody}</p>
                    <p className="mt-3 text-xs font-medium text-primary">{labels.unavailableHint}</p>
                  </div>
                </div>
              ) : (
                <video
                  key={`${playing.slug}.${locale}`}
                  className="block aspect-video max-h-[70vh] w-full bg-zinc-950"
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  poster={posterFailed && playing.slug === screen.slug ? undefined : playingAssets.posterSrc}
                  src={playingAssets.videoSrc}
                  onError={markVideoFailed}
                  onTimeUpdate={filmProgress}
                  onEnded={filmEnded}
                  onPlay={() => setEnded(null)}
                />
              )}
              {listed && endedHere && (
                // The film is over: the next one is named and starts by itself in a few seconds, unless cancelled.
                <div
                  className="absolute inset-0 flex items-center justify-center bg-zinc-950/90 p-4 text-center text-white"
                  data-testid="help-video-up-next"
                >
                  {nextFilm ? (
                    <div className="flex flex-col items-center">
                      <p className="text-xs font-medium uppercase tracking-wider text-white/70">{labels.upNext}</p>
                      <p className="mt-1.5 text-lg font-bold leading-6 sm:text-xl">
                        {playingIndex + 2}. {formatHelpVideoTitle(nextFilm.slug, locale)}
                      </p>
                      <div className="relative mt-3 hidden aspect-video w-56 overflow-hidden rounded-lg border-2 border-white/80 sm:block">
                        <Image
                          src={getHelpVideoAsset(nextFilm, locale).posterSrc}
                          alt=""
                          fill
                          sizes="224px"
                          unoptimized
                          className="object-cover"
                        />
                      </div>
                      {countingDown && (
                        <p className="mt-2 text-xs tabular-nums text-white/75" data-testid="help-video-up-next-count">
                          {labels.autoIn(endedHere.left)}
                        </p>
                      )}
                      <div className="mt-3 flex flex-wrap justify-center gap-2">
                        <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5 px-4" onClick={() => playFilm(nextFilm.slug)}>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          {labels.watchNow}
                        </Button>
                        {countingDown && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-9 px-4 text-white hover:bg-white/10 hover:text-white"
                            onClick={() => setEnded(null)}
                          >
                            {labels.cancel}
                          </Button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      <p className="text-xs font-medium uppercase tracking-wider text-white/70">{labels.allSeen}</p>
                      <p className="mt-1.5 text-lg font-bold leading-6 sm:text-xl">{labels.allSeenTitle(playlist.length)} ✓</p>
                      <div className="mt-4 flex flex-wrap justify-center gap-2">
                        <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5 px-4" onClick={() => playFilm(playlist[0].slug)}>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          {labels.restart}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="h-9 px-4 text-white hover:bg-white/10 hover:text-white" onClick={minimize}>
                          {labels.close}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            {listed && (
              <div className="mt-3 flex items-center gap-2">
                {playingIndex > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 shrink-0 gap-1.5 px-3"
                    onClick={() => playFilm(playlist[playingIndex - 1].slug)}
                    aria-label={labels.previous}
                    data-testid="help-video-previous"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span className="hidden sm:inline">{labels.previous}</span>
                  </Button>
                )}
                <Button
                  type="button"
                  className="ml-auto h-10 min-w-0 max-w-full gap-1.5 px-4"
                  onClick={() => playFilm((nextFilm ?? playlist[0]).slug)}
                  data-testid="help-video-next"
                >
                  <span className="truncate">
                    {nextFilm ? (
                      <>
                        <span className="font-normal opacity-75">{labels.next}</span> {formatHelpVideoTitle(nextFilm.slug, locale)}
                      </>
                    ) : (
                      labels.backToFirst
                    )}
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
          {listed && (
            <nav
              className="border-t px-3 py-3 lg:border-l lg:border-t-0"
              aria-label={labels.playlist}
              data-testid="help-video-playlist"
            >
              <div className="flex items-baseline justify-between gap-2 px-1">
                <p className="text-sm font-semibold">{labels.playlist}</p>
                <p className="text-xs tabular-nums text-muted-foreground" data-testid="help-video-seen-count">
                  {labels.seenCount(seenInList, playlist.length)}
                </p>
              </div>
              <div className="mx-1 mb-2 mt-2 h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-[width] duration-300 dark:bg-emerald-400"
                  style={{ width: `${(seenInList / playlist.length) * 100}%` }}
                />
              </div>
              <ol className="grid gap-0.5">
                {playlist.map((film, index) => {
                  const current = film.slug === playing.slug
                  const watched = !current && seen.has(film.slug)
                  const length = formatDuration(getHelpVideoDurationSeconds(film, locale))
                  return (
                    <li key={film.slug}>
                      <button
                        type="button"
                        onClick={() => playFilm(film.slug)}
                        aria-current={current ? "true" : undefined}
                        data-testid={`help-video-film-${film.slug}`}
                        className={`grid w-full grid-cols-[20px_80px_minmax(0,1fr)] items-center gap-2.5 rounded-lg border py-1.5 pl-1 pr-2 text-left transition ${
                          current
                            ? "border-primary/45 bg-primary/10"
                            : "border-transparent hover:bg-muted"
                        }`}
                      >
                        <span className={`text-center text-xs font-semibold tabular-nums ${current ? "text-primary" : "text-muted-foreground"}`}>
                          {index + 1}
                        </span>
                        <span
                          className={`relative block aspect-video overflow-hidden rounded-md bg-zinc-950 ${current ? "ring-2 ring-primary" : ""}`}
                        >
                          <Image
                            src={getHelpVideoAsset(film, locale).posterSrc}
                            alt=""
                            fill
                            sizes="80px"
                            unoptimized
                            loading="lazy"
                            className="object-cover"
                          />
                        </span>
                        <span className="min-w-0">
                          <span className={`line-clamp-2 break-words text-[13px] leading-[17px] ${current ? "font-bold" : "font-medium"}`}>
                            {formatHelpVideoTitle(film.slug, locale)}
                          </span>
                          <span
                            className={`mt-0.5 flex items-center gap-1 text-xs ${
                              current ? "font-semibold text-primary" : watched ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"
                            }`}
                          >
                            {current ? (
                              <>
                                <Play className="h-3 w-3 fill-current" />
                                {labels.nowPlaying}
                              </>
                            ) : watched ? (
                              <>
                                <Check className="h-3 w-3" />
                                {labels.seen}
                              </>
                            ) : (
                              length
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            </nav>
          )}
        </div>
      </div>
      </div>
    </div>
    </>
  )
}
