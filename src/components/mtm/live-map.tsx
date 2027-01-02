"use client"

import { Hint } from "@/components/hint"
import "leaflet/dist/leaflet.css"
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type MutableRefObject } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Circle, CircleMarker, MapContainer, Marker, Pane, Polygon, Polyline, Popup, Tooltip, useMap, useMapEvents } from "react-leaflet"
import L from "leaflet"
import Link from "next/link"
import { CartoBasemap } from "./carto-basemap"
import { formatDateTime, formatTime } from "@/lib/format-date"
import { calculateDistance } from "@/lib/geo-utils"
import { framedOnLiveMap } from "@/lib/mtm/live-map-frame"
import { liveMapTrailSegments, outlineCrossesItself, type LiveMapTrails } from "@/lib/mtm/live-map-trails"
import { clusterLiveMapClients, liveMapClientColor, type LiveMapClient, type LiveMapClientNode } from "@/lib/mtm/live-map-clients"
import { liveMapAgentMarker, liveMapMarkerGlides } from "@/lib/mtm/live-map-agent-marker"
import { compassPoint, liveMtmMovement, readMtmMovement, type MtmLiveMovement, type MtmMovementMode } from "@/lib/mtm/movement-mode"
import { modeRuns, type ModeRun } from "@/lib/mtm/history-replay"
import { MovementArrows, movementLineStyle } from "./movement-arrows"
import { liveMapZoneHex, liveMapZonesLargestFirst, zoneAreaSquareMeters, type LiveMapZone, type LiveMapZoneAction } from "@/lib/mtm/live-map-zones"
import { LiveMapZoneDraftLayer, type LiveMapZoneDraft } from "./live-map-zone-draft"
import { formatMtmArea } from "@/lib/mtm/visit-place-check"
import { mtmSpeedKmh } from "@/lib/mtm/gps-speed"
import { liveMapDuration } from "@/lib/mtm/live-map-state-since"

// F-24: rewritten on Leaflet. Google Maps + AdvancedMarker had been the
// source of 5 hotfixes in a month — Vector tiles need a real Map ID, the React
// wrapper crashed on marker mount, and the API key needed a separate
// build-time pipeline. Leaflet keeps all MTM overlays on one renderer; the
// background is CARTO's raster tiles, mounted by carto-basemap.tsx.

// ── Types ────────────────────────────────────────────────────────────────────

export interface RouteStop {
  orderIndex: number
  status: "VISITED" | "SKIPPED" | "NEXT" | "PENDING"
  latitude: number
  longitude: number
  name: string
  address?: string
  visitedAt?: string
  plannedTime?: string | null
  /** From the stop's visit: when the agent actually arrived and left. */
  checkInAt?: string | null
  checkOutAt?: string | null
  visitId?: string | null
  /** The radius a check-in at this client is accepted in: the client's own, or the organization's. */
  zoneRadiusMeters?: number | null
}

// F-38: shared type. `AgentLocation` previously lived here too, conflicting
// with the dashboard-side declaration. Use the canonical `LiveMapAgent`
// from src/lib/mtm-types.ts.
import type {
  LiveMapAgent,
  LiveMapClusterMarker,
  LiveMapViewportBounds,
  MtmFieldStatus,
} from "@/lib/mtm-types"
import { clusterLiveMapViewportAgents, FIELD_STATUS_LABEL_KEYS } from "@/lib/mtm-types"

function isMtmFieldStatus(value: string): value is MtmFieldStatus {
  return value in FIELD_STATUS_LABEL_KEYS
}

interface Props {
  agents: LiveMapAgent[]
  /** Another background than the usual one, chosen in «Слои»; null — the usual. */
  baseMap?: { id: string; url: string; attribution: string; subdomains?: string } | null
  replayTrack?: Array<{ latitude: number; longitude: number; recordedAt: string }>
  showGeofence?: boolean
  showHeatmap?: boolean
  geofenceRadius?: number
  plannedRoute?: RouteStop[]
  /** The selected day along the streets: behind him, pale, and ahead. Null — the straight dashed line. */
  roadBehind?: ReadonlyArray<[number, number]> | null
  roadAhead?: ReadonlyArray<[number, number]> | null
  focusAgentId?: string | null
  /** Bumped by «Все сотрудники» to frame the whole team again. */
  everyoneTurn?: number
  /** When the selected employee is at his next customer, in words. */
  arrival?: string | null
  timeZone?: string
  showWorkdayStatus?: boolean
  /**
   * A marker is the employee, not a picture of him: pressing it selects him
   * exactly as pressing his card does (owner, 2026-10-08: «по карте нужно
   * больше интерактивности»). Until then a marker only opened a balloon.
   */
  onAgentSelect?: (agentId: string) => void
  /** The stop of the selected employee's day that is in focus, by its order in the route. */
  focusStopOrder?: number | null
  /**
   * Where the selected employee pressed «Начать день» (owner, 2026-12-08:
   * «может, я дома сидел и начал день»), with the words for its balloon.
   */
  dayStart?: { latitude: number; longitude: number; label: string } | null
  onStopSelect?: (orderIndex: number) => void
  /** Keep the selected employee in the middle of the map as his position updates. */
  followAgent?: boolean
  /** Names beside the markers all the time, not only under the pointer. */
  showLabels?: boolean
  /** Where each employee has just been: positions this page has itself seen (live-map-trails.ts). */
  trails?: LiveMapTrails | null
  /**
   * How each employee is moving now, as the page read it for its list too.
   * An employee it has no entry for is read here, from his position and tail.
   */
  movements?: ReadonlyMap<string, MtmLiveMovement | null>
  /** Markers glide to a new position instead of jumping there. */
  glideMarkers?: boolean
  /**
   * A tool is waiting for a press on the map itself — the ruler for its next
   * point, «point on the map» for its one. The page decides what the press
   * means; the map only reports it and shows a crosshair while it waits.
   */
  pressMode?: "ruler" | "point" | null
  onMapPress?: (latitude: number, longitude: number) => void
  /** The ruler's points so far, in the order they were pressed. */
  rulerPoints?: ReadonlyArray<{ latitude: number; longitude: number }>
  /** A place the dispatcher picked — an address that was found, a point pressed on the map. */
  referencePoint?: LiveMapReferencePoint | null
  /**
   * The client base, while its layer is on: the institutions that have a place
   * (src/lib/mtm/live-map-clients.ts). Kept apart from the employees and from
   * the selected employee's stops — the map is not framed around them, and
   * they never take a marker from an employee.
   */
  clients?: readonly LiveMapClient[]
  /** «Кто ближе всех» in a client's balloon: the list answers for this place. */
  onClientNearest?: (client: LiveMapClient) => void
  /**
   * «Свои зоны», while their layer is on: the areas the organization has
   * drawn and named (src/lib/mtm/live-map-zones.ts). Drawings only — nothing
   * here works out who is inside one.
   */
  zones?: readonly LiveMapZone[]
  /** The server said this viewer may change zones: the balloon offers to. */
  canEditZones?: boolean
  /** A button in a zone's balloon: the page opens the small form for it. */
  onZoneAction?: (zoneId: string, action: LiveMapZoneAction) => void
  /**
   * A shape being changed — a zone's, or a place found by name and not kept
   * yet — with its handles (live-map-zone-draft.tsx). The zone itself is not
   * drawn meanwhile: its draft stands where it was.
   */
  zoneDraft?: LiveMapZoneDraft | null
  /**
   * «На карте» on a zone's row in the page's list: bring that whole zone into
   * view. `turn` is the press — the same zone asked for again is another turn.
   */
  focusZone?: { zoneId: string; turn: number } | null
}

export interface LiveMapReferencePoint {
  latitude: number
  longitude: number
  label: string
}

// ── Constants ────────────────────────────────────────────────────────────────

// Field-status label keys come from the shared dictionary at
// src/lib/mtm-types.ts so map page + live map can't drift. Resolved
// through `tMap(\`fieldStatus.\${key}\`)` at render-time.
const statusLabelKeys = FIELD_STATUS_LABEL_KEYS

const routeStopColors: Record<string, string> = {
  VISITED: "#22c55e",
  SKIPPED: "#ef4444",
  NEXT: "#6C63FF",
  PENDING: "#94a3b8",
}

const BASE_MAP_TILE_ERROR_THRESHOLD = 3

// ── Icon factories (Leaflet uses HTML divIcon, no AdvancedMarker hassle) ─────

