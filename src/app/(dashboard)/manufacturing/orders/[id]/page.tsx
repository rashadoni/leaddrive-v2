"use client"

/**
 * One order of the workshop (docs/module-plans/manufacturing.md). On top stands the single thing it
 * needs now; below — stages, materials, cost (for those who see it), history.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Ban, Check, Clock, FileText, Loader2, Pencil, Play, ShoppingCart, TriangleAlert, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { Hint } from "@/components/hint"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { FinishDialog } from "@/components/manufacturing/finish-dialog"
import { OrderCost } from "@/components/manufacturing/order-cost"
import { OrderHistory, type OrderEvent } from "@/components/manufacturing/order-history"
import { HandedOver, HandOver, leftToHand, MaterialOnStock, PieceCost, StagesDone, useOrderStand, type Stand } from "@/components/manufacturing/order-warehouse"
import type { WorkshopMaterial, WorkshopOrder, WorkshopPerson, WorkshopStage } from "@/components/manufacturing/types"
import { Chip, DrawingPicture, StatusChip, useWorkshopText, WorkshopError, workshopRequest } from "@/components/manufacturing/workshop"
import { withUnit } from "@/components/erp/production-parts"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import { cn } from "@/lib/utils"

interface Card {
  order: WorkshopOrder
  events: OrderEvent[]
  may: { manage: boolean; deliver: boolean; askPurchasing: boolean; openDeal: boolean; openRequest: boolean }
  me: string | null
}

export default function ProductionOrderPage() {
  const { id } = useParams<{ id: string }>()
  const t = useTranslations("manufacturing.order")
  const tc = useTranslations("manufacturing.common")
  const tn = useTranslations("manufacturing.next")
  const say = useWorkshopText()
  const [card, setCard] = useState<Card | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [people, setPeople] = useState<WorkshopPerson[]>([])
  const [tab, setTab] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [finishing, setFinishing] = useState<WorkshopStage | null>(null)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const next = await workshopRequest<Card>(`/orders/${id}`)
      if (read !== reads.current) return
      setCard(next)
      setFailed(null)
    } catch (error) {
      if (read === reads.current) setFailed(say.problem(error))
    }
  }, [id, say])
  useEffect(() => {
    void load()
    return startVisibleInterval(() => void load(), 60_000)
  }, [load])
  const stand = useOrderStand(id, card)
  const manage = card?.may.manage ?? false
  useEffect(() => {
    if (manage) workshopRequest<{ people: WorkshopPerson[] }>("/people").then((data) => setPeople(data.people)).catch(() => undefined)
  }, [manage])

  /** Every press of the card: one at a time, the card is read again whatever the answer. */
  async function run(path: string, method: string, body: unknown, done?: (data: Record<string, unknown>) => void): Promise<boolean> {
    if (busy) return false
    setBusy(true)
    try {
      const data = await workshopRequest<Record<string, unknown>>(`/orders/${id}${path}`, { method, body })
      done?.(data)
      return true
    } catch (error) {
      if (error instanceof WorkshopError && error.code === "MINUTES_REQUIRED") {
        const stageId = path.split("/").at(-1)
        setFinishing(card?.order.stages.find((stage) => stage.id === stageId) ?? null)
      } else toast.error(say.problem(error))
      return false
    } finally {
      await load()
      setBusy(false)
    }
  }
  const onStage = (stageId: string, body: Record<string, unknown>) => run(`/stages/${stageId}`, "PATCH", body)
  const act = (body: Record<string, unknown>, done?: (data: Record<string, unknown>) => void) => run("/actions", "POST", body, done)

  if (!card) {
    return (
      <div className="flex-1 p-4 md:p-6">
        <BackLink label={t("back")} />
        {failed ? <p className="mt-6 rounded-xl border border-dashed p-10 text-center text-sm">{failed}</p> : <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
      </div>
    )
  }
  const { order, may } = card
  const open = order.status === "planned" || order.status === "in_work" || order.status === "ready"
  const missing = order.materials.filter((material) => material.state !== "have").length
  const done = order.stages.filter((stage) => stage.status === "done").length
  const customer = order.customerName ?? order.deal?.name
  // Ready and not handed over yet: what matters now is the materials, the stages stand in a row above (card 047a).
  const handing = order.status === "ready" && Boolean(leftToHand(stand))

  return (
    <div className="mx-auto w-full max-w-[1280px] flex-1 p-4 pb-16 md:p-6" data-testid="production-order">
      <BackLink label={t("back")} />
      <div className="mt-2 flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="text-balance text-2xl font-bold leading-tight tracking-tight">{order.name}, {say.pieces(order.quantity, order.unit)}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{order.number}{customer ? ` · ${customer}` : ""}</p>
          <MadeThrough type="production_order" id={order.id} className="mt-2" />
        </div>
        <StatusChip status={order.status} />
        <Chip tint={order.daysLate > 0 ? "bad" : "neutral"}><Clock aria-hidden />{say.day(order.dueDate)}{order.daysLate > 0 && ` · ${tc("late", { count: order.daysLate })}`}</Chip>
      </div>

      {handing && <StagesDone order={order} />}
      <div className="mt-4 grid items-start gap-4 min-[68.75rem]:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <NextStep
            card={card}
            stand={stand}
            busy={busy}
            onAct={(body) => void act(body, (data) => {
              if (body.action === "ask_materials") toast.success(tn("asked", { number: (data.request as { number: string }).number }))
            })}
            onStart={(stageId) => void onStage(stageId, { action: "start" })}
            onFinish={(stageId) => void onStage(stageId, { action: "finish" })}
            onMaterials={() => setTab("materials")}
          />
          {/* Its rows fit themselves to this card, not to the window: the menu and the details beside it take their share. */}
          <section className="@container rounded-xl border bg-card">
            <Tabs value={tab || (handing ? "materials" : "stages")} onValueChange={setTab}>
              <div className="border-b p-2.5">
                <TabsList className="justify-start">
                  <TabsTrigger value="stages">{t("tabStages")} <span className="ml-1.5 text-muted-foreground">{done}/{order.stages.length}</span></TabsTrigger>
                  <TabsTrigger value="materials">{t("tabMaterials")} {missing > 0 ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-xs font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">{missing}</span> : order.materials.length > 0 && <Check className="ml-1.5 size-4 text-emerald-700 dark:text-emerald-400" aria-hidden />}</TabsTrigger>
                  {order.cost && <TabsTrigger value="cost">{t("tabCost")}</TabsTrigger>}
                  <TabsTrigger value="history">{t("tabHistory")}</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="stages" className="mt-0">
                <Stages card={card} people={people} busy={busy} open={open} onStage={(stageId, body) => void onStage(stageId, body)} />
              </TabsContent>
              <TabsContent value="materials" className="mt-0">
                <Materials card={card} stand={stand} busy={busy} open={open} onState={(materialId, state) => void run(`/materials/${materialId}`, "PATCH", { state })} />
              </TabsContent>
              {order.cost && <TabsContent value="cost" className="mt-0"><OrderCost cost={order.cost} actualMinutes={order.actualMinutes} spent={stand?.sums ? stand.reports.reduce((sum, one) => sum + Number(one.spent ?? 0), 0) : 0} /></TabsContent>}
              <TabsContent value="history" className="mt-0"><OrderHistory events={card.events} /></TabsContent>
            </Tabs>
          </section>
        </div>

        <div className="space-y-4">
        <aside className="overflow-hidden rounded-xl border bg-card">
          {order.drawing?.image && <a href={order.drawing.url} target="_blank" rel="noopener"><DrawingPicture drawing={order.drawing} name={order.name} className="h-48 border-b p-3" /></a>}
          <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2 min-[68.75rem]:grid-cols-1">
            {order.customerName && <Fact label={t("customer")}>{order.customerName}</Fact>}
            {order.deal && <Fact label={t("deal")}>{may.openDeal ? <Link href={`/deals/${order.deal.id}`} className="text-primary underline-offset-4 hover:underline">{order.deal.name}</Link> : order.deal.name}</Fact>}
            <Fact label={t("master")}>{order.masterName ?? tc("nobody")}</Fact>
            <Fact label={t("due")}>{say.day(order.dueDate)}</Fact>
            {order.specVersion && <Fact label={t("spec")}>{order.specId ? <Link href={`/manufacturing/specs?id=${order.specId}`} className="text-primary underline-offset-4 hover:underline">{tc("version", { version: order.specVersion })}</Link> : tc("version", { version: order.specVersion })}</Fact>}
            {order.note && <Fact label={t("note")} wide><span className="whitespace-pre-wrap font-normal">{order.note}</span></Fact>}
          </dl>
          {((order.drawing && !order.drawing.image) || (may.manage && open)) && (
            <div className="flex flex-wrap gap-2 border-t p-4">
              {order.drawing && !order.drawing.image && <Button asChild size="sm" variant="outline"><a href={order.drawing.url} target="_blank" rel="noopener"><FileText />{tc("openDrawing")}</a></Button>}
              {may.manage && open && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil />{t("edit")}</Button>}
              {may.manage && open && <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}><Ban />{t("cancel")}</Button>}
            </div>
          )}
          {stand && <HandedOver stand={stand} open={open} />}
        </aside>
        {stand && <PieceCost order={order} stand={stand} />}
        </div>
      </div>

      {editing && <EditDialog order={order} people={people} onClose={() => setEditing(false)} onSave={(body) => run("", "PATCH", body, () => toast.success(t("saved")))} />}
      {cancelling && <CancelDialog number={order.number} onClose={() => setCancelling(false)} onCancel={(reason) => act({ action: "cancel", reason }, () => toast.success(t("cancelled")))} />}
      <FinishDialog stage={finishing} onClose={() => setFinishing(null)} onFinish={async (minutes) => { if (finishing) await onStage(finishing.id, { action: "finish", minutes }) }} />
    </div>
  )
}

