"use client"

import { useEffect, useState, type FormEvent } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Undo2, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { LiveMapZoneColorChoice } from "@/components/mtm/live-map-zone-form"
import type { MtmAgentMapColorKey } from "@/lib/mtm/agent-tags"
import { formatMtmArea } from "@/lib/mtm/visit-place-check"
import {
  LIVE_MAP_ZONE_MAX_CORNERS,
  LIVE_MAP_ZONE_MAX_RADIUS_METERS,
  LIVE_MAP_ZONE_MIN_CORNERS,
  LIVE_MAP_ZONE_MIN_RADIUS_METERS,
  LIVE_MAP_ZONE_NAME_MAX_LENGTH,
  liveMapZoneOutlineProblem,
  zoneAreaSquareMeters,
  type LiveMapZoneShape,
  type LiveMapZoneWriteProblem,
} from "@/lib/mtm/live-map-zones"
import { outlineText, readOutlineText, removeCorner, type OutlineTextProblem } from "@/lib/mtm/zone-shape-edit"

/** A place found by name: what the panel says of it besides its shape. */
export interface LiveMapFoundPlace {
  name: string
  label: string
  cutAtSea: boolean
  piecesLeftOut: number
}

const SECONDARY = "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"

/**
 * The panel beside the map while a shape is being changed (zone-shape-edit.ts):
 * how to change it on the map, the same corners as text, and «Сохранить».
 * For a place found by name it also asks what the zone is called and its
 * colour — nothing is kept until «Сохранить».
 */
