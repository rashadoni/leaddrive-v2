"use client"

/** The searches of a document's form: an item for a line, the counterparty, and the window «Подбор» (rules B-306, B-402). */
import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ListPlus, Loader2, X } from "lucide-react"
import { PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { shown, type Form, type FormLine, type FoundItem, type Pickable } from "@/components/erp/document-state"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { lineFigures, SCALE, toUnits } from "@/lib/erp/document-math"
import { documentDateText, type DocumentKind } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"

/** The item of a line: a search through «Номенклатура». */
export function ItemPicker({ kind, organization = "", counterpartyId = "", service, line, disabled, invalid, onPick }: { kind: DocumentKind; /** Of a document that takes both: services, or goods; left out — whatever the list has. */ service?: boolean; /** Whose last purchase the price of what was found is. */ organization?: string; /** Of a sale: whose price what was found takes (card 047g). */ counterpartyId?: string; line: Pick<FormLine, "key" | "itemName">; disabled: boolean; invalid: boolean; onPick: (item: FoundItem) => void }) {
  const t = useTranslations("erpDocuments")
  const [query, setQuery] = useState(line.itemName)
  const [found, setFound] = useState<FoundItem[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => { setQuery(line.itemName) }, [line.itemName])
  const search = (text: string) => {
    setQuery(text)
    if (timer.current) clearTimeout(timer.current)
    if (!text.trim()) { setFound(null); return }
    timer.current = setTimeout(async () => {
      try {
        const answer = await warehouseRequest<{ items: FoundItem[] }>(`/nomenclature?search=${encodeURIComponent(text.trim())}&document=${kind}${service ? "&kind=services" : ""}${kind === "surplus" && organization ? `&organization=${encodeURIComponent(organization)}` : ""}${kind === "sale" && counterpartyId ? `&counterparty=${encodeURIComponent(counterpartyId)}` : ""}`)
        // On the tab of the goods services are not offered: they have a tab of their own (card 047p).
        setFound((service === false ? answer.items.filter((item) => item.erpKind !== "services") : answer.items).slice(0, 20))
      } catch {
        setFound([])
      }
    }, 250)
  }
  return (
    <div className="relative min-w-[12rem]">
      <Input value={query} disabled={disabled} onChange={(event) => search(event.target.value)} placeholder={t("lines.pickItem")}
        aria-label={t("lines.item")} className={cn("h-8", invalid && PROBLEM_FIELD)} data-testid={`line-item-${line.key}`} autoComplete="off" />
      {found && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border bg-popover p-1 shadow-md" data-testid="item-results">
          {found.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("lines.nothingFound")}</li>}
          {found.map((item) => (
            <li key={item.id}>
              <button type="button" className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => { onPick(item); setQuery(item.name); setFound(null) }}>
                {item.name}{item.unit ? <span className="ml-1 text-muted-foreground">· {item.unit}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** «Контрагент»: a search through the companies, as «Контрагенты» finds them — by name or VÖEN. */
export function CounterpartyPicker({ form, disabled, invalid, onPick, keeps = true, id = "document-counterparty", label }: { form: Pick<Form, "counterpartyName">; disabled: boolean; invalid: boolean; onPick: (party: { id: string; name: string }) => void; /** Several stand on one screen: each has an id of its own, and a name where no label is. */ id?: string; label?: string; /** The found name stays in the field; where the chosen one stands on a card of its own, the field is free again. */ keeps?: boolean }) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [query, setQuery] = useState(form.counterpartyName)
  const [found, setFound] = useState<{ id: string; name: string; voen: string }[] | null>(null)
  const [failed, setFailed] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => { setQuery(form.counterpartyName) }, [form.counterpartyName])
  const search = (text: string) => {
    setQuery(text)
    if (timer.current) clearTimeout(timer.current)
    if (!text.trim()) { setFound(null); return }
    timer.current = setTimeout(async () => {
      try {
        const answer = await warehouseRequest<{ counterparties: { id: string; name: string; voen: string }[] }>(`/counterparties?search=${encodeURIComponent(text.trim())}`)
        setFound(answer.counterparties.slice(0, 20))
        setFailed("")
      } catch (error) {
        setFound(null)
        setFailed(problemText(error))
      }
    }, 250)
  }
  return (
    <div className="relative mt-1.5">
      <Input id={id} aria-label={label} value={query} disabled={disabled} onChange={(event) => search(event.target.value)} placeholder={t("head.pickCounterparty")}
        className={cn(invalid && PROBLEM_FIELD)} data-testid="document-counterparty" autoComplete="off" />
      {found && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border bg-popover p-1 shadow-md" data-testid="counterparty-results">
          {found.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">{t("lines.nothingFound")}</li>}
          {found.map((party) => (
            <li key={party.id}>
              <button type="button" className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => { onPick(party); setQuery(keeps ? party.name : ""); setFound(null) }}>
                {party.name}{party.voen ? <span className="ml-1 text-muted-foreground tabular-nums">· {party.voen}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="mt-1 text-xs text-destructive">{failed}</p>}
    </div>
  )
}

/**
 * «Подбор» («Seçmə», rule B-306): the goods with what is on the document's warehouse at its date; a quantity typed next
 * to an item, «Sənədə köçür» adds the lines.
 */
export function PickWindow({ kind, form, onClose, onTake }: { kind: DocumentKind; form: Form; onClose: () => void; onTake: (lines: { item: Pickable; quantity: string }[]) => void }) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const [search, setSearch] = useState("")
  const [items, setItems] = useState<Pickable[] | null>(null)
  const [failed, setFailed] = useState("")
  const [chosen, setChosen] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ organization: form.legalEntityId, warehouse: form.warehouseId, at: form.date, search: search.trim() })
      warehouseRequest<{ items: Pickable[] }>(`/documents/${kind}/pick?${query.toString()}`)
        .then((answer) => { if (live) { setItems(answer.items); setFailed("") } })
        .catch((error) => { if (live) setFailed(problemText(error)) })
    }, 200)
    return () => { live = false; clearTimeout(timer) }
  }, [form.date, form.legalEntityId, form.warehouseId, kind, problemText, search])
  /** An item is taken with a quantity above zero. */
  const taken = (items ?? []).filter((item) => {
    const counted = chosen[item.id] ? lineFigures({ quantity: chosen[item.id], price: "0", vatRate: "none" }, "on_top") : null
    return counted !== null && !("problem" in counted) && toUnits(counted.quantity, SCALE.quantity) > 0n
  })
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 md:p-5" role="dialog" aria-label={t("pick.title")} data-testid="pick-window">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("pick.title")}</h2>
        <Button variant="ghost" size="sm" onClick={onClose} data-testid="pick-close"><X className="size-4" aria-hidden /> {t("pick.close")}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("pick.hint", { date: documentDateText(form.date) })}</p>
      <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("pick.search")} aria-label={t("pick.search")} data-testid="pick-search" autoComplete="off" />
      {failed && <p className="text-sm text-destructive" role="alert">{failed}</p>}
      {!items ? <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="max-h-80 overflow-auto rounded-lg border">
          <table className="w-full text-sm" data-testid="pick-items">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2">{t("lines.item")}</th>
                <th className="px-3 py-2 text-right">{t("pick.stock")}</th>
                <th className="px-3 py-2 text-right">{t("lines.quantity")}</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 && <tr><td colSpan={3} className="px-3 py-4 text-center text-muted-foreground">{t("lines.nothingFound")}</td></tr>}
              {items.map((item) => (
                <tr key={item.id} className="border-b last:border-b-0" data-pick={item.id}>
                  <td className="px-3 py-1.5">{item.name}{item.unit ? <span className="ml-1 text-muted-foreground">· {item.unit}</span> : null}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums" data-testid={`pick-stock-${item.id}`}>{shown(item.stock, SCALE.quantity)}</td>
                  <td className="px-3 py-1">
                    <Input value={chosen[item.id] ?? ""} inputMode="decimal" onChange={(event) => setChosen((before) => ({ ...before, [item.id]: event.target.value }))}
                      aria-label={`${t("lines.quantity")}: ${item.name}`} className="ml-auto h-8 w-28 text-right tabular-nums" data-testid={`pick-quantity-${item.id}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex justify-end">
        <Button onClick={() => onTake(taken.map((item) => ({ item, quantity: chosen[item.id] })))} disabled={!taken.length} data-testid="pick-take">
          <ListPlus className="size-4" aria-hidden /> {t("pick.take", { count: taken.length })}
        </Button>
      </div>
    </div>
  )
}
