"use client"

/**
 * One thing the company works with (ERP card 047h, rules B-642–B-650; the owner's drawing docs/mockups/erp-equipment): the years as columns, what happened to it, and the
 * three things done with it — another place or percent from a month on, its name, taking it off the books.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Loader2 } from "lucide-react"
import { AssetPicture, BackTo, homeAddress, KindChoice, leaveAddress, percentText, PlaceChoice, termsBody, useMonthWords, WearBar, wearAddress, WearQuestions, YearsChart, type Terms } from "@/components/erp/asset-parts"
import { entriesAddress } from "@/components/erp/document-entries"
import { Question } from "@/components/erp/document-steps"
import { GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PLACE_ACCOUNTS, type AssetKind } from "@/lib/erp/assets"
import type { AssetCard, AssetChoice, AssetEvent } from "@/lib/erp/assets-store"
import { BOOK_PAGES, type BookKind } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { monthBy } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

type Open = "terms" | "about" | "sums" | "back" | null
const FIELD = "h-12 w-full rounded-xl text-base"

export function AssetPage({ id }: { id: string }) {
  const t = useTranslations("erpWork.assets")
  const router = useRouter()
  const problemText = useErpProblem()
  const [data, setData] = useState<{ asset: AssetCard; mayWrite: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  const [open, setOpen] = useState<Open>(null)
  const [busy, setBusy] = useState(false)
  const { day } = useDays(data?.asset.today)
  useEffect(() => {
    let live = true
    erpRequest<{ asset: AssetCard; mayWrite: boolean }>(`/assets/${encodeURIComponent(id)}`).then((next) => { if (live) setData(next) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, problemText])
  if (!data) return <div className="space-y-3 p-4 md:p-6"><BackTo href={homeAddress()}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert" data-testid="asset-failed">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const { asset } = data
  const change = async (body: object, said: string) => {
    setBusy(true)
    setFailed("")
    try {
      const { asset: next } = await erpRequest<{ asset: AssetCard | null }>(`/assets/${encodeURIComponent(asset.id)}`, { method: "PATCH", body })
      toast.success(said)
      if (next) { setData({ ...data, asset: next }); setOpen(null) } else router.push(homeAddress(asset.legalEntityId))
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const comeBack = async () => {
    setBusy(true)
    setFailed("")
    try { setData({ ...data, asset: (await erpRequest<{ asset: AssetCard }>(`/assets/${encodeURIComponent(asset.id)}/leave`, { method: "DELETE" })).asset }); toast.success(t("cameBack")) } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  const toggle = (what: Open) => { setFailed(""); setOpen(open === what ? null : what) }
  const action = "min-h-11 px-4"
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="asset-page">
      <BackTo href={homeAddress(asset.legalEntityId)}>{t("name")}</BackTo>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <AssetPicture kind={asset.kind} size="lg" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="break-words text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="asset-title">{asset.name}</h1>
          <p className="text-muted-foreground">{[Number(asset.quantity) > 1 ? t("pieces", { count: Number(asset.quantity) }) : "", asset.number, t(`places.${asset.place}.short`), asset.responsible && t("answers", { name: asset.responsible })].filter(Boolean).join(" · ")}</p>
        </div>
        {data.mayWrite && !asset.gone && (
          <span className="flex flex-wrap gap-2">
            <Button variant="outline" className={action} aria-expanded={open === "terms"} onClick={() => toggle("terms")} data-testid="asset-terms">{t("changeTerms")}</Button>
            <Button variant="outline" className={action} aria-expanded={open === "about"} onClick={() => toggle("about")} data-testid="asset-about">{t("rename")}</Button>
            <Button asChild variant="outline" className={action}><Link href={leaveAddress(asset.id)} data-testid="asset-leave">{t("leave")}</Link></Button>
          </span>
        )}
      </section>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="asset-failed">{failed}</p>}
      {asset.gone && (
        <section className={cn(BLOCK, "flex flex-wrap items-center justify-between gap-3")} data-testid="asset-gone">
          <p className="min-w-0 flex-1 basis-60 font-bold leading-snug">{t(`reasons.${asset.gone.reason}.was`)}, {day(asset.gone.on)}<span className="block font-normal text-muted-foreground">{asset.saleDone ? t("soldDone") : t(`reasons.${asset.gone.reason}.did`, { sum: manat(asset.left) })}</span></p>
          <span className="flex flex-wrap gap-2">
            {asset.saleId && <Button asChild className={action}><Link href={`${BOOK_PAGES.sale}/${asset.saleId}`} data-testid="asset-sale">{t("openSale")}</Link></Button>}
            {data.mayWrite && <Button variant="outline" className={action} disabled={busy} onClick={() => void comeBack()} data-testid="asset-return">{t("comeBack")}</Button>}
          </span>
        </section>
      )}
      {open === "terms" && <TermsForm key={asset.id + asset.terms.length} asset={asset} busy={busy} onSave={(body) => void change({ action: "terms", ...body }, t("saved"))} onClose={() => setOpen(null)} />}
      {open === "about" && <AboutForm asset={asset} busy={busy} onSave={(body) => void change({ action: "about", ...body }, t("saved"))} onClose={() => setOpen(null)} />}
      {open === "sums" && <SumsForm asset={asset} busy={busy} onSave={(body) => void change({ action: "sums", ...body }, t("saved"))} onClose={() => setOpen(null)} />}
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section className={cn(BLOCK, "@container space-y-5")}>
          <h2 className="text-xl font-extrabold leading-tight">{t("byYears")}</h2>
          <YearsChart years={asset.years} most={asset.cost} />
          <WearBar cost={asset.cost} worn={asset.worn} left={asset.left} exact testId="asset-wear" />
          {!asset.gone && Number(asset.next) > 0 && <NextMonth asset={asset} />}
        </section>
        <section className={BLOCK} data-testid="asset-story">
          <h2 className="mb-2 text-xl font-extrabold leading-tight">{t("story")}</h2>
          <ol className="divide-y">{asset.events.map((one, index) => <Event key={index} event={one} n={index + 1} today={asset.today} first={asset.events.findIndex((other) => other.what === "terms") === index} />)}</ol>
          <p className="mt-3 text-sm text-muted-foreground" data-testid="asset-accounts">{t("accounts", { cost: asset.accounts.cost, wear: asset.accounts.wear, expense: asset.accounts.expense })}</p>
          <span className="mt-1 flex flex-wrap gap-x-5">
            <Link href={entriesAddress(asset.id)} className={cn("inline-flex min-h-10 items-center text-sm font-semibold hover:underline", GO)} data-testid="asset-entries">{t("entries")}</Link>
            {data.mayWrite && asset.owned && !asset.gone && <button type="button" className={cn("min-h-10 text-sm font-semibold hover:underline", GO)} onClick={() => toggle("sums")} data-testid="asset-sums">{t("fixSums")}</button>}
            {data.mayWrite && asset.mayTakeBack && (open === "back"
              ? <span className="flex flex-wrap items-center gap-2 py-1 text-sm" data-testid="asset-back-ask">{t("takeBackAsk")} <Button variant="outline" size="sm" className="min-h-10" disabled={busy} onClick={() => void change({ action: "take_back" }, t("tookBack"))} data-testid="asset-back-yes">{t("takeBackYes")}</Button><Button variant="ghost" size="sm" className="min-h-10" onClick={() => setOpen(null)}>{t("cancel")}</Button></span>
              : <button type="button" className={cn("min-h-10 text-sm font-semibold hover:underline", GO)} onClick={() => toggle("back")} data-testid="asset-back">{t("takeBack")}</button>)}
          </span>
        </section>
      </div>
    </div>
  )
}

function NextMonth({ asset }: { asset: AssetCard }) {
  const t = useTranslations("erpWork.assets")
  const words = useMonthWords()
  return <p className="rounded-xl bg-muted/60 px-4 py-3" data-testid="asset-next">{t("nextOf", { ...words(asset.nextMonth), sum: manat(asset.next), place: t(`places.${asset.place}.into`) })} <Link href={wearAddress(asset.nextMonth, asset.legalEntityId)} className={cn("font-semibold hover:underline", GO)}>{t("wholeMonth")}</Link></p>
}

function Event({ event, n, today, first }: { event: AssetEvent; n: number; today: string; /** How it began to wear, not a change of it. */ first: boolean }) {
  const t = useTranslations("erpWork.assets")
  const { day } = useDays(today)
  const words = useMonthWords()
  const place = event.place ? t(`places.${event.place}.short`) : ""
  const name = event.what === "taken" ? (event.supplier ? t("events.takenFrom", { name: event.supplier }) : t("events.taken")) : event.what === "owned" ? t("events.owned") : event.what === "terms" ? t(first ? "events.first" : "events.terms", { place, percent: percentText(event.percent ?? "0") })
    : event.what === "wear" ? t("events.wear", { year: event.on.slice(0, 4) }) : t(`reasons.${event.reason ?? "broken"}.was`)
  const text = event.what === "terms" ? t(first ? "events.wears" : "events.since", words(event.on.slice(0, 7))) : event.what === "wear" ? t("events.months", { count: event.months ?? 0 }) : day(event.on)
  return (
    <li className="flex items-start gap-3 py-3" data-testid={`event-${event.what}`}>
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-bold text-orange-800 dark:text-orange-300" aria-hidden>{n}</span>
      <span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{name}</b><span className="text-sm text-muted-foreground">{text}{event.document && <> · <Link href={`${BOOK_PAGES[event.document.kind as BookKind]}/${event.document.id}`} className={cn("hover:underline", GO)}>{event.document.number}</Link></>}</span></span>
      {event.amount && Number(event.amount) > 0 && <b className="whitespace-nowrap tabular-nums">{event.what === "wear" ? "−" : ""}{manat(event.amount)}</b>}
    </li>
  )
}

