"use client"

/**
 * «Первые шаги» on «Рассылки» (owner 2026-12-05, mockup «Маркетинг» — «Давай»): a new company sees what it has
 * to set up once before its first campaign — the company's mail, the clients, the signature at the foot of every
 * letter — and the first campaign itself, which opens when the three are there.
 *
 * Which steps are done is the server's answer (`GET /api/v1/campaigns/first-steps`, the plan in
 * src/lib/campaigns/first-steps.ts): it reads what the send itself reads, so the card cannot say «ready» while the
 * send would refuse. Once a campaign has gone out the card has done its job and is not drawn. «Свернуть» folds it
 * to one line, per person and company; the steps are one click away, never gone.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CrmSection } from "@/components/ui/crm-section"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { firstStepsPlan, type FirstStep, type FirstStepsData } from "@/lib/campaigns/first-steps"
import { cn } from "@/lib/utils"

const ENDPOINT = "/api/v1/campaigns/first-steps"

async function readFirstSteps(signal?: AbortSignal): Promise<FirstStepsData | null> {
  const response = await fetch(ENDPOINT, { cache: "no-store", signal }).catch(() => null)
  const body = response?.ok ? await response.json().catch(() => null) : null
  return body?.success ? (body.data as FirstStepsData) : null
}

export function CampaignFirstSteps({ identity, onOpenChange }: {
  /** Organisation and user, so «Свернуть» is remembered per person, per company. */
  identity: string
  /** The card is shown open: the page's own «Новая рассылка» steps back so the card's step is the one to press. */
  onOpenChange?: (open: boolean) => void
}) {
  const t = useTranslations("campaignFirstSteps")
  const [data, setData] = useState<FirstStepsData | null>(null)
  const storageKey = `campaign-first-steps-collapsed:${identity}`
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    try { setCollapsed(window.localStorage.getItem(storageKey) === "1") } catch { setCollapsed(false) }
  }, [storageKey])

  useEffect(() => {
    const controller = new AbortController()
    void readFirstSteps(controller.signal).then((next) => { if (!controller.signal.aborted) setData(next) })
    return () => controller.abort()
  }, [identity])

  const shown = !!data && !data.sentAny
  const open = shown && !collapsed
  useEffect(() => { onOpenChange?.(open) }, [open, onOpenChange])

  const remember = useCallback((value: boolean) => {
    setCollapsed(value)
    try {
      if (value) window.localStorage.setItem(storageKey, "1")
      else window.localStorage.removeItem(storageKey)
    } catch { /* a private window keeps it for this visit only */ }
  }, [storageKey])

  const reload = useCallback(async () => {
    const next = await readFirstSteps()
    if (next) setData(next)
  }, [])

  if (!data || data.sentAny) return null
  const plan = firstStepsPlan(data)

  if (collapsed) {
    return (
      <CrmSection data-testid="campaign-first-steps" data-state="collapsed" aria-label={t("eyebrow")} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-orange-300 px-4 py-3 dark:border-orange-800">
        <p className="min-w-0 flex-1 text-sm"><span className="font-semibold">{t("eyebrow")}:</span> {t("collapsedLine", { done: plan.done })}</p>
        <Button variant="outline" onClick={() => remember(false)}>{t("expand")}</Button>
      </CrmSection>
    )
  }

  return (
    <CrmSection data-testid="campaign-first-steps" data-state="open" aria-labelledby="campaign-first-steps-title" className="space-y-5 border-orange-300 dark:border-orange-800">
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px] space-y-1.5">
          <p className="text-xs font-extrabold uppercase tracking-[0.09em] text-orange-700 dark:text-orange-300">{t("eyebrow")}</p>
          <h2 id="campaign-first-steps-title" className="text-xl font-bold">{plan.ready ? t("headlineReady") : t("headline")}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{plan.ready ? t("leadReady") : t("lead")}</p>
        </div>
        <div className="flex flex-[0_1_300px] flex-col gap-2">
          <div className="flex items-baseline justify-between text-sm text-muted-foreground">
            <span>{t("progressLabel")}</span>
            <b className="text-base text-foreground" data-testid="campaign-first-steps-progress">{t("progress", { done: plan.done })}</b>
          </div>
          <div
            role="progressbar"
            aria-label={t("progressLabel")}
            aria-valuemin={0}
            aria-valuemax={4}
            aria-valuenow={plan.done}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-orange-600 transition-[width] dark:bg-orange-500" style={{ width: `${(plan.done / 4) * 100}%` }} />
          </div>
          <Button variant="ghost" size="sm" className="self-end text-muted-foreground" onClick={() => remember(true)}>{t("collapse")}</Button>
        </div>
      </div>

      <ol aria-label={t("stepsLabel")} className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(230px,1fr))]">
        {plan.steps.map((step) => <StepCard key={step.id} step={step} data={data} onSaved={reload} />)}
      </ol>
    </CrmSection>
  )
}

