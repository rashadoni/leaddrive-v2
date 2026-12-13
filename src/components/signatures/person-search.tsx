"use client"

/** Names the section may offer: colleagues, contacts and the cards a document belongs to (GET /api/v1/signatures/links). */
import { useEffect, useState } from "react"

export interface LinkPeople {
  me: string | null
  users: Array<{ id: string; name: string | null; email: string | null; phone: string | null }>
  contacts: Array<{ id: string; fullName: string; email?: string | null; phone?: string | null; company?: { id: string; name: string } | null }> | null
  companies: Array<{ id: string; name: string }> | null
  deals: Array<{ id: string; name: string }> | null
}

export function useLinkSearch(query: string, open: boolean): LinkPeople | null {
  const [found, setFound] = useState<LinkPeople | null>(null)
  useEffect(() => {
    if (!open) return
    let stale = false
    const timer = setTimeout(() => {
      fetch(`/api/v1/signatures/links?q=${encodeURIComponent(query.trim())}`)
        .then(async (res) => (res.ok ? ((await res.json()) as { data: LinkPeople }).data : null))
        .then((data) => { if (!stale && data) setFound(data) })
        .catch(() => undefined)
    }, 250)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [query, open])
  return found
}

export const OPTION = "flex w-full items-baseline gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
