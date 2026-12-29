"use client"

/**
 * «Təchizatçı əlavə et»: the VÖEN first (owner 2026-12-29). Ten digits, and the tax registry writes the name, the
 * director, the address and the city; a supplier this organization already has is told at once, with the way to its card.
 * A foreign supplier has no VÖEN: the field stays empty and the rest is typed as before.
 */
import { useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { AlertTriangle, ArrowRight, Check, Info, Loader2, Plus, RotateCw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { nameQuoted } from "@/lib/name-in-quotes"
import {
  EMPTY_SUPPLIER, isFromRegistry, REGISTRY_FIELDS, wholeVoen, withoutRegistry, withRegistry,
  type FromRegistry, type RegistryField, type SupplierForm, type SupplierVoenAnswer,
} from "@/lib/procurement/supplier-by-voen"
import { cn } from "@/lib/utils"

const TONE = {
  good: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200",
  warn: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
  calm: "border-border bg-muted/40 text-foreground",
} as const

function Note({ tone, icon, testId, children }: { tone: keyof typeof TONE; icon: React.ReactNode; testId: string; children: React.ReactNode }) {
  return (
    <div role="status" data-testid={testId} className={cn("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", TONE[tone])}>
      <span className="mt-0.5 shrink-0 [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">{icon}</span>
      <div className="min-w-0 flex-1 space-y-1">{children}</div>
    </div>
  )
}

const Chip = ({ children, bad }: { children: React.ReactNode; bad?: boolean }) => (
  <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", bad ? "border-amber-400 dark:border-amber-700" : "border-current/25")}>{children}</span>
)

export function SupplierCreateDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void }) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next) }} widthClassName="max-w-[46rem]" maxHeightClassName="max-h-[94vh]">
      <NewSupplier saving={saving} setSaving={setSaving} onCancel={() => onOpenChange(false)} onSaved={() => { onOpenChange(false); onCreated() }} />
    </Dialog>
  )
}