// What the marker looks like — the freshness of the GPS point in its fill and
// shape, the employee's own colour as a ring around it — is written down, and
// tested, in src/lib/mtm/live-map-agent-marker.ts.
function agentIcon(
  name: string,
  freshness: LiveMapAgent["freshness"],
  focused: boolean,
  mapColor?: string | null,
  movement?: { mode: MtmMovementMode; heading: number | null } | null,
) {
  const { html, size } = liveMapAgentMarker({ name, freshness, focused, mapColor, movement })
  return L.divIcon({
    className: "mtm-agent-marker",
    html,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

function clusterIcon(marker: LiveMapClusterMarker) {
  const { ONLINE: online, DELAYED: delayed, STALE: stale } = marker.freshnessCounts
  const color = stale > 0 ? "#64748b" : delayed > 0 ? "#b45309" : "#15803d"
  const radius = stale > 0 ? "8px" : delayed > 0 ? "34% 66% 34% 66%" : "50%"
  const count = marker.agents.length > 99 ? "99+" : marker.agents.length
  const dots = [
    online > 0 ? `<i style="background:#22c55e" title="${online}"></i>` : "",
    delayed > 0 ? `<i style="background:#f59e0b" title="${delayed}"></i>` : "",
    stale > 0 ? `<i style="background:#94a3b8" title="${stale}"></i>` : "",
  ].join("")
  return L.divIcon({
    className: "mtm-agent-cluster-marker",
    html: `<div style="
      width:42px;height:42px;border-radius:${radius};background:${color};
      border:3px solid rgba(255,255,255,0.96);color:white;
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      box-shadow:0 3px 10px rgba(15,23,42,0.3);cursor:zoom-in;
      font:800 13px system-ui,sans-serif;line-height:1;
    "><span>${count}</span><span style="display:flex;gap:2px;margin-top:4px">${dots}</span></div>
    <style>.mtm-agent-cluster-marker i{display:block;width:5px;height:5px;border-radius:50%;border:1px solid rgba(255,255,255,.85)}</style>`,
    iconSize: [42, 42],
    iconAnchor: [21, 21],
  })
}

function routeStopIcon(orderIndex: number, status: string, focused = false) {
  const color = routeStopColors[status] || routeStopColors.PENDING
  // The stop in focus is never faded, whatever its status.
  const opacity = status === "VISITED" && !focused ? 0.5 : 1
  const size = focused ? 30 : 22
  return L.divIcon({
    className: "mtm-route-stop-marker",
    html: `<div style="
      width:${size}px;height:${size}px;border-radius:50%;
      background:${color};border:${focused ? 3 : 2}px solid white;opacity:${opacity};
      display:flex;align-items:center;justify-content:center;
      font:700 ${focused ? 12 : 10}px system-ui,sans-serif;color:white;
      box-shadow:${focused ? "0 0 0 3px #4f46e5, 0 2px 8px rgba(0,0,0,0.35)" : "0 1px 4px rgba(0,0,0,0.25)"};
    ">${orderIndex + 1}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

function referenceIcon() {
  return L.divIcon({
    className: "mtm-reference-point-marker",
    html: `<div style="
      width:22px;height:22px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);
      background:#be123c;border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.4);
    "></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 22],
  })
}

/** Where the selected employee started his day: a flag, apart from the client stops and the reference pin. */
function dayStartIcon() {
  return L.divIcon({
    className: "mtm-day-start-marker",
    html: `<div style="
      width:24px;height:24px;border-radius:6px;display:flex;align-items:center;justify-content:center;
      background:#0f172a;border:2px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.4);color:white;
    "><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 22V4"/><path d="M4 4h12l-2 4 2 4H4"/></svg></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  })
}

const NO_RULER_POINTS: ReadonlyArray<{ latitude: number; longitude: number }> = []
const NO_CLIENTS: readonly LiveMapClient[] = []
const NO_CLIENT_NODES: readonly LiveMapClientNode[] = []
const NO_ZONES: readonly LiveMapZone[] = []
/**
 * «Свои зоны» are drawn in a pane of their own, between the tiles (200) and
 * everything else the map draws (lines and clients at 400, markers at 600).
 * In the shared pane a zone added after the clients would lie on top of them
 * and take the presses meant for a client inside it.
 */
const ZONE_PANE = "mtm-own-zones"
const ZONE_PANE_STYLE: CSSProperties = { zIndex: 350 }

const GLIDE_MS = 1_200

/**
 * A marker that glides to its new position. The roster answers every thirty
 * seconds, and a marker that jumps reads as two different people; one that
 * moves reads as somebody driving. Nothing is invented between two fixes
 * except the straight line the marker travels for a second.
 */
function useGlidingPosition(latitude: number, longitude: number, enabled: boolean, lastKnown: boolean): L.LatLngTuple {
  const [position, setPosition] = useState<L.LatLngTuple>([latitude, longitude])
  const shownRef = useRef<L.LatLngTuple>([latitude, longitude])
  // Whether the place shown is a grey last known point (liveMapMarkerGlides).
  const shownLastKnownRef = useRef(lastKnown)
  useEffect(() => {
    const from = shownRef.current
    const to: L.LatLngTuple = [latitude, longitude]
    const meters = calculateDistance(from[0], from[1], to[0], to[1])
    const still = typeof window === "undefined" || document.visibilityState !== "visible" ||
      (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    const fromLastKnown = shownLastKnownRef.current
    shownLastKnownRef.current = lastKnown
    if (!liveMapMarkerGlides({ enabled, still, meters, fromLastKnown, toLastKnown: lastKnown })) {
      // Straight there, on the next frame the browser paints.
      const jump = window.requestAnimationFrame(() => {
        shownRef.current = to
        setPosition(to)
      })
      return () => window.cancelAnimationFrame(jump)
    }
    const startedAt = window.performance.now()
    let frame = 0
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / GLIDE_MS)
      const eased = progress * (2 - progress)
      const current: L.LatLngTuple = [from[0] + (to[0] - from[0]) * eased, from[1] + (to[1] - from[1]) * eased]
      shownRef.current = current
      setPosition(current)
      if (progress < 1) frame = window.requestAnimationFrame(step)
    }
    frame = window.requestAnimationFrame(step)
    return () => window.cancelAnimationFrame(frame)
  }, [latitude, longitude, enabled, lastKnown])
  return position
}

function GlidingMarker({ latitude, longitude, glide, lastKnown, ...props }: Omit<ComponentProps<typeof Marker>, "position"> & {
  latitude: number
  longitude: number
  glide: boolean
  /** A grey last known point: it never glides, neither to nor from. */
  lastKnown: boolean
}) {
  const position = useGlidingPosition(latitude, longitude, glide, lastKnown)
  return <Marker {...props} position={position} />
}

/**
 * The ruler and «point on the map» both read presses on the map itself. A
 * press on a marker is still that marker's own: Leaflet does not pass it on.
 */
function MapPresses({ active, onPress }: { active: boolean; onPress: (latitude: number, longitude: number) => void }) {
  const map = useMap()
  useMapEvents({
    click: (event) => {
      if (active) onPress(event.latlng.lat, event.latlng.lng)
    },
  })
  useEffect(() => {
    const container = map.getContainer()
    if (!active) return
    container.style.cursor = "crosshair"
    // Two quick presses are two points, not a zoom that also drops two points.
    const zoomedByDoubleClick = map.doubleClickZoom.enabled()
    map.doubleClickZoom.disable()
    return () => {
      container.style.cursor = ""
      if (zoomedByDoubleClick) map.doubleClickZoom.enable()
    }
  }, [map, active])
  return null
}

/** A place that was just picked comes into view once; the dispatcher may then look elsewhere. */
function ShowReferencePoint({ point }: { point: LiveMapReferencePoint | null }) {
  const map = useMap()
  const shownRef = useRef("")
  const latitude = point?.latitude
  const longitude = point?.longitude
  useEffect(() => {
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      shownRef.current = ""
      return
    }
    const key = `${latitude},${longitude}`
    if (shownRef.current === key) return
    shownRef.current = key
    // A point pressed on the map is on the screen already, with the people it
    // was asked about around it: flying in on it would push them out of view.
    // An address found somewhere else is flown to.
    if (map.getBounds().contains([latitude, longitude])) return
    map.flyTo([latitude, longitude], Math.max(map.getZoom(), 14), { duration: 0.5 })
  }, [map, latitude, longitude])
  return null
}

// ── Sub-components ───────────────────────────────────────────────────────────

function InvalidateSize() {
  const map = useMap()
  useEffect(() => {
    // Match route-map.tsx pattern — Leaflet measures tile size at mount and
    // again if the container resizes (e.g. sidebar collapse / layout flip).
    const t1 = setTimeout(() => map.invalidateSize(), 100)
    const t2 = setTimeout(() => map.invalidateSize(), 500)
    const t3 = setTimeout(() => map.invalidateSize(), 1500)
    const parent = map.getContainer()?.parentElement
    let observer: ResizeObserver | null = null
    if (parent && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => map.invalidateSize())
      observer.observe(parent)
    }
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      clearTimeout(t3)
      observer?.disconnect()
    }
  }, [map])
  return null
}

function FitBounds({ agents, plannedRoute, focusAgentId, hold, everyoneTurn }: {
  agents: LiveMapAgent[]
  plannedRoute: RouteStop[]
  focusAgentId: string | null
  /** A tool is in use on the map — a ruler, a picked point: the view is the dispatcher's, not ours. */
  hold: boolean
  /** Bumped by «Все сотрудники»: frame the whole team now, whatever was framed before. */
  everyoneTurn: number
}) {
  const map = useMap()
  const lastFitRef = useRef("")
  const lastFocusRef = useRef<string | null>(null), lastTurnRef = useRef(everyoneTurn)
  useEffect(() => {
    // Leaving an employee, or asking for everyone, frames the team again: the
    // map used to stay on the one employee, and the frame of «all» had not
    // changed, so nothing brought the others back (owner, 2026-10-30).
    const asked = lastTurnRef.current !== everyoneTurn
    if ((lastFocusRef.current && !focusAgentId) || asked) lastFitRef.current = ""
    lastFocusRef.current = focusAgentId; lastTurnRef.current = everyoneTurn
    // Nothing is recorded while held, so what changed meanwhile is framed once
    // the tool is put down. Held is the framing of the whole team only: an
    // employee selected meanwhile still gets his day's stops in view — that
    // frame changes on a selection, never on a movement.
    if (hold && !(focusAgentId && plannedRoute.length > 0)) return
    // With an employee selected and their day's stops loaded, the frame is
    // his — never the whole fleet, which zoomed back out and hid the route the
    // manager had just asked for. He himself is shown up close (below).
    const focusedAgent = focusAgentId && plannedRoute.length > 0
      ? agents.find((a) => a.agentId === focusAgentId)
      : undefined
    const framedAgents = focusAgentId && plannedRoute.length > 0
      ? (focusedAgent ? [focusedAgent] : [])
      : agents
    const points: L.LatLngTuple[] = [
      // An old point across the world does not zoom the team out (live-map-frame.ts).
      ...(focusedAgent ? framedAgents : framedOnLiveMap(framedAgents)).map((a) => [a.latitude, a.longitude] as L.LatLngTuple),
      ...plannedRoute.map((s) => [s.latitude, s.longitude] as L.LatLngTuple),
    ].filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng))
    const focusMode = Boolean(focusAgentId && plannedRoute.length > 0)
    // In focus mode the frame belongs to the selection, not to the agent's
    // live position: refitting every time the marker moved ~11 m kept undoing
    // the manager's own zoom (review of #205). Fit again only when the
    // selection, the stops, or the agent's visibility change.
    // Without a selection the frame belongs to WHO is on the map, not to where
    // each of them is this minute. It used to be re-fitted whenever anybody
    // moved eleven metres — and whenever the list was merely re-sorted — which
    // undid the dispatcher's own zoom every half a minute and carried the map
    // away from an address he had just found. Now: when the set of people on
    // the map changes (a filter, a tick, somebody new).
    const sig = focusMode
      ? `focus:${focusAgentId}:${focusedAgent ? "agent" : "no-agent"}:${plannedRoute.map((s) => `${s.orderIndex}@${s.latitude.toFixed(4)},${s.longitude.toFixed(4)}`).join("|")}`
      : `all:${framedAgents.map((agent) => agent.agentId).sort().join("|")}:${plannedRoute.map((s) => `${s.orderIndex}@${s.latitude.toFixed(4)},${s.longitude.toFixed(4)}`).join("|")}`
    // An employee pressed in the list or on the map is shown up close, where
    // he is — not framed together with every stop of his day, which on a day
    // across the city or the country zoomed the map back out and made the
    // manager zoom in by hand (owner, 2026-12-08: «при нажатии на имя он опять
    // показывает из далека»). FocusAgent flies to him; his stops stay drawn and
    // each one is a press away in the day's list. Only somebody with no
    // position on the map gets his stops framed: there is nothing else to show.
    if (focusMode && focusedAgent) {
      lastFitRef.current = sig
      return
    }
    if (focusMode && points.length === 1) {
      if (sig === lastFitRef.current) return
      lastFitRef.current = sig
      map.setView(points[0], 15)
      return
    }
    if (!focusMode && points.length === 1 && lastFitRef.current === "") {
      lastFitRef.current = sig
      map.setView(points[0], 15)
      return
    }
    if (points.length < 2) return
    // Avoid re-fitting on every render when the frame did not change
    if (sig === lastFitRef.current) return
    lastFitRef.current = sig
    map.fitBounds(L.latLngBounds(points), { padding: [60, 60], maxZoom: 16 })
  }, [map, agents, plannedRoute, focusAgentId, hold, everyoneTurn])
  return null
}

/** How close an employee pressed in the list is shown: his street and the next one. */
const AGENT_FOCUS_ZOOM = 16

function FocusAgent({ agents, focusAgentId }: { agents: LiveMapAgent[]; focusAgentId: string | null }) {
  const map = useMap()
  const lastFocusedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!focusAgentId) {
      lastFocusedRef.current = null
      return
    }
    // Fly once per selection. Every poll hands a new agents array, and flying
    // again on each one yanked the map away from the route being inspected.
    if (lastFocusedRef.current === focusAgentId) return
    const agent = agents.find((a) => a.agentId === focusAgentId)
    if (!agent) return
    lastFocusedRef.current = focusAgentId
    // Street level, or closer if the manager is already closer.
    map.flyTo([agent.latitude, agent.longitude], Math.max(map.getZoom(), AGENT_FOCUS_ZOOM), { duration: 0.5 })
  }, [map, focusAgentId, agents])
  return null
}

/** A step pressed in the list: go to that stop and open what the map knows about it. */
function FocusStop({ stops, focusStopOrder, markers }: {
  stops: RouteStop[]
  focusStopOrder: number | null
  markers: MutableRefObject<Map<number, L.Marker>>
}) {
  const map = useMap()
  const lastRef = useRef<number | null>(null)
  useEffect(() => {
    if (focusStopOrder === null) {
      // Only when a stop has just stopped being in focus. Run on every new
      // stops array (the roster hands one every half a minute), this closed
      // whatever balloon was open — the employee's own, a client's.
      if (lastRef.current !== null) map.closePopup()
      lastRef.current = null
      return
    }
    // Once per choice: a poll hands a new stops array every half a minute.
    if (lastRef.current === focusStopOrder) return
    const stop = stops.find((candidate) => candidate.orderIndex === focusStopOrder)
    if (!stop) return
    lastRef.current = focusStopOrder
    map.flyTo([stop.latitude, stop.longitude], Math.max(map.getZoom(), 15), { duration: 0.4 })
    markers.current.get(focusStopOrder)?.openPopup()
  }, [map, stops, focusStopOrder, markers])
  return null
}

/**
 * «На карте» on a zone's row: the whole zone comes into view — an outline by
 * its corners, a circle by its centre and its radius.
 *
 * Once per press, as an employee is flown to once per selection: the zones
 * come as a new array after every change, and flying again on each would take
 * the map away from whatever was looked at next. What tells one press from
 * another is its turn, so the same zone asked for twice is shown twice. A zone
 * that is not on the map now (its layer was switched off meanwhile) moves
 * nothing.
 */
function FocusZone({ zones, focusZone }: { zones: readonly LiveMapZone[]; focusZone: { zoneId: string; turn: number } | null }) {
  const map = useMap()
  const zoneId = focusZone?.zoneId ?? null
  const turn = focusZone?.turn ?? null
  // Starts at the turn the map was mounted with: a press made before this map
  // was drawn (the page came back from «История») is not answered late.
  const answeredRef = useRef(turn)
  useEffect(() => {
    if (answeredRef.current === turn) return
    answeredRef.current = turn
    const zone = zoneId ? zones.find((candidate) => candidate.id === zoneId) : undefined
    if (!zone) return
    const bounds = zone.kind === "CIRCLE"
      // Leaflet asks for the side of the square, in metres: twice the radius.
      ? L.latLng(zone.center.latitude, zone.center.longitude).toBounds(zone.radiusMeters * 2)
      : L.latLngBounds(zone.outline.map((point) => [point.latitude, point.longitude] as L.LatLngTuple))
    if (!bounds.isValid()) return
    // Room around it, so the zone's edge is not under the tools and «Слои»; a
    // zone the size of a shop is not blown up to fill the map.
    map.flyToBounds(bounds, { padding: [48, 48], maxZoom: 17, duration: 0.5 })
  }, [map, zones, zoneId, turn])
  return null
}

/** «Follow»: the selected employee stays in the middle while his position updates. */
function FollowAgent({ agents, focusAgentId, enabled }: { agents: LiveMapAgent[]; focusAgentId: string | null; enabled: boolean }) {
  const map = useMap()
  const agent = enabled && focusAgentId ? agents.find((candidate) => candidate.agentId === focusAgentId) : undefined
  const latitude = agent?.latitude
  const longitude = agent?.longitude
  useEffect(() => {
    if (typeof latitude !== "number" || typeof longitude !== "number") return
    map.panTo([latitude, longitude], { animate: true, duration: 0.5 })
  }, [map, latitude, longitude])
  return null
}

function stopTime(value: string | null | undefined, locale: string, timeZone?: string): string {
  return value ? formatTime(new Date(value), locale, timeZone ? { hour: "2-digit", minute: "2-digit", timeZone } : undefined) : ""
}

function normalizeLongitude(value: number): number {
  return ((value + 180) % 360 + 360) % 360 - 180
}

function ViewportReporter({ onChange }: { onChange: (viewport: LiveMapViewportBounds, zoom: number) => void }) {
  const report = useCallback((map: L.Map) => {
    const padded = map.getBounds().pad(0.15)
    const rawWest = padded.getWest()
    const rawEast = padded.getEast()
    onChange({
      north: Math.min(90, padded.getNorth()),
      south: Math.max(-90, padded.getSouth()),
      west: rawEast - rawWest >= 360 ? -180 : normalizeLongitude(rawWest),
      east: rawEast - rawWest >= 360 ? 180 : normalizeLongitude(rawEast),
    }, map.getZoom())
  }, [onChange])
  const map = useMap()
  useMapEvents({
    moveend: () => report(map),
    zoomend: () => report(map),
  })
  useEffect(() => report(map), [map, report])
  return null
}

/** A group of clients: a quiet square with a count — an employee's round marker is never mistaken for it. */
function clientGroupIcon(count: number) {
  const label = count > 999 ? "999+" : String(count)
  const width = label.length > 3 ? 40 : label.length > 2 ? 34 : 28
  return L.divIcon({
    className: "mtm-client-group-marker",
    html: `<div style="
      width:${width}px;height:24px;border-radius:6px;background:#ffffff;
      border:1.5px solid #475569;color:#1e293b;
      display:flex;align-items:center;justify-content:center;
      box-shadow:0 1px 4px rgba(15,23,42,0.25);cursor:zoom-in;
      font:700 12px system-ui,sans-serif;line-height:1;
    ">${label}</div>`,
    iconSize: [width, 24],
    iconAnchor: [width / 2, 12],
  })
}

/** The two things to do with a client, as buttons a finger can hit. */
const CLIENT_ACTION: CSSProperties = {
  display: "inline-flex", alignItems: "center", minHeight: 32, padding: "0 10px", borderRadius: 8,
  border: "1px solid #cbd5e1", background: "#ffffff", color: "#0f172a", fontSize: 12, fontWeight: 600,
  textDecoration: "none", cursor: "pointer",
}
/** How many names a stack of clients on one spot lists before «и ещё N». */
const CLIENT_STACK_LISTED = 12

/**
 * A group of clients. A press zooms in on it — unless every client of it
 * stands on the very same spot, where no zoom will part them: then the press
 * lists them. Not re-drawn when the page merely refreshes: an open balloon
 * would be pulled back into view on every tick.
 */
const ClientGroupMarker = memo(function ClientGroupMarker({
  node, title, moreLabel, onPress,
}: {
  node: Extract<LiveMapClientNode, { kind: "GROUP" }>
  title: string
  /** «и ещё N» under a long stack. */
  moreLabel: string
  /** A tool is waiting for a press: the press is the tool's, not a zoom. */
  onPress: ((latitude: number, longitude: number) => void) | null
}) {
  const map = useMap()
  const position = useMemo(() => [node.latitude, node.longitude] as L.LatLngTuple, [node.latitude, node.longitude])
  const icon = useMemo(() => clientGroupIcon(node.count), [node.count])
  const handlers = useMemo(() => ({
    click: () => {
      if (onPress) onPress(node.latitude, node.longitude)
      else if (!node.stack) map.flyTo([node.latitude, node.longitude], Math.min(18, map.getZoom() + 2), { duration: 0.35 })
    },
  }), [map, node.latitude, node.longitude, node.stack, onPress])
  return (
    <Marker
      position={position}
      icon={icon}
      // Under every employee and every stop of the day.
      zIndexOffset={-600}
      title={title}
      alt={title}
      eventHandlers={handlers}
    >
      {node.stack && !onPress ? (
        <Popup>
          <div style={{ fontFamily: "system-ui,sans-serif", minWidth: 180 }} data-testid="live-map-client-stack">
            <div style={{ fontWeight: 700, fontSize: 13 }}>{title}</div>
            <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}>
              {node.stack.slice(0, CLIENT_STACK_LISTED).map((client) => (
                <li key={client.id} style={{ fontSize: 12, padding: "3px 0" }}>
                  <Link href={`/mtm/customers/${encodeURIComponent(client.id)}`} target="_blank" rel="noopener">{client.name}</Link>
                </li>
              ))}
            </ul>
            {node.stack.length > CLIENT_STACK_LISTED ? <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>{moreLabel}</div> : null}
          </div>
        </Popup>
      ) : null}
    </Marker>
  )
})

/** One client: a small disc in its class's colour, and what it is in a balloon. */
const ClientMarker = memo(function ClientMarker({
  client, kind, classLabel, openLabel, nearestLabel, onPress, onNearest,
}: {
  client: LiveMapClient
  kind: string
  classLabel: string
  openLabel: string
  nearestLabel: string
  onPress: ((latitude: number, longitude: number) => void) | null
  onNearest: ((client: LiveMapClient) => void) | null
}) {
  const map = useMap()
  const center = useMemo(() => [client.latitude, client.longitude] as L.LatLngTuple, [client.latitude, client.longitude])
  // A finger needs more than a mouse does.
  const radius = useMemo(() => (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? 10 : 7), [])
  const pathOptions = useMemo(
    () => ({ color: "#ffffff", weight: 1.5, fillColor: liveMapClientColor(client.category), fillOpacity: 0.95 }),
    [client.category],
  )
  const handlers = useMemo(() => ({ click: () => onPress?.(client.latitude, client.longitude) }), [client.latitude, client.longitude, onPress])
  return (
    <CircleMarker
      center={center}
      radius={radius}
      // A press on a client is not also a press on the map under it: a disc,
      // unlike a marker, passes its clicks on by default — and the ruler would
      // be given two points for one press.
      bubblingMouseEvents={false}
      pathOptions={pathOptions}
      eventHandlers={handlers}
    >
      <Tooltip direction="top" offset={[0, -6]}>{client.name}</Tooltip>
      {onPress ? null : (
        <Popup>
          <div style={{ fontFamily: "system-ui,sans-serif", minWidth: 190 }} data-testid={`live-map-client-${client.id}`}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>{client.name}</div>
            <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>{[kind, classLabel].filter(Boolean).join(" · ")}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
              {/* In a new tab: the map, its zoom and its tools stay where they were. */}
              <Link href={`/mtm/customers/${encodeURIComponent(client.id)}`} target="_blank" rel="noopener" style={CLIENT_ACTION}>{openLabel}</Link>
              {onNearest ? (
                <button type="button" onClick={() => { onNearest(client); map.closePopup() }} style={CLIENT_ACTION}>
                  {nearestLabel}
                </button>
              ) : null}
            </div>
          </div>
        </Popup>
      )}
    </CircleMarker>
  )
})

/** Removing is not one more thing to do with a zone: it reads as what it is. */
const ZONE_REMOVE_ACTION: CSSProperties = { ...CLIENT_ACTION, border: "1px solid #fecaca", color: "#b91c1c" }

/**
 * One of the organization's own zones: its circle or its outline in the
 * zone's colour, its name on it all the time, and what it is in a balloon.
 * Not re-drawn when the page merely refreshes: an open balloon would be
 * pulled back into view on every tick.
 */
const ZoneShape = memo(function ZoneShape({
  zone, canEdit, onPress, onAction, onLayer,
}: {
  zone: LiveMapZone
  canEdit: boolean
  /** A tool is waiting for a press: the press is the tool's, and no balloon opens. */
  onPress: ((latitude: number, longitude: number) => void) | null
  onAction: ((zoneId: string, action: LiveMapZoneAction) => void) | null
  /** The shape Leaflet drew for this zone, and null when it is taken off: ZoneStacking orders them. */
  onLayer: (zoneId: string, layer: L.Path | null) => void
}) {
  const map = useMap()
  const zoneId = zone.id
  const layerRef = useCallback((layer: L.Path | null) => { onLayer(zoneId, layer) }, [onLayer, zoneId])
  const locale = useLocale()
  const tMap = useTranslations("mtmMap")
  // The colour is the hex of the zone's KEY, from the palette in the code.
  const hex = liveMapZoneHex(zone.color)
  const pathOptions = useMemo(() => ({ color: hex, weight: 2, opacity: 0.9, fillColor: hex, fillOpacity: 0.12 }), [hex])
  // The one place a zone's { latitude, longitude } become Leaflet's [latitude, longitude].
  const outline = useMemo(
    () => (zone.kind === "POLYGON" ? zone.outline.map((point) => [point.latitude, point.longitude] as L.LatLngTuple) : []),
    [zone],
  )
  const center = useMemo(
    () => (zone.kind === "CIRCLE" ? [zone.center.latitude, zone.center.longitude] as L.LatLngTuple : null),
    [zone],
  )
  // The place that was pressed, not the zone's middle: the ruler measures from there.
  const handlers = useMemo(() => ({ click: (event: L.LeafletMouseEvent) => onPress?.(event.latlng.lat, event.latlng.lng) }), [onPress])
  const act = (action: LiveMapZoneAction) => {
    onAction?.(zone.id, action)
    map.closePopup()
  }
  const inside = (
    <>
      {/* Leaflet places a label once, for the words it had then: another name is another label. */}
      <Tooltip key={zone.name} direction="center" permanent opacity={0.92}>
        <span style={{ display: "inline-block", width: "max-content", maxWidth: 180, whiteSpace: "normal", fontSize: 11, fontWeight: 700, lineHeight: 1.2 }}>
          {zone.name}
        </span>
      </Tooltip>
      {onPress ? null : (
        // The balloon goes where every balloon goes — above the markers — not into the zones' own pane under them.
        <Popup pane="popupPane">
          <div style={{ fontFamily: "system-ui,sans-serif", minWidth: 190 }} data-testid={`live-map-zone-${zone.id}`}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>{zone.name}</div>
            <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
              {tMap("areas.area", { area: formatMtmArea(zoneAreaSquareMeters(zone), locale, (unit, value) => tMap(`areaUnits.${unit}`, { value })) })}
            </div>
            {canEdit && onAction ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                <Hint text={tMap("hint.areaRename")}>
                  <button type="button" onClick={() => act("rename")} style={CLIENT_ACTION}>{tMap("areas.rename")}</button>
                </Hint>
                <Hint text={tMap("hint.areaRecolor")}>
                  <button type="button" onClick={() => act("color")} style={CLIENT_ACTION}>{tMap("areas.recolor")}</button>
                </Hint>
                <Hint text={tMap("hint.areaReshape")}>
                  <button type="button" onClick={() => act("shape")} style={CLIENT_ACTION} data-testid={`live-map-zone-reshape-${zone.id}`}>{tMap("areas.reshape")}</button>
                </Hint>
                <Hint text={tMap("hint.areaRemove")}>
                  <button type="button" onClick={() => act("delete")} style={ZONE_REMOVE_ACTION}>{tMap("areas.remove")}</button>
                </Hint>
              </div>
            ) : null}
          </div>
        </Popup>
      )}
    </>
  )
  // A press on a zone is not also a press on the map under it: a shape, unlike
  // a marker, passes its clicks on by default — and the ruler would be given
  // two points for one press.
  return center && zone.kind === "CIRCLE" ? (
    <Circle ref={layerRef} center={center} radius={zone.radiusMeters} bubblingMouseEvents={false} pathOptions={pathOptions} eventHandlers={handlers}>
      {inside}
    </Circle>
  ) : (
    <Polygon ref={layerRef} positions={outline} bubblingMouseEvents={false} pathOptions={pathOptions} eventHandlers={handlers}>
      {inside}
    </Polygon>
  )
})