function BackLink({ label }: { label: string }) {
  return <Link href="/manufacturing/orders" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden />{label}</Link>
}

function Fact({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return <div className={cn("min-w-0", wide && "sm:col-span-2 min-[68.75rem]:col-span-1")}><dt className="text-[13px] text-muted-foreground">{label}</dt><dd className="break-words font-semibold">{children}</dd></div>
}

function NextStep({ card, stand, busy, onAct, onStart, onFinish, onMaterials }: {
  card: Card; stand: Stand | null; busy: boolean
  onAct: (body: Record<string, unknown>) => void
  onStart: (stageId: string) => void
  onFinish: (stageId: string) => void
  onMaterials: () => void
}) {
  const t = useTranslations("manufacturing.next")
  const ts = useTranslations("manufacturing.stages")
  const tc = useTranslations("manufacturing.common")
  const tp = useTranslations("manufacturing.problems")
  const say = useWorkshopText()
  const { order, may, me } = card
  const next = order.next
  const stage = "stageId" in next ? order.stages.find((row) => row.id === next.stageId) : undefined
  const mine = (row: WorkshopStage | undefined) => may.manage || (!!me && row?.assigneeId === me)

  let tone: "now" | "bad" | "good" | "quiet" = "now"
  let icon = <Play />
  let title = ""
  let hint: React.ReactNode = null
  let button: React.ReactNode = null
  switch (next.kind) {
    case "problem":
      tone = "bad"
      icon = <TriangleAlert />
      title = order.problem ? tp(order.problem.kind as never) : ""
      hint = [stage ? t("stuckAt", { stage: stage.name }) : "", stage?.assigneeName, order.problem?.note].filter(Boolean).join(" · ")
      button = may.manage && <Button disabled={busy} onClick={() => onAct({ action: "resolve" })}><Check />{t("resolved")}</Button>
      break
    case "deliver":
      tone = "good"
      icon = <Check />
      title = t("deliver")
      hint = t("deliverHint")
      button = may.deliver && <Button disabled={busy} onClick={() => onAct({ action: "deliver" })}>{t("deliverButton")}</Button>
      // A company with a warehouse hands the ready goods over to it first (card 047a); given straight to the customer — the other button.
      if (stand && leftToHand(stand) && stand.mayWrite) {
        title = t("toWarehouse")
        hint = t("toWarehouseHint", { left: leftToHand(stand) })
        button = <span className="flex flex-wrap gap-2"><HandOver stand={stand} />{may.deliver && <Button variant="outline" disabled={busy} onClick={() => onAct({ action: "deliver" })}>{t("deliverButton")}</Button>}</span>
      }
      break
    case "done":
      tone = "good"
      icon = <Check />
      title = t("done")
      hint = say.day(order.deliveredAt)
      button = may.manage && <Button variant="outline" disabled={busy} onClick={() => onAct({ action: "undo_deliver" })}><Undo2 />{tc("undo")}</Button>
      break
    case "cancelled":
      tone = "quiet"
      icon = <Ban />
      title = t("cancelled")
      hint = order.cancelReason
      break
    case "buy":
      icon = <ShoppingCart />
      title = t("buy", { count: next.count })
      hint = order.materials.filter((material) => material.state === "buy").map((material) => material.name).join(", ")
      button = may.askPurchasing
        ? <Button disabled={busy} onClick={() => onAct({ action: "ask_materials" })}>{t("askPurchasing")}</Button>
        : may.manage && <Button variant="outline" onClick={onMaterials}>{t("markMaterials")}</Button>
      break
    case "running":
      icon = <Clock />
      title = stage?.assigneeName ? t("runningBy", { stage: stage.name, person: stage.assigneeName }) : t("running", { stage: stage?.name ?? "" })
      hint = t("runningHint", { time: say.time(stage?.plannedMinutes ?? 0) })
      button = stage && mine(stage) && <Button variant="outline" disabled={busy} onClick={() => onFinish(stage.id)}><Check />{ts("finish")}</Button>
      break
    case "start":
      title = stage?.assigneeName ? t("startBy", { stage: stage.name, person: stage.assigneeName }) : t("start", { stage: stage?.name ?? "" })
      hint = !stage?.assigneeId && may.manage ? t("assignFirst") : next.onTheWay > 0 ? t("startWaiting", { count: next.onTheWay }) : t("startReady")
      button = stage && mine(stage) && <Button disabled={busy} onClick={() => onStart(stage.id)}><Play />{t("startButton")}</Button>
      break
  }
  return (
    <section
      data-testid="next-step"
      data-kind={next.kind}
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card p-4",
        tone === "bad" && "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30",
        tone === "good" && "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30",
      )}
    >
      <span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-full [&_svg]:size-5", tone === "bad" ? "bg-red-600 text-white" : tone === "good" ? "bg-emerald-700 text-white" : tone === "quiet" ? "bg-muted text-muted-foreground" : "bg-orange-100 text-orange-900 dark:bg-orange-950/60 dark:text-orange-200")}>{icon}</span>
      <div className="min-w-0 flex-1 basis-56">
        <b className="block text-[17px] leading-snug">{title}</b>
        {hint && <span className={cn("block text-sm", tone === "bad" ? "text-red-900 dark:text-red-200" : tone === "good" ? "text-emerald-900 dark:text-emerald-200" : "text-muted-foreground")}>{hint}</span>}
      </div>
      {button}
    </section>
  )
}