/** Lives while the window is open: closed and opened again, it starts empty. */
function NewSupplier({ saving, setSaving, onCancel, onSaved }: { saving: boolean; setSaving: (saving: boolean) => void; onCancel: () => void; onSaved: () => void }) {
  const t = useTranslations("procurement.suppliers")
  const [draft, setDraft] = useState<{ form: SupplierForm; written: FromRegistry }>({ form: EMPTY_SUPPLIER, written: {} })
  const [answer, setAnswer] = useState<SupplierVoenAnswer | null>(null)
  const [asking, setAsking] = useState(false)
  const [voenShort, setVoenShort] = useState(false)
  /** «Yenə də ikinci kart aç»: the supplier is known and a second card is wanted. */
  const [second, setSecond] = useState(false)
  const [more, setMore] = useState(false)
  /** Only the latest question may write into the form. */
  const questions = useRef(0)
  const { form, written } = draft

  const ask = async (voen: string, again: boolean) => {
    const question = ++questions.current
    setSecond(again)
    setAnswer(null)
    setAsking(true)
    const response = await fetch("/api/v1/procurement/suppliers/by-voen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(again ? { voen, again: true } : { voen }),
    }).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (question !== questions.current) return
    const told: SupplierVoenAnswer = response?.ok && body?.data ? body.data : { supplier: null, company: null, card: null, problem: "UNAVAILABLE" }
    setAsking(false)
    setAnswer(told)
    const card = told.card
    if (!card) return
    // What was typed while the registry was answering stays: the card goes into the fields empty now.
    setDraft((now) => withRegistry(now.form, card))
  }

  const changeVoen = (raw: string) => {
    const before = wholeVoen(form.voen)
    const voen = wholeVoen(raw)
    setVoenShort(false)
    if (voen && voen === before) {
      setDraft({ form: { ...form, voen: raw }, written })
      return
    }
    setDraft({ form: { ...withoutRegistry(form, written), voen: raw }, written: {} })
    if (voen) {
      void ask(voen, false)
      return
    }
    questions.current += 1
    setAsking(false)
    setAnswer(null)
  }

  const change = (key: keyof SupplierForm, value: string) => setDraft((now) => ({ ...now, form: { ...now.form, [key]: value } }))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    // Enter in the only field of the known-supplier view: the next step is one of its buttons.
    if (answer?.supplier) return
    if (form.voen.trim() && !wholeVoen(form.voen)) {
      setVoenShort(true)
      document.getElementById("supplier-voen")?.focus()
      return
    }
    if (!form.name.trim()) {
      toast.error(t("nameRequired"))
      return
    }
    setSaving(true)
    try {
      const res = await fetch("/api/v1/procurement/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(body?.code === "INVALID_VOEN" ? t("invalidVoen") : t("createFailed"))
        return
      }
      toast.success(t("created"))
      onSaved()
    } catch {
      toast.error(t("createFailed"))
    } finally {
      setSaving(false)
    }
  }

  const field = (key: Exclude<keyof SupplierForm, "voen" | "description">, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const registry = (REGISTRY_FIELDS as readonly string[]).includes(key) && isFromRegistry(form, written, key as RegistryField)
    return (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor={`supplier-${key}`}>{t(key)}</Label>
          {registry && <span className="text-xs text-emerald-700 dark:text-emerald-300" data-testid={`from-registry-${key}`}>{t("fromRegistry")}</span>}
        </div>
        <Input autoComplete={NO_AUTOFILL} id={`supplier-${key}`} value={form[key]} onChange={(e) => change(key, e.target.value)} {...props} />
      </div>
    )
  }

  const known = answer?.supplier ?? null
  const card = answer?.card ?? null
  const voen = wholeVoen(form.voen)

  return (
    <form onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{t("add")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        <div className="space-y-4">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="supplier-voen">{t("voen")}</Label>
              <Input autoComplete={NO_AUTOFILL}
                id="supplier-voen" inputMode="numeric" maxLength={40} autoFocus placeholder="1234567891" value={form.voen}
                aria-describedby={voenShort ? "supplier-voen-short" : "supplier-voen-hint"} aria-invalid={voenShort || undefined}
                className={cn("h-11 text-base tabular-nums tracking-wide", voenShort && "border-red-500")}
                onChange={(e) => changeVoen(e.target.value)}
              />
              {voenShort && <p id="supplier-voen-short" className="text-xs text-red-700 dark:text-red-300">{t("voenShort", { count: form.voen.replace(/\D/g, "").length })}</p>}
            </div>

            {/* What the ten digits will do, and in the same place what they did. */}
            <div className="space-y-2 self-start">
              {!asking && !answer && <Note tone="calm" testId="supplier-voen-hint" icon={<Info />}><p id="supplier-voen-hint">{t("voenHint")}</p></Note>}

              {asking && <Note tone="calm" testId="supplier-asking" icon={<Loader2 className="animate-spin motion-reduce:animate-none" />}><p>{t("asking")}</p></Note>}

              {known && (
                <Note tone="warn" testId="supplier-known" icon={<AlertTriangle />}>
                  <p className="font-medium">{t(known.active ? "knownSupplier" : "knownSupplierInactive", { name: known.name, quoted: nameQuoted(known.name) })}</p>
                  <p>{t("knownHint")}</p>
                </Note>
              )}

              {card && (
                <Note tone={card.active === false ? "warn" : "good"} testId="supplier-card" icon={card.active === false ? <AlertTriangle /> : <Check />}>
                  <p className="font-medium">{card.active === false ? t("inactiveNote") : t("filled")}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {card.active !== null && <Chip bad={!card.active}>{t(card.active ? "works" : "worksNot")}</Chip>}
                    {card.vatPayer !== null && <Chip>{t(card.vatPayer ? "vatPayer" : "vatPayerNot")}</Chip>}
                  </div>
                </Note>
              )}

              {answer?.problem && (
                <Note tone="calm" testId="supplier-problem" icon={<Info />}>
                  <p>{t(answer.problem === "NOT_FOUND" ? "notFound" : "unavailable")}</p>
                  {answer.problem === "UNAVAILABLE" && voen && (
                    <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => void ask(voen, second)}><RotateCw aria-hidden="true" />{t("tryAgain")}</Button>
                  )}
                </Note>
              )}

              {answer?.company && (
                <Note tone="calm" testId="supplier-company" icon={<Info />}>
                  <p>{t("knownCompany", { name: answer.company.name, quoted: nameQuoted(answer.company.name) })}</p>
                </Note>
              )}
            </div>
          </div>

          {!known && (
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              <div className="sm:col-span-2">{field("name", { required: true, maxLength: 200 })}</div>
              {field("director", { maxLength: 200 })}
              {field("city", { maxLength: 120 })}
              <div className="sm:col-span-2">{field("address", { maxLength: 500 })}</div>
              {field("phone", { type: "tel", maxLength: 60 })}
              {field("email", { type: "email", maxLength: 200 })}
              {more ? (
                <>
                  <div className="sm:col-span-2">{field("website", { maxLength: 300, autoFocus: true })}</div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="supplier-description">{t("notes")}</Label>
                    <Textarea autoComplete={NO_AUTOFILL} id="supplier-description" rows={3} maxLength={2000} value={form.description} onChange={(e) => change("description", e.target.value)} />
                  </div>
                </>
              ) : (
                <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setMore(true)}><Plus aria-hidden="true" />{t("more")}</Button>
              )}
            </div>
          )}
        </div>
      </DialogContent>
      <DialogFooter className="flex-wrap">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>{t("cancel")}</Button>
        {known && voen ? (
          <>
            <Button type="button" variant="outline" onClick={() => void ask(voen, true)}>{t("addAnyway")}</Button>
            <Button asChild><Link href={`/procurement/suppliers/${known.id}`} data-testid="open-known-supplier">{t("openKnown")}<ArrowRight aria-hidden="true" /></Link></Button>
          </>
        ) : (
          <Button type="submit" disabled={saving}>
            {saving ? <><Loader2 className="animate-spin" aria-hidden="true" />{t("saving")}</> : t("save")}
          </Button>
        )}
      </DialogFooter>
    </form>
  )
}
