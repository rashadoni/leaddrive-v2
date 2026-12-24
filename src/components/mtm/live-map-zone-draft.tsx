"use client"

import { memo, useEffect, useMemo, useRef, useState } from "react"
import { Circle, Marker, Polygon, useMap } from "react-leaflet"
import L from "leaflet"
import { LIVE_MAP_ZONE_MAX_CORNERS, LIVE_MAP_ZONE_MIN_CORNERS, type LiveMapZonePoint, type LiveMapZoneShape } from "@/lib/mtm/live-map-zones"
import { clampRadius, edgeMiddle, insertCorner, metersBetween, moveCorner, radiusHandle, removeCorner } from "@/lib/mtm/zone-shape-edit"

/**
 * The shape being changed (zone-shape-edit.ts), drawn over the map with its
 * handles. Its own state carries a drag while it lasts: the page — two
 * thousand lines — hears only where the corner was let go, not every pixel
 * of the way.
 */
export interface LiveMapZoneDraft {
  /** The zone whose shape this is; null for a place found by name and not kept yet. */
  zoneId: string | null
  shape: LiveMapZoneShape
  hex: string
  /** The corner pressed last: «Sil» in the panel takes it away. */
  selectedCorner: number | null
  onShape: (shape: LiveMapZoneShape) => void
  onSelectCorner: (index: number | null) => void
  /** Each new value brings the whole draft into view once (a place just found). */
  fitTurn: number
}

const point = (latLng: L.LatLng): LiveMapZonePoint => ({ latitude: latLng.lat, longitude: latLng.lng })
const tuple = (p: LiveMapZonePoint): L.LatLngTuple => [p.latitude, p.longitude]

const iconCache = new Map<string, L.DivIcon>()
function handleIcon(kind: "corner" | "chosen" | "middle" | "center" | "radius", hex: string): L.DivIcon {
  const key = `${kind}:${hex}`
  const cached = iconCache.get(key)
  if (cached) return cached
  const size = kind === "middle" ? 10 : 14
  const style = kind === "middle"
    ? `background:#fff;border:2px solid ${hex};opacity:.85;border-radius:50%`
    : kind === "chosen"
      ? `background:${hex};border:3px solid #111827;border-radius:3px`
      : kind === "center"
        ? `background:${hex};border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 1px ${hex}`
        : `background:#fff;border:2px solid ${hex};border-radius:3px`
  const icon = L.divIcon({
    className: "mtm-zone-handle",
    html: `<span style="display:block;width:${size}px;height:${size}px;box-sizing:border-box;cursor:grab;${style}"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
  iconCache.set(key, icon)
  return icon
}

function FitDraft({ shape, turn }: { shape: LiveMapZoneShape; turn: number }) {
  const map = useMap()
  const answered = useRef<number | null>(null)
  useEffect(() => {
    if (answered.current === turn) return
    answered.current = turn
    const bounds = shape.kind === "CIRCLE"
      ? L.latLng(shape.center.latitude, shape.center.longitude).toBounds(shape.radiusMeters * 2)
      : L.latLngBounds(shape.outline.map(tuple))
    if (bounds.isValid()) map.flyToBounds(bounds, { padding: [48, 48], maxZoom: 16, duration: 0.5 })
    // Only a new turn moves the map: dragging a corner must not pull the view after it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, turn])
  return null
}

export const LiveMapZoneDraftLayer = memo(function LiveMapZoneDraftLayer({ draft }: { draft: LiveMapZoneDraft }) {
  const { shape, hex, selectedCorner, onShape, onSelectCorner } = draft
  // The shape while a handle is being dragged; null when nothing is in hand.
  const [live, setLive] = useState<LiveMapZoneShape | null>(null)
  const shown = live ?? shape
  const pathOptions = useMemo(() => ({ color: hex, weight: 3, opacity: 1, dashArray: "6 6", fillColor: hex, fillOpacity: 0.18 }), [hex])

  if (shown.kind === "CIRCLE" && shape.kind === "CIRCLE") {
    const handle = radiusHandle(shown.center, shown.radiusMeters)
    return (
      <>
        <FitDraft shape={shape} turn={draft.fitTurn} />
        <Circle center={tuple(shown.center)} radius={shown.radiusMeters} pathOptions={pathOptions} interactive={false} />
        <Marker
          position={tuple(shown.center)}
          icon={handleIcon("center", hex)}
          draggable
          zIndexOffset={1200}
          eventHandlers={{
            drag: (event) => setLive({ ...shape, center: point((event.target as L.Marker).getLatLng()) }),
            dragend: (event) => { setLive(null); onShape({ ...shape, center: point((event.target as L.Marker).getLatLng()) }) },
          }}
        />
        <Marker
          position={tuple(handle)}
          icon={handleIcon("radius", hex)}
          draggable
          zIndexOffset={1200}
          eventHandlers={{
            drag: (event) => setLive({ ...shape, radiusMeters: clampRadius(metersBetween(shape.center, point((event.target as L.Marker).getLatLng()))) }),
            dragend: (event) => { setLive(null); onShape({ ...shape, radiusMeters: clampRadius(metersBetween(shape.center, point((event.target as L.Marker).getLatLng()))) }) },
          }}
        />
      </>
    )
  }
  if (shown.kind !== "POLYGON" || shape.kind !== "POLYGON") return null
  const outline = shown.outline
  const canAdd = shape.outline.length < LIVE_MAP_ZONE_MAX_CORNERS
  const canRemove = shape.outline.length > LIVE_MAP_ZONE_MIN_CORNERS
  return (
    <>
      <FitDraft shape={shape} turn={draft.fitTurn} />
      <Polygon positions={outline.map(tuple)} pathOptions={pathOptions} interactive={false} />
      {live ? null : canAdd ? shape.outline.map((_corner, index) => (
        <Marker
          key={`middle-${index}-${shape.outline.length}`}
          position={tuple(edgeMiddle(shape.outline, index))}
          icon={handleIcon("middle", hex)}
          draggable
          zIndexOffset={1100}
          eventHandlers={{
            dragend: (event) => onShape({ kind: "POLYGON", outline: insertCorner(shape.outline, index, point((event.target as L.Marker).getLatLng())) }),
          }}
        />
      )) : null}
      {shape.outline.map((corner, index) => (
        <Marker
          key={`corner-${index}-${shape.outline.length}`}
          position={tuple(outline[index] ?? corner)}
          icon={handleIcon(selectedCorner === index ? "chosen" : "corner", hex)}
          draggable
          zIndexOffset={1200}
          eventHandlers={{
            click: () => onSelectCorner(selectedCorner === index ? null : index),
            // A right press removes a corner too: what map editors do.
            contextmenu: () => { if (canRemove) onShape({ kind: "POLYGON", outline: removeCorner(shape.outline, index) }) },
            dragstart: () => onSelectCorner(index),
            drag: (event) => setLive({ kind: "POLYGON", outline: moveCorner(shape.outline, index, point((event.target as L.Marker).getLatLng())) }),
            dragend: (event) => { setLive(null); onShape({ kind: "POLYGON", outline: moveCorner(shape.outline, index, point((event.target as L.Marker).getLatLng())) }) },
          }}
        />
      ))}
    </>
  )
})
