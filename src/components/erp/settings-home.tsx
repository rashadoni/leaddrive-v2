"use client"

/**
 * «Главное → Настройки» of the books (ERP card 008; rules A-01, A-02): the order they are filled in and every form as a tile that says how it is set now, so a form is opened to change
 * something and not to find out. What asks to be looked at stands in orange.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { useMonthInside } from "@/components/erp/month-field"
import { erpRequest } from "@/components/erp/request"
import { BLOCK, fillRow, Picture, Tag, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { settingsHref, SETTINGS_GROUPS, settingWaits, SETUP_ORDER, type SettingsItemId, type SettingsState } from "@/lib/erp/settings-menu"
import { workingParts } from "@/lib/erp/functionality"
import { cn } from "@/lib/utils"

const PICTURES: Record<SettingsItemId, [string, PictureFolder]> = {
  functionality: ["settings", "modules"], organizations: ["organization", "warehouse"], policy: ["instruction", "documents"], taxes: ["tax", "accounting"], chart: ["chart", "warehouse"],
  accountRules: ["swap", "accounting"], access: ["team", "kabinet"], opening: ["opening", "warehouse"], parameters: ["term", "accounting"], posting: ["cost", "warehouse"], money: ["bank", "accounting"], ban: ["deadline", "documents"],
}

export function SettingsHome() {
  const t = useTranslations("accountingSettings")
  const said = useTranslations("erpWork.settings")
  const [state, setState] = useState<SettingsState | null>(null)
  const now = useStanding(state?.today)
  useEffect(() => {
    let live = true
    // Without an answer the tiles still lead to their forms: they say what is inside instead of how it stands.
    erpRequest<{ state: SettingsState }>("/settings").then((read) => { if (live) setState(read.state) }).catch(() => {})
    return () => { live = false }
  }, [])
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="settings-home">
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name="settings" from="modules" size="lg" />
          <div className="min-w-0 flex-1 basis-64"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1><p className="text-muted-foreground">{said("means")}</p></div>
        </div>
        <div>
          <h2 className="font-bold leading-tight">{t("order.title")}</h2>
          <p className="mb-3 mt-0.5 text-sm text-muted-foreground">{t("order.text")}</p>
          <ol className="grid gap-2 @[30rem]:grid-cols-2 @[52rem]:grid-cols-3 @[84rem]:grid-cols-6" data-testid="erp-setup-order">
            {SETUP_ORDER.map((id, index) => {
              const href = id === "directories" ? "/warehouse/nomenclature" : settingsHref(id), name = id === "directories" ? t("order.directories") : t(`items.${id}.name` as never)
              const waits = state !== null && settingWaits(id, state)
              const mark = state && !waits
                ? <span className="grid size-8 shrink-0 place-items-center rounded-full bg-emerald-600 text-white" data-done><Check className="size-4" strokeWidth={3} aria-label={said("done")} /><span className="sr-only">{index + 1}</span></span>
                : <span className={cn("grid size-8 shrink-0 place-items-center rounded-full font-bold", waits ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{index + 1}</span>
              const inside = <>{mark}<span className="min-w-0 break-words text-[0.95rem] font-semibold leading-snug">{name}</span></>
              return <li key={id}>{href ? <Link href={href} className="flex h-full min-h-14 items-center gap-2.5 rounded-2xl bg-muted/60 p-2.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{inside}</Link> : <div className="flex h-full min-h-14 items-center gap-3 rounded-2xl bg-muted/60 p-2.5 pr-3.5">{inside}</div>}</li>
            })}
          </ol>
        </div>
      </section>
      {SETTINGS_GROUPS.map((group) => (
        <section key={group.id} className={BLOCK} aria-labelledby={`erp-settings-${group.id}`} data-testid={`erp-settings-${group.id}`}>
          <h2 id={`erp-settings-${group.id}`} className="mb-3 text-lg font-bold leading-tight">{t(`groups.${group.id}` as never)}</h2>
          <ul className="grid gap-2.5 @[34rem]:grid-cols-2 @[64rem]:grid-cols-4">
            {group.items.map(({ id, href }, index) => {
              const waits = state !== null && settingWaits(id, state), [picture, from] = PICTURES[id]
              return (
                <li key={id} data-testid={`erp-settings-item-${id}`} className={fillRow(index, group.items.length)}>
                  <Link href={href!} className={cn("relative flex h-full items-center gap-3 rounded-2xl border-2 p-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", group.items.length > 1 && "@[34rem]:min-h-36 @[34rem]:flex-col @[34rem]:items-start", waits ? "border-primary/40 bg-primary/8 hover:border-primary" : "border-transparent bg-muted/60 hover:border-border hover:bg-card")}>
                    <Picture name={picture} from={from} />
                    <span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{t(`items.${id}.name` as never)}</b>
                      <span className={cn("mt-0.5 block break-words text-sm leading-snug", waits ? "font-semibold text-orange-800 dark:text-orange-300" : "text-muted-foreground")} data-testid={`now-${id}`}>{state ? now(id, state) : t(`items.${id}.text` as never)}</span></span>
                    {waits && <span className={cn("shrink-0 self-start", group.items.length > 1 && "@[34rem]:absolute @[34rem]:right-3.5 @[34rem]:top-3.5")}><Tag tone="hot" testId={`waits-${id}`}>{said("look")}</Tag></span>}
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** How a setting stands, in a few words. */
function useStanding(today?: string) {
  const t = useTranslations("erpWork.settings.now")
  const month = useMonthInside()
  const { day } = useDays(today, true)
  return (id: SettingsItemId, state: SettingsState): string => {
    const { organizations, taxes, money, posting, opening } = state
    if (id === "organizations") return !organizations.count ? t("organizations.none") : organizations.withoutVoen ? t("organizations.noVoen", { name: organizations.name }) : organizations.count > 1 ? t("organizations.several", { count: organizations.count }) : organizations.name
    if (id === "policy") return t(!taxes.vatPayer ? "policy.exempt" : state.policy.vatSplit ? "policy.split" : "policy.inside")
    if (id === "taxes") return `${t(taxes.vatPayer ? "taxes.payer" : "taxes.free")}${taxes.profitRate ? `, ${t("taxes.profit", { rate: taxes.profitRate })}` : ""}`
    if (id === "chart") return t("chart", { count: state.chart.accounts })
    if (id === "accountRules") return t("accountRules", { count: state.accountRules.own })
    if (id === "money") return `${t("money.banks", { count: money.banks })}${money.customerDays ? `, ${t("money.days", { days: money.customerDays })}` : ""}`
    if (id === "functionality") return t("functionality", { count: workingParts().length })
    if (id === "parameters") return t(state.parameters.vatOnTop ? "parameters.onTop" : "parameters.inSum")
    if (id === "posting") return `${posting.costFrom ? t("posting.from", { month: month(posting.costFrom.slice(0, 7)) }) : t("posting.none")}${posting.negative ? `, ${t("posting.negative")}` : ""}`
    if (id === "access") return t("access", { count: state.access.people })
    if (id === "ban") return state.ban.until ? t("ban.until", { day: day(state.ban.until) }) : t("ban.none")
    return opening.entered && opening.on ? t("opening.on", { day: day(opening.on) }) : t(opening.live ? "opening.live" : "opening.none")
  }
}
