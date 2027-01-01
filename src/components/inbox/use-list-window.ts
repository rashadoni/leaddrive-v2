"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/** More than three screens of rows, so the first scroll never meets the end of the list. */
const FIRST_ROWS = 30
const MORE_ROWS = 60
const AHEAD_PX = 1200

/**
 * How many rows of a long list are drawn: the first few at once, more as the reader comes near the end.
 *
 * The inbox drew every conversation before it showed any (several hundred), and the page's own measurements then made
 * the browser lay all of them out: 1.3 s in one piece on an office computer. `endRef` goes on an element after the last
 * row, inside the scrolling box, with `key={shown}` — a box still near the end asks again after each step.
 */
export function useListWindow(total: number) {
  const [shown, setShown] = useState(FIRST_ROWS)
  const observer = useRef<IntersectionObserver | null>(null)
  const endRef = useCallback((end: HTMLElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!end) return
    if (typeof IntersectionObserver === "undefined") { setShown(Number.MAX_SAFE_INTEGER); return }
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setShown((now) => now + MORE_ROWS)
    }, { root: end.parentElement, rootMargin: `0px 0px ${AHEAD_PX}px 0px` })
    observer.current.observe(end)
  }, [])
  useEffect(() => () => observer.current?.disconnect(), [])
  return { shown, more: total > shown, endRef }
}
