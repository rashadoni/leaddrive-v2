"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { MTM_TAB_ROW, mtmTabClass } from "@/components/mtm/calm-classes"
import { accessibleNavItems, orgFromSession } from "@/lib/nav-items"

/**
 * «Рассылки» from the inside (owner, 2026-12-05, mockup «Маркетинг»: the menu
 * went from twelve entries to five; the templates, the mail log and the
 * results moved in here). Each tab is its own page with its own address — the
 * menu lists only «Рассылки» (`partOf` in nav-items) and lights it on all four.
 * A tab the person cannot open is not drawn.
 */
const TABS = [
  { href: "/campaigns", key: "list" },
  { href: "/email-templates", key: "templates" },
  { href: "/email-log", key: "log" },
  { href: "/campaign-roi", key: "results" },
] as const

export function CampaignSectionTabs() {
  const pathname = usePathname() ?? ""
  const t = useTranslations("campaignTabs")
  const { data: session } = useSession()
  const open = new Set(accessibleNavItems(orgFromSession(session?.user)).map((item) => item.href))
  const tabs = TABS.filter((tab) => open.has(tab.href))
  if (tabs.length < 2) return null
  const active = tabs.find((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`))?.href
  return (
    <nav aria-label={t("label")} className={MTM_TAB_ROW} data-testid="campaign-section-tabs">
      {tabs.map((tab) => {
        const current = tab.href === active
        return (
          <Link
            key={tab.href}
            href={tab.href}
            prefetch={false}
            aria-current={current ? "page" : undefined}
            className={`${mtmTabClass(current)} inline-flex items-center text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring`}
          >
            {t(tab.key)}
          </Link>
        )
      })}
    </nav>
  )
}