interface FormProps<B> { asset: AssetCard; busy: boolean; onSave: (body: B) => void; onClose: () => void }
function Frame({ title, text, busy, disabled = false, onSave, onClose, children, testId }: { title: string; text?: string; busy: boolean; disabled?: boolean; onSave: () => void; onClose: () => void; children: ReactNode; testId: string }) {
  const t = useTranslations("erpWork.assets")
  return (
    <section className={cn(BLOCK, "@container border-primary")} data-testid={testId}>
      <h2 className="text-xl font-extrabold leading-tight">{title}</h2>{text && <p className="mt-1 max-w-prose text-muted-foreground">{text}</p>}
      <div className="mt-4">{children}</div>
      <span className="mt-5 flex flex-wrap gap-2"><Button className="min-h-12 px-6 text-base font-semibold" disabled={busy || disabled} onClick={onSave} data-testid={`${testId}-save`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button><Button variant="ghost" className="min-h-12" onClick={onClose}>{t("cancel")}</Button></span>
    </section>
  )
}

/** Another place, percent or way of counting: from which month — this one, the next one, or an earlier one (rule B-646). */
function TermsForm({ asset, busy, onSave, onClose }: FormProps<Record<string, unknown>>) {
  const t = useTranslations("erpWork.assets")
  const problemText = useErpProblem()
  const words = useMonthWords()
  const last = asset.terms[asset.terms.length - 1]
  const [terms, setTerms] = useState<Terms>({ method: last.method, percent: String(Number(last.percent)), place: last.place, costAccount: last.costAccount === PLACE_ACCOUNTS[last.place] ? "" : last.costAccount, itemGroupId: last.itemGroupId })
  const now = asset.today.slice(0, 7), least = asset.starts
  const offered = [...new Set([asset.nextMonth, now, monthBy(now, 1)])].filter((one) => one >= least).sort()
  const [from, setFrom] = useState(offered[0] ?? least)
  const [choice, setChoice] = useState<Pick<AssetChoice, "accounts" | "groups"> | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<AssetChoice>(`/assets/choice?${new URLSearchParams({ [ORGANIZATION_PARAM]: asset.legalEntityId })}`).then((next) => { if (live) setChoice(next) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [asset.legalEntityId, problemText])
  return (
    <Frame title={t("termsTitle")} text={t("termsText")} busy={busy} onSave={() => onSave({ from, ...termsBody(terms) })} onClose={onClose} testId="asset-terms-form">
      <div className="grid items-start gap-x-8 gap-y-6 @[62rem]:grid-cols-2">
        <div className="@container"><Question>{t("places.ask")}</Question><PlaceChoice value={terms.place} onChange={(place) => setTerms({ ...terms, place, costAccount: "" })} />
        <Question second>{t("fromMonth")}</Question>
        <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t("fromMonth")}>
          {offered.map((one) => <button key={one} type="button" aria-pressed={from === one} onClick={() => setFrom(one)} className={cn("min-h-11 rounded-full border px-4 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", from === one ? "border-primary bg-primary/10" : "bg-card hover:bg-muted")} data-testid={`terms-from-${one}`}>{t("fromOf", words(one))}</button>)}
          <input type="month" value={from} min={least} onChange={(event) => { if (event.target.value) setFrom(event.target.value) }} aria-label={t("otherMonth")} className="h-11 rounded-xl border border-input bg-card px-3 tabular-nums" data-testid="terms-from-other" />
        </span></div>
        <div className="@container"><Question>{t("percentAsk")}</Question><WearQuestions terms={terms} onChange={setTerms} accounts={choice?.accounts ?? []} groups={choice?.groups ?? asset.groups} /></div>
      </div>
      {failed && <p className="mt-2 text-sm text-destructive" role="alert">{failed}</p>}
    </Frame>
  )
}

function AboutForm({ asset, busy, onSave, onClose }: FormProps<{ name: string; kind: AssetKind; responsible: string }>) {
  const t = useTranslations("erpWork.assets")
  const [name, setName] = useState(asset.name)
  const [kind, setKind] = useState(asset.kind)
  const [responsible, setResponsible] = useState(asset.responsible)
  return (
    <Frame title={t("aboutTitle")} busy={busy} disabled={!name.trim()} onSave={() => onSave({ name: name.trim(), kind, responsible: responsible.trim() })} onClose={onClose} testId="asset-about-form">
      <div className="grid gap-3 @[34rem]:grid-cols-2">
        <label className="block space-y-1.5"><span className="block font-semibold">{t("nameAsk")}</span><Input value={name} maxLength={200} onChange={(event) => setName(event.target.value)} className={FIELD} data-testid="about-name" /></label>
        <label className="block space-y-1.5"><span className="block font-semibold">{t("responsibleAsk")}</span><Input value={responsible} maxLength={120} onChange={(event) => setResponsible(event.target.value)} className={FIELD} data-testid="about-responsible" /></label>
      </div>
      {asset.mayTakeBack && <><Question second>{t("kinds.ask")}</Question><KindChoice value={kind} onChange={setKind} /></>}
    </Frame>
  )
}

function SumsForm({ asset, busy, onSave, onClose }: FormProps<{ cost: string; worn: string }>) {
  const t = useTranslations("erpWork.assets")
  const [cost, setCost] = useState(asset.cost.replace(".", ","))
  const [worn, setWorn] = useState(asset.opened.replace(".", ","))
  return (
    <Frame title={t("fixSums")} text={t("fixSumsText")} busy={busy} onSave={() => onSave({ cost, worn })} onClose={onClose} testId="asset-sums-form">
      <div className="grid gap-3 @[34rem]:grid-cols-2">
        <label className="block space-y-1.5"><span className="block font-semibold">{t("costAsk")}</span><Input inputMode="decimal" value={cost} onChange={(event) => setCost(event.target.value)} className={FIELD} data-testid="sums-cost" /></label>
        <label className="block space-y-1.5"><span className="block font-semibold">{t("wornAsk")}</span><Input inputMode="decimal" value={worn} onChange={(event) => setWorn(event.target.value)} className={FIELD} data-testid="sums-worn" /></label>
      </div>
    </Frame>
  )
}
