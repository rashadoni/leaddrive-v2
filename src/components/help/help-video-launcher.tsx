"use client"

import Image from "next/image"
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useLocale } from "next-intl"
import { usePathname } from "next/navigation"
import { Play, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  formatHelpVideoTitle,
  getHelpVideoAsset,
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

  // Inline, in-flow card at the top of the section (Vanta-style) — it pushes
  // the page content down instead of floating over it, so it never covers the
  // work area. Clicking the poster or "Open video" expands into a modal. The
  // card stays in place under the open player: the page does not jump, and the
  // closed player has somewhere to fly back to.
  const card = (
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
              <p className="mt-0.5 line-clamp-1 break-words text-sm font-semibold leading-5">
                {title || labels.title}
                {playlist.length > 1 && (
                  <span className="ml-2 font-normal text-muted-foreground" data-testid="help-video-film-count">
                    · {labels.films(playlist.length)}
                  </span>
                )}
              </p>
              <p className="mt-0.5 line-clamp-1 hidden text-xs text-muted-foreground sm:block">{labels.subtitle}</p>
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
                {labels.play}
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
  return (
    <>
    {card}
    <div
      ref={playerBackdropRef}
      className={`fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm${flying ? " pointer-events-none" : ""}`}
      role="dialog"
      aria-modal="true"
      onClick={minimize}
      data-flying={flying ? "true" : undefined}
    >
      <div
        ref={playerPanelRef}
        className="w-[min(900px,100%)] overflow-hidden rounded-2xl border border-border/70 bg-background shadow-2xl shadow-black/25"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b px-4 py-3">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2 text-xs font-medium text-primary">
              <Video className="h-3.5 w-3.5" />
              <span>{labels.eyebrow}</span>
            </div>
            <h2 className="line-clamp-2 break-words text-sm font-semibold leading-5">
              {playingTitle || labels.title}
            </h2>
          </div>
          {/* Closing the player returns to the section's card — it never hides
              the card for good (2026-11-09: the X here used to, and the
              first-visit prompt promises the card stays to reopen the video).
              Only the card's own X dismisses the card. */}
          <div className="flex shrink-0 items-center gap-1">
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
            className="aspect-video max-h-[70vh] w-full bg-zinc-950"
            controls
            autoPlay
            playsInline
            preload="metadata"
            poster={posterFailed && playing.slug === screen.slug ? undefined : playingAssets.posterSrc}
            src={playingAssets.videoSrc}
            onError={markVideoFailed}
          />
        )}
        {playlist.length > 1 && (
          <nav className="border-t px-4 py-3" aria-label={labels.playlist} data-testid="help-video-playlist">
            <p className="mb-2 text-xs font-medium text-muted-foreground">{labels.playlist}</p>
            <ol className="flex flex-wrap gap-2">
              {playlist.map((film, index) => {
                const current = film.slug === playing.slug
                return (
                  <li key={film.slug}>
                    <button
                      type="button"
                      onClick={() => currentStorageKey && setChosenFilm({ key: currentStorageKey, slug: film.slug })}
                      aria-current={current ? "true" : undefined}
                      data-testid={`help-video-film-${film.slug}`}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition ${
                        current
                          ? "crm-choice-selected border-input bg-muted font-semibold text-foreground shadow-[inset_0_0_0_1px_hsl(var(--input))]"
                          : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      {current ? <Play className="h-3 w-3 fill-current" /> : <span className="tabular-nums">{index + 1}.</span>}
                      {formatHelpVideoTitle(film.slug, locale)}
                    </button>
                  </li>
                )
              })}
            </ol>
          </nav>
        )}
      </div>
    </div>
    </>
  )
}
