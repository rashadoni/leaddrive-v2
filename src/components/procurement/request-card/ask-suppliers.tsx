"use client"

/** Asking for prices in three questions: whom, until when, anything to say. The last step says who gets a letter and who is waiting for a link. */
import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, ArrowRight, Check, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { EMAIL, SupplierPick } from "./supplier-pick"
import { Picture } from "@/components/erp/work-parts"
import { localDay } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format-date"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"
import { cn } from "@/lib/utils"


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
  const [step, setStep] = useState(0)
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [dueDay, setDueDay] = useState(() => localDay(3))
  const [message, setMessage] = useState("")
  const [lang, setLang] = useState<InquiryLang>("az")
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setStep(0); setChosen({}); setProblem(null); setAdding(false); setDueDay(localDay(3)); setMessage("")
  }, [open])

  const ids = Object.keys(chosen), byMail = ids.filter((id) => chosen[id].trim()), byHand = ids.length - byMail.length
  const steps = running ? 1 : 3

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
      if (!res.ok || !out.data) { setProblem(res.status === 403 ? "RIGHT" : out.code && ["DUE_PASSED", "DUE_FAR", "EMAIL", "ALREADY_ASKED", "TOO_MANY_SUPPLIERS", "REQUEST_NOT_OPEN", "SUPPLIER_CLOSED"].includes(out.code) ? out.code : "FAILED"); return }
      if (out.data.emailed === out.data.invited) toast.success(t("done", { count: out.data.invited }))
      else toast.success(t("donePart", { mailed: out.data.emailed, hand: out.data.invited - out.data.emailed }))
      onOpenChange(false); onAsked()
    } catch { setProblem("FAILED") } finally { setBusy(false) }
  }

  const title = running ? t("titleMore") : t(`title.${step}` as never)
  return (
    <Dialog open={open} onOpenChange={(value) => { if (!busy) onOpenChange(value) }} widthClassName="max-w-[46rem]" mobileFullscreen>
      <form onSubmit={(event) => { event.preventDefault(); if (!adding) next() }} data-testid="ask-suppliers" data-step={step}>
        <DialogHeader>
          {!running && <div className="mb-3 flex gap-1.5" aria-hidden>{[0, 1, 2].map((one) => <span key={one} className={cn("h-1.5 flex-1 rounded-full", one <= step ? "bg-primary" : "bg-muted")} />)}</div>}
          <div className="flex items-center gap-3.5"><Picture name={step === 0 ? "warehouse/party" : step === 1 ? "documents/deadline" : "documents/mail"} /><DialogTitle className="!text-xl !font-bold">{title}</DialogTitle></div>
        </DialogHeader>
        <DialogContent>
          {step === 0 && (
            <SupplierPick asked={asked} chosen={chosen} onChange={(next) => { setProblem(null); setChosen(next) }} onAdding={setAdding} />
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
      </form>
    </Dialog>
  )
}
