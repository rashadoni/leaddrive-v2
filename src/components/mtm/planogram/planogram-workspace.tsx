"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Plus } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MTM_TAB_ROW, mtmChipClass, mtmTabClass } from "@/components/mtm/calm-classes"
import { MtmPageHeader } from "@/components/mtm/page-header"
import { PhotoThumbnailImg } from "@/components/mtm/photo-thumbnail-img"
import { CheckView } from "@/components/mtm/planogram/check-view"
import { PercentBar } from "@/components/mtm/planogram/percent-bar"
import { ResultsView } from "@/components/mtm/planogram/results-view"
import { ShelfRack } from "@/components/mtm/planogram/shelf-rack"
import { planogramRequest, refusalKey, type PackProduct, type Planogram, type WaitingPhoto } from "@/components/mtm/planogram/planogram-client"
import { useDayTime } from "@/components/mtm/planogram/use-day-time"
import { mtmPhotoThumbnailUrl } from "@/lib/mtm/photo-thumbnail-url"
import { productIds } from "@/lib/mtm/planogram/shelf"

type Home = { planograms: Planogram[]; products: PackProduct[]; queue: WaitingPhoto[]; waiting: number; hasSample: boolean }
const TABS = ["list", "check", "results"] as const
type Tab = (typeof TABS)[number]

export function PlanogramWorkspace() {
  const t = useTranslations("mtmPlanograms")
  const router = useRouter()
  const query = useSearchParams()
  const dayTime = useDayTime()
  const tab: Tab = TABS.find((value) => value === query.get("tab")) ?? "list"
  const [home, setHome] = useState<Home | null>(null)
  const [failed, setFailed] = useState(false)
  const [naming, setNaming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [section, setSection] = useState("")

  const load = useCallback(async () => {
    const answer = await planogramRequest<Home>("")
    setFailed(!answer.ok)
    if (answer.ok) setHome(answer.data)
  }, [])
  useEffect(() => { void load() }, [load, tab])

  const open = (next: Tab, rest = "") => router.push(next === "list" ? "/mtm/planograms" : `/mtm/planograms?tab=${next}${rest}`, { scroll: false })
  const sections = [...new Set((home?.planograms ?? []).flatMap((planogram) => (planogram.section ? [planogram.section] : [])))].sort((a, b) => a.localeCompare(b))
  const shown = (home?.planograms ?? []).filter((planogram) => !section || !sections.includes(section) || planogram.section === section)
  const products = Object.fromEntries((home?.products ?? []).map((product) => [product.id, product]))

  async function sample(method: "POST" | "DELETE") {
    setBusy(true)
    const answer = await planogramRequest("/sample", method)
    if (!answer.ok) toast.error(t(refusalKey(answer)))
    await load()
    setBusy(false)
  }

  return (
    <div className="space-y-5">
      <MtmPageHeader
        title={t("title")}
        help="mtm-planograms"
        actions={tab === "list" ? <Button onClick={() => setNaming(true)}><Plus aria-hidden="true" />{t("new")}</Button> : null}
      />
      <div className={MTM_TAB_ROW} role="tablist" aria-label={t("title")}>
        {TABS.map((value) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} className={`text-sm max-sm:px-2 ${mtmTabClass(tab === value)}`} onClick={() => open(value)}>
            {value === "check" && home?.waiting ? t("tabs.checkCount", { count: home.waiting }) : t(`tabs.${value}`)}
          </button>
        ))}
      </div>

      {tab === "check" ? <CheckView planogramId={query.get("planogram")} customerId={query.get("store")} onResults={() => open("results")} onChecked={() => void load()} /> : null}
      {tab === "results" ? <ResultsView /> : null}
      {tab === "list" && !home ? (
        failed
          ? <div className="rounded-xl border border-border bg-card p-6 text-sm"><p>{t("loadFailed")}</p><Button variant="outline" className="mt-3" onClick={() => void load()}>{t("retry")}</Button></div>
          : <div className="h-72 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" aria-busy="true" />
      ) : null}
      {tab === "list" && home ? (
        <>
          {home.queue.length ? (
            <section className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">{t("waitingPhotos")}</h2>
                {home.waiting > home.queue.length ? <Button variant="outline" size="sm" onClick={() => open("check")}>{t("allPhotos", { count: home.waiting })}</Button> : null}
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {home.queue.map((photo) => (
                  <button
                    key={`${photo.planogramId}:${photo.customerId}`}
                    type="button"
                    onClick={() => open("check", `&planogram=${photo.planogramId}&store=${photo.customerId}`)}
                    className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-2 text-left transition-colors hover:border-foreground/40"
                  >
                    <PhotoThumbnailImg src={mtmPhotoThumbnailUrl(photo.photoUrl, 240)} alt="" className="h-24 w-20 shrink-0 rounded-md bg-muted object-cover" />
                    <span className="min-w-0 space-y-0.5 text-sm">
                      <span className="block font-semibold">{photo.customerName}</span>
                      <span className="block text-muted-foreground">{photo.agentName}, {dayTime(photo.photoAt)}</span>
                      <span className="block text-muted-foreground">{photo.planogramName}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {sections.length > 1 ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("section")}>
              {["", ...sections].map((value) => <button key={value} type="button" aria-pressed={section === value} onClick={() => setSection(value)} className={`min-h-9 rounded-full border px-3 text-sm ${mtmChipClass(section === value)}`}>{value || t("all")}</button>)}
            </div>
          ) : null}
          {home.planograms.length ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {shown.map((planogram) => {
                const kinds = productIds(planogram.shelves).length
                return (
                  <Link key={planogram.id} href={`/mtm/planograms/${planogram.id}`} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-foreground/40">
                    <span className="flex h-56 items-end justify-center bg-muted/60 px-4 pt-4">
                      <ShelfRack shelves={planogram.shelves} widthMm={planogram.widthMm} products={products} label={t("rackLabel", { name: planogram.name })} className="h-full w-full" />
                    </span>
                    <span className="flex flex-1 flex-col gap-1 p-4 text-sm">
                      <span className="text-base font-semibold">{planogram.name}</span>
                      {planogram.section ? <span className="font-medium">{planogram.section}</span> : null}
                      <span className="text-muted-foreground">
                        {planogram.number ? t("storesProducts", { stores: planogram.stores, products: kinds }) : t("shelvesProducts", { shelves: planogram.shelves.length, products: kinds })}
                      </span>
                      <span className="mt-auto flex items-center gap-2 pt-2 font-semibold tabular-nums">
                        {!planogram.number ? <span className="text-amber-700 dark:text-amber-400">{t("draft")}</span>
                          : planogram.percent == null ? <span className="font-medium text-muted-foreground">{t("noPhotosYet")}</span>
                            : <>{planogram.percent} %<PercentBar percent={planogram.percent} className="flex-1" /></>}
                      </span>
                      {planogram.number && planogram.changed ? <span className="font-medium text-amber-700 dark:text-amber-400">{t("changedUnpublished")}</span> : null}
                    </span>
                  </Link>
                )
              })}
            </div>
          ) : (
            <section className="rounded-xl border border-border bg-card p-6 sm:p-8">
              <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
              <ol className="mt-4 grid gap-4 text-sm md:grid-cols-3">
                {(["emptyStep1", "emptyStep2", "emptyStep3"] as const).map((key, index) => (
                  <li key={key} className="flex gap-3"><span className="font-semibold tabular-nums">{index + 1}.</span><span>{t(key)}</span></li>
                ))}
              </ol>
              <Button variant="outline" className="mt-6" disabled={busy} onClick={() => void sample("POST")}>{busy ? t("sampleAdding") : t("sampleAdd")}</Button>
            </section>
          )}
          {home.hasSample ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => void sample("DELETE")}>{t("sampleRemove")}</Button> : null}
        </>
      ) : null}
      <NewPlanogramDialog open={naming} sections={[...new Set([...sections, ...(home?.products ?? []).flatMap((product) => [product.category, product.brand].filter((value): value is string => Boolean(value)))])]} onOpenChange={setNaming} onCreated={(id) => router.push(`/mtm/planograms/${id}`)} />
    </div>
  )
}

