"use client"

import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { StandArt } from "@/components/mtm/merch/merch-art"
import { CheckPhoto, Chips, ExcelButton, Panel, Status, StoreSearch, useMore, type Tone } from "@/components/mtm/merch/merch-bits"
import { matches, merchRequest, refusalKey, type MerchBoard } from "@/components/mtm/merch/merch-client"
import { useDayTime } from "@/components/mtm/planogram/use-day-time"
import { formatDate } from "@/lib/format-date"
import type { StandRow, StandState } from "@/lib/mtm/merch/model"

type Filter = "all" | StandState | "NONE"
const TONE: Record<StandState | "NONE", Tone> = { OK: "good", BROKEN: "warn", MISSING: "bad", NONE: "none" }
const FILTERS: Filter[] = ["all", "MISSING", "BROKEN", "OK", "NONE"]
const stateOf = (stand: StandRow) => stand.check?.state ?? "NONE"

export function StandsView({ board, onChanged }: { board: MerchBoard; onChanged: () => Promise<void> }) {
  const t = useTranslations("mtmMerch")
  const locale = useLocale()
  const dayTime = useDayTime()
  const [filter, setFilter] = useState<Filter>("all")
  const [query, setQuery] = useState("")
  const [giving, setGiving] = useState(false)
  const [back, setBack] = useState<StandRow | null>(null)
  const found = board.stands.filter((stand) => (filter === "all" || stateOf(stand) === filter) && matches(query, stand.customerName, stand.address, stand.name))
  const { rows, more } = useMore(found)
  const day = (value: string) => formatDate(new Date(`${value}T12:00:00`), locale, { day: "2-digit", month: "2-digit", year: "numeric" })

  return (
    <Panel title={t("stand.title")} note={t("stand.note")} actions={<><Button onClick={() => setGiving(true)}><Plus aria-hidden="true" />{t("stand.give")}</Button><ExcelButton part="stands" /></>}>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Chips label={t("col.state")} value={filter} options={FILTERS.map((value) => ({ value, text: `${value === "all" ? t("all") : t(`stand.${value}`)} ${board.stands.filter((stand) => value === "all" || stateOf(stand) === value).length}` }))} onChange={setFilter} />
        <div className="ml-auto max-sm:w-full"><StoreSearch value={query} onChange={setQuery} /></div>
      </div>
      {rows.length ? (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((stand) => (
            <li key={stand.id} className="flex overflow-hidden rounded-xl border border-border">
              <CheckPhoto url={stand.check?.photoUrl ?? null} onWay={stand.check?.photoOnWay ?? false} alt={t("stand.photoOf", { name: stand.name, store: stand.customerName })} className="w-28 shrink-0 self-stretch"
                fallback={<StandArt state={stand.check?.state ?? null} className={`h-32 w-20 ${stand.check ? "" : "opacity-40"}`} />} />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1 p-3 text-sm">
                <Status tone={TONE[stateOf(stand)]}>{t(`stand.${stateOf(stand)}`)}</Status>
                <p className="font-semibold">{stand.customerName}</p>
                <p>{stand.name}</p>
                <p className="text-xs text-muted-foreground">{t("stand.givenOn", { date: day(stand.givenOn) })}</p>
                {stand.check ? <p className="text-xs text-muted-foreground">{stand.check.agentName}, {dayTime(stand.check.at)}</p> : null}
                <Button variant="ghost" size="sm" className="-ml-2 mt-auto" onClick={() => setBack(stand)}>{t("stand.takeBack")}</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-6 pb-4 text-center text-sm text-muted-foreground">{board.stands.length ? t("nothingFound") : t("stand.empty")}</p>}
      {more}
      {giving ? <GiveStand names={[...new Set(board.stands.map((stand) => stand.name))]} onClose={() => setGiving(false)} onDone={async (count) => { setGiving(false); toast.success(t("stand.given", { count })); await onChanged() }} /> : null}
      <ConfirmDialog
        open={back !== null}
        onOpenChange={(open) => { if (!open) setBack(null) }}
        title={t("stand.takeBackTitle")}
        description={back ? t("stand.takeBackText", { name: back.name, store: back.customerName }) : ""}
        confirmLabel={t("stand.takeBack")}
        confirmVariant="default"
        onConfirm={async () => {
          const answer = await merchRequest(`/stands/${back!.id}`, "DELETE")
          if (!answer.ok) toast.error(t(refusalKey(answer)))
          setBack(null)
          await onChanged()
        }}
      />
    </Panel>
  )
}

/** The reader's own calendar day, as a date field holds it. */
const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-") }

type Store = { id: string; name: string; address: string | null }

function GiveStand({ names, onClose, onDone }: { names: string[]; onClose: () => void; onDone: (count: number) => Promise<void> }) {
  const t = useTranslations("mtmMerch")
  const [name, setName] = useState(names[0] ?? "")
  const [givenOn, setGivenOn] = useState(today)
  const [query, setQuery] = useState("")
  const [stores, setStores] = useState<Store[]>([])
  const [chosen, setChosen] = useState<Store[]>([])
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState("")
  useEffect(() => {
    let live = true
    const timer = setTimeout(async () => {
      const answer = await merchRequest<Store[]>(`/stores?q=${encodeURIComponent(query)}`)
      if (live && answer.ok) setStores(answer.data)
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [query])
  const toggle = (store: Store) => setChosen((before) => (before.some((row) => row.id === store.id) ? before.filter((row) => row.id !== store.id) : [...before, store]))
  const lacks = !name.trim() ? "needName" : !givenOn ? "needDay" : !chosen.length ? "needStore" : null
  async function save() {
    if (lacks) { setRefused(t(`stand.${lacks}`)); return }
    setBusy(true)
    const answer = await merchRequest<{ given: number }>("/stands", "POST", { customerIds: chosen.map((store) => store.id), name: name.trim(), givenOn })
    setBusy(false)
    if (answer.ok) await onDone(answer.data.given)
    else setRefused(t(refusalKey(answer)))
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogHeader><DialogTitle>{t("stand.give")}</DialogTitle></DialogHeader>
      <DialogContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label htmlFor="stand-name">{t("stand.which")}</Label><Input id="stand-name" list="stand-names" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder={t("stand.whichExample")} className="mt-1.5" /><datalist id="stand-names">{names.map((value) => <option key={value} value={value} />)}</datalist></div>
          <div><Label htmlFor="stand-day">{t("stand.when")}</Label><Input id="stand-day" type="date" value={givenOn} onChange={(event) => setGivenOn(event.target.value)} className="mt-1.5" /></div>
        </div>
        <div>
          <Label htmlFor="stand-store">{t("stand.toWhom")}</Label>
          {chosen.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{chosen.map((store) => <button key={store.id} type="button" onClick={() => toggle(store)} className="min-h-9 rounded-full border border-foreground px-3 text-sm font-semibold">{store.name} <span aria-hidden="true">×</span><span className="sr-only">{t("remove")}</span></button>)}</div> : null}
          <Input id="stand-store" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchStore")} className="mt-1.5" />
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
            {stores.slice(0, 8).map((store) => (
              <li key={store.id}><label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={chosen.some((row) => row.id === store.id)} onChange={() => toggle(store)} /><span className="min-w-0"><span className="block font-medium">{store.name}</span>{store.address ? <span className="block text-xs text-muted-foreground">{store.address}</span> : null}</span></label></li>
            ))}
            {stores.length > 8 ? <li className="px-3 py-2 text-xs text-muted-foreground">{t("stand.typeMore")}</li> : null}
            {!stores.length ? <li className="px-3 py-3 text-sm text-muted-foreground">{t("nothingFound")}</li> : null}
          </ul>
        </div>
        {refused ? <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{refused}</p> : null}
      </DialogContent>
      <DialogFooter><Button variant="outline" onClick={onClose}>{t("cancel")}</Button><Button disabled={busy} onClick={() => void save()}>{t("stand.giveTo", { count: chosen.length })}</Button></DialogFooter>
    </Dialog>
  )
}
