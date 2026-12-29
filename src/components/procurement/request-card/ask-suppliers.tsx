"use client"

/** Asking for prices in three questions: whom, until when, anything to say. The last step says who gets a letter and who is waiting for a link. */
import { useEffect, useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, ArrowRight, Check, Loader2, Plus, Search, Send } from "lucide-react"
import { toast } from "sonner"
import { Badge, Picture } from "@/components/erp/work-parts"
import { localDay } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format-date"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"
import { cn } from "@/lib/utils"

interface Supplier { id: string; name: string; email: string | null; phone: string | null }
const fold = (value: string) => value.toLocaleLowerCase("az").replace(/ə/g, "e").replace(/[ıi̇]/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CHIP = "inline-flex min-h-11 items-center rounded-xl border-2 px-4 text-[15px] font-semibold transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10"

export function AskSuppliers({ open, onOpenChange, requestId, asked, running, onAsked }: {
  open: boolean; onOpenChange: (open: boolean) => void; requestId: string
  /** Suppliers the open asking already has. */
  asked: readonly string[]
  /** An asking is open: its day and words stand, only suppliers are added. */
  running: boolean
  onAsked: () => void
}) {
  const t = useTranslations("procurement.ask")
  const locale = useLocale()
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [step, setStep] = useState(0)
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [find, setFind] = useState("")
  const [dueDay, setDueDay] = useState(() => localDay(3))
  const [message, setMessage] = useState("")
  const [lang, setLang] = useState<InquiryLang>("az")
  const [adding, setAdding] = useState<{ name: string; email: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const read = async () => {
    setFailed(false)
    try {
      const res = await fetch("/api/v1/procurement/suppliers?limit=200")
      if (!res.ok) throw new Error(String(res.status))
      setSuppliers(((await res.json()) as { data: { suppliers: Supplier[] } }).data.suppliers)
    } catch { setFailed(true) }
  }
  useEffect(() => {
    if (!open) return
    setStep(0); setChosen({}); setFind(""); setProblem(null); setAdding(null); setDueDay(localDay(3)); setMessage("")
    void read()
  }, [open])

  const free = useMemo(() => (suppliers ?? []).filter((one) => !asked.includes(one.id)), [suppliers, asked])
  const shown = free.filter((one) => fold(one.name).includes(fold(find.trim())))
  const ids = Object.keys(chosen), byMail = ids.filter((id) => chosen[id].trim()), byHand = ids.length - byMail.length
  const steps = running ? 1 : 3

  const toggle = (one: Supplier) => setChosen((now) => {
    setProblem(null)
    const next = { ...now }
    if (one.id in next) delete next[one.id]
    else next[one.id] = one.email ?? ""
    return next
  })
  const addSupplier = async () => {
    if (!adding?.name.trim()) { setProblem("NAME"); return }
    if (adding.email.trim() && !EMAIL.test(adding.email.trim())) { setProblem("EMAIL"); return }
    setBusy(true); setProblem(null)
    try {
      const res = await fetch("/api/v1/procurement/suppliers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: adding.name.trim(), email: adding.email.trim() || null }) })
      const out = (await res.json().catch(() => ({}))) as { data?: { id?: string } }
      if (!res.ok || !out.data?.id) { setProblem("ADD"); return }
      const made: Supplier = { id: out.data.id, name: adding.name.trim(), email: adding.email.trim() || null, phone: null }
      setSuppliers((now) => [made, ...(now ?? [])]); setChosen((now) => ({ ...now, [made.id]: made.email ?? "" })); setAdding(null); setFind("")
    } catch { setProblem("ADD") } finally { setBusy(false) }
  }
  const next = () => {
    if (step === 0 && ids.length === 0) { setProblem("NO_SUPPLIER"); return }
    if (step === 0 && byMail.some((id) => !EMAIL.test(chosen[id].trim()))) { setProblem("EMAIL"); return }
    if (step === 1 && (!dueDay || dueDay < localDay())) { setProblem("DUE_PASSED"); return }
    setProblem(null)
    if (step < steps - 1) setStep(step + 1)
    else void send()
  }
  const send = async () => {
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/procurement/requests/${requestId}/inquiries`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suppliers: ids.map((id) => ({ supplierId: id, email: chosen[id].trim() || null })), ...(running ? {} : { dueDay, message: message.trim() || null, lang }) }),
      })
      const out = (await res.json().catch(() => ({}))) as { code?: string; data?: { invited: number; emailed: number } }
      if (!res.ok || !out.data) { setProblem(res.status === 403 ? "RIGHT" : out.code && ["DUE_PASSED", "DUE_FAR", "EMAIL", "ALREADY_ASKED", "TOO_MANY_SUPPLIERS", "REQUEST_NOT_OPEN"].includes(out.code) ? out.code : "FAILED"); return }
      if (out.data.emailed === out.data.invited) toast.success(t("done", { count: out.data.invited }))
      else toast.success(t("donePart", { mailed: out.data.emailed, hand: out.data.invited - out.data.emailed }))
      onOpenChange(false); onAsked()
    } catch { setProblem("FAILED") } finally { setBusy(false) }
  }

  const title = running ? t("titleMore") : t(`title.${step}` as never)
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!busy) onOpenChange(value) }} widthClassName="max-w-[46rem]" mobileFullscreen>
      <form onSubmit={(event) => { event.preventDefault(); if (adding) void addSupplier(); else next() }} data-testid="ask-suppliers" data-step={step}>
        <DialogHeader>
          {!running && <div className="mb-3 flex gap-1.5" aria-hidden>{[0, 1, 2].map((one) => <span key={one} className={cn("h-1.5 flex-1 rounded-full", one <= step ? "bg-primary" : "bg-muted")} />)}</div>}
          <div className="flex items-center gap-3.5"><Picture name={step === 0 ? "warehouse/party" : step === 1 ? "documents/deadline" : "documents/mail"} /><DialogTitle className="!text-xl !font-bold">{title}</DialogTitle></div>
        </DialogHeader>
        <DialogContent>
          {step === 0 && (
            <div className="grid gap-3">
              {adding ? (
                <div className="grid gap-3 rounded-2xl border-2 border-primary p-4" data-testid="ask-new-supplier">
                  <b>{t("newTitle")}</b>
                  <label className="grid gap-1.5 text-sm font-semibold">{t("name")}<Input autoFocus className="h-12 rounded-xl text-base" maxLength={200} value={adding.name} onChange={(event) => setAdding({ ...adding, name: event.target.value })} /></label>
                  <label className="grid gap-1.5 text-sm font-semibold">{t("email")}<Input type="text" inputMode="email" className="h-12 rounded-xl text-base" maxLength={200} placeholder="info@…" value={adding.email} onChange={(event) => setAdding({ ...adding, email: event.target.value })} /></label>
                  <div className="flex gap-2"><Button type="submit" className="min-h-11 rounded-xl" disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("addIt")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-xl" onClick={() => { setAdding(null); setProblem(null) }}>{t("back")}</Button></div>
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
                          {on && !one.email && <Input type="text" inputMode="email" className="h-11 rounded-xl" aria-label={t("emailOf", { name: one.name })} placeholder={t("emailHint")} value={chosen[one.id]} onChange={(event) => { setProblem(null); setChosen((now) => ({ ...now, [one.id]: event.target.value })) }} />}
                        </li>
                      )
                    })}
                  </ul>
                )}
            </div>
          )}
          {step === 1 && (
            <div className="grid gap-4">
              <p className="text-muted-foreground">{t("dueText")}</p>
              <div className="flex flex-wrap gap-2">{([1, 3, 7, 14] as const).map((days) => <button key={days} type="button" className={CHIP} aria-pressed={dueDay === localDay(days)} data-testid={`ask-due-${days}`} onClick={() => { setDueDay(localDay(days)); setProblem(null) }}>{t("inDays", { count: days })}</button>)}<Input type="date" className="h-11 w-auto rounded-xl" min={localDay()} aria-label={t("otherDay")} value={dueDay} onChange={(event) => { setDueDay(event.target.value); setProblem(null) }} /></div>
              {dueDay && <p className="rounded-2xl bg-muted/60 p-4 text-lg font-bold" data-testid="ask-due-said">{t("dueSaid", { day: formatDate(new Date(`${dueDay}T12:00:00`), locale, { day: "numeric", month: "long" }) })}</p>}
            </div>
          )}
          {step === 2 && (
            <div className="grid gap-4">
              <div className="grid gap-2 rounded-2xl bg-muted/60 p-4" data-testid="ask-summary">
                {byMail.length > 0 && <p className="flex items-center gap-2.5 font-semibold"><Check className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden />{t("willMail", { count: byMail.length })}</p>}
                {byHand > 0 && <p className="flex items-center gap-2.5 font-semibold"><ArrowRight className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />{t("willHand", { count: byHand })}</p>}
                <p className="text-sm text-muted-foreground">{t("willSee")}</p>
              </div>
              <label className="grid gap-1.5 font-semibold">{t("message")}<Textarea className="min-h-24 rounded-xl text-base font-normal" maxLength={2000} placeholder={t("messageHint")} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
              <fieldset><legend className="mb-2 font-semibold">{t("lang")}</legend><div className="flex flex-wrap gap-2">{(["az", "ru", "en"] as const).map((one) => <button key={one} type="button" className={CHIP} aria-pressed={lang === one} data-testid={`ask-lang-${one}`} onClick={() => setLang(one)}>{t(`langs.${one}`)}</button>)}</div></fieldset>
            </div>
          )}
        </DialogContent>
        {!adding && (
          <DialogFooter className="!flex-col !items-stretch">
            {problem && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-400" data-testid="ask-problem">{t(`problem.${problem}` as never)}</p>}
            <div className="flex items-center justify-between gap-3">
              {step > 0 ? <Button type="button" variant="ghost" className="min-h-12 rounded-xl" onClick={() => { setStep(step - 1); setProblem(null) }}><ArrowLeft className="mr-1.5 h-4 w-4" />{t("back")}</Button> : <span className="text-sm font-semibold text-muted-foreground" data-testid="ask-count">{t("chosen", { count: ids.length })}</span>}
              <Button type="submit" className="min-h-12 rounded-xl px-6 text-base" disabled={busy} data-testid="ask-next">{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : step === steps - 1 ? <Send className="mr-2 h-4 w-4" /> : null}{t(step === steps - 1 ? "send" : "next")}</Button>
            </div>
          </DialogFooter>
        )}
        {adding && problem && <p role="alert" className="px-6 pb-4 text-sm font-semibold text-red-700 dark:text-red-400">{t(`problem.${problem}` as never)}</p>}
      </form>
    </Dialog>
  )
}
