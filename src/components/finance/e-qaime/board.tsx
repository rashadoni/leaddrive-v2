"use client"

/**
 * «E-qaimə» (owner 2026-12-28, docs/mockups/e-qaime — «Давай, строй»): the electronic invoices the LeadDrive extension read
 * from e-Taxes, by what there is to do with them. What is picked stands in the address, so another page opens exactly
 * that and «Back» returns to it.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, CircleHelp, Download } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { fieldClass, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { periodDays } from "@/lib/finance/e-qaime-analysis"
import { isOlderExtension } from "@/lib/finance/e-qaime-extension"
import { eQaimeQuery, useEQaimeBoard, useFinanceAccess } from "@/lib/finance/hooks"
import { useSession } from "next-auth/react"
import { useAuto, useSaveAuto } from "@/lib/finance/e-qaime-auto/hooks"
import { useSendOn } from "@/lib/finance/e-qaime-send/hooks"
import { cn } from "@/lib/utils"
import { AutoBand } from "./auto-band"
import { AutoSettingsPanel } from "./auto-settings"
import { ChecksView } from "./checks-view"
import { FirstDay, InstallSteps, OldExtension } from "./first-day"
import { EQaimeHero } from "./hero"
import { InvoicesView, Side } from "./invoices-view"
import { E_QAIME_PATH, readPortal, useEQaimeWords, useExtensionVersion } from "./kit"
import { ToSendView } from "./send/list"
import { SumsView } from "./sums-view"

const VIEWS = ["invoices", "checks", "sums"] as const
type View = (typeof VIEWS)[number]
const STEP = 20

export function EQaimeBoardPage() {
  const { t } = useEQaimeWords()
  const params = useSearchParams()
  const { canWrite } = useFinanceAccess()
  const version = useExtensionVersion()
  const installed = version !== null
  const [guide, setGuide] = useState(false)
  const [install, setInstall] = useState(false)
  const [typed, setTyped] = useState("")
  const [search, setSearch] = useState("")
  const [limit, setLimit] = useState(STEP)
  useEffect(() => { const timer = setTimeout(() => { setSearch(typed.trim()); setLimit(STEP) }, 300); return () => clearTimeout(timer) }, [typed])

  const asked = params?.get("view")
  const view: View = VIEWS.find((one) => one === asked) ?? "invoices"
  const direction = params?.get("side") === "outbox" ? "outbox" as const : "inbox" as const
  const sendOn = useSendOn()
  const sending = sendOn && view === "invoices" && params?.get("side") === "send"
  const own = params?.get("own") ?? null
  const period = params?.get("period") ?? null
  const { data, isError, isFetching, refetch } = useEQaimeBoard({ direction, period, own, q: search, limit })

  const go = useCallback((next: Record<string, string | null>) => {
    const query = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value); else query.delete(key)
    setLimit(STEP)
    window.history.pushState(null, "", `${E_QAIME_PATH}${query.size > 0 ? `?${query}` : ""}`)
  }, [])
  const side = (id: "inbox" | "outbox" | "send") => go({ view: null, side: id === "inbox" ? null : id })
  const forget = () => { setTyped(""); setSearch("") }
  const refresh = () => (installed ? readPortal() : setInstall(true))
  const month = period ?? data?.month.id ?? ""

  const range = month ? periodDays(month) : null
  const excel = `/api/finance/e-qaime/export?${eQaimeQuery({ ...(search ? { q: search } : range ?? {}), own, direction })}`

  // A cabinet read to its end may hold no invoice at all: it is read, and «installing» it once more would be a dead end.
  const autoAsked = useAuto(!!data)
  const auto = autoAsked.data
  const unread = !!data && !data.lastSync
  const wondering = unread && autoAsked.isPending
  const first = unread && !wondering && !auto?.last
  const me = (useSession().data?.user as { id?: string } | undefined)?.id
  const saving = useSaveAuto()
  const [settings, setSettings] = useState(false)
  const turnOn = () => {
    if (!auto) return
    const people = auto.settings.people.length > 0 || !me || !auto.people.some((one) => one.id === me) ? auto.settings.people : [me]
    saving.mutate({ ...auto.settings, on: true, people }, { onSuccess: () => { toast.success(t("auto.turnedOn")); if (!installed) setInstall(true) }, onError: () => { toast.error(t("refused.other")) } })
  }

  /** The page's own three parts, as tabs on a line: the switch inside the list is another thing and looks like another. */
  const tabs = (companies: readonly { voen: string; name: string }[]) => (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b">
      <div role="tablist" aria-label={t("title")} className="-mb-px flex gap-5 @[600px]:gap-7">
        {VIEWS.map((id) => (
          <button key={id} type="button" role="tab" data-crm-color-role="toggle" data-testid={`view-${id}`} aria-selected={view === id} onClick={() => go({ view: id === "invoices" ? null : id })}
            className={cn("min-h-11 whitespace-nowrap rounded-t-md border-b-[3px] text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[600px]:text-[17px]", view === id ? "border-orange-700 dark:border-orange-400" : "border-transparent text-muted-foreground hover:text-foreground")}
          >{t(`view.${id}`)}</button>
        ))}
      </div>
      {companies.length > 1 && (
        <select value={own ?? ""} aria-label={t("company")} data-testid="eqaime-own" onChange={(event) => go({ own: event.target.value || null })} className={cn(fieldClass(), "mb-2 @[640px]:w-auto @[640px]:max-w-[340px]")}>
          <option value="">{t("allCompanies")}</option>
          {companies.map((company) => <option key={company.voen} value={company.voen}>{company.name}</option>)}
        </select>
      )}
    </div>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="eqaime-board">
      <header className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="h-11 !rounded-xl px-3 text-[15px]"><Link href="/finance" data-testid="eqaime-back"><ArrowLeft aria-hidden />{t("back")}</Link></Button>
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight">{t("title")}<HelpButton slug="finance-e-qaime" variant="label" /></h1>
        <Button variant="ghost" className="h-11 !rounded-xl text-[15px] max-[420px]:px-1.5" aria-expanded={guide} data-testid="eqaime-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
        {data && !unread && view === "invoices" && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><a href={excel} download title={t("excelText")} data-testid="eqaime-excel"><Download aria-hidden />Excel</a></Button>}
      </header>
      {guide && (
        <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="eqaime-guide-text">
          {["from", "do", "wrong"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}
        </section>
      )}

      {isError && !data && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void refetch()}>{t("again")}</Button></p>}
      {((!data && !isError) || wondering) && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-64 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>}

      {data && canWrite && version && isOlderExtension(version) && <OldExtension version={version} />}
      {/* Sales can be sent before anything was read from the portal. */}
      {sending && <>
        {data && !first && tabs([])}
        <div className={cn(PANEL, "p-3 @[760px]:px-4")}><Side label={t("view.invoices")} value="send" onPick={side} options={(["inbox", "outbox", "send"] as const).map((id) => ({ id, label: t(`side.${id}`), count: id === "send" ? undefined : data?.counts[id] }))} /></div>
        <ToSendView canWrite={canWrite} />
      </>}
      {first && !sending && <><FirstDay installed={installed} canWrite={canWrite} onInstall={() => setInstall(true)} onRead={readPortal} />{install && <InstallSteps />}</>}
      {data && !first && !wondering && !sending && <>
        <EQaimeHero data={data} canWrite={canWrite} onSide={(id) => { forget(); go({ view: null, period: null, side: id === "outbox" ? id : null }) }} onChecks={() => go({ view: "checks" })} onRefresh={refresh}
          band={auto && <AutoBand view={auto} canWrite={canWrite} open={settings} busy={saving.isPending} onRead={refresh} onTurnOn={turnOn} onSettings={() => setSettings(!settings)} />} />
        {settings && auto && canWrite && <AutoSettingsPanel view={auto} busy={saving.isPending} onSave={async (next) => { await saving.mutateAsync(next) }} onClose={() => setSettings(false)} />}
        {install && !installed && <InstallSteps onClose={() => setInstall(false)} />}
        {tabs(data.companies)}
        {view === "checks" ? <ChecksView own={own} canWrite={canWrite} at={params?.get("voen") ?? null} />
          : view === "sums" ? <SumsView own={own} period={month} periods={data.periods} today={data.today} side={direction === "outbox" ? "sold" : "bought"} onSide={(what) => go({ side: what === "sold" ? "outbox" : null })} onPeriod={(id) => go({ period: id === data.month.id ? null : id })} />
          : <InvoicesView data={data} typed={typed} canWrite={canWrite} busy={isFetching} sendOn={sendOn} fresh={auto?.fresh} onType={setTyped} onSide={side} onPeriod={(id) => { forget(); go({ period: id === data.month.id ? null : id }) }} onMore={() => setLimit(limit + 100)} />}
      </>}
    </div>
  )
}
