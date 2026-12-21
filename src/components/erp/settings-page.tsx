"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft } from "lucide-react"
import { PageHeader } from "@/components/page-header"

/** The frame of a page inside «Настройки» of the books: the way back, the title, its buttons. */
export function SettingsPage({ title, description, actions, back, children }: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  back?: { href: string; label: string }
  children: ReactNode
}) {
  const t = useTranslations("accountingSettings")
  const to = back ?? { href: "/accounting/settings", label: t("title") }
  return (
    <div className="flex-1 space-y-6 p-4 md:p-6">
      <div className="space-y-2">
        <Link href={to.href} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden /> {to.label}
        </Link>
        <PageHeader title={title} description={description ? <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{description}</p> : undefined} actions={actions} />
      </div>
      {children}
    </div>
  )
}

/** A form of the settings that is not there yet. */
export function SoonMark() {
  const t = useTranslations("accountingSettings")
  // On a phone it stands under the text instead of squeezing it.
  return <span className="max-sm:order-last max-sm:w-full"><span className="whitespace-nowrap rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">{t("soon")}</span></span>
}
