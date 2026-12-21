"use client"

/** «Məhsulun tərkibi» — what the workshop makes, of what and by which stages, with its versions. */
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Archive, ImagePlus, Layers3, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { Input } from "@/components/ui/input"
import { HourlyRate } from "@/components/manufacturing/hourly-rate"
import { SpecEditor } from "@/components/manufacturing/spec-editor"
import type { SpecListItem } from "@/components/manufacturing/types"
import { Chip, DrawingPicture, useWorkshopText, workshopRequest, type Drawing } from "@/components/manufacturing/workshop"
import { mayManageProduction, seesProductionCosts } from "@/lib/manufacturing/access"
import { costOf, materialLineCost, type Recipe } from "@/lib/manufacturing/recipe"
import { cn } from "@/lib/utils"

interface Spec {
  id: string; name: string; unit: string | null; currency: string; version: number; archived: boolean; drawing: Drawing | null
  recipe: Recipe; assignees: Record<string, string | null>
  versions: { version: number; reason: string | null; createdAt: string; by: string | null }[]
}

export default function SpecsPage() {
  const t = useTranslations("manufacturing.specs")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const router = useRouter()
  const params = useSearchParams()
  const role = (useSession().data?.user as { role?: string } | undefined)?.role ?? ""
  const manage = mayManageProduction(role)
  const costs = seesProductionCosts(role)
  const creating = manage && params.get("new") === "1"
  const wanted = params.get("id")

  const [archive, setArchive] = useState(false)
  const [list, setList] = useState<SpecListItem[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState("")
  const [opened, setOpened] = useState<{ spec: Spec; hourlyRate: number | null } | null>(null)
  const [editing, setEditing] = useState(false)
  const dirty = useRef(false)
  const setDirty = useCallback((value: boolean) => { dirty.current = value }, [])

  const loadList = useCallback(async () => {
    try {
      const data = await workshopRequest<{ specs: SpecListItem[] }>(`/specs${archive ? "?archived=1" : ""}`)
      setList(data.specs)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [archive])
  useEffect(() => { void loadList() }, [loadList])

  const selected = creating ? null : wanted ?? list?.[0]?.id ?? null
  const reads = useRef(0)
  const loadSpec = useCallback(async (id: string) => {
    const read = ++reads.current
    try {
      const data = await workshopRequest<{ spec: Spec; hourlyRate: number | null }>(`/specs/${id}`)
      if (read === reads.current) setOpened(data)
    } catch (error) {
      if (read === reads.current) { setOpened(null); toast.error(say.problem(error)) }
    }
  }, [say])
  useEffect(() => { if (selected) void loadSpec(selected) }, [selected, loadSpec])

  /** What is typed and not saved is not thrown away without a question. */
  const leave = (go: () => void) => {
    if (dirty.current && !window.confirm(t("leave"))) return
    dirty.current = false
    setEditing(false)
    go()
  }
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [])

  const fold = (text: string) => text.toLocaleLowerCase("az")
  const shown = list?.filter((spec) => fold(spec.name).includes(fold(query.trim()))) ?? []
  const open = (id: string) => leave(() => router.replace(`/manufacturing/specs?id=${id}`, { scroll: false }))
  const spec = opened && opened.spec.id === selected ? opened.spec : null
  const blank = list !== null && list.length === 0 && !archive && !creating
  // The very first product is written with nothing to choose from: an empty list beside it only says «not found».
  const first = creating && list?.length === 0

  return (
    <div className="mx-auto w-full max-w-[1280px] flex-1 space-y-5 p-4 pb-16 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Layers3 className="mt-1 h-7 w-7 shrink-0 text-orange-600" aria-hidden />
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{t("title")} <HelpButton slug="manufacturing-specs" variant="label" /></h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {costs && <HourlyRate onSaved={() => { if (selected) void loadSpec(selected) }} />}
          {manage && !creating && !blank && <Button onClick={() => leave(() => router.replace("/manufacturing/specs?new=1", { scroll: false }))}><Plus />{t("new")}</Button>}
        </div>
      </div>

      {list === null ? (
        failed ? <p className="rounded-xl border border-dashed p-10 text-center text-sm">{tc("loadFailed")}</p> : <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : blank ? (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-semibold">{t("empty")}</p>
          <p className="mx-auto mt-1 max-w-[60ch] text-sm text-muted-foreground">{t("emptyHint")}</p>
          {manage && <Button className="mt-4" onClick={() => router.replace("/manufacturing/specs?new=1")}><Plus />{t("new")}</Button>}
        </div>
      ) : (
        <div className={cn("grid items-start gap-4", !first && "min-[56.25rem]:grid-cols-[290px_minmax(0,1fr)]")}>
          <div className={cn("min-w-0 space-y-2", (creating || editing) && "max-[56.24rem]:hidden", first && "hidden")}>
            {(list.length > 7 || query) && <Input type="search" aria-label={t("search")} placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} />}
            <ul className="overflow-hidden rounded-xl border bg-card">
              {shown.map((item) => (
                <li key={item.id} className="border-b last:border-0">
                  <button type="button" aria-current={item.id === selected ? "true" : undefined} onClick={() => open(item.id)} className={cn("flex w-full items-center gap-3 p-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", item.id === selected && "bg-orange-50 dark:bg-orange-950/30")}>
                    <DrawingPicture drawing={item.drawing} name="" className="h-11 w-14 shrink-0 rounded-md" />
                    <span className="min-w-0"><b className="block text-sm leading-snug">{item.name}</b><span className="text-[13px] text-muted-foreground">{tc("version", { version: item.version })}</span></span>
                  </button>
                </li>
              ))}
              {shown.length === 0 && <li className="p-5 text-center text-sm text-muted-foreground">{archive && !query ? t("archiveEmpty") : t("notFound")}</li>}
            </ul>
            <Button size="sm" variant="ghost" onClick={() => leave(() => { setArchive(!archive); setList(null); router.replace("/manufacturing/specs", { scroll: false }) })}><Archive />{archive ? t("showActive") : t("showArchive")}</Button>
          </div>

          <div className="min-w-0">
            {creating ? (
              <SpecEditor
                key="new" costs={costs} hourlyRate={null} onDirty={setDirty}
                onCancel={() => leave(() => router.replace("/manufacturing/specs", { scroll: false }))}
                onSaved={(id) => { dirty.current = false; void loadList(); router.replace(`/manufacturing/specs?id=${id}`, { scroll: false }) }}
              />
            ) : !spec ? (
              selected && <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            ) : (
              <>
                <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <h2 className="min-w-0 flex-1 basis-56 text-xl font-bold leading-snug">{spec.name} <Chip tint={editing ? "wait" : "ok"} className="ml-1 align-middle">{tc("version", { version: editing ? spec.version + 1 : spec.version })}{editing && ` · ${t("draft")}`}</Chip></h2>
                  {manage && !editing && !spec.archived && <Button variant="outline" onClick={() => setEditing(true)}><Pencil />{t("newVersion")}</Button>}
                </div>
                {spec.archived && <p className="mb-4 rounded-lg bg-muted px-4 py-3 text-sm">{t("archived")}</p>}
                {editing
                  ? <SpecEditor key={spec.id + spec.version} spec={spec} costs={costs} hourlyRate={opened!.hourlyRate} onDirty={setDirty} onCancel={() => leave(() => undefined)} onSaved={(id) => { dirty.current = false; setEditing(false); void loadSpec(id); void loadList() }} />
                  : <SpecView spec={spec} costs={costs} hourlyRate={opened!.hourlyRate} manage={manage} onChanged={() => { void loadSpec(spec.id); void loadList() }} />}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function SpecView({ spec, costs, hourlyRate, manage, onChanged }: { spec: Spec; costs: boolean; hourlyRate: number | null; manage: boolean; onChanged: () => void }) {
  const t = useTranslations("manufacturing.specs")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const minutes = spec.recipe.stages.reduce((sum, stage) => sum + stage.minutes, 0)
  const cost = costOf({ materials: spec.recipe.materials, minutes, hourlyRate })

  async function run(path: string, method: string, body?: unknown) {
    setBusy(true)
    try {
      await workshopRequest(`/specs/${spec.id}${path}`, { method, ...(body === undefined ? {} : { body }) })
      onChanged()
    } catch (error) {
      toast.error(say.problem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-xl border bg-card">
        <h3 className="px-4 pb-3 pt-4 text-[17px] font-bold">{t("materials")}</h3>
        {spec.recipe.materials.length === 0 ? <p className="border-t px-4 py-4 text-sm text-muted-foreground">{t("noMaterials")}</p> : (
          <ul>
            {spec.recipe.materials.map((material, index) => (
              <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-t px-4 py-3 sm:grid-cols-[minmax(0,1fr)_120px_100px_130px]">
                <span className="min-w-0"><b className="break-words">{material.name}</b>{material.wastePct > 0 && <span className="block text-[13px] text-muted-foreground">{t("wasteOf", { pct: say.amount(material.wastePct) })}</span>}</span>
                <span className="text-right tabular-nums sm:text-left">{say.amount(material.quantity, material.unit)}</span>
                {costs && <><span className="text-[13px] tabular-nums text-muted-foreground sm:text-right sm:text-sm">{say.money(material.unitCost)}</span><b className="text-right tabular-nums">{say.money(materialLineCost(material), spec.currency)}</b></>}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap justify-between gap-2 border-t px-4 py-3 text-sm">
          <span>{costs ? t("totals", { materials: say.money(cost.materials, spec.currency), time: say.time(minutes) }) : t("totalsPlain", { time: say.time(minutes) })}</span>
          {costs && cost.total !== null && <b>{t("costOfOne", { cost: say.money(cost.total, spec.currency) })}</b>}
        </div>
      </section>

      <section className="rounded-xl border bg-card">
        <h3 className="px-4 pb-3 pt-4 text-[17px] font-bold">{t("stages")}</h3>
        <ol>
          {spec.recipe.stages.map((stage, index) => (
            <li key={index} className="grid grid-cols-[30px_minmax(0,1fr)_auto] items-center gap-x-3 border-t px-4 py-3 sm:grid-cols-[30px_minmax(0,1fr)_120px_160px]">
              <span className="grid size-[30px] place-items-center rounded-full bg-muted text-sm font-bold text-muted-foreground">{index + 1}</span>
              <b className="min-w-0 break-words">{stage.name}</b>
              <span className="text-right text-sm tabular-nums sm:text-left">{stage.minutes > 0 ? say.time(stage.minutes) : "—"}</span>
              <span className="col-start-2 text-sm text-muted-foreground sm:col-start-auto sm:text-right">{(stage.assigneeId && spec.assignees[stage.assigneeId]) || tc("nobody")}</span>
            </li>
          ))}
        </ol>
      </section>

      {(spec.drawing || manage) && (
        <section className="rounded-xl border bg-card p-4">
          <h3 className="text-[17px] font-bold">{t("drawing")}</h3>
          <div className="mt-3 flex flex-wrap items-start gap-4">
            {spec.drawing && <a href={spec.drawing.url} target="_blank" rel="noopener" aria-label={tc("openDrawing")}><DrawingPicture drawing={spec.drawing} name={spec.name} className="h-40 w-56 max-w-full rounded-lg border p-2" /></a>}
            {manage && (
              <div className="min-w-0 flex-1 basis-56">
                <div className="flex flex-wrap gap-2">
                  <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ""
                    if (!file) return
                    const form = new FormData()
                    form.set("file", file)
                    void run("/drawing", "PUT", form)
                  }} />
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => picker.current?.click()}>{busy ? <Loader2 className="animate-spin" /> : <ImagePlus />}{spec.drawing ? t("replaceDrawing") : t("addDrawing")}</Button>
                  {spec.drawing && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("/drawing", "DELETE")}><Trash2 />{t("removeDrawing")}</Button>}
                </div>
                <p className="mt-2 text-[13px] text-muted-foreground">{t("drawingHint")}</p>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="rounded-xl border bg-card p-4">
        <h3 className="text-[17px] font-bold">{t("versions")}</h3>
        <ol className="mt-3 grid gap-2.5 text-sm">
          {spec.versions.map((version) => (
            <li key={version.version} className="grid gap-x-4 sm:grid-cols-[100px_minmax(0,1fr)]">
              <span className="text-[13px] tabular-nums text-muted-foreground">{say.day(version.createdAt)}</span>
              <span><b>{t("versionLine", { version: version.version })}</b> {version.reason ?? t("first")}{version.by && <span className="text-muted-foreground"> · {version.by}</span>}</span>
            </li>
          ))}
        </ol>
      </section>

      {manage && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("", "PATCH", { archived: !spec.archived })}><Archive />{spec.archived ? t("restore") : t("archive")}</Button>}
    </div>
  )
}