export function LiveMapZoneShapeEditor({
  zoneName, found = null, shape, changed, canUndo, selectedCorner, onShape, onSelectCorner, onUndo, onSave, onCancel, className,
}: {
  /** The zone's name; for a found place — what the place is called. */
  zoneName: string
  found?: LiveMapFoundPlace | null
  shape: LiveMapZoneShape
  /** Something has moved since the panel opened (a found place counts as changed: it is new). */
  changed: boolean
  canUndo: boolean
  selectedCorner: number | null
  onShape: (shape: LiveMapZoneShape) => void
  onSelectCorner: (index: number | null) => void
  onUndo: () => void
  /** Resolves to why the server refused, or to null when it was kept. */
  onSave: (values: { name: string; color: MtmAgentMapColorKey | null }) => Promise<LiveMapZoneWriteProblem | null>
  onCancel: () => void
  className?: string
}) {
  const tMap = useTranslations("mtmMap")
  const locale = useLocale()
  const [name, setName] = useState(found?.name ?? zoneName)
  const [color, setColor] = useState<MtmAgentMapColorKey | null>(null)
  const [coordinatesOpen, setCoordinatesOpen] = useState(false)
  const [text, setText] = useState("")
  const [circle, setCircle] = useState({ latitude: "", longitude: "", radius: "" })
  const [textProblem, setTextProblem] = useState<OutlineTextProblem | "circle" | null>(null)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<LiveMapZoneWriteProblem | "nameRequired" | null>(null)

  const corners = shape.kind === "POLYGON" ? shape.outline.length : 0
  const outlineProblem = shape.kind === "POLYGON" ? liveMapZoneOutlineProblem(shape.outline) : null
  const area = formatMtmArea(zoneAreaSquareMeters(shape), locale, (unit, value) => tMap(`areaUnits.${unit}`, { value }))
  const canRemoveCorner = shape.kind === "POLYGON" && selectedCorner != null && corners > LIVE_MAP_ZONE_MIN_CORNERS

  // The text follows the map while it is open and not being typed into: what was dragged shows up here.
  const openCoordinates = () => {
    setText(shape.kind === "POLYGON" ? outlineText(shape.outline) : "")
    if (shape.kind === "CIRCLE") setCircle({ latitude: String(shape.center.latitude), longitude: String(shape.center.longitude), radius: String(Math.round(shape.radiusMeters)) })
    setTextProblem(null)
    setCoordinatesOpen(true)
  }
  useEffect(() => {
    if (!coordinatesOpen) return
    setText(shape.kind === "POLYGON" ? outlineText(shape.outline) : "")
    if (shape.kind === "CIRCLE") setCircle({ latitude: String(shape.center.latitude), longitude: String(shape.center.longitude), radius: String(Math.round(shape.radiusMeters)) })
    // Only a new shape refreshes the text; opening it is openCoordinates' job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape])

  const removeSelected = () => {
    if (!canRemoveCorner || shape.kind !== "POLYGON" || selectedCorner == null) return
    onShape({ kind: "POLYGON", outline: removeCorner(shape.outline, selectedCorner) })
    onSelectCorner(null)
  }
  // Delete on the keyboard takes the chosen corner, unless a field is being typed into.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return
      if (!canRemoveCorner) return
      event.preventDefault()
      removeSelected()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const applyText = () => {
    if (shape.kind === "CIRCLE") {
      const latitude = Number(circle.latitude.replace(",", "."))
      const longitude = Number(circle.longitude.replace(",", "."))
      const radius = Number(circle.radius.replace(",", "."))
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
        || !Number.isFinite(radius) || radius < LIVE_MAP_ZONE_MIN_RADIUS_METERS || radius > LIVE_MAP_ZONE_MAX_RADIUS_METERS) {
        setTextProblem("circle")
        return
      }
      setTextProblem(null)
      onShape({ kind: "CIRCLE", center: { latitude, longitude }, radiusMeters: Math.round(radius) })
      return
    }
    const read = readOutlineText(text)
    if ("problem" in read) {
      setTextProblem(read.problem)
      return
    }
    setTextProblem(null)
    onSelectCorner(null)
    onShape({ kind: "POLYGON", outline: read.outline })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || outlineProblem || !changed) return
    const trimmed = name.trim()
    if (found && !trimmed) {
      setRefused("nameRequired")
      return
    }
    setBusy(true)
    setRefused(null)
    const problem = await onSave({ name: trimmed, color })
    setBusy(false)
    setRefused(problem)
  }

  const textProblemWords = textProblem === null ? null
    : textProblem === "circle"
      ? tMap("areas.shape.circleProblem", { min: LIVE_MAP_ZONE_MIN_RADIUS_METERS, max: new Intl.NumberFormat(locale).format(LIVE_MAP_ZONE_MAX_RADIUS_METERS) })
      : textProblem.kind === "line" ? tMap("areas.shape.textLine", { line: textProblem.line })
        : textProblem.kind === "range" ? tMap("areas.shape.textRange", { line: textProblem.line })
          : textProblem.kind === "tooFew" ? tMap("areas.shape.textTooFew", { min: LIVE_MAP_ZONE_MIN_CORNERS })
            : tMap("areas.shape.textTooMany", { max: LIVE_MAP_ZONE_MAX_CORNERS })

  return (
    <form
      onSubmit={submit}
      noValidate
      onKeyDown={(event) => { if (event.key === "Escape" && !busy) onCancel() }}
      aria-label={found ? tMap("areas.shape.foundTitle", { name: found.name }) : tMap("areas.shape.title", { name: zoneName })}
      data-testid="live-map-zone-shape-editor"
      data-found={found ? "true" : "false"}
      className={cn("flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm shadow-lg", className)}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-semibold" data-testid="live-map-zone-shape-title">
            {found ? tMap("areas.shape.foundTitle", { name: found.name }) : tMap("areas.shape.title", { name: zoneName })}
          </div>
          {found ? <div className="mt-0.5 break-words text-xs text-muted-foreground">{found.label}</div> : null}
        </div>
        <button type="button" onClick={onCancel} disabled={busy} aria-label={tMap("areas.form.cancel")} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-muted">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {found && (found.cutAtSea || found.piecesLeftOut > 0) ? (
        <p className="rounded-md border border-l-4 border-border border-l-sky-500 px-2 py-1.5 text-xs" data-testid="live-map-zone-found-notes">
          {[found.cutAtSea ? tMap("areas.shape.cutAtSea") : "", found.piecesLeftOut > 0 ? tMap("areas.shape.piecesLeftOut", { count: found.piecesLeftOut }) : ""].filter(Boolean).join(" ")}
        </p>
      ) : null}

      {found ? (
        <>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={LIVE_MAP_ZONE_NAME_MAX_LENGTH}
            aria-label={tMap("areas.form.name")}
            placeholder={tMap("areas.form.namePlaceholder")}
            autoComplete="off"
            data-testid="live-map-zone-found-name"
            className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus:border-primary/60"
          />
          <LiveMapZoneColorChoice color={color} onChange={setColor} />
        </>
      ) : null}

      <p className="text-xs text-muted-foreground" data-testid="live-map-zone-shape-howto">
        {shape.kind === "CIRCLE" ? tMap("areas.shape.howToCircle") : tMap("areas.shape.howTo")}
      </p>
      <div className="text-xs font-medium" data-testid="live-map-zone-shape-size">
        {shape.kind === "POLYGON" ? `${tMap("areas.shape.corners", { count: corners })} · ${area}` : area}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={SECONDARY} onClick={onUndo} disabled={!canUndo || busy} data-testid="live-map-zone-shape-undo">
          <Undo2 className="h-4 w-4" aria-hidden="true" />{tMap("areas.shape.undo")}
        </button>
        {shape.kind === "POLYGON" ? (
          <button type="button" className={SECONDARY} onClick={removeSelected} disabled={!canRemoveCorner || busy} data-testid="live-map-zone-shape-remove-corner">
            {tMap("areas.shape.removeCorner")}
          </button>
        ) : null}
        <button
          type="button"
          className={SECONDARY}
          onClick={() => (coordinatesOpen ? setCoordinatesOpen(false) : openCoordinates())}
          aria-expanded={coordinatesOpen}
          data-testid="live-map-zone-shape-coordinates"
        >
          {tMap(coordinatesOpen ? "areas.shape.hideCoordinates" : "areas.shape.coordinates")}
        </button>
      </div>

      {coordinatesOpen ? (
        <div className="flex flex-col gap-1.5" data-testid="live-map-zone-shape-text">
          {shape.kind === "POLYGON" ? (
            <>
              <label className="text-xs text-muted-foreground" htmlFor="live-map-zone-shape-textarea">{tMap("areas.shape.textHint")}</label>
              <textarea
                id="live-map-zone-shape-textarea"
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={8}
                spellCheck={false}
                data-testid="live-map-zone-shape-textarea"
                className="w-full resize-y rounded-lg border border-input bg-background px-2.5 py-2 font-mono text-xs outline-none focus:border-primary/60"
              />
            </>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <label className="flex flex-col gap-0.5">{tMap("areas.shape.latitude")}
                <input value={circle.latitude} onChange={(event) => setCircle({ ...circle, latitude: event.target.value })} inputMode="decimal" data-testid="live-map-zone-shape-lat" className="h-9 rounded-lg border border-input bg-background px-2 text-sm" />
              </label>
              <label className="flex flex-col gap-0.5">{tMap("areas.shape.longitude")}
                <input value={circle.longitude} onChange={(event) => setCircle({ ...circle, longitude: event.target.value })} inputMode="decimal" data-testid="live-map-zone-shape-lng" className="h-9 rounded-lg border border-input bg-background px-2 text-sm" />
              </label>
              <label className="col-span-2 flex flex-col gap-0.5">{tMap("areas.form.radius")}
                <input value={circle.radius} onChange={(event) => setCircle({ ...circle, radius: event.target.value })} inputMode="numeric" data-testid="live-map-zone-shape-radius" className="h-9 rounded-lg border border-input bg-background px-2 text-sm" />
              </label>
            </div>
          )}
          {textProblemWords ? <p role="alert" className="text-xs text-red-700 dark:text-red-400" data-testid="live-map-zone-shape-text-problem">{textProblemWords}</p> : null}
          <button type="button" className={cn(SECONDARY, "self-start")} onClick={applyText} data-testid="live-map-zone-shape-apply">
            {tMap("areas.shape.apply")}
          </button>
        </div>
      ) : null}

      {outlineProblem ? (
        <p role="status" className="text-xs text-amber-800 dark:text-amber-300" data-testid="live-map-zone-shape-problem">{tMap(`areas.outline.${outlineProblem}`, { max: LIVE_MAP_ZONE_MAX_CORNERS })}</p>
      ) : null}
      {refused ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400" data-testid="live-map-zone-shape-refused">
          {tMap(`areas.errors.${refused}`, { min: LIVE_MAP_ZONE_MIN_RADIUS_METERS, max: LIVE_MAP_ZONE_MAX_RADIUS_METERS, limit: 500 })}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={busy || outlineProblem != null || !changed}
          data-testid="live-map-zone-shape-save"
          data-crm-button="default"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-60 [@media(pointer:coarse)]:min-h-11"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {tMap(busy ? "areas.form.saving" : found ? "areas.shape.saveFound" : "areas.form.save")}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={SECONDARY} data-testid="live-map-zone-shape-cancel">
          {tMap("areas.form.cancel")}
        </button>
      </div>
    </form>
  )
}
