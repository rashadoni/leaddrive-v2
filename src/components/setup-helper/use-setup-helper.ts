"use client"

/**
 * «Помощник настройки» for the screen: what the company still has to set up (asked once, and again after a step
 * saves) and what this person put off in their browser (src/lib/setup-helper.ts).
 *
 * The server is asked only on behalf of someone who may change the settings: for everybody else there is no helper,
 * and no request that would be refused.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { useSession } from "next-auth/react"
import { checkPermission, type Role } from "@/lib/permissions"
import { readSetupPreference, setupPreferenceKey, type SetupHelperData, type SetupPreference } from "@/lib/setup-helper"

export type SetupHelperLoad =
  | { state: "loading" }
  /** Not this person's to do: the steps change the company's settings. */
  | { state: "not-allowed" }
  /** The organization has nothing the helper sets up. */
  | { state: "nothing" }
  | { state: "failed" }
  | { state: "ready"; data: SetupHelperData }

const PREFERENCE_EVENT = "ld:setup-helper-preference"

function subscribePreference(changed: () => void): () => void {
  window.addEventListener(PREFERENCE_EVENT, changed)
  window.addEventListener("storage", changed)
  return () => {
    window.removeEventListener(PREFERENCE_EVENT, changed)
    window.removeEventListener("storage", changed)
  }
}

/** What the server says the company still has to set up. */
async function askSetupHelper(): Promise<SetupHelperLoad> {
  try {
    const res = await fetch("/api/v1/settings/setup-helper")
    if (res.status === 401 || res.status === 403) return { state: "not-allowed" }
    const body = await res.json() as { data?: { available?: boolean } & Partial<SetupHelperData> }
    if (!res.ok || !body.data) return { state: "failed" }
    if (!body.data.available) return { state: "nothing" }
    return { state: "ready", data: { home: body.data.home!, steps: body.data.steps!, facts: body.data.facts! } }
  } catch {
    return { state: "failed" }
  }
}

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
  const [asked, setAsked] = useState<SetupHelperLoad>({ state: "loading" })

  const reload = useCallback(async (): Promise<SetupHelperData | null> => {
    const answer = await askSetupHelper()
    setAsked(answer)
    return answer.state === "ready" ? answer.data : null
  }, [])

  useEffect(() => {
    if (status === "loading" || !allowed) return
    let live = true
    void askSetupHelper().then((answer) => { if (live) setAsked(answer) })
    return () => { live = false }
  }, [status, allowed])
  // Somebody the helper is not for: said without asking the server.
  const load: SetupHelperLoad = status !== "loading" && !allowed ? { state: "not-allowed" } : asked

  // What was put off lives in the browser, by organization; the invitation and the page read the same line of it.
  const key = orgId ? setupPreferenceKey(orgId) : null
  const kept = useSyncExternalStore(
    subscribePreference,
    () => { try { return key ? window.localStorage.getItem(key) : null } catch { return null } },
    () => null,
  )
  const preference = useMemo(() => readSetupPreference(kept), [kept])

  const setPreference = useCallback((next: SetupPreference) => {
    if (!key) return
    try { window.localStorage.setItem(key, JSON.stringify(next)) } catch { /* the browser keeps nothing: the invitation simply stays */ }
    window.dispatchEvent(new Event(PREFERENCE_EVENT))
  }, [key])

  return { load, reload, preference, setPreference }
}
