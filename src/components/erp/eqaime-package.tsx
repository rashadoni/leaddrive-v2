"use client"

/**
 * «Qaimələri paketə yığ» (ERP card 036; rules E-10, E-11, E-11a; the owner's pictures docs/mockups/erp-crm-invoices): the sales of a period as a package a person loads
 * on the tax portal. What keeps one from going is said once for all the sales it stops, with the way to fill it.
 */
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Download, Loader2 } from "lucide-react"
import { PeriodPills } from "@/components/erp/ledger-parts"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, Picture, Pill, Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { PackageGap } from "@/lib/erp/eqaime-package"
import type { PackageRow } from "@/lib/erp/eqaime-package-store"
import { sheetNumber } from "@/lib/erp/operations"
import { cn } from "@/lib/utils"

interface Answer { sales: PackageRow[]; numbered: number; more: boolean; from: string; to: string; today: string; legalEntityId: string; legalEntities: { id: string; name: string; voen: string }[] }
const FIRST = 8
const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join(".")
const FIX: Record<PackageGap["kind"], { picture: string; href: (gap: PackageGap, organization: string) => string }> = {
  ourVoen: { picture: "organization", href: (_, organization) => `/accounting/settings/organizations/${organization}` },
  voen: { picture: "party", href: (gap) => `/warehouse/counterparties/${"id" in gap ? gap.id : ""}` },
  code: { picture: "vat", href: (gap) => `/warehouse/nomenclature/${"id" in gap ? gap.id : ""}` },
  unit: { picture: "stock", href: (gap) => `/warehouse/nomenclature/${"id" in gap ? gap.id : ""}` },
}
const sumOf = (rows: readonly PackageRow[], field: "total" | "vat") => fromUnits(rows.reduce((sum, one) => sum + toUnits(one[field], SCALE.money), 0n), SCALE.money)