function NewPlanogramDialog({ open, sections, onOpenChange, onCreated }: { open: boolean; sections: string[]; onOpenChange: (open: boolean) => void; onCreated: (id: string) => void }) {
  const t = useTranslations("mtmPlanograms")
  const [name, setName] = useState("")
  const [section, setSection] = useState("")
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setName(""); setSection(""); setProblem("") } }, [open])
  async function create() {
    if (!name.trim()) return setProblem(t("nameRequired"))
    setBusy(true)
    const answer = await planogramRequest<{ id: string }>("", "POST", { name: name.trim(), section: section.trim() || null })
    setBusy(false)
    if (!answer.ok) return setProblem(t(refusalKey(answer)))
    onCreated(answer.data.id)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} widthClassName="max-w-md">
      <form onSubmit={(event) => { event.preventDefault(); void create() }}>
        <DialogHeader><DialogTitle>{t("new")}</DialogTitle></DialogHeader>
        <DialogContent className="space-y-2">
          <Label htmlFor="planogram-name">{t("name")}</Label>
          <Input id="planogram-name" data-dialog-initial-focus="" value={name} maxLength={120} placeholder={t("namePlaceholder")} onChange={(event) => { setName(event.target.value); setProblem("") }} aria-invalid={Boolean(problem)} />
          {problem ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{problem}</p> : null}
          <Label htmlFor="planogram-new-section" className="pt-2">{t("section")}</Label>
          <Input id="planogram-new-section" value={section} maxLength={60} list="planogram-new-sections" placeholder={t("sectionPlaceholder")} onChange={(event) => setSection(event.target.value)} />
          <datalist id="planogram-new-sections">{sections.map((value) => <option key={value} value={value} />)}</datalist>
          <p className="text-sm text-muted-foreground">{t("sectionHint")}</p>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
          <Button type="submit" disabled={busy}>{t("create")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
