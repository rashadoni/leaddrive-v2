"use client"

/** The clock of an auction: the same on the company's card and on the supplier's page. */
import { useEffect, useState } from "react"

/** Milliseconds left until a moment, by the clock of the server: a wrong clock of the reader changes nothing. */
export function useLeft(until: string, serverNow: string): number {
  const [shift, setShift] = useState(() => Date.parse(serverNow) - Date.now()), [now, setNow] = useState(() => Date.now())
  useEffect(() => { setShift(Date.parse(serverNow) - Date.now()) }, [serverNow])
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(timer) }, [])
  return Math.max(0, Date.parse(until) - now - shift)
}
export function clockText(left: number): string {
  const seconds = Math.ceil(left / 1000), two = (value: number) => String(value).padStart(2, "0")
  const hours = Math.floor(seconds / 3600)
  return `${hours ? `${hours}:` : ""}${hours ? two(Math.floor((seconds % 3600) / 60)) : Math.floor(seconds / 60)}:${two(seconds % 60)}`
}