function StepCard({ step, data, onSaved }: { step: FirstStep; data: FirstStepsData; onSaved: () => Promise<void> }) {
  const t = useTranslations("campaignFirstSteps")
  const [editing, setEditing] = useState(false)
  const titles = { mail: t("mailTitle"), clients: t("clientsTitle"), signature: t("signatureTitle"), first: t("firstTitle") }
  const texts = { mail: t("mailText"), clients: t("clientsText"), signature: t("signatureText"), first: t("firstText") }
  const state = step.done ? "done" : step.waiting ? "waiting" : step.locked ? "locked" : step.next ? "next" : "todo"

  return (
    <li
      data-step={step.id}
      data-state={state}
      aria-current={step.next ? "step" : undefined}
      className={cn(
        "flex min-w-0 flex-col gap-2.5 rounded-xl border p-4",
        step.done ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/20"
          : step.next ? "border-orange-300 bg-orange-50/40 dark:border-orange-800 dark:bg-orange-950/20"
            : step.waiting ? "border-amber-300 bg-amber-50/40 dark:border-amber-800 dark:bg-amber-950/20"
              : "border-border bg-card",
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-extrabold",
            step.done ? "bg-emerald-700 text-white dark:bg-emerald-600"
              : step.next ? "bg-orange-600 text-white dark:bg-orange-500"
                : "bg-muted text-muted-foreground",
          )}
        >{step.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : step.n}</span>
        <h3 className="text-base font-bold">
          <span className="sr-only">{step.n}. </span>{titles[step.id]}
        </h3>
      </div>
      <p className="flex-1 text-sm leading-5 text-muted-foreground">{texts[step.id]}</p>

      {step.id === "mail" ? <MailBody step={step} data={data} />
        : step.id === "clients" ? <ClientsBody step={step} data={data} />
          : step.id === "signature" ? <SignatureBody step={step} data={data} editing={editing} setEditing={setEditing} onSaved={onSaved} />
            : <FirstBody step={step} />}
    </li>
  )
}

/** The step's own action: dark when it is the step to do now, outlined otherwise. */
function StepAction({ step, href, children }: { step: FirstStep; href: string; children: ReactNode }) {
  if (step.next) return <Button asChild className="min-h-11 w-full"><Link href={href}>{children}</Link></Button>
  return <Button asChild variant="outline" className="min-h-11 w-full"><Link href={href}>{children}</Link></Button>
}

function AdminDoes() {
  const t = useTranslations("campaignFirstSteps")
  return <p className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><Lock className="h-4 w-4 shrink-0" aria-hidden="true" />{t("adminDoes")}</p>
}

function MailBody({ step, data }: { step: FirstStep; data: FirstStepsData }) {
  const t = useTranslations("campaignFirstSteps")
  if (step.done) {
    return <>
      <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">{t("mailDone", { email: data.mail.fromEmail ?? "" })}</p>
      {data.can.mail ? <Button asChild variant="outline" size="sm" className="min-h-9 self-start"><Link href="/settings/smtp-settings">{t("mailSettings")}</Link></Button> : null}
    </>
  }
  if (step.waiting) {
    const domain = data.mail.domain ?? ""
    return <>
      <p role="status" className="text-sm font-semibold text-amber-900 dark:text-amber-200">
        {data.mail.state === "failed" ? t("mailFailed", { domain }) : t("mailWaiting", { domain })}
      </p>
      {data.can.mail ? <Button asChild variant="outline" className="min-h-11 w-full"><Link href="/settings/smtp-settings">{t("mailRecords")}</Link></Button> : null}
    </>
  }
  return data.can.mail ? <StepAction step={step} href="/settings/smtp-settings">{t("mailCta")}</StepAction> : <AdminDoes />
}

