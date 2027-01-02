"use client"

import "leaflet/dist/leaflet.css"
import { useEffect, useMemo } from "react"
import L from "leaflet"
import { AttributionControl, MapContainer, Marker, useMap } from "react-leaflet"
import { liveMapAgentMarker } from "@/lib/mtm/live-map-agent-marker"
import { CartoBasemap } from "./carto-basemap"

/** Close enough to read the street names around the point. */
const ZOOM = 15

/** The map measures its box when it mounts; the box settles a moment later — fonts, the address bar of a phone. */
function InvalidateSize() {
  const map = useMap()
  useEffect(() => {
    const t1 = setTimeout(() => map.invalidateSize(), 100)
    const t2 = setTimeout(() => map.invalidateSize(), 500)
    const t3 = setTimeout(() => map.invalidateSize(), 1500)
    const parent = map.getContainer()?.parentElement
    let observer: ResizeObserver | null = null
    if (parent && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => map.invalidateSize())
      observer.observe(parent)
    }
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); observer?.disconnect() }
  }, [map])
  return null
}

/**
 * Keeps the point in the middle when the employee moves. The zoom is the
 * visitor's own: only the centre follows, and only when the point changed —
 * an answer that repeats the same coordinate does not pull the map back from
 * where the visitor dragged it.
 *
 * `recentreKey` is the one other thing that brings the map back: it changes
 * when the visitor presses «Обновить». He has dragged the map away from an
 * employee who is standing still, and the same coordinate coming back would
 * otherwise leave him without the marker and without a way to it.
 */
function FollowPoint({ latitude, longitude, recentreKey, destination, covered }: {
  latitude: number
  longitude: number
  recentreKey: number
  destination: { latitude: number; longitude: number } | null
  covered: { left: number; bottom: number }
}) {
  const map = useMap()
  const signature = `${latitude.toFixed(5)},${longitude.toFixed(5)}`
  useEffect(() => {
    // On a customer's link both are kept in view: where he is and where he is coming to.
    if (destination) {
      map.fitBounds(L.latLngBounds([[latitude, longitude], [destination.latitude, destination.longitude]]), { paddingTopLeft: [80 + covered.left, 48], paddingBottomRight: [48, 48 + covered.bottom], maxZoom: ZOOM })
      return
    }
    const zoom = map.getZoom()
    // In the middle of what the panel leaves open, not of the whole box.
    const middle = covered.left || covered.bottom
      ? map.unproject(map.project([latitude, longitude], zoom).add([-covered.left / 2, covered.bottom / 2]), zoom)
      : L.latLng(latitude, longitude)
    map.setView(middle, zoom)
    // `signature` stands for the pair: the same point again must not re-centre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, signature, recentreKey, covered.left, covered.bottom])
  return null
}

/**
 * The map of the public page behind a «ссылка на местоположение»: the
 * usual background and one marker — where the employee is now.
 *
 * Nothing else is drawn, because nothing else is known here: the page is
 * given a name and one point. No track, no circle of accuracy, no balloon —
 * and the marker carries no colour a manager gave the employee: that colour
 * is the managers' own note about a person.
 *
 * The corner says whose the background is — OpenStreetMap and CARTO, as they
 * ask — and no more: the library's own mark, with the flag it carries, is
 * left off the one map of ours that people outside a customer's organization
 * see.
 *
 * Loaded only in the browser (Leaflet needs a window).
 */
/** The customer's own pin on a link the bot sent him: a plain dot, not an agent's marker. */
const NOT_COVERED = { left: 0, bottom: 0 }
const DESTINATION_ICON = L.divIcon({
  className: "mtm-share-destination",
  html: '<span style="display:block;width:18px;height:18px;border-radius:50%;background:#111827;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)"></span>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
})

export default function LocationShareLinkMap({ latitude, longitude, name, recentreKey, destination = null, covered = NOT_COVERED }: {
  latitude: number
  longitude: number
  /** The employee's name: its first letter is on the marker. */
  name: string
  /** Changes when the visitor asks for the marker back: the map returns to it even if the point has not moved. */
  recentreKey: number
  /** On a link the bot sent a customer: the customer's own place. */
  destination?: { latitude: number; longitude: number } | null
  /** How much of the map the page's panel hides, in pixels from that edge. */
  covered?: { left: number; bottom: number }
}) {
  const icon = useMemo(() => {
    // The marker of the managers' own map, as it draws a fresh position.
    const { html, size } = liveMapAgentMarker({ name, freshness: "ONLINE", focused: true })
    return L.divIcon({ className: "mtm-agent-marker", html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] })
  }, [name])

  return (
    <MapContainer center={[latitude, longitude]} zoom={ZOOM} attributionControl={false} style={{ position: "absolute", inset: 0 }}>
      {/* At the top: the page's panel lies over the foot of the map. */}
      <AttributionControl position="topright" prefix={false} />
      <InvalidateSize />
      <FollowPoint latitude={latitude} longitude={longitude} recentreKey={recentreKey} destination={destination} covered={covered} />
      <CartoBasemap />
      {/* Not a button: pressing it would open nothing. */}
      <Marker position={[latitude, longitude]} icon={icon} interactive={false} keyboard={false} />
      {destination ? <Marker position={[destination.latitude, destination.longitude]} icon={DESTINATION_ICON} interactive={false} keyboard={false} /> : null}
    </MapContainer>
  )
}
