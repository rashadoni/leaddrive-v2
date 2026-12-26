"use client"

/**
 * A report whose question lives in the address (ERP card 037, rule T-07): a sum leads to the same report told of one row by a link,
 * «Back» returns to the one before. The simple look opens by itself; the table waits for «Сформировать» until the address says what to show.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { erpRequest, useErpProblem } from "@/components/erp/request"

export interface AskedReport<A, R> { asked: A; formed: { asked: A; answer: R } | null; busy: boolean; failed: string; go: (patch: Partial<A>) => void }

export function useAskedReport<A extends object, R>({ path, read, write, opened, waits }: {
  path: string
  read: (params: URLSearchParams) => A | null
  write: (asked: A) => string
  /** What an address without words turned out to ask: the day, the month. */
  opened: (asked: A, answer: R) => A
  waits: boolean
}): AskedReport<A, R> {
  const params = useSearchParams()
  const problemText = useErpProblem()
  const text = params.toString()
  // An address nobody could read asks for the usual.
  const asked = useMemo(() => (read(new URLSearchParams(text)) ?? read(new URLSearchParams())) as A, [read, text])
  const query = write(asked)
  const ready = !waits || text !== ""
  const [formed, setFormed] = useState<{ asked: A; answer: R } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const latest = useRef<string | null>(null)
  const press = useRef(0)
  const here = useRef(false)
  const load = useCallback(async (of: A) => {
    const now = ++press.current
    latest.current = write(of)
    setBusy(true)
    try {
      const answer = await erpRequest<R>(`${path}?${write(of)}`)
      if (now !== press.current || !here.current) return
      const full = opened(of, answer)
      setFormed({ asked: full, answer }); setFailed("")
      if (write(full) === write(of)) return
      // The address says what is on the screen from the first minute: a link to it and the other look show the same.
      latest.current = write(full)
      window.history.replaceState(null, "", `?${write(full)}`)
    } catch (error) {
      if (now === press.current) setFailed(problemText(error))
    } finally {
      if (now === press.current) setBusy(false)
    }
  }, [opened, path, problemText, write])
  useEffect(() => {
    here.current = true
    if (ready && latest.current !== query) void load(asked)
    return () => { here.current = false }
  }, [asked, load, query, ready])
  const go = useCallback((patch: Partial<A>) => {
    const next = { ...asked, ...patch }
    if (write(next) === query) void load(next)
    else window.history.pushState(null, "", `?${write(next)}`)
  }, [asked, load, query, write])
  return { asked, formed, busy, failed, go }
}
