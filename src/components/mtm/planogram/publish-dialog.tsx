"use client"

import { useEffect, useRef, useState } from "react"
import { Search, X } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cm, planogramRequest, refusalKey, type StoreRow } from "@/components/mtm/planogram/planogram-client"
import { planogramLocale, shelfName } from "@/lib/mtm/planogram/words"

type Group = { objectType: string; category: string; count: number; selected: boolean }
type Choice = { groups: Group[]; stores: StoreRow[] }
export type Published = { number: number; newVersion: boolean; stores: number; agents: number }

const groupKey = (group: { objectType: string; category: string }) => `${group.objectType}:${group.category}`

export function PublishDialog({ open, planogramId, revision, storesOnly, onClose, onPublished }: {
  open: boolean
  planogramId: string
  revision: () => number
  /** The shelf itself is published already: only where it stands changes. */
  storesOnly: boolean
  onClose: () => void
  onPublished: (result: Published) => void
}) {
  const t = useTranslations("mtmPlanograms")
  const locale = useLocale()
  const [choice, setChoice] = useState<Choice | null>(null)
  const [reach, setReach] = useState<{ stores: number; agents: number } | null>(null)
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<StoreRow[]>([])
  const [problem, setProblem] = useState("")
  const [busy, setBusy] = useState(false)
  const asked = useRef(0)

  useEffect(() => {
    if (!open) return
    setChoice(null)
    setReach(null)
    setSearch("")
    setProblem("")
    void planogramRequest<Choice>(`/${planogramId}/stores`).then((answer) => (answer.ok ? setChoice(answer.data) : setProblem(t(refusalKey(answer)))))
  }, [open, planogramId, t])

  const groups = choice?.groups.filter((group) => group.selected).map(({ objectType, category }) => ({ objectType, category })) ?? []
  const storeIds = choice?.stores.map((store) => store.id) ?? []
  const chosen = JSON.stringify({ groups, storeIds })
  const nothing = !groups.length && !storeIds.length
  useEffect(() => {
    if (!choice) return
    // Only the answer to the newest choice is shown: a slow earlier one would name another number.
    const turn = ++asked.current
    if (nothing) return setReach({ stores: 0, agents: 0 })
    const timer = setTimeout(() => {
      void planogramRequest<{ stores: number; agents: number }>(`/${planogramId}/audience`, "POST", JSON.parse(chosen)).then((answer) => {
        if (turn === asked.current && answer.ok) setReach(answer.data)
      })
    }, 250)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `chosen` is the whole choice
  }, [chosen, Boolean(choice), planogramId])

  useEffect(() => {
    const query = search.trim()
    if (query.length < 2) return setFound([])
    let alive = true
    const timer = setTimeout(() => {
      void planogramRequest<StoreRow[]>(`/stores?q=${encodeURIComponent(query)}`).then((answer) => { if (alive && answer.ok) setFound(answer.data) })
    }, 250)
    return () => { alive = false; clearTimeout(timer) }
  }, [search])

  const toggle = (group: Group) => {
    setProblem("")
    setChoice((now) => now && { ...now, groups: now.groups.map((row) => (groupKey(row) === groupKey(group) ? { ...row, selected: !row.selected } : row)) })
  }
  const inGroup = (store: StoreRow) => groups.some((group) => groupKey(group) === groupKey(store))
  const offered = found.filter((store) => !storeIds.includes(store.id))

  async function publish() {
    if (nothing) return setProblem(t("refusals.MTM_PLANOGRAM_NO_STORES"))
    setBusy(true)
    const answer = await planogramRequest<Published>(`/${planogramId}/publish`, "POST", { revision: revision(), groups, storeIds })
    setBusy(false)
    if (answer.ok) return onPublished(answer.data)
    const layout = answer.body.problem as { code?: string; shelf?: number; missingMm?: number } | undefined
    setProblem(layout?.code === "NO_ROOM" ? t("publishNoRoom", { shelf: shelfName(planogramLocale(locale), (layout.shelf ?? 0) + 1), cm: cm(layout.missingMm ?? 0, locale) })
      : layout?.code === "UNKNOWN_PRODUCT" ? t("publishUnknownProduct") : t(refusalKey(answer)))
  }

  const types = [...new Set(choice?.groups.map((group) => group.objectType) ?? [])]
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }} widthClassName="max-w-xl" mobileFullscreen>
      <DialogHeader><DialogTitle>{t("whichStores")}</DialogTitle></DialogHeader>
      <DialogContent className="space-y-5">
        {!choice && !problem ? <div className="h-32 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-busy="true" /> : null}
        {choice && !types.length ? <p className="text-sm">{t("noStoresInBase")}</p> : null}
        {types.map((type) => (
          <fieldset key={type}>
            <legend className="text-sm font-semibold">{t(`storeTypes.${type}`)}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {choice!.groups.filter((group) => group.objectType === type).map((group) => (
                <label key={groupKey(group)} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 text-sm ${group.selected ? "border-foreground" : "border-border"}`}>
                  <input type="checkbox" className="h-4 w-4" checked={group.selected} onChange={() => toggle(group)} />
                  <span className="flex-1 font-medium">{t("category", { category: group.category })}</span>
                  <span className="tabular-nums text-muted-foreground">{t("storeCount", { count: group.count })}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        {types.length ? (
          <div>
            <label htmlFor="planogram-store" className="text-sm font-semibold">{t("singleStore")}</label>
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input id="planogram-store" type="search" autoComplete="off" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("storeSearch")} className="pl-9" />
            </div>
            {search.trim().length >= 2 ? (
              <ul className="mt-2 divide-y divide-border rounded-lg border border-border text-sm">
                {offered.slice(0, 6).map((store) => (
                  <li key={store.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0"><span className="block font-medium">{store.name}</span>{store.address ? <span className="block text-muted-foreground">{store.address}</span> : null}</span>
                    {inGroup(store) ? <span className="shrink-0 text-muted-foreground">{t("alreadyIn")}</span>
                      : <Button type="button" variant="outline" size="sm" onClick={() => { setChoice((now) => now && { ...now, stores: [...now.stores, store] }); setSearch(""); setProblem("") }}>{t("add")}</Button>}
                  </li>
                ))}
                {!offered.length ? <li className="px-3 py-2 text-muted-foreground">{t("noSuchStore")}</li> : null}
              </ul>
            ) : null}
            {choice!.stores.length ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {choice!.stores.map((store) => (
                  <li key={store.id} className="flex min-h-9 items-center gap-1 rounded-full border border-border pl-3 text-sm">
                    {store.name}
                    <button type="button" className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted" aria-label={t("removeStore", { name: store.name })} onClick={() => setChoice((now) => now && { ...now, stores: now.stores.filter((row) => row.id !== store.id) })}><X className="h-4 w-4" aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {reach && types.length ? <p className="text-sm font-medium" role="status">{reach.stores && !reach.agents ? t("reachNoAgents", { stores: reach.stores }) : t("reach", reach)}</p> : null}
        {problem ? <p role="alert" className="border-l-4 border-red-600 pl-3 text-sm font-medium">{problem}</p> : null}
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button disabled={busy || !choice} onClick={() => void publish()}>{busy ? t("publishing") : storesOnly ? t("save") : t("publish")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
