"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ChevronRight } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { mtmChipClass } from "@/components/mtm/calm-classes"
import { PhotoThumbnailImg } from "@/components/mtm/photo-thumbnail-img"
import { PercentBar } from "@/components/mtm/planogram/percent-bar"
import { PhotoBoard } from "@/components/mtm/planogram/photo-board"
import { announcePlanogramQueueChanged, planogramRequest, refusalKey, type CheckItem, type WaitingPhoto } from "@/components/mtm/planogram/planogram-client"
import { PackPicture, ShelfRack } from "@/components/mtm/planogram/shelf-rack"
import { Stepper } from "@/components/mtm/planogram/stepper"
import { useDayTime } from "@/components/mtm/planogram/use-day-time"
import { mtmPhotoThumbnailUrl } from "@/lib/mtm/photo-thumbnail-url"
import { START_CORNERS, type PhotoFrame } from "@/lib/mtm/planogram/photo-frame"
import { MARK_TYPES, newMark, ownShare, placeAt, scoreOf, type Mark, type Marks, type MarkType, type ShelfCount } from "@/lib/mtm/planogram/shelf"

const MARK_TEXT: Record<MarkType, string> = { MISSING: "text-red-700 dark:text-red-400", FEW: "text-amber-700 dark:text-amber-400", OTHER: "text-blue-700 dark:text-blue-400" }
const REASONS = ["PHOTO_DARK", "SHELF_CUT", "FILL_GAPS"] as const
type Reason = (typeof REASONS)[number]

const itemKey = (item: { planogramId: string; customerId: string }) => `${item.planogramId}:${item.customerId}`

/** The waiting photos one after another: the address says which one, so «back» and a sent link work. */
export function CheckView({ planogramId, customerId, onResults, onChecked }: { planogramId: string | null; customerId: string | null; onResults: () => void; onChecked: () => void }) {
  const t = useTranslations("mtmPlanograms")
  const router = useRouter()
  const [queue, setQueue] = useState<WaitingPhoto[] | null>(null)
  const [item, setItem] = useState<CheckItem | null>(null)
  const [failure, setFailure] = useState("")

  const show = useCallback((next: WaitingPhoto | null) => {
    router.replace(next ? `/mtm/planograms?tab=check&planogram=${next.planogramId}&store=${next.customerId}` : "/mtm/planograms?tab=check", { scroll: false })
  }, [router])
  const read = useCallback(async () => {
    const answer = await planogramRequest<{ queue: WaitingPhoto[] }>("/checks")
    if (!answer.ok) return setFailure(refusalKey(answer))
    setFailure("")
    setQueue(answer.data.queue)
  }, [])
  useEffect(() => { void read() }, [read])

  const current = queue?.find((row) => row.planogramId === planogramId && row.customerId === customerId) ?? queue?.[0] ?? null
  const currentKey = current ? itemKey(current) : ""
  useEffect(() => {
    if (!current) return setItem(null)
    let alive = true
    setItem(null)
    void planogramRequest<CheckItem>(`/checks/item?planogramId=${current.planogramId}&customerId=${current.customerId}`).then((answer) => {
      if (!alive) return
      if (answer.ok) return setItem(answer.data)
      // Somebody else looked at it meanwhile: the list is read again, without it.
      if (answer.status === 404) return void read()
      setFailure(refusalKey(answer))
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the waiting store, not its object
  }, [currentKey, read])

  if (failure) {
    return <div className="rounded-xl border border-border bg-card p-6 text-sm"><p>{t(failure)}</p><Button variant="outline" className="mt-3" onClick={() => void read()}>{t("retry")}</Button></div>
  }
  if (queue && !queue.length) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <h2 className="text-lg font-semibold">{t("allChecked")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("allCheckedHint")}</p>
        <Button variant="outline" className="mt-5" onClick={onResults}>{t("seeResults")}</Button>
      </div>
    )
  }
  if (!queue || !item || !current) return <div className="h-[32rem] animate-pulse rounded-xl bg-muted motion-reduce:animate-none" aria-busy="true" />

  const index = queue.findIndex((row) => itemKey(row) === currentKey)
  const after = queue.length > 1 ? queue[(index + 1) % queue.length] : null
  return (
    <Check
      key={`${currentKey}:${item.photoId}`}
      item={item}
      position={index + 1}
      total={queue.length}
      onNext={after ? () => show(after) : null}
      onGone={() => void read()}
      onDone={() => {
        const rest = queue.filter((row) => itemKey(row) !== currentKey)
        setQueue(rest)
        show(rest.length ? rest[index % rest.length] : null)
        announcePlanogramQueueChanged()
        onChecked()
      }}
    />
  )
}