export function EqaimePackagePage() {
  const t = useTranslations("erpWork.package")
  const problemText = useErpProblem()
  const guide = useScreenGuide("package")
  const [asked, setAsked] = useState({ from: "", to: "", organization: "" })
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [only, setOnly] = useState(true)
  const [shown, setShown] = useState(FIRST)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let live = true
    const query = new URLSearchParams(Object.fromEntries(Object.entries(asked).filter(([, value]) => value)))
    erpRequest<Answer>(`/eqaime/package?${query}`).then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [again, asked, problemText])
  // The card of an item or of a company was opened beside: on coming back the list is asked for once more.
  useEffect(() => { const back = () => setAgain((times) => times + 1); window.addEventListener("focus", back); return () => window.removeEventListener("focus", back) }, [])
  const ready = useMemo(() => data?.sales.filter((one) => !one.gaps.length) ?? [], [data])
  const chosen = ready.filter((one) => !off.has(one.id))
  const gaps = useMemo(() => {
    const found = new Map<string, { gap: PackageGap; sales: PackageRow[] }>()
    for (const sale of data?.sales ?? []) for (const gap of sale.gaps) { const key = `${gap.kind}|${"id" in gap ? gap.id : ""}`; found.set(key, { gap, sales: [...(found.get(key)?.sales ?? []), sale] }) }
    return [...found].sort(([, a], [, b]) => b.sales.length - a.sales.length)
  }, [data])
  const waiting = (data?.sales.length ?? 0) - ready.length
  const download = async () => {
    if (!chosen.length || busy) return
    setBusy(true)
    setFailed("")
    try {
      const response = await fetch("/api/v1/accounting/eqaime/package/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: chosen.map((one) => one.id), onlyPackage: only }) })
      if (!response.ok) throw new Error()
      const address = URL.createObjectURL(await response.blob())
      const link = document.createElement("a")
      link.href = address
      link.download = "qaimeler.zip"
      link.click()
      URL.revokeObjectURL(address)
      setDone(chosen.length)
    } catch { setFailed(t("notMade")) } finally { setBusy(false) }
  }
  const share = data?.sales.length ? chosen.length / data.sales.length : 0
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="package-page">
      <Link href="/accounting/eqaime" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={BLOCK}>
        <div className="mb-4 flex flex-wrap items-center gap-4"><Picture name="eqaime" size="lg" /><div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1><p className="max-w-3xl text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div></div>
        {data && data.legalEntities.length > 1 && <div className="mb-3 flex flex-wrap gap-2">{data.legalEntities.map((one) => <Pill key={one.id} on={data.legalEntityId === one.id} onPress={() => { setOff(new Set()); setAsked((before) => ({ ...before, organization: one.id })) }} testId={`entity-${one.id}`}>{one.name}</Pill>)}</div>}
        {data && <PeriodPills today={data.today} until={data.today} value={{ from: data.from, to: data.to }} onPick={(period) => { setOff(new Set()); setDone(0); setAsked((before) => ({ ...before, from: period.from ?? data.from, to: period.to })) }} />}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="package-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div>
        : !data.legalEntityId ? <Block><p className="text-lg font-semibold">{t("chooseOrganization")}</p></Block>
        : !data.sales.length ? <Block testId="package-empty"><h2 className="text-lg font-bold">{t(data.numbered ? "allNumbered" : "nothing")}</h2><p className="text-muted-foreground">{data.numbered ? t("numbered", { count: data.numbered }) : t("nothingText")}</p></Block>
        : (
          <div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <div className="grid gap-4">
              {gaps.length > 0 && (
                <Block title={t("fill")} side={<Tag tone="hot">{t("waiting", { count: waiting })}</Tag>} testId="package-gaps"><ul className="divide-y">{gaps.map(([key, { gap, sales }]) => (
                  <li key={key} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-2.5" data-testid={`gap-${key}`}>
                    <Picture name={FIX[gap.kind].picture} size="sm" /><span className="min-w-0 flex-1 basis-48"><b className="block break-words leading-snug">{"name" in gap ? gap.name || "—" : data.legalEntities.find((one) => one.id === data.legalEntityId)?.name}</b><span className="block text-sm leading-snug text-muted-foreground">{sales.length === 1 ? t("inSale", { number: sheetNumber(sales[0].number) }) : t("inSales", { count: sales.length })} · {t(`gaps.${gap.kind}.lacks`)}</span></span>
                    <Button asChild variant="outline" className="min-h-10 max-sm:w-full"><Link href={FIX[gap.kind].href(gap, data.legalEntityId)} target="_blank" data-testid={`fix-${key}`}>{t(`gaps.${gap.kind}.fix`)}</Link></Button>
                  </li>
                ))}</ul></Block>
              )}
              <Block title={t("ready")} side={<span className="text-sm text-muted-foreground">{t("count", { count: ready.length })}</span>} testId="package-ready">
                {!ready.length && <p className="text-muted-foreground">{t("noneReady")}</p>}
                <ul className="grid gap-2.5 @[34rem]:grid-cols-2">{ready.slice(0, shown).map((one) => { const on = !off.has(one.id); return (
                  <li key={one.id}><button type="button" role="checkbox" aria-checked={on} onClick={() => { setDone(0); setOff((before) => { const next = new Set(before); if (on) next.add(one.id); else next.delete(one.id); return next }) }} data-testid={`sale-${one.id}`} className={cn("flex min-h-[4.25rem] w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border-2 px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 hover:border-border")}>
                    <span className={cn("grid size-6 shrink-0 place-items-center rounded-md border-2", on ? "border-primary bg-primary text-white" : "border-muted-foreground/40 bg-card")} aria-hidden>{on && <Check className="size-4" />}</span>
                    <span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{one.counterpartyName}</b><span className="text-sm text-muted-foreground">{t("sale", { number: sheetNumber(one.number), day: day(one.date) })}</span></span><b className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{figure(one.total)}</b>
                  </button></li>
                ) })}</ul>
                {ready.length > shown && <Button variant="ghost" className={cn("mt-2 min-h-11", GO)} onClick={() => setShown(ready.length)} data-testid="package-more">{t("more", { count: ready.length - shown })}</Button>}
                {data.more && <p className="mt-3 text-sm text-muted-foreground">{t("onlyFirst", { count: data.sales.length })}</p>}
                {data.numbered > 0 && <p className="mt-3 text-sm text-muted-foreground" data-testid="package-numbered">{t("numbered", { count: data.numbered })}</p>}
              </Block>
            </div>
            <Block className="text-center" testId="package-make">
              <svg viewBox="0 0 100 100" className="mx-auto size-36" role="img" aria-label={`${chosen.length} / ${data.sales.length}`}><circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" className="stroke-muted" /><circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" strokeLinecap="round" className="stroke-primary transition-[stroke-dashoffset]" strokeDasharray="264" strokeDashoffset={264 * (1 - share)} transform="rotate(-90 50 50)" /><text x="50" y="56" textAnchor="middle" className="fill-foreground text-[18px] font-extrabold tabular-nums">{chosen.length}/{data.sales.length}</text></svg>
              <h2 className="mt-3 text-xl font-extrabold leading-tight" data-testid="package-chosen">{t("chosen", { count: chosen.length })}</h2>
              <p className="mt-1 text-muted-foreground tabular-nums">{t("sums", { total: manat(sumOf(chosen, "total")), vat: manat(sumOf(chosen, "vat")) })}</p>
              <Button className="mt-4 min-h-12 w-full text-base" disabled={!chosen.length || busy} onClick={() => void download()} data-testid="package-download">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} {t("download")}</Button>
              <label className="mt-3 flex min-h-11 cursor-pointer items-center justify-center gap-2.5"><input type="checkbox" checked={only} onChange={(event) => setOnly(event.target.checked)} className="accent-orange-600 size-5" data-testid="package-only" />{t("onlyPackage")}</label>
              {done > 0 && <p className="mt-3 rounded-2xl bg-emerald-600/12 px-4 py-3 text-left leading-snug" role="status" data-testid="package-done"><b className="block">{t("made", { count: done })}</b>{t("madeText")}</p>}
              <p className="mt-3 text-sm leading-snug text-muted-foreground" data-testid="package-unchecked">{t("unchecked")}</p>
            </Block>
          </div>
        )}
    </div>
  )
}
