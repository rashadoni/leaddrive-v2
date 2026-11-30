"use client"

import { useCallback, useEffect, useState } from "react"

/**
 * «Простой вид договоров» in the browser (src/lib/clm/simple-view.ts): the
 * organization's switch, read once per page from
 * GET /api/v1/contracts/view-settings and shared by the sidebar, the contracts
 * list and the contract card.
 *
 * Until it has loaded — and when it cannot be read — the view is the simple
 * one: that is what every organization has unless its administrator turned it
 * off, and a card that flashed its fourteen blocks first would be worse than
 * one that gains them a moment later.
 */
interface ViewSettings {
  simpleView: boolean
  canEdit: boolean
}

const CHANGED = "leaddrive:contracts-view-changed"
let loaded: ViewSettings | null = null
let pending: Promise<ViewSettings | null> | null = null

function load(): Promise<ViewSettings | null> {
  if (!pending) {
    pending = fetch("/api/v1/contracts/view-settings")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const data = json?.data
        if (data && typeof data.simpleView === "boolean") {
          loaded = { simpleView: data.simpleView, canEdit: data.canEdit === true }
          return loaded
        }
        pending = null
        return null
      })
      .catch(() => {
        pending = null
        return null
      })
  }
  return pending
}

/** For tests: forget what was loaded, so each one reads the switch anew. */
export function resetContractsSimpleViewCache(): void {
  loaded = null
  pending = null
}

export function useContractsSimpleView(enabled = true): {
  simple: boolean
  /** False until the organization's switch has been read. */
  ready: boolean
  canEdit: boolean
  /** Turns the view on or off for the whole organization; resolves to whether it was saved. */
  save: (simpleView: boolean) => Promise<boolean>
} {
  const [settings, setSettings] = useState<ViewSettings | null>(() => loaded)

  useEffect(() => {
    if (!enabled) return
    let alive = true
    void load().then((value) => {
      if (alive && value) setSettings(value)
    })
    const onChange = () => setSettings(loaded)
    window.addEventListener(CHANGED, onChange)
    return () => {
      alive = false
      window.removeEventListener(CHANGED, onChange)
    }
  }, [enabled])

  const save = useCallback(async (simpleView: boolean) => {
    try {
      const res = await fetch("/api/v1/contracts/view-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simpleView }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return false
      loaded = { simpleView, canEdit: true }
      pending = Promise.resolve(loaded)
      // The sidebar and any open contract screen draw by the same switch.
      window.dispatchEvent(new Event(CHANGED))
      return true
    } catch {
      return false
    }
  }, [])

  return { simple: settings ? settings.simpleView : true, ready: settings !== null, canEdit: settings?.canEdit === true, save }
}
