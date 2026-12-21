"use client"

/**
 * «Помощник настройки» for the screen: what the company still has to set up (asked once, and again after a step
 * saves) and what this person put off in their browser (src/lib/setup-helper.ts).
 *
 * The server is asked only on behalf of someone who may change the settings: for everybody else there is no helper,
 * and no request that would be refused.
 */
import { useCallback, useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { checkPermission, type Role } from "@/lib/permissions"
import {
  NO_PREFERENCE, readSetupPreference, setupPreferenceKey,
  type SetupHelperData, type SetupPreference,
} from "@/lib/setup-helper"

export type SetupHelperLoad =
  | { state: "loading" }
  /** Not this person's to do: the steps change the company's settings. */
  | { state: "not-allowed" }
  /** The organization has nothing the helper sets up. */
  | { state: "nothing" }
  | { state: "failed" }
  | { state: "ready"; data: SetupHelperData }

const PREFERENCE_EVENT = "ld:setup-helper-preference"

export function useSetupHelper(): {
  load: SetupHelperLoad
  reload: () => Promise<SetupHelperData | null>
  preference: SetupPreference
  setPreference: (next: SetupPreference) => void
} {
  const { data: session, status } = useSession()
  const user = session?.user as { role?: string; organizationId?: string } | undefined
  const orgId = user?.organizationId ?? ""
  const allowed = Boolean(user?.role) && checkPermission(user!.role as Role, "settings", "write")
  const [load, setLoad] = useState<SetupHelperLoad>({ state: "loading" })
  const [preference, setStored] = useState<SetupPreference>(NO_PREFERENCE)

  const reload = useCallback(async (): Promise<SetupHelperData | null> => {
    try {
      const res = await fetch("/api/v1/settings/setup-helper")
      if (res.status === 401 || res.status === 403) { setLoad({ state: "not-allowed" }); return null }
      const body = await res.json() as { data?: { available?: boolean } & Partial<SetupHelperData> }
      if (!res.ok || !body.data) { setLoad({ state: "failed" }); return null }
      if (!body.data.available) { setLoad({ state: "nothing" }); return null }
      const data = { home: body.data.home!, steps: body.data.steps!, facts: body.data.facts! }
      setLoad({ state: "ready", data })
      return data
    } catch {
      setLoad({ state: "failed" })
      return null
    }
  }, [])

  useEffect(() => {
    if (status === "loading") return
    if (!allowed) { setLoad({ state: "not-allowed" }); return }
    void reload()
  }, [status, allowed, reload])

  // What was put off lives in the browser, by organization; two parts of one page (the invitation and the page) agree.
  useEffect(() => {
    if (!orgId) return
    const read = () => {
      try { setStored(readSetupPreference(window.localStorage.getItem(setupPreferenceKey(orgId)))) } catch { setStored(NO_PREFERENCE) }
    }
    read()
    window.addEventListener(PREFERENCE_EVENT, read)
    window.addEventListener("storage", read)
    return () => {
      window.removeEventListener(PREFERENCE_EVENT, read)
      window.removeEventListener("storage", read)
    }
  }, [orgId])

  const setPreference = useCallback((next: SetupPreference) => {
    setStored(next)
    if (!orgId) return
    try { window.localStorage.setItem(setupPreferenceKey(orgId), JSON.stringify(next)) } catch { /* remembered for this page only */ }
    window.dispatchEvent(new Event(PREFERENCE_EVENT))
  }, [orgId])

  return { load, reload, preference, setPreference }
}
