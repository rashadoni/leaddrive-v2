"use client"

/** «Главное → Настройки» of the books (ERP card 008): the forms and the order they are filled in. */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { BookOpen, Building2, ChevronRight, ClipboardList, FileCheck, ListChecks, Landmark, LockKeyhole, Percent, SlidersHorizontal, ToggleRight, UsersRound, Waypoints, type LucideIcon } from "lucide-react"
import { PageHeader } from "@/components/page-header"
import { SoonMark } from "@/components/erp/settings-page"
import { settingsHref, SETTINGS_GROUPS, SETUP_ORDER, type SettingsItemId } from "@/lib/erp/settings-menu"

const ICONS: Record<SettingsItemId, LucideIcon> = {
  functionality: ToggleRight, organizations: Building2, policy: BookOpen, taxes: Percent, chart: ClipboardList,
  accountRules: Waypoints, access: UsersRound, opening: ListChecks, parameters: SlidersHorizontal, posting: FileCheck, money: Landmark, ban: LockKeyhole,
}

export default function AccountingSettingsPage() {
  const t = useTranslations("accountingSettings")
  return (
    <div className="flex-1 space-y-8 p-4 md:p-6">
      <PageHeader title={t("title")} description={<p className="text-sm text-muted-foreground">{t("subtitle")}</p>} />

      <section aria-labelledby="erp-setup-order" className="rounded-xl border bg-card p-4 md:p-5">
        <h2 id="erp-setup-order" className="text-base font-semibold">{t("order.title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("order.text")}</p>
        <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" data-testid="erp-setup-order">
          {SETUP_ORDER.map((id, index) => {
            const href = settingsHref(id)
            const name = id === "directories" ? t("order.directories") : t(`items.${id}.name` as never)
            return (
              <li key={id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold" aria-hidden>{index + 1}</span>
                {href ? <Link href={href} className="font-medium underline-offset-4 hover:underline">{name}</Link> : <span className="text-muted-foreground">{name}</span>}
              </li>
            )
          })}
        </ol>
      </section>

      {SETTINGS_GROUPS.map((group) => (
        <section key={group.id} aria-labelledby={`erp-settings-${group.id}`} data-testid={`erp-settings-${group.id}`}>
          <h2 id={`erp-settings-${group.id}`} className="text-base font-semibold">{t(`groups.${group.id}` as never)}</h2>
          <ul className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {group.items.map(({ id, href }) => {
              const Icon = ICONS[id]
              const inside = (
                <>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted"><Icon className="size-5" aria-hidden /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{t(`items.${id}.name` as never)}</span>
                    <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{t(`items.${id}.text` as never)}</span>
                  </span>
                  {href ? <ChevronRight className="size-5 shrink-0 self-center text-muted-foreground" aria-hidden /> : <SoonMark />}
                </>
              )
              return (
                <li key={id} data-testid={`erp-settings-item-${id}`}>
                  {href
                    ? <Link href={href} className="flex h-full items-start gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/30">{inside}</Link>
                    : <div className="flex h-full items-start gap-3 rounded-xl border border-dashed p-4 max-sm:flex-wrap">{inside}</div>}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
