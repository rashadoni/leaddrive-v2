"use client"

/**
 * A job of the page asked for through the address — `?job=<id>` (Da Vinci's button in the header, src/lib/ai/page-jobs.ts):
 * the screen that owns the job opens it once and takes the word out of the address, so that going back or reloading
 * does not open it again. The job is the screen's own window, with the screen's own rights: the address only asks.
 */
import { useEffect, useRef } from "react"
import { useSearchParams } from "next/navigation"

export function usePageJob(id: string, ready: boolean, open: () => void): void {
  const asked = useSearchParams()?.get("job") === id
  const run = useRef(open)
  // The latest way to open it, without the effect below running again for every render.
  useEffect(() => { run.current = open })
  useEffect(() => {
    if (!asked || !ready) return
    run.current()
    const address = new URL(window.location.href)
    address.searchParams.delete("job")
    // A plain entry (`null` state) is what `useSearchParams` follows without asking the server for the page.
    window.history.replaceState(null, "", `${address.pathname}${address.search}${address.hash}`)
  }, [asked, ready])
}

/**
 * The same for a part of a screen that answers a job only in one of its forms — «Наши реквизиты» are a page of their
 * own and a short sheet inside the contract wizard, and only the page is asked for by an address. A sheet that called
 * the hook would read the address of whatever page it was opened over.
 */
export function PageJob({ id, ready, onOpen }: { id: string; ready: boolean; onOpen: () => void }): null {
  usePageJob(id, ready, onOpen)
  return null
}
