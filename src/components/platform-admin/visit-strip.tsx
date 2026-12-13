"use client"

import { useEffect, useEffectEvent, useState } from "react"
import { signOut, useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"

/**
 * The strip over every page of a client's CRM while the platform's administrator is in it: whose CRM
 * this is and how long is left. Nobody else has `platformVisit` in the session. Russian, like the
 * administration it belongs to.
 */
export function PlatformVisitStrip() {
  const { data: session } = useSession()
  const visit = session?.user?.platformVisit
  const until = visit ? Date.parse(visit.until) : null
  const [now, setNow] = useState(() => Date.now())
  const [leaving, setLeaving] = useState(false)

  async function leave() {
    setLeaving(true)
    const back = await fetch("/api/v1/platform-visit/leave", { method: "POST" })
      .then((response) => response.json()).then((answer: { back?: string }) => answer.back).catch(() => undefined)
    await signOut({ redirect: false }).catch(() => {})
    window.location.assign(back ?? "/login")
  }

  const over = useEffectEvent(() => { if (!leaving) void leave() })
  useEffect(() => {
    if (!until) return
    const timer = window.setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= until) over()
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [until])

  if (!visit || !until) return null
  const minutes = Math.max(0, Math.ceil((until - now) / 60_000))
  return (
    <div
      role="status"
      data-testid="platform-visit-strip"
      className="relative z-[3] flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-900"
    >
      <span>{`Вы в CRM клиента «${session.user.organizationName}» · ещё ${minutes} мин`}</span>
      <Button size="sm" variant="outline" disabled={leaving} onClick={() => void leave()} className="border-slate-900 bg-white text-slate-900 hover:bg-slate-100">
        Выйти от клиента
      </Button>
    </div>
  )
}