function Check({ item, position, total, onNext, onDone, onGone }: { item: CheckItem; position: number; total: number; onNext: (() => void) | null; onDone: () => void; onGone: () => void }) {
  const t = useTranslations("mtmPlanograms")
  const dayTime = useDayTime()
  const { shelves, widthMm } = item.version
  const [photoId, setPhotoId] = useState(item.photoId)
  const [frame, setFrame] = useState<PhotoFrame | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  // Where the agent checked the shelf himself, the office starts from his answer.
  const [marks, setMarks] = useState<Marks>(item.agentMarks ?? {})
  const [selected, setSelected] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [fixing, setFixing] = useState(false)
  const [reasons, setReasons] = useState<Reason[]>([])
  const [note, setNote] = useState("")
  const [count, setCount] = useState<ShelfCount | null>(null)
  const [problem, setProblem] = useState("")
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const requestKey = useRef("")
  const panel = useRef<HTMLElement>(null)
  // On a phone the answers stand under the picture that was pressed.
  useEffect(() => { if (selected) panel.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }) }, [selected])

  const photo = item.photos.find((row) => row.id === photoId) ?? item.photos[0]
  const products = useMemo(() => Object.fromEntries(shelves.flatMap((shelf) => shelf.items.map((place) => [place.productId, place]))), [shelves])
  const score = scoreOf(shelves, marks)
  const share = ownShare(score.present, count)
  const recount = (next: ShelfCount | null) => { requestKey.current = ""; setCount(next) }
  const place = selected ? placeAt(shelves, selected) : null
  const mark = selected ? marks[selected] : undefined
  const marked = Object.entries(marks)

  const said = (key: string, value: Mark) => {
    const facings = placeAt(shelves, key)!.facings
    if (value.type === "MISSING") return t("marks.MISSING")
    if (value.type === "FEW") return t("marks.fewOf", { planned: facings, present: value.present })
    return facings > 1 ? t("marks.otherOf", { count: facings - value.present }) : t("marks.OTHER")
  }
  const label = (key: string) => {
    const at = placeAt(shelves, key)!
    return `${t("placeLabel", { name: at.name, count: at.facings })}${marks[key] ? `, ${said(key, marks[key])}` : ""}`
  }
  function set(key: string, next: Mark | null) {
    setProblem("")
    requestKey.current = ""
    setMarks((now) => {
      const rest = { ...now }
      delete rest[key]
      return next ? { ...rest, [key]: next } : rest
    })
  }

  async function send(action: "ACCEPT" | "FIX" | "SKIP") {
    if (action === "FIX" && !reasons.length && !note.trim() && !marked.length) return setProblem(t("refusals.MTM_PLANOGRAM_CHECK_NOTHING_TO_FIX"))
    // The same press repeated after a lost answer is the same check, not a second one.
    requestKey.current ||= crypto.randomUUID()
    setBusy(true)
    const answer = await planogramRequest<{ percent: number; taskId: string | null }>("/checks", "POST", {
      requestKey: `${action}-${requestKey.current}`, planogramId: item.planogramId, customerId: item.customerId, versionId: item.version.id, visitId: item.visitId,
      newestPhotoId: item.photoId, photoId: photo.id, marks, ...(frame ? { frame } : {}), ...(count ? { share: count } : {}), action, reasons: action === "FIX" ? reasons : [], note: action === "FIX" ? note : null,
    })
    setBusy(false)
    if (answer.ok) {
      toast.success(action === "FIX" ? t("fixSent", { name: item.agentName }) : action === "ACCEPT" ? t("accepted", { store: item.customerName }) : t("skipped"))
      return onDone()
    }
    if (answer.code === "MTM_PLANOGRAM_CHECK_NOT_WAITING") {
      toast.message(t("refusals.MTM_PLANOGRAM_CHECK_NOT_WAITING"))
      return onGone()
    }
    setProblem(t(refusalKey(answer)))
  }

  return (
    <div className="space-y-4">
      {total > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground tabular-nums">{t("position", { position, total })}</p>
          {onNext ? <Button variant="outline" onClick={onNext}>{t("nextPhoto")}<ChevronRight aria-hidden="true" /></Button> : null}
        </div>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_18rem]">
        <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
          <div>
            <h2 className="text-base font-semibold">{item.customerName}</h2>
            <p className="text-sm text-muted-foreground">{item.agentName}, {dayTime(photo.createdAt)}</p>
          </div>
          {missing ? <p className="rounded-lg bg-muted p-8 text-center text-sm">{t("photoFileMissing")}</p> : (
            <PhotoBoard
              url={photo.url} alt={t("photoOf", { store: item.customerName })} shelves={shelves} widthMm={widthMm} frame={frame} adjusting={adjusting} marks={marks} selected={selected} hovered={hovered} placeLabel={label}
              onFrame={setFrame} onPlace={(key) => setSelected(selected === key ? null : key)} onHover={setHovered} onMissing={() => setMissing(true)}
            />
          )}
          {adjusting ? <p className="text-sm">{t("frameHow")}</p> : null}
          <div className="flex flex-wrap gap-2">
            {adjusting ? <Button variant="outline" onClick={() => setAdjusting(false)}>{t("frameDone")}</Button>
              : <Button variant="outline" disabled={missing} onClick={() => { setFrame((now) => now ?? { corners: START_CORNERS, lines: item.lines }); setAdjusting(true) }}>{frame ? t("frameAgain") : t("framePut")}</Button>}
            {frame ? <Button variant="ghost" onClick={() => { setFrame(null); setAdjusting(false) }}>{t("frameRemove")}</Button> : null}
            <Button variant="ghost" asChild><a href={photo.url} target="_blank" rel="noreferrer">{t("openPhoto")}</a></Button>
          </div>
          {item.photos.length > 1 ? (
            <div>
              <h3 className="text-sm font-medium">{t("visitPhotos", { count: item.photos.length })}</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {item.photos.map((row, number) => (
                  <button key={row.id} type="button" aria-pressed={row.id === photo.id} aria-label={[t("photoNumber", { number: number + 1 }), row.stage ? t(`stage.${row.stage}`) : ""].filter(Boolean).join(", ")} onClick={() => { setPhotoId(row.id); setFrame(null); setAdjusting(false); setMissing(false) }} className={`overflow-hidden rounded-md border-2 ${row.id === photo.id ? "border-foreground" : "border-transparent"}`}>
                    <PhotoThumbnailImg src={mtmPhotoThumbnailUrl(row.url, 240)} alt="" className="h-16 w-14 bg-muted object-cover" />
                    {row.stage ? <span className="block bg-card py-0.5 text-center text-xs font-medium">{t(`stage.${row.stage}`)}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
          <div>
            <h2 className="text-base font-semibold">{t("shouldBe")}</h2>
            <p className="text-sm text-muted-foreground">{item.version.name}</p>
          </div>
          <ShelfRack
            shelves={shelves} widthMm={widthMm} products={products} counts marks={marks} selected={selected} hovered={hovered} className="mx-auto max-h-[40rem] w-full"
            label={t("rackLabel", { name: item.version.name })} placeLabel={(key) => label(key)} onPlace={(key) => setSelected(selected === key ? null : key)} onHover={setHovered}
          />
        </section>

        <aside ref={panel} className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 lg:col-span-2 xl:col-span-1">
          {place && selected ? (
            <div className="space-y-3 border-b border-border pb-4">
              <div className="flex items-center gap-3">
                <PackPicture imageId={place.imageId} className="h-14 w-10 shrink-0" />
                <div className="min-w-0"><h3 className="text-sm font-semibold">{place.name}</h3><p className="text-sm text-muted-foreground">{t("facingCount", { count: place.facings })}</p></div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant={mark ? "outline" : "selected"} aria-pressed={!mark} className="px-2" onClick={() => set(selected, null)}>{t("inPlace")}</Button>
                {MARK_TYPES.filter((type) => type !== "FEW" || place.facings > 1).map((type) => (
                  <Button key={type} variant={mark?.type === type ? "selected" : "outline"} aria-pressed={mark?.type === type} className="px-2" onClick={() => set(selected, newMark(type, place.facings))}>{t(`marks.${type}`)}</Button>
                ))}
              </div>
              {mark && mark.type !== "MISSING" && place.facings > 1 ? (
                <Stepper
                  label={t("standsThere")} value={mark.present} less={t("fewer")} more={t("more")} canLess={mark.present > (mark.type === "FEW" ? 1 : 0)} canMore={mark.present < place.facings - 1}
                  onStep={(by) => set(selected, { ...mark, present: mark.present + by })}
                />
              ) : null}
              <Button variant="ghost" className="w-full" onClick={() => setSelected(null)}>{t("done")}</Button>
            </div>
          ) : null}

          <div>
            <p className="flex flex-wrap items-baseline gap-x-3"><span className="text-4xl font-bold tabular-nums">{score.percent} %</span>{item.previous ? <span className="text-sm text-muted-foreground">{t("before", { percent: item.previous.percent })}</span> : null}</p>
            <p className="mt-1 text-sm text-muted-foreground tabular-nums">{t("facingsPresent", { present: score.present, expected: score.expected })}</p>
            <PercentBar percent={score.percent} className="mt-2" />
            {item.agentPercent != null ? <p className="mt-2 text-sm">{t("agentSaid", { name: item.agentName, percent: item.agentPercent })}</p> : null}
          </div>
          {marked.length ? (
            <ul className="space-y-2 text-sm">
              {marked.map(([key, value]) => (
                <li key={key}>
                  <button type="button" onClick={() => setSelected(key)} onPointerEnter={() => setHovered(key)} onPointerLeave={() => setHovered(null)} className="flex w-full items-center gap-3 rounded-lg text-left hover:bg-muted">
                    <PackPicture imageId={placeAt(shelves, key)!.imageId} className="h-11 w-8 shrink-0" />
                    <span className="min-w-0"><span className="block font-medium">{placeAt(shelves, key)!.name}</span><span className={`block font-medium ${MARK_TEXT[value.type]}`}>{said(key, value)}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : !selected ? <p className="text-sm">{t("markHow")}</p> : null}

          <div className="border-t border-border pt-4">
            {count ? (
              <div className="space-y-3">
                <p className="flex items-baseline justify-between gap-3"><span className="text-sm font-medium">{t("share")}</span><span className="text-xl font-bold tabular-nums">{share === null ? "—" : `${share} %`}</span></p>
                {(["rival", "extraOwn"] as const).map((key) => (
                  <Stepper
                    key={key} label={t(`count.${key}`)} value={count[key]} less={t("fewer")} more={t("more")} canLess={count[key] > 0} canMore={count[key] < 2000}
                    onStep={(by) => recount({ ...count, [key]: count[key] + by })} onType={(value) => recount({ ...count, [key]: Math.min(2000, Math.round(value)) })}
                  />
                ))}
                <Button variant="ghost" className="w-full" onClick={() => recount(null)}>{t("countNot")}</Button>
              </div>
            ) : (
              <Button variant="outline" className="w-full" onClick={() => recount({ rival: 0, extraOwn: 0 })}>{t("countShare")}</Button>
            )}
          </div>

          {problem ? <p role="alert" className="border-l-4 border-red-600 pl-3 text-sm font-medium">{problem}</p> : null}
          {fixing ? (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold">{t("whatToTell")}</h3>
              <div className="flex flex-wrap gap-1.5">
                {REASONS.map((reason) => {
                  const on = reasons.includes(reason)
                  return <button key={reason} type="button" aria-pressed={on} onClick={() => { requestKey.current = ""; setProblem(""); setReasons(on ? reasons.filter((row) => row !== reason) : [...reasons, reason]) }} className={`min-h-9 rounded-full border px-3 text-sm ${mtmChipClass(on)}`}>{t(`reasons.${reason}`)}</button>
                })}
              </div>
              <Textarea value={note} rows={3} maxLength={1000} aria-label={t("whatToTell")} placeholder={t("notePlaceholder")} onChange={(event) => { requestKey.current = ""; setProblem(""); setNote(event.target.value) }} />
              {reasons.some((reason) => reason !== "FILL_GAPS") ? <p className="text-sm text-muted-foreground">{t("photoNotCounted")}</p> : null}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => { setFixing(false); setProblem("") }}>{t("cancel")}</Button>
                <Button disabled={busy} onClick={() => void send("FIX")}>{t("send")}</Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-2">
              <Button disabled={busy} onClick={() => void send("ACCEPT")}>{t("accept")}</Button>
              <Button variant="outline" disabled={busy} onClick={() => { setFixing(true); setProblem("") }}>{t("askFix")}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => void send("SKIP")}>{t("notThisShelf")}</Button>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
