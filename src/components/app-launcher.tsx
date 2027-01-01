"use client"

/**
 * «Все модули» — the whole menu as a wall of modules, opened from the header's
 * button or Cmd/Ctrl+Shift+K (owner 2026-12-13, after an Odoo advert: «как красиво
 * сгруппированы и очень понятны… чтоб у нас так же было», and on the live
 * wallpaper: «сделать блоки чтоб перед фоном, а на блоках уже сгруппированные
 * модули и разделы»). It replaced a pop-up that listed every section as an equal
 * tile, some two hundred of them.
 *
 * Three levels, one screen: opaque blocks over the person's live wallpaper → the
 * modules of a block, each with its own icon → the sections of the module that
 * was pressed, each a tile with its own picture too (owner 2027-01-01, mock
 * `docs/mockups/menu-section-tiles`), as a full row under its pair of blocks. What goes where is
 * `src/lib/module-wall.ts`; the entries are the ones the sidebar already shows
 * this person (`accessibleNavItems`), so the wall grants nothing.
 */
import "./app-launcher.css"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import Link from "next/link"
import {
  Fragment, useEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
} from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowRight, ChevronDown, LayoutGrid, Search, SlidersHorizontal, Star, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { usePageBrand } from "@/components/brand-context"
import { menuAtAddress } from "@/lib/brand-menu"
import { accessibleNavItems, isMenuEntry, type NavItem, type OrgNavContext } from "@/lib/nav-items"
import {
  buildModuleWall, foldWallText, groupSpans, moduleIconSrc, tileSpans, WALL_SETTINGS_FIRST,
  type WallGroup, type WallModule, type WallSection,
} from "@/lib/module-wall"
import { sectionIconSrc } from "@/lib/section-icons"
import { useLauncherPrefs } from "@/contexts/launcher-prefs-context"
import { useWallpaper } from "@/hooks/use-wallpaper"

/** Window event other components dispatch to open the wall without prop-drilling. */
export const OPEN_LAUNCHER_EVENT = "ld:open-launcher"

/** Open «Все модули» from anywhere (e.g. the dashboard Quick Access strip). */
export function openAppLauncher() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OPEN_LAUNCHER_EVENT))
}

interface AppLauncherProps {
  org: OrgNavContext
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The signed-in person's name, for the greeting. */
  userName?: string | null
  /** The dashboard's font classes: the wall is portalled outside `<main>`. */
  className?: string
}

const SETTINGS_ID = "settings"
const RECENT_CHIPS = 4
const MAX_HITS = 30

interface Opened {
  id: string
  /** Where the pointer of the sections row stands, in percent of the row. */
  caret: number
}

interface Hit {
  key: string
  href: string
  icon: string
  name: string
  sub: string
}

