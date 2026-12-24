"use client"

import { useState, type FormEvent } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, MapPin, Search } from "lucide-react"
import { formatMtmArea } from "@/lib/mtm/visit-place-check"
import type { LiveMapZonePoint } from "@/lib/mtm/live-map-zones"

/** One place the search found, as the route answers it (zone-boundaries.ts). */
export interface LiveMapFoundBoundary {
  name: string
  label: string
  placeKind: string
  outline: LiveMapZonePoint[]
  areaSquareMeters: number
  cutAtSea: boolean
  piecesLeftOut: number
}

function readHits(value: unknown): LiveMapFoundBoundary[] | null {
  const results = value && typeof value === "object" ? (value as { data?: { results?: unknown } }).data?.results : null
  if (!Array.isArray(results)) return null
  return results.filter((hit): hit is LiveMapFoundBoundary => (
    !!hit && typeof hit === "object"
    && typeof (hit as LiveMapFoundBoundary).name === "string"
    && Array.isArray((hit as LiveMapFoundBoundary).outline)
  ))
}

type State =
  | { kind: "idle" }
  | { kind: "searching" }
  | { kind: "found"; hits: LiveMapFoundBoundary[] }
  | { kind: "failed"; why: "short" | "busy" | "down" }

/**
 * «Rayon və ya şəhər tap» in the zones' card: a district's or a city's name,
 * «Axtar», and the places that have an official boundary. A place pressed is
 * shown on the map, cut back to the shore, where it can be named, coloured,
 * corrected corner by corner — and kept or let go (live-map-zone-shape-editor).
 *
 * Searched on «Axtar» or Enter, never as the name is typed: the free map
 * search behind it asks for one request a second.
 */
export function LiveMapZoneSearch({ near, onPick, onClose }: {
  /** The middle of what the map shows: places nearby come first. */
  near: { latitude: number; longitude: number } | null
  onPick: (place: LiveMapFoundBoundary) => void
  onClose: () => void
}) {
  const tMap = useTranslations("mtmMap")
  const locale = useLocale()
  const [query, setQuery] = useState("")
  const [state, setState] = useState<State>({ kind: "idle" })

  const search = async (event: FormEvent) => {
    event.preventDefault()
    const typed = query.trim()
    if (typed.length < 2) {
      setState({ kind: "failed", why: "short" })
      return
    }
    setState({ kind: "searching" })
    const params = new URLSearchParams({ q: typed, lang: locale.slice(0, 2) })
    if (near) {
      params.set("lat", near.latitude.toFixed(3))
      params.set("lng", near.longitude.toFixed(3))
    }
    try {
      const response = await fetch(`/api/v1/mtm/locations/zones/boundaries?${params.toString()}`, { cache: "no-store" })
      if (response.status === 429) return setState({ kind: "failed", why: "busy" })
      const hits = response.ok ? readHits(await response.json().catch(() => null)) : null
      setState(hits ? { kind: "found", hits } : { kind: "failed", why: "down" })
    } catch {
      setState({ kind: "failed", why: "down" })
    }
  }

  const area = (squareMeters: number) => formatMtmArea(squareMeters, locale, (unit, value) => tMap(`areaUnits.${unit}`, { value }))

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-lg border border-border p-2" data-testid="live-map-zone-search">
      <form onSubmit={search} className="flex flex-wrap items-center gap-2" role="search">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={tMap("areas.search.placeholder")}
          aria-label={tMap("areas.search.title")}
          autoFocus
          autoComplete="off"
          maxLength={120}
          data-testid="live-map-zone-search-input"
          className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus:border-primary/60"
        />
        <button
          type="submit"
          disabled={state.kind === "searching"}
          data-testid="live-map-zone-search-go"
          data-crm-button="default"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {state.kind === "searching" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
          {tMap("areas.search.go")}
        </button>
        <button type="button" onClick={onClose} className="inline-flex min-h-10 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted">
          {tMap("areas.form.close")}
        </button>
      </form>
      {state.kind === "idle" ? <p className="text-xs text-muted-foreground">{tMap("areas.search.hint")}</p> : null}
      {state.kind === "searching" ? <p className="text-xs text-muted-foreground" role="status">{tMap("areas.search.searching")}</p> : null}
      {state.kind === "failed" ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400" data-testid="live-map-zone-search-failed">{tMap(`areas.search.${state.why}`)}</p>
      ) : null}
      {state.kind === "found" && state.hits.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="live-map-zone-search-none">{tMap("areas.search.none")}</p>
      ) : null}
      {state.kind === "found" && state.hits.length > 0 ? (
        <ul className="flex flex-col gap-1" data-testid="live-map-zone-search-results">
          {state.hits.map((hit, index) => (
            <li key={`${hit.label}-${index}`}>
              <button
                type="button"
                onClick={() => onPick(hit)}
                data-testid={`live-map-zone-search-hit-${index}`}
                className="flex w-full items-start gap-2 rounded-md bg-muted/50 px-2 py-1.5 text-left hover:bg-muted"
              >
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{hit.name}</span>
                  <span className="block break-words text-xs text-muted-foreground">{hit.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    {area(hit.areaSquareMeters)}{hit.cutAtSea ? ` · ${tMap("areas.search.cutAtSeaShort")}` : ""}
                  </span>
                </span>
                <span className="shrink-0 self-center text-xs font-semibold text-primary">{tMap("areas.search.show")}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