/**
 * Which zone answers a press where two of them overlap: the smaller one.
 *
 * Leaflet draws a pane's shapes in the order they were ADDED to the map and
 * never reorders them, and a filled shape takes every press on it. So a zone
 * drawn later lay on top of everything under it — outline a district around
 * three small zones and none of the three could be pressed any more; reload,
 * and the order became the alphabet's. Here each shape is brought to the
 * front from the one that covers most to the one that covers least, which
 * leaves a smaller zone on top of a bigger one whatever their names and
 * whichever was drawn first.
 *
 * It stands after the shapes inside their pane on purpose: an effect of a
 * later sibling runs after theirs, so the shape of a zone added a moment ago
 * is already on the map when the order is put right. (The pane mounts what is
 * in it a render later than the map does; an effect up in the map itself
 * would run before any shape existed.) Reordering stays inside the zones' own
 * pane — they remain under every client, line and marker.
 */
function ZoneStacking({ order, layers }: {
  /** The zones' ids, the one that covers most first. */
  order: readonly string[]
  layers: MutableRefObject<Map<string, L.Path>>
}) {
  useEffect(() => {
    for (const zoneId of order) layers.current.get(zoneId)?.bringToFront()
  }, [order, layers])
  return null
}

function ClusterMarker({ marker, title }: { marker: LiveMapClusterMarker; title: string }) {
  const map = useMap()
  return (
    <Marker
      position={[marker.latitude, marker.longitude]}
      icon={clusterIcon(marker)}
      zIndexOffset={400}
      title={title}
      alt={title}
      eventHandlers={{
        click: () => map.flyTo(
          [marker.latitude, marker.longitude],
          Math.min(18, map.getZoom() + 2),
          { duration: 0.35 },
        ),
      }}
    />
  )
}