/** A module's own drawing: a small static SVG, nothing for next/image to optimise. */
function ModuleIcon({ src, size }: { src: string; size: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={size} height={size} />
}

export function AppLauncher({ org, open, onOpenChange, userName, className }: AppLauncherProps) {
  const t = useTranslations("nav")
  const tDesc = useTranslations("navDesc")
  const tw = useTranslations("moduleWall")
  const router = useRouter()
  const { favorites, recents, isFavorite, toggleFavorite, recordVisit } = useLauncherPrefs()
  const { wallpaperDef, isWallpaperActive } = useWallpaper()
  const [query, setQuery] = useState("")
  const [opened, setOpened] = useState<Opened | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  // Each opening starts clean: no stale search, no module left unfolded.
  if (wasOpen !== open) {
    setWasOpen(open)
    if (open) {
      setQuery("")
      setOpened(null)
    }
  }
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  const openRef = useRef(open)
  useEffect(() => { openRef.current = open }, [open])

  // Cmd/Ctrl+Shift+K toggles the wall (Cmd+K is the command palette). The
  // listener stays mounted while closed so the chord can open it.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "k" || e.key === "K")) {
        e.preventDefault()
        onOpenChange(!openRef.current)
      }
    }
    document.addEventListener("keydown", handler)
    return () => document.removeEventListener("keydown", handler)
  }, [onOpenChange])

  useEffect(() => {
    const openIt = () => onOpenChange(true)
    window.addEventListener(OPEN_LAUNCHER_EVENT, openIt)
    return () => window.removeEventListener(OPEN_LAUNCHER_EVENT, openIt)
  }, [onOpenChange])

  // The wall plays the wallpaper itself; the dashboard's copy underneath is
  // covered, so it rests meanwhile instead of decoding a second video unseen.
  const wallpaperSrc = isWallpaperActive && wallpaperDef ? wallpaperDef.src : null
  useEffect(() => {
    if (!open || !wallpaperSrc) return
    const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const covered = Array.from(document.querySelectorAll<HTMLVideoElement>("video[data-dashboard-wallpaper]"))
    for (const video of covered) video.pause?.()
    // The video mounts with the dialog's portal, a frame after `open` flips.
    const frame = requestAnimationFrame(() => {
      const mine = videoRef.current
      if (!mine) return
      mine.muted = true
      if (!calm) mine.play?.()?.catch?.(() => {})
    })
    return () => {
      cancelAnimationFrame(frame)
      for (const video of covered) {
        if (video.isConnected && !document.hidden) video.play?.()?.catch?.(() => {})
      }
    }
  }, [open, wallpaperSrc])

  const { personnelOnly } = usePageBrand()
  const items = useMemo(() => menuAtAddress(accessibleNavItems(org).filter(isMenuEntry), personnelOnly), [org, personnelOnly])
  const wall = useMemo(() => buildModuleWall(items), [items])
  const modules = useMemo(() => wall.blocks.flatMap((block) => block.modules), [wall])

  const sectionName = (item: NavItem) => t(item.tKey)
  const sectionDesc = (item: NavItem) => {
    if (!tDesc.has(item.tKey)) return ""
    const text = tDesc(item.tKey)
    return foldWallText(text) === foldWallText(sectionName(item)) ? "" : text
  }
  const moduleName = (m: WallModule) => (m.group ? t(`groups.${m.group}`) : tw(`modules.${m.id}.name`))
  const moduleDesc = (m: WallModule) => (m.group ? "" : tw(`modules.${m.id}.desc`))

  /** A section's own picture; one nobody has drawn yet carries its module's. */
  const iconByHref = useMemo(() => {
    const map = new Map<string, string>()
    for (const m of modules) for (const s of m.sections) map.set(s.item.href, sectionIconSrc(s.item.tKey) ?? moduleIconSrc(m.id))
    for (const item of wall.settings) map.set(item.href, sectionIconSrc(item.tKey) ?? moduleIconSrc(SETTINGS_ID))
    return map
  }, [modules, wall.settings])
  const sectionIcon = (href: string) => iconByHref.get(href) ?? moduleIconSrc("group:")
  const byHref = useMemo(() => new Map(items.map((item) => [item.href, item])), [items])

  const shortcuts = [...favorites, ...recents.filter((href) => !favorites.includes(href))]
    .map((href) => byHref.get(href))
    .filter((item): item is NavItem => !!item)
    .slice(0, RECENT_CHIPS)

  function leave(href: string) {
    recordVisit(href)
    onOpenChange(false)
  }
  /** A plain click follows the link and closes the wall; a click for a new tab leaves it open. */
  function onFollow(e: ReactMouseEvent, href: string) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    leave(href)
  }

  const folded = foldWallText(query.trim())
  const hits = useMemo<Hit[] | null>(() => {
    if (!folded) return null
    const found: Hit[] = []
    const has = (text: string) => foldWallText(text).includes(folded)
    for (const m of modules) {
      const name = moduleName(m)
      if (has(name) || has(moduleDesc(m))) {
        found.push({ key: `m:${m.id}`, href: m.home.href, icon: moduleIconSrc(m.id), name, sub: tw("moduleWithSections", { count: m.sections.length }) })
      }
      for (const { item } of m.sections) {
        if ([item.tKey, ...(item.searchKeys ?? [])].some((key) => has(t(key)))) {
          found.push({ key: `s:${item.href}`, href: item.href, icon: sectionIcon(item.href), name: sectionName(item), sub: name })
        }
      }
    }
    for (const item of wall.settings) {
      if ([item.tKey, ...(item.searchKeys ?? [])].some((key) => has(t(key)))) {
        found.push({ key: `s:${item.href}`, href: item.href, icon: sectionIcon(item.href), name: sectionName(item), sub: tw("settings") })
      }
    }
    return found
    // The labels come from `t`/`tw`, which change only with the language — and then `modules` is rebuilt too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folded, modules, wall.settings])

  function onSearchKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && hits && hits.length > 0) {
      e.preventDefault()
      leave(hits[0].href)
      router.push(hits[0].href)
    }
  }

  function toggleModule(id: string, caret: number) {
    setOpened((current) => (current?.id === id ? null : { id, caret }))
  }
  useEffect(() => {
    if (opened) panelRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
  }, [opened])

  const pin = (href: string) => {
    const pinned = isFavorite(href)
    return (
      <button
        type="button"
        className="mw-pin"
        aria-pressed={pinned}
        aria-label={pinned ? t("unpinApp") : t("pinApp")}
        title={pinned ? t("unpinApp") : t("pinApp")}
        onClick={() => toggleFavorite(href)}
      >
        <Star aria-hidden="true" />
      </button>
    )
  }

  /** One section: the same kind of tile as a module's. A page where things are set up says so with a small mark. */
  const sectionTile = ({ item, setup }: WallSection, span: number) => {
    const desc = sectionDesc(item)
    return (
      <li key={item.href} className="mw-sec-cell" style={{ "--mw-span": span } as CSSProperties}>
        <Link className="mw-tile mw-sec-tile" href={item.href} data-setup={setup} onClick={(e) => onFollow(e, item.href)}>
          <span className="mw-ico"><ModuleIcon src={sectionIcon(item.href)} size={34} /></span>
          <span className="mw-tile-text">
            <span className="mw-tile-name">{sectionName(item)}</span>
            {desc ? <span className="mw-tile-desc">{desc}</span> : null}
          </span>
        </Link>
        {setup ? <span className="mw-setup-mark" role="img" aria-label={tw("groupSetup")} title={tw("groupSetup")}><SlidersHorizontal aria-hidden="true" /></span> : null}
        {pin(item.href)}
      </li>
    )
  }
  const sectionTiles = (sections: WallSection[]) => {
    const spans = tileSpans(sections.length)
    return <ul className="mw-sec-tiles">{sections.map((section, index) => sectionTile(section, spans[index]))}</ul>
  }

  const panel = (id: string, name: string, desc: string, sections: WallSection[], home: NavItem, groups: WallGroup[] = []) => {
    const spans = groupSpans(groups.map((group) => group.work.length + group.setup.length))
    return (
      <section
        ref={panelRef}
        className="mw-block mw-panel"
        data-testid="module-sections"
        aria-label={tw("sectionsOf", { name })}
        style={{ "--mw-caret": `${opened?.caret ?? 12.5}%` } as CSSProperties}
      >
        <span className="mw-caret" aria-hidden="true" />
        <div className="mw-about">
          <span className="mw-ico"><ModuleIcon src={moduleIconSrc(id)} size={40} /></span>
          <div className="mw-about-text">
            <h3>{name}</h3>
            {desc ? <p>{desc}</p> : null}
          </div>
          <div className="mw-acts">
            <button type="button" className="mw-btn" onClick={() => setOpened(null)}>{tw("fold")}</button>
            <Link className="mw-btn mw-btn-main" href={home.href} onClick={(e) => onFollow(e, home.href)}>
              {tw("openModule")}
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>
        </div>
        {groups.length > 1 ? (
          <div className="mw-groups">
            {groups.map((group, index) => (
              <div key={group.id} className="mw-group" data-group={group.id} style={{ "--mw-span": spans[index] } as CSSProperties}>
                <h4>{tw(`groups.${id}.${group.id}`)}</h4>
                {sectionTiles([...group.work, ...group.setup])}
              </div>
            ))}
          </div>
        ) : sectionTiles(sections)}
      </section>
    )
  }

  const settingsFirst = WALL_SETTINGS_FIRST
    .map((href) => wall.settings.find((item) => item.href === href))
    .filter((item): item is NavItem => !!item)
  const firstName = userName?.trim().split(/\s+/)[0]

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-wallpaper={wallpaperSrc ? "on" : "off"}
          className={cn("mw-screen", className)}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            inputRef.current?.focus()
          }}
        >
          {wallpaperSrc ? (
            <video
              ref={videoRef}
              className="mw-wallpaper"
              key={wallpaperSrc}
              src={wallpaperSrc}
              loop
              muted
              playsInline
              preload="auto"
              aria-hidden="true"
            />
          ) : null}

          <div className="mw-layer">
            <header className="mw-bar">
              <DialogPrimitive.Title className="mw-bar-title">
                <LayoutGrid aria-hidden="true" />
                {tw("title")}
              </DialogPrimitive.Title>
              <DialogPrimitive.Close className="mw-bar-close">
                <X aria-hidden="true" />
                {tw("close")}
                <kbd>Esc</kbd>
              </DialogPrimitive.Close>
            </header>

            <div className="mw-page">
              <section className="mw-block mw-hero">
                <div>
                  <p className="mw-hello">{firstName ? tw("greeting", { name: firstName }) : tw("greetingNoName")}</p>
                  <p className="mw-hint">{tw("hint")}</p>
                </div>
                <div>
                  <div className="mw-search">
                    <Search aria-hidden="true" />
                    <input
                      ref={inputRef}
                      type="search"
                      autoComplete="off"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={onSearchKeyDown}
                      placeholder={tw("searchPlaceholder")}
                      aria-label={tw("searchLabel")}
                    />
                    {query ? (
                      <button type="button" className="mw-search-clear" onClick={() => { setQuery(""); inputRef.current?.focus() }}>
                        {tw("clear")}
                      </button>
                    ) : null}
                  </div>
                  {shortcuts.length > 0 ? (
                    <div className="mw-recent" data-testid="module-wall-shortcuts">
                      <span className="mw-recent-label">{tw("recent")}</span>
                      {shortcuts.map((item) => (
                        <Link key={item.href} className="mw-chip" href={item.href} onClick={(e) => onFollow(e, item.href)}>
                          <ModuleIcon src={sectionIcon(item.href)} size={22} />
                          {sectionName(item)}
                        </Link>
                      ))}
                    </div>
                  ) : null}
                </div>
              </section>

              {hits ? (
                <section className="mw-block mw-results" data-testid="module-wall-results" aria-live="polite">
                  {hits.length > 0 ? (
                    <>
                      <h3>{tw("found", { count: hits.length })}</h3>
                      <ul className="mw-sec-list">
                        {hits.slice(0, MAX_HITS).map((hit) => (
                          <li key={hit.key} className="mw-sec-row">
                            <Link className="mw-sec" href={hit.href} onClick={(e) => onFollow(e, hit.href)}>
                              <span className="mw-sec-icon"><ModuleIcon src={hit.icon} size={24} /></span>
                              <span className="mw-sec-text">
                                <b>{hit.name}</b>
                                <small>{hit.sub}</small>
                              </span>
                            </Link>
                            {pin(hit.href)}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p className="mw-empty">
                      <b>{tw("nothingTitle", { query: query.trim() })}</b>
                      {tw("nothingHint")}
                    </p>
                  )}
                </section>
              ) : (
                <>
                  <div className="mw-grid">
                    {wall.blocks.map((block, blockIndex) => {
                      // A block without a neighbour takes the whole row instead of leaving half of it empty.
                      const wide = wall.blocks.length % 2 === 1 && blockIndex === wall.blocks.length - 1
                      const perRow = wide ? Math.min(4, block.modules.length) : 2
                      const unfolded = block.modules.find((m) => m.id === opened?.id)
                      return (
                        <Fragment key={block.id}>
                          <section className="mw-block mw-cat" data-wide={wide} data-testid={`module-block-${block.id}`}>
                            <div className="mw-cat-head">
                              <h3>{tw(`blocks.${block.id}`)}</h3>
                              <span>{tw("moduleCount", { count: block.modules.length })}</span>
                            </div>
                            <div className="mw-tiles">
                              {block.modules.map((m, index) => {
                                const icon = <span className="mw-ico"><ModuleIcon src={moduleIconSrc(m.id)} size={36} /></span>
                                const text = (
                                  <span className="mw-tile-text">
                                    <span className="mw-tile-name">{moduleName(m)}</span>
                                    {moduleDesc(m) ? <span className="mw-tile-desc">{moduleDesc(m)}</span> : null}
                                  </span>
                                )
                                // One section is not a list worth unfolding: the tile opens it.
                                if (m.sections.length === 1) {
                                  return (
                                    <Link key={m.id} className="mw-tile" href={m.home.href} data-module={m.id} onClick={(e) => onFollow(e, m.home.href)}>
                                      {icon}
                                      {text}
                                      <span className="mw-tile-more" data-direct="true"><ArrowRight aria-hidden="true" />{tw("open")}</span>
                                    </Link>
                                  )
                                }
                                const column = index % perRow
                                const caret = wide
                                  ? ((column + 0.5) / perRow) * 100
                                  : (blockIndex % 2) * 50 + column * 25 + 12.5
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    className="mw-tile"
                                    data-module={m.id}
                                    aria-expanded={opened?.id === m.id}
                                    onClick={() => toggleModule(m.id, caret)}
                                  >
                                    {icon}
                                    {text}
                                    <span className="mw-tile-more"><ChevronDown aria-hidden="true" />{tw("sectionCount", { count: m.sections.length })}</span>
                                  </button>
                                )
                              })}
                            </div>
                          </section>
                          {unfolded ? panel(unfolded.id, moduleName(unfolded), moduleDesc(unfolded), unfolded.sections, unfolded.home, unfolded.groups) : null}
                        </Fragment>
                      )
                    })}
                  </div>

                  {wall.settings.length > 0 ? (
                    <>
                      <section className="mw-block mw-settings" data-testid="module-wall-settings">
                        <div className="mw-settings-lead">
                          <span className="mw-ico"><ModuleIcon src={moduleIconSrc(SETTINGS_ID)} size={30} /></span>
                          <h3>{tw("settings")}</h3>
                        </div>
                        <div className="mw-links">
                          {settingsFirst.map((item) => (
                            <Link key={item.href} className="mw-link" href={item.href} title={sectionDesc(item) || undefined} onClick={(e) => onFollow(e, item.href)}>
                              {sectionName(item)}
                            </Link>
                          ))}
                          <button
                            type="button"
                            className="mw-link mw-link-all"
                            aria-expanded={opened?.id === SETTINGS_ID}
                            onClick={() => toggleModule(SETTINGS_ID, 88)}
                          >
                            {tw("allSettings", { count: wall.settings.length })}
                            <ChevronDown aria-hidden="true" />
                          </button>
                        </div>
                      </section>
                      {opened?.id === SETTINGS_ID
                        ? panel(SETTINGS_ID, tw("settings"), tw("settingsDesc"), wall.settings.map((item) => ({ item, setup: false })), wall.settings[0], wall.settingsGroups)
                        : null}
                    </>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
