"use client"

/**
 * «Brendlər» (owner 2026-12-25, mock-up docs/mockups/social-monitoring, «Давай»): one screen of a brand instead of three —
 * whether it is followed, its words, its places, the paid comments. Nothing here starts a search by itself, and comments
 * stay off until somebody switches them on beside the warning about money.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Pencil, Plus, Radar } from "lucide-react"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { Pill, useMoments } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import type { BrandCard, BrandView } from "@/lib/social/brands/store"
import { cn } from "@/lib/utils"
import { BrandEditor } from "./brand-editor"
import { PlaceSign, usePlaceName } from "./place"

export const BRANDS = "/social-monitoring?view=monitors"
export const brandAddress = (id: string) => `${BRANDS}&brand=${encodeURIComponent(id)}`

type Listed = { brands: BrandCard[]; capped: boolean; write: boolean }

function useRead<T>(address: string | null): { data: T | null; failed: "lost" | "missing" | null; again: () => void; put: (data: T) => void } {
  const [data, setData] = useState<T | null>(null)
  const [failed, setFailed] = useState<"lost" | "missing" | null>(null)
  const reads = useRef(0)
  const again = useCallback(async () => {
    if (!address) return
    const mine = ++reads.current
    setFailed(null)
    try {
      const response = await fetch(address)
      const body = await response.json().catch(() => null)
      if (mine !== reads.current) return
      if (!response.ok || !body?.data) { setFailed(response.status === 404 ? "missing" : "lost"); return }
      setData(body.data)
    } catch { if (mine === reads.current) setFailed("lost") }
  }, [address])
  useEffect(() => { setData(null); void again() }, [again])
  return { data, failed, again: () => void again(), put: setData }
}

export function BrandLogo({ name, url, large }: { name: string; url: string | null; large?: boolean }) {
  const size = large ? "h-14 w-14 text-2xl" : "h-12 w-12 text-xl"
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={url} alt="" className={cn(size, "shrink-0 rounded-2xl border bg-white object-contain p-1")} />
  return <span aria-hidden className={cn(size, "grid shrink-0 place-items-center rounded-2xl bg-orange-100 font-bold text-orange-900 dark:bg-orange-500/20 dark:text-orange-200")}>{name.trim().charAt(0).toUpperCase()}</span>
}

const Reading = ({ label }: { label: string }) => <div role="status" aria-label={label} className="grid gap-4"><span className="h-16 animate-pulse rounded-2xl bg-muted" /><span className="h-56 animate-pulse rounded-2xl bg-muted" /></div>

/** `search` — the address of the page after «?», as it stands now. */
export function BrandsBoard({ search }: { search: string }) {
  const params = new URLSearchParams(search)
  const proposed = params.get("newMonitoringName")?.trim() ?? ""
  const brand = params.get("brand") ?? (proposed ? "new" : null)
  if (brand === "new") return <NewBrand proposed={proposed} />
  return brand ? <OneBrand key={brand} id={brand} /> : <BrandList />
}

function Back() {
  const t = useTranslations("socialBrands")
  return <Link href={BRANDS} data-testid="brands-back" className="inline-flex min-h-10 w-fit items-center gap-2 text-[15px] font-semibold underline-offset-4 hover:underline"><ArrowLeft aria-hidden className="h-4 w-4" />{t("title")}</Link>
}

function NewBrand({ proposed }: { proposed: string }) {
  const router = useRouter()
  return <div className="flex min-w-0 flex-col gap-5"><Back /><BrandEditor brand={null} proposed={proposed} onSaved={(saved) => router.push(brandAddress(saved.id))} /></div>
}

function OneBrand({ id }: { id: string }) {
  const t = useTranslations("socialBrands")
  const words = useTranslations("socialFindings")
  const router = useRouter()
  const { data, failed, again, put } = useRead<BrandView & { write: boolean }>(`/api/v1/social/brands/${encodeURIComponent(id)}`)
  const [removing, setRemoving] = useState(false)
  const remove = async () => {
    const response = await fetch(`/api/v1/social/monitoring-profiles/${encodeURIComponent(id)}?force=1`, { method: "DELETE" }).catch(() => null)
    if (!response?.ok) throw new Error(t("notRemoved"))
    router.push(BRANDS)
  }
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Back />
      {data ? (
        <>
          <BrandEditor brand={data} write={data.write} onSaved={put} onStale={again} />
          {data.write && (
            <section className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t pt-3 text-[15px]">
              <Link data-testid="brand-by-hand" href={`/social-monitoring?${new URLSearchParams({ monitoringId: id, subjectId: id, subjectName: data.name })}`} className="inline-flex min-h-10 items-center font-semibold underline underline-offset-4">{t("byHand")}</Link>
              {!data.active && <button type="button" data-testid="brand-remove" onClick={() => setRemoving(true)} className="min-h-10 font-semibold text-red-800 underline underline-offset-4 dark:text-red-300">{t("remove")}</button>}
            </section>
          )}
          <ConfirmDialog open={removing} onOpenChange={setRemoving} onConfirm={remove} title={t("removeAsk", { name: data.name })} description={t("removeAbout")} confirmLabel={t("remove")} />
        </>
      ) : failed ? (
        <section role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-5"><span className="min-w-0 flex-1 text-[15px]">{t(failed === "missing" ? "noSuchBrand" : "notRead")}</span>{failed === "lost" && <Button variant="outline" onClick={again}>{words("again")}</Button>}</section>
      ) : <Reading label={words("reading")} />}
    </div>
  )
}