// ── Main Component ───────────────────────────────────────────────────────────

export default function MtmLiveMap({
  agents,
  baseMap = null,
  replayTrack = [],
  showGeofence = false,
  showHeatmap = false,
  geofenceRadius = 100,
  plannedRoute = [],
  roadBehind = null,
  roadAhead = null,
  focusAgentId = null,
  everyoneTurn = 0,
  arrival = null,
  timeZone,
  showWorkdayStatus = true,
  onAgentSelect,
  focusStopOrder = null,
  onStopSelect,
  followAgent = false,
  showLabels = false,
  trails = null,
  movements,
  glideMarkers = false,
  pressMode = null,
  onMapPress,
  rulerPoints = NO_RULER_POINTS,
  referencePoint = null,
  clients = NO_CLIENTS,
  onClientNearest,
  zones = NO_ZONES,
  canEditZones = false,
  onZoneAction,
  focusZone = null,
  zoneDraft = null,
  dayStart = null,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const stopMarkersRef = useRef(new Map<number, L.Marker>())
  const zoneLayersRef = useRef(new Map<string, L.Path>())
  const baseMapTileErrorCountRef = useRef(0)
  const baseMapTileSuccessCountRef = useRef(0)
  const baseMapUnavailableRef = useRef(false)
  const baseMapFailureTimerRef = useRef<number | null>(null)
  const [ready, setReady] = useState(false)
  const [baseMapRevision, setBaseMapRevision] = useState(0)
  const [baseMapUnavailable, setBaseMapUnavailable] = useState(false)
  const [viewport, setViewport] = useState<LiveMapViewportBounds | null>(null)
  const [zoom, setZoom] = useState(12)
  const locale = useLocale()
  const tMap = useTranslations("mtmMap")
  const tKinds = useTranslations("mtmCustomers.explorer.objectTypes")
  // The clients in view, gathered into what the map can draw (live-map-clients.ts).
  const clientNodes = useMemo(
    () => (clients.length > 0 ? clusterLiveMapClients(clients, viewport, zoom).nodes : NO_CLIENT_NODES),
    [clients, viewport, zoom],
  )
  const handleMapPress = useCallback((latitude: number, longitude: number) => {
    onMapPress?.(latitude, longitude)
  }, [onMapPress])
  // While a tool waits for a press, a press on a zone is the tool's — as it is on a client.
  const zonePress = pressMode ? handleMapPress : null
  // The bigger zone under the smaller one (see ZoneStacking).
  const draftZoneId = zoneDraft?.zoneId ?? null
  const stackedZones = useMemo(() => liveMapZonesLargestFirst(draftZoneId ? zones.filter((zone) => zone.id !== draftZoneId) : zones), [zones, draftZoneId])
  const zoneOrder = useMemo(() => stackedZones.map((zone) => zone.id), [stackedZones])
  const keepZoneLayer = useCallback((zoneId: string, layer: L.Path | null) => {
    if (layer) zoneLayersRef.current.set(zoneId, layer)
    else zoneLayersRef.current.delete(zoneId)
  }, [])

  const handleViewportChange = useCallback((next: LiveMapViewportBounds, nextZoom: number) => {
    setViewport((current) => current &&
      current.north === next.north && current.south === next.south &&
      current.east === next.east && current.west === next.west
      ? current
      : next)
    setZoom((current) => current === nextZoom ? current : nextZoom)
  }, [])

  const handleBaseMapTileError = useCallback(() => {
    if (baseMapUnavailableRef.current) return
    baseMapTileErrorCountRef.current += 1
    if (baseMapTileErrorCountRef.current < BASE_MAP_TILE_ERROR_THRESHOLD ||
        baseMapTileSuccessCountRef.current > 0) return
    if (baseMapFailureTimerRef.current != null) window.clearTimeout(baseMapFailureTimerRef.current)
    // Give successful tiles from the same viewport a chance to arrive before
    // declaring the background unavailable. Employee GPS is independent.
    baseMapFailureTimerRef.current = window.setTimeout(() => {
      baseMapFailureTimerRef.current = null
      if (baseMapTileSuccessCountRef.current > 0 ||
          baseMapTileErrorCountRef.current < BASE_MAP_TILE_ERROR_THRESHOLD) return
      baseMapUnavailableRef.current = true
      setBaseMapUnavailable(true)
    }, 500)
  }, [])

  const handleBaseMapTileSuccess = useCallback(() => {
    baseMapTileSuccessCountRef.current += 1
    if (baseMapFailureTimerRef.current != null) {
      window.clearTimeout(baseMapFailureTimerRef.current)
      baseMapFailureTimerRef.current = null
    }
    baseMapTileErrorCountRef.current = 0
    if (baseMapUnavailableRef.current) {
      baseMapUnavailableRef.current = false
      setBaseMapUnavailable(false)
    }
  }, [])

  const handleBaseMapLoading = useCallback(() => {
    if (baseMapFailureTimerRef.current != null) {
      window.clearTimeout(baseMapFailureTimerRef.current)
      baseMapFailureTimerRef.current = null
    }
    baseMapTileErrorCountRef.current = 0
    baseMapTileSuccessCountRef.current = 0
  }, [])

  const resetBaseMapAttempt = useCallback(() => {
    if (baseMapFailureTimerRef.current != null) {
      window.clearTimeout(baseMapFailureTimerRef.current)
      baseMapFailureTimerRef.current = null
    }
    baseMapTileErrorCountRef.current = 0
    baseMapTileSuccessCountRef.current = 0
    baseMapUnavailableRef.current = false
    setBaseMapUnavailable(false)
  }, [])

  const retryBaseMap = useCallback(() => {
    resetBaseMapAttempt()
    setBaseMapRevision((current) => current + 1)
  }, [resetBaseMapAttempt])

  // Another background is another attempt: «карта недоступна» raised over
  // the one that failed must not stay over the one just chosen.
  const baseMapId = baseMap?.id ?? null
  const [attemptedBaseMapId, setAttemptedBaseMapId] = useState(baseMapId)
  if (attemptedBaseMapId !== baseMapId) {
    setAttemptedBaseMapId(baseMapId)
    setBaseMapUnavailable(false)
  }
  useEffect(() => {
    if (baseMapFailureTimerRef.current != null) {
      window.clearTimeout(baseMapFailureTimerRef.current)
      baseMapFailureTimerRef.current = null
    }
    baseMapTileErrorCountRef.current = 0
    baseMapTileSuccessCountRef.current = 0
    baseMapUnavailableRef.current = false
  }, [baseMapId])

  useEffect(() => () => {
    if (baseMapFailureTimerRef.current != null) window.clearTimeout(baseMapFailureTimerRef.current)
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const check = () => {
      const { width, height } = el.getBoundingClientRect()
      if (width > 100 && height > 100) setReady(true)
    }
    check()
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => check())
      observer.observe(el)
    }
    const fallback = setTimeout(() => setReady(true), 500)
    return () => {
      observer?.disconnect()
      clearTimeout(fallback)
    }
  }, [])

  const defaultCenter: L.LatLngTuple = useMemo(() => {
    if (agents.length > 0 && Number.isFinite(agents[0].latitude) && Number.isFinite(agents[0].longitude)) {
      return [agents[0].latitude, agents[0].longitude]
    }
    if (plannedRoute.length > 0) {
      return [plannedRoute[0].latitude, plannedRoute[0].longitude]
    }
    return [40.4093, 49.8671] // Baku default
  }, [agents, plannedRoute])

  const routePath: L.LatLngTuple[] = useMemo(
    () =>
      plannedRoute
        .filter((s) => s.status === "NEXT" || s.status === "PENDING")
        .sort((a, b) => a.orderIndex - b.orderIndex)
        .map((s) => [s.latitude, s.longitude] as L.LatLngTuple),
    [plannedRoute]
  )

  const replayPath: L.LatLngTuple[] = useMemo(
    () => replayTrack.map((p) => [p.latitude, p.longitude] as L.LatLngTuple),
    [replayTrack]
  )

  const markerSelection = useMemo(
    () => clusterLiveMapViewportAgents(agents, viewport, zoom, focusAgentId),
    [agents, focusAgentId, viewport, zoom],
  )
  // Car, on foot or standing, and which way, for each employee drawn on his
  // own — read off his position now and the tail this page saw behind him
  // (src/lib/mtm/movement-mode.ts). His tail is drawn in pieces by the way he
  // moved along it: a walk to the car and the drive after it are two lines.
  const movementByAgent = useMemo(() => {
    const found = new Map<string, { movement: ReturnType<typeof liveMtmMovement>; tail: ModeRun[] }>()
    for (const marker of markerSelection.markers) {
      if (marker.kind !== "AGENT") continue
      const agent = marker.agent
      const trail = trails?.get(agent.agentId) ?? []
      const movement = movements?.has(agent.agentId) ? movements.get(agent.agentId) ?? null : liveMtmMovement({ ...agent, trail })
      const tail = trails ? liveMapTrailSegments(trail).flatMap((segment) => {
        const reading = readMtmMovement(segment)
        return modeRuns(segment.map((point, fixIndex) => ({ latitude: point.latitude, longitude: point.longitude, fixIndex })), reading.modes)
      }) : []
      found.set(agent.agentId, { movement, tail })
    }
    return found
  }, [markerSelection.markers, movements, trails])
  const trailArrowLines = useMemo(
    () => [...movementByAgent.values()].flatMap((entry) => entry.tail),
    [movementByAgent],
  )
  // Reuse the capped, viewport-aware clustering selection so the density layer
  // never mounts hundreds of extra Leaflet nodes on phones or tablets.
  const heatPoints = useMemo(
    () => markerSelection.markers.map((marker) => ({
      id: marker.id,
      latitude: marker.latitude,
      longitude: marker.longitude,
      count: marker.kind === "CLUSTER" ? marker.agents.length : 1,
    })),
    [markerSelection.markers],
  )
  const renderedAgentIds = markerSelection.markers.flatMap((marker) => (
    marker.kind === "AGENT" ? [marker.agent.agentId] : marker.agents.map((agent) => agent.agentId)
  ))

  return (
    <div
      ref={containerRef}
      data-testid="mtm-live-map-canvas"
      data-ready={ready}
      data-rendered-agent-ids={renderedAgentIds.join(",")}
      data-heatmap-point-count={showHeatmap ? heatPoints.length : 0}
      style={{ position: "absolute", inset: 0 }}
    >
      {ready ? (
        <MapContainer
          center={defaultCenter}
          zoom={12}
          style={{ height: "100%", width: "100%" }}
          scrollWheelZoom
        >
          <InvalidateSize />
          <FitBounds agents={agents} plannedRoute={plannedRoute} focusAgentId={focusAgentId} hold={pressMode != null || rulerPoints.length > 0 || referencePoint != null} everyoneTurn={everyoneTurn} />
          <FocusAgent agents={agents} focusAgentId={focusAgentId} />
          <FocusStop stops={plannedRoute} focusStopOrder={focusStopOrder} markers={stopMarkersRef} />
          <FollowAgent agents={agents} focusAgentId={focusAgentId} enabled={followAgent} />
          <FocusZone zones={zones} focusZone={focusZone} />
          <ViewportReporter onChange={handleViewportChange} />
          <MapPresses active={pressMode != null} onPress={handleMapPress} />
          <ShowReferencePoint point={referencePoint} />

          <CartoBasemap
            key={`carto-${baseMapRevision}`}
            // Another background needs no new key: the layer is swapped when the address changes.
            tiles={baseMap}
            onLoading={handleBaseMapLoading}
            onError={handleBaseMapTileError}
            onLoad={handleBaseMapTileSuccess}
          />

          {/* «Свои зоны»: under everything that is a person, a client or a line. */}
          <Pane name={ZONE_PANE} style={ZONE_PANE_STYLE}>
            {stackedZones.map((zone) => (
              <ZoneShape
                key={zone.id}
                zone={zone}
                canEdit={canEditZones}
                onPress={zonePress}
                onAction={onZoneAction ?? null}
                onLayer={keepZoneLayer}
              />
            ))}
            <ZoneStacking order={zoneOrder} layers={zoneLayersRef} />
          </Pane>
          {zoneDraft ? <LiveMapZoneDraftLayer draft={zoneDraft} /> : null}

          {/* Visual density from actual current coordinates; never captures map input. */}
          {showHeatmap && heatPoints.map((point) => (
            <CircleMarker
              key={`heat-${point.id}`}
              center={[point.latitude, point.longitude]}
              radius={Math.min(42, 24 + Math.sqrt(point.count) * 3)}
              interactive={false}
              bubblingMouseEvents={false}
              pathOptions={{
                stroke: false,
                fillColor: "#f97316",
                fillOpacity: 0.16,
              }}
            />
          ))}

          {/* The day along the streets: what is behind him pale, what is ahead in full. */}
          {roadBehind && roadBehind.length >= 2 ? (
            <Polyline positions={roadBehind as L.LatLngTuple[]} interactive={false} pathOptions={{ color: "#93b4f4", weight: 5, opacity: 0.85 }} />
          ) : null}
          {roadAhead && roadAhead.length >= 2 ? (
            <>
              <Polyline positions={roadAhead as L.LatLngTuple[]} interactive={false} pathOptions={{ color: "#ffffff", weight: 9, opacity: 0.9 }} />
              <Polyline positions={roadAhead as L.LatLngTuple[]} interactive={false} pathOptions={{ color: "#2563eb", weight: 5, opacity: 1 }} />
            </>
          ) : null}
          {/* Planned-route corridor (dashed), where the roads gave no line */}
          {!roadAhead && routePath.length >= 2 && (
            <Polyline positions={routePath} pathOptions={{ color: "#6C63FF", weight: 2, opacity: 0.5, dashArray: "6 4" }} />
          )}

          {/* Replay trail (solid amber) */}
          {replayPath.length >= 2 && (
            <Polyline positions={replayPath} pathOptions={{ color: "#f59e0b", weight: 3, opacity: 0.85 }} />
          )}

          {/* Client zones: the circle a check-in is accepted in, around each stop
              of the selected employee's day. It used to be drawn around the
              employee himself, with a fixed 100 m — a ring that followed the
              person and said nothing about any client. */}
          {showGeofence &&
            plannedRoute.map((stop) => (
              <Circle
                key={`zone-${stop.orderIndex}`}
                center={[stop.latitude, stop.longitude]}
                radius={stop.zoneRadiusMeters && stop.zoneRadiusMeters > 0 ? stop.zoneRadiusMeters : geofenceRadius}
                interactive={false}
                pathOptions={{
                  color: routeStopColors[stop.status] ?? routeStopColors.PENDING,
                  weight: 1.5,
                  opacity: 0.7,
                  fillColor: routeStopColors[stop.status] ?? routeStopColors.PENDING,
                  fillOpacity: 0.1,
                }}
              />
            ))}

          {/* «Клиенты»: the base as points, under everything that is a person or
              his day. With «Зоны клиентов» on, each client drawn on its own
              also shows the circle a check-in at it is accepted in. */}
          {showGeofence ? clientNodes.map((node) => node.kind === "CLIENT" ? (
            <Circle
              key={`client-zone-${node.client.id}`}
              center={[node.latitude, node.longitude]}
              radius={node.client.geofenceRadius ?? geofenceRadius}
              interactive={false}
              pathOptions={{ color: "#64748b", weight: 1, opacity: 0.55, fillColor: "#64748b", fillOpacity: 0.06 }}
            />
          ) : null) : null}
          {clientNodes.map((node) => node.kind === "GROUP" ? (
            <ClientGroupMarker
              key={node.id}
              node={node}
              title={tMap(node.stack ? "clients.stack" : "clients.group", { count: node.count })}
              moreLabel={node.stack ? tMap("clients.stackMore", { count: Math.max(0, node.count - CLIENT_STACK_LISTED) }) : ""}
              onPress={pressMode ? handleMapPress : null}
            />
          ) : (
            <ClientMarker
              key={node.id}
              client={node.client}
              kind={["PHARMACY", "CLINIC", "STORE", "OTHER"].includes(node.client.objectType) ? tKinds(node.client.objectType) : ""}
              classLabel={node.client.category ? tMap("clients.class", { category: node.client.category }) : ""}
              openLabel={tMap("clients.open")}
              nearestLabel={tMap("clients.nearest")}
              onPress={pressMode ? handleMapPress : null}
              onNearest={onClientNearest ?? null}
            />
          ))}

          {/* Route stop markers */}
          {plannedRoute.map((stop) => (
            <Marker
              key={`stop-${stop.orderIndex}`}
              position={[stop.latitude, stop.longitude]}
              icon={routeStopIcon(stop.orderIndex, stop.status, stop.orderIndex === focusStopOrder)}
              zIndexOffset={stop.orderIndex === focusStopOrder ? 900 : 100}
              title={stop.name}
              alt={stop.name}
              ref={(marker) => {
                if (marker) stopMarkersRef.current.set(stop.orderIndex, marker)
                else stopMarkersRef.current.delete(stop.orderIndex)
              }}
              // While a tool waits for a press, a press on a stop is the tool's:
              // «measure from this client», not «open this client».
              eventHandlers={{ click: () => pressMode ? onMapPress?.(stop.latitude, stop.longitude) : onStopSelect?.(stop.orderIndex) }}
            >
              {pressMode ? null : <Popup>
                <div style={{ fontFamily: "system-ui,sans-serif", minWidth: 140 }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    #{stop.orderIndex + 1} {stop.name}
                  </div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    {tMap("routeStopStatus.label")}: {tMap(`routeStopStatus.${stop.status.toLowerCase()}`)}
                  </div>
                  {stop.plannedTime ? (
                    <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                      {tMap("routeStop.planned", { time: stopTime(stop.plannedTime, locale, timeZone) })}
                    </div>
                  ) : null}
                  {stop.checkInAt ? (
                    <div style={{ fontSize: 11, color: "#334155", fontWeight: 600, marginTop: 2 }}>
                      {stop.checkOutAt
                        ? tMap("routeStop.fact", { from: stopTime(stop.checkInAt, locale, timeZone), to: stopTime(stop.checkOutAt, locale, timeZone) })
                        : tMap("routeStop.factOpen", { from: stopTime(stop.checkInAt, locale, timeZone) })}
                    </div>
                  ) : null}
                  {stop.address && (
                    <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{stop.address}</div>
                  )}
                  {stop.visitId ? (
                    <div style={{ fontSize: 12, marginTop: 4 }}>
                      <Link href={`/mtm/visits?visitId=${encodeURIComponent(stop.visitId)}`}>{tMap("routeStop.openVisit")}</Link>
                    </div>
                  ) : null}
                </div>
              </Popup>}
            </Marker>
          ))}

          {/* «След»: where each employee drawn on his own has just been. Nobody
              in a cluster has one — a cluster is a count, not a person. */}
          {trails ? markerSelection.markers.flatMap((marker) => {
            if (marker.kind !== "AGENT") return []
            const tail = movementByAgent.get(marker.agent.agentId)?.tail ?? []
            const focused = marker.agent.agentId === focusAgentId
            return tail.map((run, index) => (
              <Polyline
                key={`trail-${marker.agent.agentId}-${index}`}
                positions={run.path as L.LatLngTuple[]}
                interactive={false}
                pathOptions={{ ...movementLineStyle(run.mode, focused ? 1 : 0.8), opacity: focused ? 0.85 : 0.6 }}
              />
            ))
          }) : null}
          {trails ? (
            <MovementArrows keyPrefix="trail" lines={trailArrowLines} />
          ) : null}

          {/* The ruler: a line through the points pressed, and the place they add up to. */}
          {/* From three points the ruler also reads an area: the shape it is the
              area of — filled, and closed back to the first point with a fainter
              edge, so the figure measured is the figure seen. Not for a line
              that crosses itself: that has no one area. */}
          {rulerPoints.length >= 3 && !outlineCrossesItself(rulerPoints) ? (
            <Polygon positions={rulerPoints.map((point) => [point.latitude, point.longitude] as L.LatLngTuple)} interactive={false} pathOptions={{ color: "#0f172a", weight: 1.5, opacity: 0.35, dashArray: "2 6", fillColor: "#0f172a", fillOpacity: 0.08 }} />
          ) : null}
          {rulerPoints.length >= 2 ? (
            <Polyline positions={rulerPoints.map((point) => [point.latitude, point.longitude] as L.LatLngTuple)} interactive={false} pathOptions={{ color: "#0f172a", weight: 2.5, opacity: 0.9, dashArray: "2 6" }} />
          ) : null}
          {rulerPoints.map((point, index) => (
            <CircleMarker
              key={`ruler-${index}`}
              center={[point.latitude, point.longitude]}
              radius={5}
              interactive={false}
              pathOptions={{ color: "#0f172a", weight: 2, fillColor: "#ffffff", fillOpacity: 1 }}
            />
          ))}

          {dayStart && Number.isFinite(dayStart.latitude) && Number.isFinite(dayStart.longitude) ? (
            <Marker position={[dayStart.latitude, dayStart.longitude]} icon={dayStartIcon()} zIndexOffset={900} alt={dayStart.label}>
              <Tooltip direction="top" offset={[0, -14]} opacity={1}>
                <span data-testid="live-map-day-start" style={{ fontWeight: 700 }}>{dayStart.label}</span>
              </Tooltip>
            </Marker>
          ) : null}

          {/* The place the dispatcher picked: an address found, a point pressed. */}
          {referencePoint ? (
            <Marker position={[referencePoint.latitude, referencePoint.longitude]} icon={referenceIcon()} zIndexOffset={1200} alt={referencePoint.label} interactive={false}>
              {/* An address can run to a hundred letters — district, city, postcode,
                  country. On the map it is the street and the house; the whole
                  of it stays in the chip beside the tools. */}
              <Tooltip direction="top" offset={[0, -22]} opacity={1} permanent>
                <span style={{ display: "inline-block", width: "max-content", maxWidth: 220, whiteSpace: "normal", fontWeight: 700 }}>
                  {referencePoint.label.split(",").slice(0, 2).join(",")}
                </span>
              </Tooltip>
            </Marker>
          ) : null}

          {/* Agent markers */}
          {markerSelection.markers.map((marker) => {
            if (marker.kind === "CLUSTER") {
              return (
                <ClusterMarker
                  key={marker.id}
                  marker={marker}
                  title={`${tMap("clusterLabel", { count: marker.agents.length })}. ${tMap("clusterFreshness", {
                    online: marker.freshnessCounts.ONLINE,
                    delayed: marker.freshnessCounts.DELAYED,
                    stale: marker.freshnessCounts.STALE,
                  })}. ${tMap("clusterZoomHint")}`}
                />
              )
            }
            const agent = marker.agent
            const status = agent.fieldStatus || (agent.isOnline ? "ON_ROAD" : "OFFLINE")
            const statusKey: MtmFieldStatus = isMtmFieldStatus(status) ? status : "OFFLINE"
            const isFocused = agent.agentId === focusAgentId
            // A grey last known point has no speed now: the last fix before a
            // break may have been taken on the move.
            const speedKmh = agent.freshness === "STALE" ? null : mtmSpeedKmh(agent.speed)
            const moving = movementByAgent.get(agent.agentId)?.movement
            const movingWords = moving && moving.mode !== "STAY"
              ? ` · ${tMap(`movement.${moving.mode}`)}${moving.heading != null ? ` ${tMap(`compass.${compassPoint(moving.heading)}`)}` : ""}`
              : ""
            // The label beside the marker says what the list says first: how
            // fast he goes, or how long he has stood (the mockup's «34 км/ч»,
            // «18 мин») — up to his last position, a few seconds old on a live one.
            const standing = statusKey === "STOPPED" ? liveMapDuration(agent.stationarySince, Date.parse(agent.recordedAt)) : null
            const labelDetail = moving && moving.mode !== "STAY"
              ? (speedKmh ? tMap("roster.kmh", { value: speedKmh }) : tMap(`movement.${moving.mode}`))
              : standing ? tMap(`since.duration.${standing.unit}`, { ...standing }) : ""
            return (
              <GlidingMarker
                key={marker.id}
                latitude={agent.latitude}
                longitude={agent.longitude}
                glide={glideMarkers}
                lastKnown={agent.freshness === "STALE"}
                icon={agentIcon(agent.name, agent.freshness, isFocused, agent.mapColor, movementByAgent.get(agent.agentId)?.movement)}
                zIndexOffset={isFocused ? 1000 : 500}
                alt={agent.name}
                // …and so is a press on an employee: the ruler starts from where he is.
                eventHandlers={{ click: () => pressMode ? onMapPress?.(agent.latitude, agent.longitude) : onAgentSelect?.(agent.agentId) }}
              >
                {/* Who this is and what he is doing, without a click — and, with
                    «Подписи» on, his name beside the marker all the time. Leaflet
                    reads `permanent` once, so the two are different tooltips. */}
                <Tooltip direction="top" key={showLabels ? "label" : "hover"} permanent={showLabels} offset={[0, -16]} opacity={showLabels ? 0.92 : 1}>
                  <span style={{ fontWeight: 700 }}>{agent.name}</span>
                  {showLabels
                    ? labelDetail ? <span style={{ color: "#64748b", fontWeight: 500 }}>{` ${labelDetail}`}</span> : null
                    : <>{" · "}{tMap(`fieldStatus.${statusLabelKeys[statusKey]}`)}{movingWords}</>}
                </Tooltip>
                {pressMode ? null : <Popup>
                  <div style={{ fontFamily: "system-ui,sans-serif", minWidth: 170 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4, color: "#0B0B1E" }}>
                      {agent.name}
                    </div>
                    <div style={{ fontSize: 12, color: "#64748b", marginBottom: 2 }}>
                      {tMap(`fieldStatus.${statusLabelKeys[statusKey]}`)}
                      {movingWords}
                      {speedKmh ? ` · ${tMap("roster.kmh", { value: speedKmh })}` : ""}
                      {agent.battery != null ? ` · 🔋${agent.battery}%` : ""}
                    </div>
                    <div style={{ fontSize: 12, color: agent.freshness === "STALE" ? "#64748b" : "#334155", fontWeight: 600, marginBottom: 2 }}>
                      {tMap(`freshness.${agent.freshness.toLowerCase()}`)}
                      {showWorkdayStatus ? ` · ${tMap(`workday.${agent.workdayState.toLowerCase()}`)}` : ""}
                    </div>
                    {arrival && isFocused && (
                      <div style={{ fontSize: 12, color: "#6C63FF", fontWeight: 600, marginBottom: 2 }}>
                        {arrival}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: "#64748b" }}>
                      {tMap("recordedAt")}: {formatDateTime(new Date(agent.recordedAt), locale, timeZone ? { timeZone } : undefined)}
                      {agent.accuracy != null ? ` · ±${Math.round(agent.accuracy)} m` : ""}
                      {agent.battery != null ? ` · ${tMap("battery")}: ${Math.round(agent.battery)}%` : ""}
                    </div>
                  </div>
                </Popup>}
              </GlidingMarker>
            )
          })}
        </MapContainer>
      ) : (
        <div
          style={{
            height: "100%",
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#94a3b8",
            fontSize: 14,
          }}
        >
          {tMap("loadingMap")}
        </div>
      )}
      {ready && baseMapUnavailable ? (
        <div
          data-testid="mtm-live-map-background-error"
          className="absolute left-3 right-3 top-3 z-[1000] rounded-xl border border-amber-300 bg-background/95 p-3 shadow-lg backdrop-blur-sm sm:left-1/2 sm:right-auto sm:w-[min(520px,calc(100%-24px))] sm:-translate-x-1/2"
          role="alert"
        >
          <div className="text-sm font-semibold text-foreground">
            {tMap("mapBackgroundUnavailable")}
          </div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">
            {tMap("mapBackgroundUnavailableHint")}
          </div>
          <button
            type="button"
            className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg border border-amber-400 bg-background px-4 text-sm font-semibold text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2"
            onClick={retryBaseMap}
          >
            {tMap("retryMapBackground")}
          </button>
        </div>
      ) : null}
      {ready && markerSelection.truncated ? (
        <div
          className="pointer-events-none absolute bottom-8 right-3 z-[500] max-w-[min(320px,calc(100%-24px))] rounded-md border border-zinc-300 bg-background/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm dark:border-zinc-700"
          role="status"
        >
          {tMap("markerWindowLimited", {
            shown: markerSelection.representedCount,
            total: markerSelection.eligibleCount,
          })}
        </div>
      ) : null}
    </div>
  )
}
