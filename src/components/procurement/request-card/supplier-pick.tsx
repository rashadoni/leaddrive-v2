"use client"

/** Suppliers as tiles to press, with a new one made on the spot. An asking of prices and a tender choose from the same list. */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, Plus, Search } from "lucide-react"
import { Badge } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

interface Supplier { id: string; name: string; email: string | null }
/** The supplier's id and the address the letter goes to; an empty one — a person sends the link. */
export type Chosen = Record<string, string>
const fold = (value: string) => value.toLocaleLowerCase("az").replace(/ə/g, "e").replace(/[ıi̇]/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function SupplierPick({ asked = [], chosen, onChange, onAdding }: { asked?: readonly string[]; chosen: Chosen; onChange: (next: Chosen) => void; /** A new supplier is being written: whoever is around hides its own «next». */ onAdding?: (now: boolean) => void }) {
  const t = useTranslations("procurement.ask")
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null), [failed, setFailed] = useState(false), [find, setFind] = useState("")
  const [adding, setAdd] = useState<{ name: string; email: string } | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<"NAME" | "EMAIL" | "ADD" | null>(null)
  const setAdding = (next: typeof adding) => { setAdd(next); setProblem(null); onAdding?.(next !== null) }
  const read = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch("/api/v1/procurement/suppliers?limit=200")
      if (!res.ok) throw new Error(String(res.status))
      setSuppliers(((await res.json()) as { data: { suppliers: Supplier[] } }).data.suppliers)
    } catch { setFailed(true) }
  }, [])
  useEffect(() => { void read() }, [read])
  const free = useMemo(() => (suppliers ?? []).filter((one) => !asked.includes(one.id)), [suppliers, asked])
  const shown = free.filter((one) => fold(one.name).includes(fold(find.trim())))
  const toggle = (one: Supplier) => { const next = { ...chosen }; if (one.id in next) delete next[one.id]; else next[one.id] = one.email ?? ""; onChange(next) }
  const add = async () => {
    if (!adding?.name.trim()) { setProblem("NAME"); return }
    if (adding.email.trim() && !EMAIL.test(adding.email.trim())) { setProblem("EMAIL"); return }
    setBusy(true); setProblem(null)
    try {
      const res = await fetch("/api/v1/procurement/suppliers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: adding.name.trim(), email: adding.email.trim() || null }) })
      const out = (await res.json().catch(() => ({}))) as { data?: { id?: string } }
      if (!res.ok || !out.data?.id) { setProblem("ADD"); return }
      const made: Supplier = { id: out.data.id, name: adding.name.trim(), email: adding.email.trim() || null }
      setSuppliers((now) => [made, ...(now ?? [])]); onChange({ ...chosen, [made.id]: made.email ?? "" }); setAdding(null); setFind("")
    } catch { setProblem("ADD") } finally { setBusy(false) }
  }
  const enter = (event: React.KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); void add() } }
  return (
    <div className="grid gap-3">
      {adding ? (
        <div className="grid gap-3 rounded-2xl border-2 border-primary p-4" data-testid="ask-new-supplier">
          <b>{t("newTitle")}</b>
          <label className="grid gap-1.5 text-sm font-semibold">{t("name")}<Input autoFocus className="h-12 rounded-xl text-base" maxLength={200} value={adding.name} onKeyDown={enter} onChange={(event) => setAdd({ ...adding, name: event.target.value })} /></label>
          <label className="grid gap-1.5 text-sm font-semibold">{t("email")}<Input type="text" inputMode="email" className="h-12 rounded-xl text-base" maxLength={200} placeholder="info@…" value={adding.email} onKeyDown={enter} onChange={(event) => setAdd({ ...adding, email: event.target.value })} /></label>
          {problem && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-400">{t(`problem.${problem}`)}</p>}
          <div className="flex gap-2"><Button type="button" className="min-h-11 rounded-xl" disabled={busy} onClick={() => void add()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("addIt")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-xl" onClick={() => setAdding(null)}>{t("back")}</Button></div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <label className="relative min-w-0 flex-1 basis-56"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input className="h-12 rounded-xl pl-10 text-base" placeholder={t("search")} aria-label={t("search")} value={find} onChange={(event) => setFind(event.target.value)} /></label>
          <Button type="button" variant="outline" className="h-12 rounded-xl" data-testid="ask-add-supplier" onClick={() => setAdding({ name: find.trim(), email: "" })}><Plus className="mr-1.5 h-4 w-4" />{t("new")}</Button>
        </div>
      )}
      {failed ? <p className="flex flex-wrap items-center gap-3 py-6 text-muted-foreground">{t("listFailed")}<Button type="button" variant="outline" className="min-h-11 rounded-xl" onClick={() => void read()}>{t("again")}</Button></p>
        : suppliers === null ? <p className="flex items-center gap-2 py-6 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{t("loading")}</p>
        : shown.length === 0 ? !adding && <p className="py-6 text-center text-muted-foreground">{t(free.length === 0 ? "nobody" : "notFound")}</p>
        : (
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {shown.map((one) => {
              const on = one.id in chosen
              return (
                <li key={one.id} className={cn("grid gap-2 rounded-2xl border-2 p-3 transition-colors", on ? "border-primary bg-primary/5" : "border-transparent bg-muted/60")}>
                  <button type="button" aria-pressed={on} data-testid={`ask-supplier-${one.id}`} onClick={() => toggle(one)} className="flex min-h-12 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Badge name={one.name} round /><span className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{one.name}</b><span className="block truncate text-sm text-muted-foreground">{one.email || t("noEmail")}</span></span>
                    <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40")} aria-hidden>{on && <Check className="h-4 w-4" />}</span>
                  </button>
                  {on && !one.email && <Input type="text" inputMode="email" className="h-11 rounded-xl" aria-label={t("emailOf", { name: one.name })} placeholder={t("emailHint")} value={chosen[one.id]} onChange={(event) => onChange({ ...chosen, [one.id]: event.target.value })} />}
                </li>
              )
            })}
          </ul>
        )}
    </div>
  )
}
