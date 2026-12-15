"use client"

import { useCallback, useSyncExternalStore } from "react"
import { featureStillNew, seenKey, type NewFeature } from "@/lib/new-features"

const SEEN_EVENT = "ld:new-mark-seen"

function remembered(feature: NewFeature): boolean {
  try { return window.localStorage.getItem(seenKey(feature)) !== null } catch { return false }
}

function subscribe(changed: () => void): () => void {
  window.addEventListener("storage", changed)
  window.addEventListener(SEEN_EVENT, changed)
  return () => {
    window.removeEventListener("storage", changed)
    window.removeEventListener(SEEN_EVENT, changed)
  }
}

/**
 * Whether «Yeni» stands on a feature for this person, and the way to take it off (src/lib/new-features.ts).
 * The server's frame never shows it — it cannot know what the browser remembers; every mark of the same
 * feature on the page goes at once.
 */
export function useNewMark(feature: NewFeature | undefined): { isNew: boolean; seen: () => void } {
  const isNew = useSyncExternalStore(
    subscribe,
    () => Boolean(feature) && featureStillNew(feature as NewFeature, new Date()) && !remembered(feature as NewFeature),
    () => false,
  )
  const seen = useCallback(() => {
    if (!feature || !isNew) return
    try { window.localStorage.setItem(seenKey(feature), new Date().toISOString()) } catch { /* the mark just comes back next time */ }
    window.dispatchEvent(new Event(SEEN_EVENT))
  }, [feature, isNew])
  return { isNew, seen }
}
