"use client"

/** Said before saving: a new e-mail on the card of a portal customer ends the old sign-in (src/lib/portal-access.ts). */
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { isOtherMailbox, managesPortalAccess } from "@/lib/portal-access"

export function PortalEmailNotice({ portalAccessEnabled, before, after }: { portalAccessEnabled?: boolean; before?: string | null; after: string }) {
  const { data: session } = useSession()
  const t = useTranslations("forms")
  if (!portalAccessEnabled || !isOtherMailbox(before, after)) return null
  return (
    <p role="status" data-testid="portal-email-notice" className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm leading-5">
      {t(managesPortalAccess(session?.user?.role) ? "portalEmailNoticeAdmin" : "portalEmailNotice")}
    </p>
  )
}
