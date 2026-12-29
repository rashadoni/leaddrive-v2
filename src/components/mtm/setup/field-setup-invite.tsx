"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { SetupPicture } from "./setup-picture"

const laterKey = (orgId: string) => `ld-field-setup-later:${orgId}`

/**
 * The invitation to «Настройка модуля» on the module's first page: for an administrator of a company that has neither
 * answered the questions nor made a single visit. A company already at work is never asked — it finds the walk on
 * «Parametrlər». «Позже» is this browser's.
 */
export function FieldSetupInvite() {
  const t = useTranslations("mtmSetup")
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : ""
  const admin = session?.user?.role === "admin" || session?.user?.role === "superadmin"
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!admin || !orgId) return
    try { if (localStorage.getItem(laterKey(orgId))) return } catch { /* no storage: ask */ }
    let alive = true
    const read = async (url: string) => {
      const response = await fetch(url)
      return response.ok ? response.json() : null
    }
    void (async () => {
      const settings = await read("/api/v1/mtm/settings")
      if (!Array.isArray(settings?.data?.fieldSetupAnswers) || settings.data.fieldSetupAnswers.length) return
      const visits = await read("/api/v1/mtm/visits?limit=1")
      if (alive && Array.isArray(visits?.data?.visits) && visits.data.visits.length === 0) setShown(true)
    })().catch(() => undefined)
    return () => { alive = false }
  }, [admin, orgId])

  if (!shown) return null
  return (
    <section data-testid="field-setup-invite" className="flex flex-wrap items-center gap-5 rounded-2xl border border-border bg-card p-5">
      <div className="w-48 shrink-0 max-sm:hidden"><SetupPicture who="agent" /></div>
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-xl font-extrabold leading-tight">{t("invite.title")}</h2>
        <p className="mt-1 text-[15px] leading-6 text-muted-foreground">{t("invite.text")}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild data-crm-accent="" className="h-11 px-5 text-[15px]"><Link href="/mtm/setup">{t("invite.start")}<ArrowRight aria-hidden /></Link></Button>
          <Button type="button" variant="ghost" className="h-11" onClick={() => { try { localStorage.setItem(laterKey(orgId), "1") } catch { /* only for now */ } setShown(false) }}>{t("invite.later")}</Button>
        </div>
      </div>
    </section>
  )
}
