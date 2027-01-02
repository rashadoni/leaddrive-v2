"use client"

import { useEffect, useState } from "react"

export interface RoadLine {
  path: Array<[number, number]>
  metres: number | null
  seconds: number | null
}
interface Place { latitude: number; longitude: number }

/**
 * The selected employee's day along the streets: what is behind him and what
 * is ahead (POST /api/v1/mtm/routes/path). Asked again when he has moved by
 * about a hundred metres or the stops changed, never on the page's own timer.
 * No roads — nulls, and the map keeps its straight dashed line.
 */
export function useRouteRoadLines(input: { key: string | null; behind: readonly Place[]; ahead: readonly Place[]; organizationId: string }): {
  behind: RoadLine | null
  ahead: RoadLine | null
} {
  const { key, behind, ahead, organizationId } = input
  const rounded = (places: readonly Place[]) => places.map((place) => ({
    latitude: Math.round(place.latitude * 1_000) / 1_000,
    longitude: Math.round(place.longitude * 1_000) / 1_000,
  }))
  const signature = key && (behind.length > 1 || ahead.length > 1) ? JSON.stringify([key, rounded(behind), rounded(ahead)]) : ""
  const [read, setRead] = useState<{ key: string; signature: string; behind: RoadLine | null; ahead: RoadLine | null } | null>(null)

  useEffect(() => {
    if (!signature || !key) return
    const controller = new AbortController()
    const asked = [behind.length > 1 ? "behind" : null, ahead.length > 1 ? "ahead" : null].filter(Boolean) as Array<"behind" | "ahead">
    const places = { behind, ahead }
    fetch("/api/v1/mtm/routes/path", {
      method: "POST",
      headers: { "content-type": "application/json", ...(organizationId ? { "x-organization-id": organizationId } : {}) },
      body: JSON.stringify({ lines: asked.map((name) => places[name].slice(0, 60).map(({ latitude, longitude }) => ({ latitude, longitude }))) }),
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { data?: { lines?: Array<RoadLine | null> } } | null) => {
        if (controller.signal.aborted) return
        const lines = body?.data?.lines ?? []
        const line = (name: "behind" | "ahead") => (asked.includes(name) ? lines[asked.indexOf(name)] ?? null : null)
        setRead({ key, signature, behind: line("behind"), ahead: line("ahead") })
      })
      .catch(() => { /* no roads: the straight line stays */ })
    return () => controller.abort()
    // The signature is the places themselves, rounded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, organizationId])

  // While he drives on, the line drawn last stays until the next answer; another employee's never does.
  return signature && read && read.key === key ? { behind: read.behind, ahead: read.ahead } : { behind: null, ahead: null }
}
