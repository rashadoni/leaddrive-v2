"use client"

import { useEffect, useRef, useState } from "react"
import { signIn } from "@/lib/auth-signin"
import { PlatformFrame } from "./frame"

/** Carries the ticket from the address bar into a session, and goes in. */
export function PlatformVisitEntry() {
  const started = useRef(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const ticket = window.location.hash.slice(1)
    window.history.replaceState(null, "", window.location.pathname)
    signIn("platform-visit", { ticket, redirect: false })
      .then((result) => {
        if (result?.ok && !result.error) window.location.replace("/")
        else setFailed(true)
      })
      .catch(() => setFailed(true))
  }, [])

  return failed
    ? <PlatformFrame title="Ссылка уже не действует" text="Вернитесь в управление и нажмите «Открыть CRM» ещё раз." />
    : <PlatformFrame title="Открываем CRM клиента" text="Секунду." />
}
