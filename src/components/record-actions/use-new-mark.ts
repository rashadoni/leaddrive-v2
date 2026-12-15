"use client"

import { useCallback, useEffect, useState } from "react"
import { featureStillNew, seenKey, type NewFeature } from "@/lib/new-features"

/**
 * Whether «Yeni» stands on a feature for this person, and the way to take it off (src/lib/new-features.ts).
 * The first frame never shows it: the server cannot know what the browser remembers.
 */
export function useNewMark(feature: NewFeature | undefined): { isNew: boolean; seen: () => void } {
  const [isNew, setIsNew] = useState(false)
  useEffect(() => {
    if (!feature || !featureStillNew(feature, new Date())) { setIsNew(false); return }
    let remembered = false
    try { remembered = window.localStorage.getItem(seenKey(feature)) !== null } catch { remembered = false }
    setIsNew(!remembered)
  }, [feature])
  const seen = useCallback(() => {
    if (!feature) return
    setIsNew(false)
    try { window.localStorage.setItem(seenKey(feature), new Date().toISOString()) } catch { /* the mark just comes back next time */ }
  }, [feature])
  return { isNew, seen }
}
