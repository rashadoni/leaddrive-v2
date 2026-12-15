"use client"

import { useEffect, useState } from "react"
import { LogOut } from "lucide-react"
import { Button } from "@/components/ui/button"
import { callPlatform } from "@/lib/platform-admin/browser"

const IDLE_MS = 30 * 60_000
const TELL_SERVER_EVERY_MS = 5 * 60_000

/**
 * «Закрывается сам через 30 минут без работы»: the server closes the session by itself, this closes the
 * page that is still showing what it had. Typing a long form counts as work, so the server is told.
 */
export function PlatformIdleGuard() {
  useEffect(() => {
    let lastWork = Date.now()
    let told = Date.now()
    const work = () => {
      lastWork = Date.now()
      if (lastWork - told < TELL_SERVER_EVERY_MS) return
      told = lastWork
      callPlatform("touch", "POST", {}).catch(() => {})
    }
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const
    events.forEach((event) => window.addEventListener(event, work, { passive: true }))
    const timer = window.setInterval(() => {
      if (Date.now() - lastWork >= IDLE_MS) window.location.replace("/sign-in?closed=1")
    }, 15_000)
    return () => {
      events.forEach((event) => window.removeEventListener(event, work))
      window.clearInterval(timer)
    }
  }, [])
  return null
}

export function PlatformSignOut() {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        await callPlatform("sign-out", "POST", {}).catch(() => {})
        window.location.assign("/sign-in")
      }}
    >
      <LogOut aria-hidden /> Выйти
    </Button>
  )
}