function Stages({ card, people, busy, open, onStage }: {
  card: Card; people: WorkshopPerson[]; busy: boolean; open: boolean
  onStage: (stageId: string, body: Record<string, unknown>) => void
}) {
  const t = useTranslations("manufacturing.stages")
  const tc = useTranslations("manufacturing.common")
  const say = useWorkshopText()
  const { order, may, me } = card
  return (
    <ol className="divide-y">
      {order.stages.map((stage, index) => {
        const mine = open && (may.manage || (!!me && stage.assigneeId === me))
        const known = people.some((person) => person.id === stage.assigneeId)
        return (
          <li key={stage.id} data-testid="stage-row" className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 @2xl:grid-cols-[34px_minmax(0,1fr)_110px_200px_120px]">
            <span className={cn("grid size-[30px] place-items-center rounded-full text-sm font-bold", stage.status === "done" ? "bg-emerald-700 text-white" : stage.status === "running" ? "bg-orange-600 text-white" : "bg-muted text-muted-foreground")}>
              {stage.status === "done" ? <Check className="size-4" aria-hidden /> : index + 1}
            </span>
            <b className="min-w-0 break-words">{stage.name}</b>
            <span className="text-right text-[13px] leading-tight text-muted-foreground @2xl:text-left">
              {stage.actualMinutes !== null && <b className={cn("block text-sm", stage.actualMinutes > stage.plannedMinutes && stage.plannedMinutes > 0 ? "text-amber-800 dark:text-amber-300" : "text-emerald-800 dark:text-emerald-300")}>{say.time(stage.actualMinutes)}</b>}
              {stage.plannedMinutes > 0 && t("plan", { time: say.time(stage.plannedMinutes) })}
            </span>
            <span className={cn("min-w-0 @max-2xl:col-start-2", may.manage && open && stage.status !== "done" && "@max-2xl:col-span-2")}>
              {may.manage && open && stage.status !== "done" ? (
                <Select
                  aria-label={t("who", { stage: stage.name })}
                  value={stage.assigneeId ?? ""}
                  disabled={busy}
                  onChange={(event) => onStage(stage.id, { action: "assign", assigneeId: event.target.value || null })}
                  className="h-9 py-1"
                >
                  <option value="">{tc("nobody")}</option>
                  {stage.assigneeId && !known && <option value={stage.assigneeId}>{stage.assigneeName ?? "—"}</option>}
                  {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </Select>
              ) : <span className="text-sm">{stage.assigneeName ?? tc("nobody")}</span>}
            </span>
            <span className="flex justify-end @max-2xl:col-start-3 @max-2xl:empty:hidden">
              {stage.status === "done" ? (
                stage.canReopen && may.manage
                  ? <Hint text={t("reopen")}><Button size="sm" variant="ghost" disabled={busy} onClick={() => onStage(stage.id, { action: "reopen" })} aria-label={`${stage.name}: ${t("reopen")}`}><Undo2 />{tc("undo")}</Button></Hint>
                  : <Chip tint="ok">{t("done")}</Chip>
              ) : stage.status === "running" ? (
                mine ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onStage(stage.id, { action: "finish" })}><Check />{t("finish")}</Button> : <Chip tint="run"><Clock aria-hidden /></Chip>
              ) : stage.canStart && open ? (
                mine && <Button size="sm" variant="outline" disabled={busy} onClick={() => onStage(stage.id, { action: "start" })}><Play />{t("start")}</Button>
              ) : open && <span className="text-right text-[13px] text-muted-foreground">{t("waits")}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

function Materials({ card, stand, busy, open, onState }: { card: Card; stand: Stand | null; busy: boolean; open: boolean; onState: (materialId: string, state: "have" | "buy") => void }) {
  const t = useTranslations("manufacturing.materials")
  const say = useWorkshopText()
  const { order, may } = card
  const missing = order.materials.some((material) => material.state === "buy")
  const chip = (material: WorkshopMaterial) => material.state === "have" ? <Chip tint="ok">{t("have")}</Chip>
    : material.state === "buy" ? <Chip tint="wait">{t("buy")}</Chip>
      : <Chip tint="run">{material.request?.arrived ? t("arrived") : t("asked")}</Chip>
  const onStock = leftToHand(stand) && open ? stand!.order!.needs : null
  if (order.materials.length === 0) return <p className="p-6 text-center text-sm text-muted-foreground">{t("none")}</p>
  return (
    <>
      <ul className="divide-y">
        {order.materials.map((material) => {
          const need = onStock?.find((one) => one.materialId === material.id)
          const mark = <>{chip(material)}
              {material.request && material.state === "asked" && (may.openRequest
                ? <Link href={`/procurement/requests/${material.request.id}`} className="text-[13px] text-primary underline-offset-4 hover:underline">{material.request.number}</Link>
                : <span className="text-[13px] text-muted-foreground">{material.request.number}</span>)}</>
          const press = may.manage && open && (material.state === "have"
            ? !need?.itemId && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onState(material.id, "buy")}>{t("missing")}</Button>
            : <Button size="sm" variant="outline" disabled={busy} onClick={() => onState(material.id, "have")}>{material.state === "asked" ? t("came") : t("found")}</Button>)
          // The warehouse says itself what is there (card 047a): the foreman's mark is shown only when something is to be done.
          if (need) return (
            <li key={material.id} data-testid="material-row" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 px-4 py-3 @2xl:grid-cols-[minmax(0,1fr)_190px_140px]">
              <div className="min-w-0"><b className="break-words">{material.name}</b>{(material.state !== "have" || press) && <span className="mt-1 flex flex-wrap items-center gap-2">{material.state !== "have" && mark}{press}</span>}</div>
              <span className="@max-2xl:order-3 @max-2xl:col-span-2"><MaterialOnStock need={need} /></span>
              <b className="whitespace-nowrap text-right tabular-nums">{t("needed", { amount: withUnit(need.needed, need.unit) })}</b>
            </li>
          )
          return (
            <li key={material.id} data-testid="material-row" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 @2xl:grid-cols-[minmax(0,1fr)_120px_210px_130px]">
              <div className="min-w-0">
                <b className="break-words">{material.name}</b>
                {material.wastePct > 0 && <span className="block text-[13px] text-muted-foreground">{t("withWaste", { amount: say.amount(material.needed, material.unit) })}</span>}
              </div>
              <span className="text-right tabular-nums @2xl:text-left">{say.amount(material.quantity, material.unit)}</span>
              <span className="flex flex-wrap items-center gap-2">{mark}</span>
              <span className="flex justify-end">{press}</span>
            </li>
          )
        })}
      </ul>
      {may.manage && open && <p className="border-t px-4 py-3 text-[13px] text-muted-foreground">{missing && may.askPurchasing ? t("hintAsk") : stand ? t("hintStock", { warehouse: stand.warehouse }) : t("hintHand")}</p>}
    </>
  )
}

function EditDialog({ order, people, onClose, onSave }: { order: WorkshopOrder; people: WorkshopPerson[]; onClose: () => void; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const t = useTranslations("manufacturing.order")
  const tc = useTranslations("manufacturing.common")
  const [dueDate, setDueDate] = useState(order.dueDate)
  const [masterId, setMasterId] = useState(order.masterId ?? "")
  const [note, setNote] = useState(order.note ?? "")
  const [saving, setSaving] = useState(false)
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    const saved = await onSave({
      ...(dueDate && dueDate !== order.dueDate ? { dueDate } : {}),
      ...(masterId !== (order.masterId ?? "") ? { masterId: masterId || null } : {}),
      ...(note.trim() !== (order.note ?? "") ? { note: note.trim() || null } : {}),
    })
    if (saved) onClose()
    else setSaving(false)
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose() }} widthClassName="max-w-lg">
      <form onSubmit={submit}>
        <DialogHeader><DialogTitle>{order.number}</DialogTitle></DialogHeader>
        <DialogContent>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="edit-due">{t("due")}</Label><Input id="edit-due" type="date" required value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-master">{t("master")}</Label>
              <Select id="edit-master" value={masterId} onChange={(event) => setMasterId(event.target.value)}>
                <option value="">{tc("nobody")}</option>
                {order.masterId && !people.some((person) => person.id === order.masterId) && <option value={order.masterId}>{order.masterName ?? "—"}</option>}
                {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="edit-note">{t("note")}</Label><Textarea id="edit-note" rows={4} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} /></div>
          </div>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{tc("cancel")}</Button>
          <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{tc("save")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

function CancelDialog({ number, onClose, onCancel }: { number: string; onClose: () => void; onCancel: (reason: string) => Promise<boolean> }) {
  const t = useTranslations("manufacturing.order")
  const tc = useTranslations("manufacturing.common")
  const [reason, setReason] = useState("")
  const [empty, setEmpty] = useState(false)
  const [saving, setSaving] = useState(false)
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!reason.trim()) { setEmpty(true); document.getElementById("cancel-reason")?.focus(); return }
    setSaving(true)
    if (await onCancel(reason.trim())) onClose()
    else setSaving(false)
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose() }} widthClassName="max-w-md">
      <form onSubmit={submit} noValidate>
        <DialogHeader><DialogTitle>{t("cancelTitle", { number })}</DialogTitle><DialogDescription>{t("cancelText")}</DialogDescription></DialogHeader>
        <DialogContent>
          <div className="space-y-1.5">
            <Label htmlFor="cancel-reason">{t("cancelReason")}</Label>
            <Input id="cancel-reason" data-dialog-initial-focus maxLength={300} value={reason} aria-invalid={empty} onChange={(event) => { setReason(event.target.value); setEmpty(false) }} className={cn(empty && "border-red-600")} />
            {empty && <p role="alert" className="text-[13px] font-medium text-red-700 dark:text-red-300">{t("cancelReasonNeeded")}</p>}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{tc("close")}</Button>
          <Button type="submit" variant="destructive" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{t("cancel")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