function BrandList() {
  const t = useTranslations("socialBrands")
  const words = useTranslations("socialFindings")
  const { data, failed, again } = useRead<Listed>("/api/v1/social/brands")
  if (!data) return failed ? <section role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-5"><span className="min-w-0 flex-1 text-[15px]">{t("notRead")}</span><Button variant="outline" onClick={again}>{words("again")}</Button></section> : <Reading label={words("reading")} />
  const active = data.brands.filter((brand) => brand.active)
  const paused = data.brands.filter((brand) => !brand.active)
  const add = data.write && <Button asChild className="h-11 text-[15px]"><Link data-testid="brand-add" href={brandAddress("new")}><Plus aria-hidden />{t("add")}</Link></Button>
  if (!data.brands.length) {
    return (
      <section data-testid="brands-empty" className="flex flex-col items-center gap-4 rounded-2xl border bg-card px-5 py-14 text-center">
        <span aria-hidden className="grid h-16 w-16 place-items-center rounded-2xl bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300"><Radar className="h-8 w-8" /></span>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("empty")}</h1>
        <p className="max-w-[60ch] text-base leading-relaxed text-muted-foreground">{t("emptyAbout")}</p>
        {add || <p className="text-[15px]">{t("askAdmin")}</p>}
      </section>
    )
  }
  const grid = (brands: BrandCard[]) => <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr))]">{brands.map((brand) => <Card key={brand.id} brand={brand} write={data.write} />)}</div>
  return (
    <div data-testid="brands-list" className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("title")}</h1><p className="text-[15px] text-muted-foreground">{t("about")}</p></div>
        <div className="flex flex-wrap items-center gap-3 sm:ml-auto"><HelpButton slug="social-monitoring" variant="label" />{add}</div>
      </header>
      {data.capped && <p className="text-sm text-muted-foreground">{words("capped")}</p>}
      {active.length ? grid(active) : <p data-testid="brands-all-paused" className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-[15px] text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">{t("allPaused")}</p>}
      {paused.length > 0 && <section data-testid="brands-stopped" className="flex min-w-0 flex-col gap-3"><h2 className="text-lg font-bold">{t("paused")}</h2>{grid(paused)}</section>}
    </div>
  )
}

function Card({ brand, write }: { brand: BrandCard; write: boolean }) {
  const t = useTranslations("socialBrands")
  const placeName = usePlaceName()
  const { moment } = useMoments()
  const chosen = brand.places.filter((place) => place.on)
  const silent = chosen.filter((place) => ["paused", "fail", "none"].includes(place.state))
  const last = chosen.map((place) => place.at).filter((at): at is string => Boolean(at)).sort().at(-1)
  const findings = (choice: Record<string, string> = {}) => `/social-monitoring?${new URLSearchParams({ scope: "all", view: "mentions", subjectId: brand.id, shelf: "any", days: "7", ...choice })}`
  return (
    <section data-testid={`brand-${brand.id}`} className={cn("flex min-w-0 flex-col gap-4 rounded-2xl border p-4 sm:p-5", brand.active ? "bg-card" : "border-dashed bg-muted/40")}>
      <div className="flex items-center gap-3"><BrandLogo name={brand.name} url={brand.logoUrl} /><h3 className="min-w-0 flex-1 text-lg font-bold leading-tight [overflow-wrap:anywhere]">{brand.name}</h3>{!brand.active && <Pill>{t("stopped")}</Pill>}</div>
      <p className="text-[15px]">{brand.week.total ? <><Link data-testid="brand-week" href={findings()} className="font-semibold underline underline-offset-4">{t("week", { n: brand.week.total })}</Link>{", "}{brand.week.bad ? <Link data-testid="brand-week-bad" href={findings({ tone: "bad" })} className="font-semibold text-red-800 underline underline-offset-4 dark:text-red-300">{t("weekBad", { n: brand.week.bad })}</Link> : t("weekCalm")}</> : t("weekNone")}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label={t("where")}>{chosen.map((place) => <li key={place.place} className="inline-flex items-center gap-1.5 text-sm"><PlaceSign place={place.place} className={cn("h-7 w-7 rounded-lg", silent.includes(place) && "opacity-50 grayscale")} />{placeName(place.place)}</li>)}</ul>
      {brand.active && <p data-testid="brand-state" className="text-sm leading-relaxed text-muted-foreground">{silent.length ? t("notSearched", { places: silent.map((place) => placeName(place.place)).join(", ") }) : chosen.some((place) => place.state === "wait") ? t("firstSearch") : t("searched")}{last ? ` ${t("last", { when: moment(last) })}` : ""}</p>}
      <Button asChild variant="outline" className="mt-auto h-11 w-fit text-[15px]"><Link data-testid="brand-open" href={brandAddress(brand.id)}>{write && <Pencil aria-hidden />}{t(write ? "change" : "look")}</Link></Button>
    </section>
  )
}
