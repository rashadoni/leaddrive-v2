"use client"

import { useEffect, useState } from "react"

const FIRST = 30
const MORE = 40

/**
 * How many rows of a long list are drawn: the first screenful at once, more as the reader nears the end.
 *
 * The inbox drew every conversation it had and drew them all again after each of the dozen small answers that follow the
 * list (people, folders, snippets…): over a second on a slow computer. `end` goes on an element after the last row.
 */
export function useGrowingRows(total: number): { shown: number; end: (element: Element | null) => void } {
  const [limit, setLimit] = useState(FIRST)
  const [endElement, setEndElement] = useState<Element | null>(null)
  // A browser that cannot tell us the end is near gets the whole list.
  const canGrow = typeof window !== "undefined" && "IntersectionObserver" in window
  const shown = canGrow ? Math.min(limit, total) : total
  useEffect(() => {
    if (!endElement || shown >= total || !canGrow) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((now) => now + MORE)
    }, { rootMargin: "800px 0px" })
    observer.observe(endElement)
    return () => observer.disconnect()
  }, [endElement, shown, total, canGrow])
  return { shown, end: setEndElement }
}