function ClientsBody({ step, data }: { step: FirstStep; data: FirstStepsData }) {
  const t = useTranslations("campaignFirstSteps")
  if (step.done) {
    return <>
      <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">{t("clientsDone", { total: data.clients.total, withEmail: data.clients.withEmail })}</p>
      <Button asChild variant="outline" size="sm" className="min-h-9 self-start"><Link href="/contacts">{t("clientsList")}</Link></Button>
    </>
  }
  return <>
    {data.clients.total > 0 ? <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">{t("clientsNoEmail", { total: data.clients.total })}</p> : null}
    {data.can.clients ? <StepAction step={step} href="/contacts?import=1">{t("clientsCta")}</StepAction> : <AdminDoes />}
  </>
}

function SignatureBody({ step, data, editing, setEditing, onSaved }: {
  step: FirstStep
  data: FirstStepsData
  editing: boolean
  setEditing: (value: boolean) => void
  onSaved: () => Promise<void>
}) {
  const t = useTranslations("campaignFirstSteps")
  if (editing && data.can.signature) return <SignatureForm data={data} onClose={() => setEditing(false)} onSaved={onSaved} />
  if (step.done) {
    return <>
      <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">{data.signature.companyName} · {data.signature.address}</p>
      {data.can.signature ? <Button variant="outline" size="sm" className="min-h-9 self-start" onClick={() => setEditing(true)}>{t("signatureEdit")}</Button> : null}
    </>
  }
  if (!data.can.signature) return <AdminDoes />
  if (step.next) return <Button className="min-h-11 w-full" onClick={() => setEditing(true)}>{t("signatureCta")}</Button>
  return <Button variant="outline" className="min-h-11 w-full" onClick={() => setEditing(true)}>{t("signatureCta")}</Button>
}

function SignatureForm({ data, onClose, onSaved }: { data: FirstStepsData; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations("campaignFirstSteps")
  const [name, setName] = useState(data.signature.companyName)
  const [address, setAddress] = useState(data.signature.address)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  async function save() {
    setSaving(true); setFailed(false)
    const response = await fetch("/api/v1/settings/invoice", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyName: name.trim(), companyAddress: address.trim() }),
    }).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (!response?.ok || body?.success === false) { setSaving(false); setFailed(true); return }
    await onSaved()
    setSaving(false)
    onClose()
  }

  const ready = name.trim() !== "" && address.trim() !== ""
  return (
    <form className="space-y-2.5" onSubmit={(event) => { event.preventDefault(); if (ready && !saving) void save() }}>
      <div className="space-y-1">
        <Label htmlFor="campaign-signature-name">{t("signatureName")}</Label>
        <Input id="campaign-signature-name" value={name} maxLength={200} disabled={saving} onChange={(event) => setName(event.target.value)} className="min-h-11" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="campaign-signature-address">{t("signatureAddress")}</Label>
        <Input id="campaign-signature-address" value={address} maxLength={500} disabled={saving} placeholder={t("signatureAddressPlaceholder")} onChange={(event) => setAddress(event.target.value)} className="min-h-11" />
      </div>
      {failed ? <p role="alert" className="text-sm text-destructive">{t("signatureFailed")}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 flex-1" disabled={!ready || saving}>{t("signatureSave")}</Button>
        <Button type="button" variant="ghost" className="min-h-11" disabled={saving} onClick={onClose}>{t("signatureCancel")}</Button>
      </div>
    </form>
  )
}

function FirstBody({ step }: { step: FirstStep }) {
  const t = useTranslations("campaignFirstSteps")
  if (step.locked) {
    return <p className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground"><Lock className="h-4 w-4 shrink-0" aria-hidden="true" />{t("firstLocked")}</p>
  }
  return <StepAction step={step} href="/campaigns/new">{t("firstCta")}</StepAction>
}

/** The empty list: what the first campaign will look like, and where its results will be. */
export function CampaignListExample() {
  const t = useTranslations("campaignFirstSteps")
  return (
    <CrmSection data-testid="campaign-list-example" aria-labelledby="campaign-list-example-title" className="space-y-3.5">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h2 id="campaign-list-example-title" className="text-base font-bold">{t("exampleTitle")}</h2>
        <span className="text-sm text-muted-foreground">{t("exampleLead")}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-3.5">
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-bold text-muted-foreground">{t("exampleBadge")}</span>
        <b className="text-[15px]">{t("exampleName")}</b>
        <span className="text-sm text-muted-foreground">· {t("exampleMeta")}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t("exampleResults")}</p>
    </CrmSection>
  )
}
