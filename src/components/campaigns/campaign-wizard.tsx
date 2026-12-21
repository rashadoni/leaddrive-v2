"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Loader2, Lock, Send, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { cn } from "@/lib/utils"
import type { Locale } from "@/i18n/routing"
import { campaignRefusalText } from "@/lib/campaigns/send-refusal-text"
import { campaignFieldValues, campaignGreeting, fillCampaignText, UNSUBSCRIBE_LABEL } from "@/lib/campaigns/content"
import {
  LETTER_BAND,
  LETTER_FOOTER_SLOT,
  LETTER_KINDS,
  LETTER_LIMITS,
  letterButtonHref,
  readWizardLetter,
  renderWizardLetterHtml,
  starterLetter,
  wizardLetterIsEmpty,
  type LetterFooter,
  type LetterKind,
  type WizardLetter,
} from "@/lib/campaigns/wizard-letter"

/**
 * The campaign wizard — `/campaigns/new` (owner 2026-12-05, mockup «Маркетинг»,
 * «Давай»): whom → the letter → from whom and the subject → the check.
 *
 * Every number on it comes from the server's own reading: who gets the letter
 * is the send's audience (`previewEmailAudience`), whether mail can leave is
 * the send's transport (`emailSenderStatus`), and the letter in the preview is
 * the HTML the send draws (`renderWizardLetterHtml`). What would stop the send
 * is said before the button, with a button that fixes it; the send itself
 * refuses the same things (`MAIL_NOT_CONNECTED`, `LETTER_EMPTY`).
 *
 * The draft is written on every move between steps; `?id=` reopens it.
 */

type Step = 1 | 2 | 3 | 4

type SenderStatus =
  | { ready: true; via: "domain"; fromName: string; fromEmail: string; replyTo: string }
  | { ready: false; via: null; fromName: string; fromEmail: null; connection?: { status: "pending" | "failed"; domain: string; fromEmail: string } | null }

type WizardGroup = { id: string; kind: "all" | "segment"; name: string | null; size: number }

type WizardContext = {
  sender: SenderStatus
  locale: Locale
  company: LetterFooter
  me: { email: string | null; name: string }
  canConnectMail: boolean
  groups: WizardGroup[]
  templates: { id: string; name: string; subject: string | null }[]
}

type AudiencePreview = {
  total: number
  eligible: number
  noAddress: number
  refused: number
  unsubscribed: number
  duplicates: number
  noName: number
  sample: { name: string; company: string | null }[]
}

type LetterSource = { mode: "starter"; kind: LetterKind } | { mode: "template"; templateId: string }

type Outcome =
  | { kind: "sent"; sent: number; total: number }
  | { kind: "scheduled" }

const SMTP_SETTINGS = "/settings/smtp-settings"
const SUBJECT_COMFORT = 60

const KIND_TEXT: Record<LetterKind, { name: string; use: string }> = {
  news: { name: "kindNews", use: "kindNewsUse" },
  offer: { name: "kindOffer", use: "kindOfferUse" },
  invite: { name: "kindInvite", use: "kindInviteUse" },
  thanks: { name: "kindThanks", use: "kindThanksUse" },
  comeback: { name: "kindComeback", use: "kindComebackUse" },
  blank: { name: "kindBlank", use: "kindBlankUse" },
}

function orgHeaders(orgId: string | undefined, json = false): Record<string, string> {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(orgId ? { "x-organization-id": String(orgId) } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

/** Tomorrow, 10:00 on the person's own clock. */
function tomorrowAtTen(now: Date = new Date()): Date {
  const at = new Date(now)
  at.setDate(at.getDate() + 1)
  at.setHours(10, 0, 0, 0)
  return at
}

function emptyLetter(kind: LetterKind): WizardLetter {
  return { kind, heading: "", body: "", buttonText: "", buttonUrl: "", preheader: "" }
}

/**
 * The letter as a customer reads it, for the preview frame: the send's own
 * HTML with one recipient's fields filled and the «unsubscribe» line where the
 * send puts it.
 */
function previewDocument(html: string, values: Record<string, string>, locale: Locale): string {
  const filled = fillCampaignText(html, values, { html: true })
  const unsubscribe = `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e5e5;font-size:12px;color:#8a8a8a;"><a href="#" style="color:#8a8a8a;">${UNSUBSCRIBE_LABEL[locale]}</a></div>`
  const body = filled.includes(LETTER_FOOTER_SLOT) ? filled.replace(LETTER_FOOTER_SLOT, unsubscribe) : filled + unsubscribe
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body style="margin:0;background:#F4F5F7;">${body}</body></html>`
}

/** The letter in a frame that grows with it — no scroll inside the page. */
function LetterFrame({ html, title }: { html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(420)
  const fit = useCallback(() => {
    const doc = frame.current?.contentDocument
    if (!doc?.documentElement) return
    const next = Math.max(200, doc.documentElement.scrollHeight)
    setHeight((current) => (Math.abs(current - next) > 2 ? next : current))
  }, [])
  useEffect(() => { fit() }, [html, fit])
  return (
    <iframe
      ref={frame}
      title={title}
      srcDoc={html}
      sandbox="allow-same-origin allow-popups"
      onLoad={fit}
      className="block w-full rounded-lg border bg-white"
      style={{ height }}
      data-testid="wizard-letter-frame"
    />
  )
}

function InboxRow({ fromName, subject, preheader, now, emptySubject }: { fromName: string; subject: string; preheader: string; now: string; emptySubject: string }) {
  const initial = (fromName.trim()[0] || "•").toUpperCase()
  return (
    <div className="flex items-start gap-3 rounded-lg border bg-card p-3" data-testid="wizard-inbox-row">
      <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-700 text-sm font-bold text-white">{initial}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-sm font-semibold">{fromName}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{now}</span>
        </div>
        <div className="text-sm font-semibold">{subject.trim() || emptySubject}</div>
        {preheader.trim() && <div className="text-sm text-muted-foreground">{preheader}</div>}
      </div>
    </div>
  )
}

export function CampaignWizard({ draftId }: { draftId?: string }) {
  const t = useTranslations("campaignWizard")
  const tc = useTranslations("campaigns")
  const tCommon = useTranslations("common")
  const { data: session, status: sessionStatus } = useSession()
  const orgId = session?.user?.organizationId ? String(session.user.organizationId) : undefined
  const userKey = session?.user?.id

  const [ctx, setCtx] = useState<WizardContext | null>(null)
  const [loadError, setLoadError] = useState("")
  const [blocked, setBlocked] = useState<"" | "notEditable" | "notWizard">("")

  const [step, setStep] = useState<Step>(1)
  const [seen, setSeen] = useState<Step>(1)
  const [campaignId, setCampaignId] = useState<string | null>(draftId ?? null)
  const [keepName, setKeepName] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedOnce, setSavedOnce] = useState(false)
  const [saveError, setSaveError] = useState("")

  const [group, setGroup] = useState("all")
  const [preview, setPreview] = useState<AudiencePreview | null>(null)
  const [previewState, setPreviewState] = useState<"loading" | "ready" | "failed">("loading")
  const [previewNonce, setPreviewNonce] = useState(0)

  const [source, setSource] = useState<LetterSource>({ mode: "starter", kind: "news" })
  const [letter, setLetter] = useState<WizardLetter>(emptyLetter("news"))
  const [subject, setSubject] = useState("")
  const [subjectTouched, setSubjectTouched] = useState(false)
  const [preheaderTouched, setPreheaderTouched] = useState(false)
  const [templateHtml, setTemplateHtml] = useState<Record<string, string>>({})
  const [replaceWith, setReplaceWith] = useState<LetterKind | null>(null)

  const [test, setTest] = useState<{ state: "idle" | "sending" | "sent" | "failed"; text: string }>({ state: "idle", text: "" })
  const [when, setWhen] = useState<"now" | "tomorrow">("now")
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState("")
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const restored = useRef(false)

  // ── Load the context, then the draft ─────────────────────────────────────
  useEffect(() => {
    if (sessionStatus === "loading") return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch("/api/v1/campaigns/wizard", { headers: orgHeaders(orgId) })
        const json = await res.json()
        if (!res.ok || !json.success) throw new Error(json.error || "load")
        const context = json.data as WizardContext
        if (cancelled) return
        if (draftId && !restored.current) {
          restored.current = true
          const draftRes = await fetch(`/api/v1/campaigns/${draftId}`, { headers: orgHeaders(orgId) })
          const draft = await draftRes.json()
          if (!draftRes.ok || !draft.success) throw new Error(draft.error || "load")
          const row = draft.data as Record<string, unknown>
          const flow = isRecord(row.flowData) ? row.flowData : {}
          if (row.type !== "email" || flow.wizard !== true) setBlocked("notWizard")
          else if (!["draft", "scheduled"].includes(String(row.status))) setBlocked("notEditable")
          else {
            const restoredLetter = readWizardLetter(row.flowData)
            if (restoredLetter) {
              setSource({ mode: "starter", kind: restoredLetter.kind })
              setLetter(restoredLetter)
            } else if (typeof row.templateId === "string" && row.templateId) {
              setSource({ mode: "template", templateId: row.templateId })
            }
            setSubject(typeof row.subject === "string" ? row.subject : "")
            setSubjectTouched(true)
            setPreheaderTouched(true)
            setGroup(row.recipientMode === "segment" && typeof row.segmentId === "string" && row.segmentId ? row.segmentId : "all")
            setKeepName(typeof row.name === "string" ? row.name : null)
            setSeen(4)
          }
        } else if (!draftId) {
          const first = starterLetter(context.locale, "news", context.company.companyName)
          setLetter({ kind: "news", heading: first.heading, body: first.body, buttonText: first.buttonText, buttonUrl: "", preheader: first.preheader })
          setSubject(first.subject)
        }
        setCtx(context)
      } catch {
        if (!cancelled) setLoadError(t("loadFailed"))
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionStatus, userKey, orgId, draftId])

  // ── Who gets it — the send's own count for the chosen group ──────────────
  useEffect(() => {
    if (!ctx || blocked) return
    const controller = new AbortController()
    setPreviewState("loading")
    ;(async () => {
      try {
        const res = await fetch("/api/v1/campaigns/eligibility", {
          method: "POST",
          headers: orgHeaders(orgId, true),
          signal: controller.signal,
          body: JSON.stringify(group === "all" ? { type: "email", recipientMode: "all" } : { type: "email", recipientMode: "segment", segmentId: group }),
        })
        const json = await res.json()
        if (controller.signal.aborted) return
        if (!res.ok || !json.success) throw new Error("preview")
        setPreview(json.data as AudiencePreview)
        setPreviewState("ready")
      } catch {
        if (!controller.signal.aborted) setPreviewState("failed")
      }
    })()
    return () => controller.abort()
  }, [ctx, blocked, group, orgId, previewNonce])

  // ── The saved template's HTML for its preview ────────────────────────────
  const templateId = source.mode === "template" ? source.templateId : null
  useEffect(() => {
    if (!templateId || templateHtml[templateId] !== undefined) return
    let cancelled = false
    fetch(`/api/v1/email-templates/${templateId}`, { headers: orgHeaders(orgId) })
      .then((res) => res.json())
      .then((json) => {
        if (cancelled) return
        const html = typeof json?.data?.htmlBody === "string" ? json.data.htmlBody : ""
        setTemplateHtml((current) => ({ ...current, [templateId]: html }))
      })
      .catch(() => { if (!cancelled) setTemplateHtml((current) => ({ ...current, [templateId]: "" })) })
    return () => { cancelled = true }
  }, [templateId, templateHtml, orgId])

  // ── What the screen knows ────────────────────────────────────────────────
  const locale: Locale = ctx?.locale ?? "ru"
  const senderOk = ctx?.sender.ready === true
  const chosenGroup = ctx?.groups.find((item) => item.id === group) ?? ctx?.groups[0]
  const groupName = chosenGroup?.kind === "segment" && chosenGroup.name ? chosenGroup.name : t("groupAll")
  const letterEmpty = source.mode === "starter" && wizardLetterIsEmpty(letter)
  const subjectEmpty = subject.trim() === ""
  const eligible = preview?.eligible ?? 0
  const nobody = previewState === "ready" && eligible === 0
  const skipped = preview ? preview.noAddress + preview.refused + preview.unsubscribed + preview.duplicates : 0
  const buttonUrlBad = source.mode === "starter" && letter.buttonUrl.trim() !== "" && letterButtonHref(letter.buttonUrl) === null
  const noButton = source.mode === "starter" && letter.buttonText.trim() !== "" && letterButtonHref(letter.buttonUrl) === null
  const starterWords = useMemo(() => {
    if (!ctx || source.mode !== "starter" || source.kind === "blank") return false
    const starter = starterLetter(ctx.locale, source.kind, ctx.company.companyName)
    return letter.heading === starter.heading && letter.body === starter.body
  }, [ctx, source, letter.heading, letter.body])
  // The person changed the ready words (or wrote into the blank letter): another
  // ready letter would erase them, so it asks first.
  const ownWords = useMemo(() => {
    if (!ctx || source.mode !== "starter") return false
    const starter = starterLetter(ctx.locale, source.kind, ctx.company.companyName)
    return letter.heading !== starter.heading || letter.body !== starter.body
  }, [ctx, source, letter.heading, letter.body])
  const templateName = source.mode === "template" ? ctx?.templates.find((item) => item.id === source.templateId)?.name ?? "" : ""
  const letterName = source.mode === "starter" ? t(KIND_TEXT[source.kind].name) : templateName

  type Blocker = { text: string; cta: string; go: () => void; external?: string }
  const goStep = useCallback((next: Step) => {
    setStep(next)
    setSeen((current) => (next > current ? next : current))
    if (typeof window !== "undefined") window.scrollTo?.({ top: 0 })
  }, [])

  const blockers: Blocker[] = []
  if (ctx && !senderOk) blockers.push({ text: t("blockerMail"), cta: t("blockerMailCta"), go: () => goStep(3), external: ctx.canConnectMail ? SMTP_SETTINGS : undefined })
  if (nobody) blockers.push({ text: t("blockerNobody"), cta: t("blockerNobodyCta"), go: () => goStep(1) })
  if (letterEmpty) blockers.push({ text: t("blockerLetter"), cta: t("blockerLetterCta"), go: () => goStep(2) })
  if (subjectEmpty) blockers.push({ text: t("blockerSubject"), cta: t("blockerSubjectCta"), go: () => goStep(3) })
  const canSend = Boolean(ctx) && blockers.length === 0 && previewState === "ready"

  const problem: Record<Step, string> = {
    1: nobody ? t("blockerNobody") : "",
    2: letterEmpty ? t("blockerLetter") : "",
    3: ctx && !senderOk ? t("checkSenderBad") : subjectEmpty ? t("checkSubjectBad") : "",
    4: "",
  }

  // ── The letter, drawn as the send draws it ───────────────────────────────
  const sampleName = preview?.sample.find((person) => person.name.trim())?.name ?? ""
  const fieldValues = useMemo(() => {
    if (!ctx) return {}
    return campaignFieldValues(
      { fullName: sampleName, email: ctx.me.email, company: preview?.sample.find((person) => person.name === sampleName)?.company ?? null },
      {
        campaignName: subject || letter.heading,
        senderName: ctx.me.name || ctx.company.companyName,
        locale: ctx.locale,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        now: new Date(),
      },
    )
  }, [ctx, sampleName, preview, subject, letter.heading])
  const letterHtml = useMemo(() => {
    if (!ctx) return ""
    if (source.mode === "template") return templateHtml[source.templateId] ?? ""
    return renderWizardLetterHtml(letter, ctx.company)
  }, [ctx, source, letter, templateHtml])
  const previewHtml = useMemo(() => (ctx ? previewDocument(letterHtml, fieldValues, ctx.locale) : ""), [ctx, letterHtml, fieldValues])

  // ── Save the draft ───────────────────────────────────────────────────────
  const campaignName = useCallback(() => {
    if (keepName) return keepName
    const words = (subject.trim() || letter.heading.trim()).slice(0, 200)
    return words || t("untitled", { date: new Date().toLocaleDateString() })
  }, [keepName, subject, letter.heading, t])

  const payload = useCallback(() => ({
    name: campaignName(),
    type: "email",
    subject: subject.trim(),
    recipientMode: group === "all" ? "all" : "segment",
    segmentId: group === "all" ? "" : group,
    templateId: source.mode === "template" ? source.templateId : "",
    flowData: {
      wizard: true,
      ...(source.mode === "starter" ? { emailLetter: { ...letter, kind: source.kind } } : {}),
    },
  }), [campaignName, subject, group, source, letter])

  const saveDraft = useCallback(async (extra: Record<string, unknown> = {}): Promise<string | null> => {
    setSaving(true)
    setSaveError("")
    try {
      const body = JSON.stringify({ ...payload(), ...extra })
      const res = campaignId
        ? await fetch(`/api/v1/campaigns/${campaignId}`, { method: "PUT", headers: orgHeaders(orgId, true), body })
        : await fetch("/api/v1/campaigns", { method: "POST", headers: orgHeaders(orgId, true), body })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setSaveError(t("saveFailed", { reason: campaignRefusalText(json, tc, tCommon("errorGeneric")) }))
        return null
      }
      const id = String(json.data?.id ?? campaignId ?? "")
      if (!campaignId && id) {
        setCampaignId(id)
        if (typeof window !== "undefined") window.history.replaceState(null, "", `/campaigns/new?id=${id}`)
      }
      setSavedOnce(true)
      return id || null
    } catch {
      setSaveError(t("saveFailed", { reason: tCommon("errorGeneric") }))
      return null
    } finally {
      setSaving(false)
    }
  }, [payload, campaignId, orgId, t, tc, tCommon])

  const move = useCallback((next: Step) => {
    void saveDraft()
    goStep(next)
  }, [saveDraft, goStep])

  // ── Pick a letter ────────────────────────────────────────────────────────
  const applyStarter = (kind: LetterKind) => {
    if (!ctx) return
    const starter = starterLetter(ctx.locale, kind, ctx.company.companyName)
    setSource({ mode: "starter", kind })
    setLetter((current) => ({
      kind,
      heading: starter.heading,
      body: starter.body,
      buttonText: starter.buttonText,
      buttonUrl: current.buttonUrl,
      preheader: preheaderTouched ? current.preheader : starter.preheader,
    }))
    if (!subjectTouched) setSubject(starter.subject)
    setTest({ state: "idle", text: "" })
  }
  const pickStarter = (kind: LetterKind) => {
    if (source.mode === "starter" && source.kind === kind) return
    if (ownWords) { setReplaceWith(kind); return }
    applyStarter(kind)
  }
  const pickTemplate = (id: string) => {
    setSource({ mode: "template", templateId: id })
    const template = ctx?.templates.find((item) => item.id === id)
    if (!subjectTouched && template?.subject) setSubject(template.subject)
    setTest({ state: "idle", text: "" })
  }

  // ── Test to oneself ──────────────────────────────────────────────────────
  const sendTest = async () => {
    setTest({ state: "sending", text: "" })
    const id = await saveDraft()
    if (!id) { setTest({ state: "failed", text: t("testFailed", { reason: tCommon("errorGeneric") }) }); return }
    try {
      const res = await fetch(`/api/v1/campaigns/${id}/test-send`, { method: "POST", headers: orgHeaders(orgId) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setTest({ state: "failed", text: t("testFailed", { reason: campaignRefusalText(json, tc, tCommon("errorGeneric")) }) })
        return
      }
      setTest({ state: "sent", text: t("testSent", { email: String(json.data?.to ?? ctx?.me.email ?? "") }) })
    } catch {
      setTest({ state: "failed", text: t("testFailed", { reason: tCommon("errorGeneric") }) })
    }
  }

  // ── Send or schedule ─────────────────────────────────────────────────────
  const send = async () => {
    if (!canSend || sending) return
    setSending(true)
    setSendError("")
    try {
      if (when === "tomorrow") {
        const id = await saveDraft({ status: "scheduled", scheduledAt: tomorrowAtTen().toISOString() })
        if (id) setOutcome({ kind: "scheduled" })
        return
      }
      const id = await saveDraft()
      if (!id) return
      const res = await fetch(`/api/v1/campaigns/${id}/send`, { method: "POST", headers: orgHeaders(orgId) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setSendError(campaignRefusalText(json, tc, tCommon("errorGeneric")))
        return
      }
      setOutcome({ kind: "sent", sent: Number(json.data?.sent ?? 0), total: Number(json.data?.total ?? 0) })
    } catch {
      setSendError(tCommon("errorGeneric"))
    } finally {
      setSending(false)
    }
  }

  // ── Screens ──────────────────────────────────────────────────────────────
  if (loadError) {
    return <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">{loadError}</div>
  }
  if (blocked) {
    return (
      <div className="space-y-3 rounded-xl border bg-card p-5" data-testid="wizard-blocked">
        <p className="text-sm">{t(blocked)}</p>
        <Button asChild variant="outline"><Link href={draftId ? `/campaigns/${draftId}` : "/campaigns"}>{t("openCampaign")}</Link></Button>
      </div>
    )
  }
  if (!ctx) {
    return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{tCommon("loading")}</div>
  }

  if (outcome) {
    const failed = outcome.kind === "sent" ? Math.max(0, outcome.total - outcome.sent) : 0
    return (
      <section className="mx-auto max-w-2xl space-y-4 rounded-xl border bg-card p-6" data-testid="wizard-outcome" role="status">
        <CheckCircle2 className="h-8 w-8 text-green-600" aria-hidden />
        <h2 className="text-xl font-bold">{outcome.kind === "sent" ? t("sentTitle", { sent: outcome.sent, total: outcome.total }) : t("scheduledTitle")}</h2>
        <p className="text-sm text-muted-foreground">{outcome.kind === "sent" ? t("sentText") : t("scheduledText")}</p>
        {failed > 0 && <p className="text-sm text-amber-800">{t("sentPartial", { count: failed })}</p>}
        <div className="flex flex-wrap gap-2">
          {campaignId && <Button asChild><Link href={`/campaigns/${campaignId}`}>{t("openCampaign")}</Link></Button>}
          <Button asChild variant="outline"><Link href="/campaigns">{t("toList")}</Link></Button>
        </div>
      </section>
    )
  }

  const stepLabels: Record<Step, string> = { 1: t("stepWho"), 2: t("stepLetter"), 3: t("stepFrom"), 4: t("stepCheck") }
  const stepValues: Record<Step, string> = {
    1: previewState === "ready" ? `${new Intl.NumberFormat(locale).format(eligible)} · ${groupName}` : groupName,
    2: letterName,
    3: subject.trim() || t("noSubject"),
    4: when === "tomorrow" ? t("whenTomorrow") : t("whenNow"),
  }
  const nextLabel: Record<Exclude<Step, 4>, string> = { 1: t("nextLetter"), 2: t("nextFrom"), 3: t("nextCheck") }
  const nowLabel = t("inboxNow")
  const subjectLength = subject.length
  const subjectHint = subjectEmpty ? t("subjectEmpty") : subjectLength > SUBJECT_COMFORT ? t("subjectLong") : t("subjectGood")
  const plainGreeting = campaignGreeting("", locale)

  type Check = { tone: "ok" | "warn" | "bad"; title: string; text: string; action?: { label: string; run: () => void } }
  const checks: Check[] = [
    nobody
      ? { tone: "bad", title: t("checkRecipientsNone"), text: t("checkRecipientsNoneText", { group: groupName }), action: { label: t("actionChooseGroup"), run: () => goStep(1) } }
      : { tone: "ok", title: t("checkRecipients", { count: eligible }), text: t("checkRecipientsText", { group: groupName, skipped }), action: { label: t("actionChange"), run: () => goStep(1) } },
    senderOk && ctx.sender.ready
      ? { tone: "ok", title: t("checkSender", { name: ctx.sender.fromName }), text: t("checkSenderText", { email: ctx.sender.fromEmail }) }
      : { tone: "bad", title: t("checkSenderBad"), text: t("checkSenderBadText"), action: { label: t("actionConnect"), run: () => goStep(3) } },
    subjectEmpty
      ? { tone: "bad", title: t("checkSubjectBad"), text: t("checkSubjectBadText"), action: { label: t("actionWrite"), run: () => goStep(3) } }
      : { tone: "ok", title: t("checkSubject"), text: `«${subject.trim()}»`, action: { label: t("actionChange"), run: () => goStep(3) } },
    letterEmpty
      ? { tone: "bad", title: t("checkLetterBad"), text: t("checkLetterBadText"), action: { label: t("actionWrite"), run: () => goStep(2) } }
      : { tone: "ok", title: t("checkLetter", { name: letterName }), text: source.mode === "template" ? t("checkTemplateText") : t("checkLetterText"), action: { label: t("actionChange"), run: () => goStep(2) } },
    ...(starterWords ? [{ tone: "warn" as const, title: t("checkStarterWords"), text: t("checkStarterWordsText"), action: { label: t("actionChange"), run: () => goStep(2) } }] : []),
    ...(noButton ? [{ tone: "warn" as const, title: t("checkNoButton"), text: t("checkNoButtonText"), action: { label: t("actionChange"), run: () => goStep(2) } }] : []),
    ...(preview && preview.noName > 0 && !nobody ? [{ tone: "warn" as const, title: t("checkNoName", { count: preview.noName }), text: t("checkNoNameText", { plain: plainGreeting }) }] : []),
    test.state === "sent"
      ? { tone: "ok", title: t("checkTestYes"), text: t("checkTestYesText") }
      : { tone: "warn", title: t("checkTestNo"), text: test.state === "failed" ? test.text : t("checkTestNoText"), action: { label: test.state === "sending" ? t("testSending") : t("actionSendTest"), run: () => { void sendTest() } } },
  ]
  const order = { bad: 0, warn: 1, ok: 2 } as const
  const sortedChecks = [...checks].sort((a, b) => order[a.tone] - order[b.tone])
  const sendLabel = when === "tomorrow" ? t("scheduleTomorrow") : t("sendNow", { count: eligible })

  const barNote = blockers.length ? t("barFix", { count: blockers.length }) : previewState === "ready" ? t("barGets", { count: eligible }) : ""

  return (
    <div className="space-y-5 pb-4" data-testid="campaign-wizard">
      <div className="space-y-2">
        <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden /> {t("backToList")}
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
            <p className="text-sm text-muted-foreground">
              {t("subtitle")}{" "}
              <Link href="/campaigns?form=1" className="font-semibold text-primary hover:underline">{t("otherChannels")}</Link>
            </p>
          </div>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {saving ? t("draftSaving") : savedOnce ? t("draftSaved") : t("draftAuto")}
          </span>
        </div>
        {saveError && <p className="text-sm text-red-700" role="alert">{saveError}</p>}
      </div>

      {/* Steps: a number and a word; on a phone only the number. */}
      <ol className="grid grid-cols-4 gap-2" aria-label={t("title")}>
        {([1, 2, 3, 4] as Step[]).map((n) => {
          const current = n === step
          const visited = n < seen || n < step
          const bad = !current && visited && problem[n] !== ""
          const done = !current && visited && !bad
          return (
            <li key={n} className="min-w-0">
              <button
                type="button"
                onClick={() => move(n)}
                aria-current={current ? "step" : undefined}
                aria-label={`${t("stepNumber", { n })}: ${stepLabels[n]}. ${bad ? problem[n] : stepValues[n]}`}
                className={cn(
                  "flex h-full w-full items-center gap-2 rounded-xl border bg-card p-2 text-left transition-colors sm:p-3",
                  current && "border-2 border-primary",
                  bad && "border-red-300",
                )}
              >
                <span className={cn(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                  bad ? "bg-red-700 text-white" : current ? "bg-orange-700 text-white" : done ? "bg-green-700 text-white" : "bg-muted text-foreground",
                )}>
                  {bad ? "!" : done ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : n}
                </span>
                <span className="hidden min-w-0 sm:block">
                  <span className="block truncate text-sm font-semibold">{stepLabels[n]}</span>
                  <span className={cn("block truncate text-xs", bad ? "text-red-700" : "text-muted-foreground")}>{bad ? problem[n] : stepValues[n]}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>

      {step === 1 && (
        <section className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]" data-testid="wizard-step-who">
          <div className="space-y-4">
            <div>
              <h2 className="text-xl font-bold">{t("whoTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("whoHint")}</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {ctx.groups.map((item) => {
                const on = item.id === group
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setGroup(item.id)}
                    className={cn("flex flex-col gap-1 rounded-lg border p-3 text-left", on ? "border-2 border-primary bg-primary/5" : "bg-card hover:bg-muted/40")}
                  >
                    <span className="font-semibold">{item.kind === "all" ? t("groupAll") : item.name}</span>
                    <span className="text-xs text-muted-foreground">{item.kind === "all" ? t("groupAllSub") : t("groupSegmentSub")}</span>
                    <span className="text-xs text-muted-foreground">{t("groupSize", { count: item.size })}</span>
                  </button>
                )
              })}
            </div>
            <p className="text-sm text-muted-foreground">
              {t("groupsManage")}{" "}
              <Link href="/segments" className="font-semibold text-primary hover:underline">{t("openSegments")}</Link>
            </p>
          </div>
          <div className="space-y-3 rounded-xl bg-muted/50 p-4" data-testid="wizard-audience">
            <h3 className="text-sm font-semibold">{t("getsTitle")}</h3>
            {previewState === "loading" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("previewLoading")}</p>}
            {previewState === "failed" && (
              <div className="space-y-2">
                <p className="text-sm text-red-700">{t("previewFailed")}</p>
                <Button variant="outline" size="sm" onClick={() => setPreviewNonce((value) => value + 1)}>{t("retry")}</Button>
              </div>
            )}
            {previewState === "ready" && preview && (
              <>
                <p className="text-2xl font-bold" data-testid="wizard-eligible">{t("getsCount", { count: preview.eligible })}</p>
                {nobody && <p className="text-sm text-red-700">{t("nobodyGets")}</p>}
                {skipped > 0 && (
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">{t("skippedTitle", { count: skipped })}</p>
                    <ul className="space-y-1 text-sm text-muted-foreground">
                      {preview.noAddress > 0 && <li>{preview.noAddress} — {t("reasonNoAddress")}</li>}
                      {preview.refused > 0 && <li>{preview.refused} — {t("reasonRefused")}</li>}
                      {preview.unsubscribed > 0 && <li>{preview.unsubscribed} — {t("reasonUnsubscribed")}</li>}
                      {preview.duplicates > 0 && <li>{preview.duplicates} — {t("reasonDuplicates")}</li>}
                    </ul>
                  </div>
                )}
                {preview.sample.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-sm font-semibold">{t("sampleTitle")}</p>
                    <ul className="space-y-0.5 text-sm">
                      {preview.sample.map((person, index) => (
                        <li key={`${person.name}-${index}`} className="truncate">{person.name || "—"}{person.company ? ` · ${person.company}` : ""}</li>
                      ))}
                    </ul>
                    {preview.eligible > preview.sample.length && (
                      <p className="text-xs text-muted-foreground">{t("sampleMore", { count: preview.eligible - preview.sample.length })}</p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6" data-testid="wizard-step-letter">
          <div>
            <h2 className="text-xl font-bold">{t("letterTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("letterHint")}</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {LETTER_KINDS.map((kind) => {
              const on = source.mode === "starter" && source.kind === kind
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={on}
                  onClick={() => pickStarter(kind)}
                  className={cn("flex flex-col gap-1 overflow-hidden rounded-lg border text-left", on ? "border-2 border-primary" : "bg-card hover:bg-muted/40")}
                >
                  <span aria-hidden className="block h-1.5 w-full" style={{ background: LETTER_BAND[kind] }} />
                  <span className="px-3 pt-1 text-sm font-semibold">{t(KIND_TEXT[kind].name)}</span>
                  <span className="px-3 pb-3 text-xs text-muted-foreground">{t(KIND_TEXT[kind].use)}</span>
                </button>
              )
            })}
          </div>
          {ctx.templates.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t("yourTemplates")}</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {ctx.templates.map((template) => {
                  const on = source.mode === "template" && source.templateId === template.id
                  return (
                    <button
                      key={template.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => pickTemplate(template.id)}
                      className={cn("flex flex-col gap-1 rounded-lg border p-3 text-left", on ? "border-2 border-primary" : "bg-card hover:bg-muted/40")}
                    >
                      <span className="truncate text-sm font-semibold">{template.name}</span>
                      <span className="text-xs text-muted-foreground">{t("templateUse")}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              {source.mode === "template" ? (
                <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">{t("templateNote")}</p>
              ) : (
                <>
                  <div className="space-y-1">
                    <label htmlFor="wizard-heading" className="text-sm font-semibold">{t("fieldHeading")}</label>
                    <Input id="wizard-heading" value={letter.heading} maxLength={LETTER_LIMITS.heading} onChange={(e) => setLetter((current) => ({ ...current, heading: e.target.value }))} />
                  </div>
                  <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
                    {t("greetingNote", { example: campaignGreeting(t("greetingExampleName"), locale), plain: plainGreeting })}
                  </p>
                  <div className="space-y-1">
                    <label htmlFor="wizard-body" className="text-sm font-semibold">{t("fieldBody")}</label>
                    <Textarea id="wizard-body" rows={6} value={letter.body} maxLength={LETTER_LIMITS.body} onChange={(e) => setLetter((current) => ({ ...current, body: e.target.value }))} />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label htmlFor="wizard-button" className="text-sm font-semibold">{t("fieldButton")} <span className="font-normal text-muted-foreground">— {t("optional")}</span></label>
                      <Input id="wizard-button" value={letter.buttonText} maxLength={LETTER_LIMITS.buttonText} onChange={(e) => setLetter((current) => ({ ...current, buttonText: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="wizard-button-url" className="text-sm font-semibold">{t("fieldButtonUrl")}</label>
                      <Input id="wizard-button-url" inputMode="url" placeholder="https://" value={letter.buttonUrl} maxLength={LETTER_LIMITS.buttonUrl} aria-invalid={buttonUrlBad || undefined} onChange={(e) => setLetter((current) => ({ ...current, buttonUrl: e.target.value }))} />
                    </div>
                  </div>
                  <p className={cn("text-xs", buttonUrlBad ? "text-red-700" : "text-muted-foreground")}>{buttonUrlBad ? t("buttonUrlBad") : t("buttonUrlHint")}</p>
                </>
              )}
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{sampleName ? t("previewAs", { name: sampleName }) : t("previewAsCustomer")}</h3>
              <LetterFrame html={previewHtml} title={t("letterTitle")} />
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" onClick={() => { void sendTest() }} disabled={test.state === "sending"}>
                  {test.state === "sending" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
                  {test.state === "sending" ? t("testSending") : t("sendTest")}
                </Button>
                {test.state !== "idle" && test.state !== "sending" && (
                  <span role="status" className={cn("text-sm", test.state === "sent" ? "text-green-700" : "text-red-700")}>{test.text}</span>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6 lg:grid-cols-2" data-testid="wizard-step-from">
          <div className="space-y-4">
            <div>
              <h2 className="text-xl font-bold">{t("fromTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("fromHint")}</p>
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">{t("fromLabel")}</p>
              {ctx.sender.ready ? (
                <div className="space-y-1 rounded-lg border bg-muted/40 p-3" data-testid="wizard-sender">
                  <p className="font-semibold">{ctx.sender.fromName}</p>
                  <p className="text-sm text-muted-foreground">{ctx.sender.fromEmail}</p>
                  <p className="text-xs text-muted-foreground">{t("viaDomain", { replyTo: ctx.sender.replyTo || ctx.sender.fromEmail })}</p>
                  <span className="inline-flex rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">{t("mailConnected")}</span>
                </div>
              ) : (
                <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900" data-testid="wizard-sender-missing">
                  {ctx.sender.connection ? (
                    <p className="text-sm"><b>{t("mailPendingTitle", { domain: ctx.sender.connection.domain })}</b> {t("mailPendingText")}</p>
                  ) : (
                    <p className="text-sm"><b>{t("mailMissingTitle")}</b> {t("mailMissingText")}</p>
                  )}
                  {ctx.canConnectMail ? (
                    <Button asChild><Link href={SMTP_SETTINGS}>{ctx.sender.connection ? t("openRecords") : t("connectMail")}</Link></Button>
                  ) : (
                    <p className="flex items-center gap-2 text-sm"><Lock className="h-4 w-4" aria-hidden />{t("connectMailAdmin")}</p>
                  )}
                </div>
              )}
            </div>
            <div className="space-y-1">
              <label htmlFor="wizard-subject" className="text-sm font-semibold">{t("subjectLabel")}</label>
              <Input id="wizard-subject" value={subject} maxLength={255} aria-invalid={subjectEmpty || undefined} onChange={(e) => { setSubject(e.target.value); setSubjectTouched(true) }} />
              <div className={cn("flex justify-between gap-3 text-xs", subjectLength > SUBJECT_COMFORT || subjectEmpty ? "text-amber-800" : "text-muted-foreground")}>
                <span>{subjectHint}</span>
                <span className="shrink-0 whitespace-nowrap">{t("subjectCounter", { count: subjectLength })}</span>
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="wizard-preheader" className="text-sm font-semibold">{t("preheaderLabel")} <span className="font-normal text-muted-foreground">— {t("optional")}</span></label>
              {source.mode === "starter" ? (
                <Input id="wizard-preheader" value={letter.preheader} maxLength={LETTER_LIMITS.preheader} onChange={(e) => { setLetter((current) => ({ ...current, preheader: e.target.value })); setPreheaderTouched(true) }} />
              ) : (
                <p className="text-sm text-muted-foreground">{t("preheaderTemplateNote")}</p>
              )}
            </div>
          </div>
          <div className="space-y-2 rounded-xl bg-muted/50 p-4">
            <h3 className="text-sm font-semibold">{t("inboxTitle")}</h3>
            <InboxRow fromName={ctx.sender.fromName} subject={subject} preheader={source.mode === "starter" ? letter.preheader : ""} now={nowLabel} emptySubject={t("noSubject")} />
            <p className="text-sm text-muted-foreground">{t("inboxNote")}</p>
          </div>
        </section>
      )}

      {step === 4 && (
        <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6" data-testid="wizard-step-check">
          <div>
            <h2 className="text-xl font-bold">{t("checkTitle")}</h2>
            <p className={cn("text-sm font-semibold", blockers.length ? "text-red-700" : "text-green-700")}>
              {blockers.length ? t("verdictBad", { count: blockers.length }) : t("verdictOk")}
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <ul className="divide-y rounded-xl border" data-testid="wizard-checks">
              {sortedChecks.map((check, index) => (
                <li key={index} className={cn("flex flex-wrap items-start gap-3 p-3", check.tone === "bad" && "bg-red-50")} data-tone={check.tone}>
                  {check.tone === "ok" && <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-700" aria-hidden />}
                  {check.tone === "warn" && <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden />}
                  {check.tone === "bad" && <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden />}
                  <div className="min-w-0 flex-[1_1_180px]">
                    <p className="font-semibold">{check.title}</p>
                    <p className="text-sm text-muted-foreground">{check.text}</p>
                  </div>
                  {check.action && (
                    <Button variant="outline" size="sm" className="ml-auto" onClick={check.action.run} disabled={check.action.label === t("testSending")}>
                      {check.action.label}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <div className="space-y-3 rounded-xl bg-muted/50 p-4">
              <h3 className="text-sm font-semibold">{t("whenTitle")}</h3>
              <div className="grid grid-cols-2 gap-2">
                {(["now", "tomorrow"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={when === option}
                    onClick={() => setWhen(option)}
                    className={cn("rounded-lg border p-3 text-left", when === option ? "border-2 border-primary bg-primary/5" : "bg-card")}
                  >
                    <span className="block font-semibold">{option === "now" ? t("whenNow") : t("whenTomorrow")}</span>
                    <span className="block text-xs text-muted-foreground">{option === "now" ? t("whenNowSub") : t("whenTomorrowSub")}</span>
                  </button>
                ))}
              </div>
              {canSend ? (
                <>
                  <Button size="lg" className="w-full" onClick={() => { void send() }} disabled={sending} data-testid="wizard-send">
                    {sending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
                    {sending ? t("sending") : sendLabel}
                  </Button>
                  <p className="text-xs text-muted-foreground">{t("afterSendNote")}</p>
                </>
              ) : blockers.length > 0 ? (
                <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-red-900" data-testid="wizard-locked">
                  <p className="flex items-start gap-2 text-sm">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span><b>{t("lockedTitle")}</b> {blockers[0].text} {t("lockedTail")}</span>
                  </p>
                  {blockers[0].external ? (
                    <Button asChild><Link href={blockers[0].external}>{blockers[0].cta}</Link></Button>
                  ) : (
                    <Button onClick={blockers[0].go}>{blockers[0].cta}</Button>
                  )}
                </div>
              ) : (
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("previewLoading")}</p>
              )}
              {sendError && <p className="text-sm text-red-700" role="alert">{sendError}</p>}
              <h3 className="pt-2 text-sm font-semibold">{t("inboxArrives")}</h3>
              <InboxRow fromName={ctx.sender.fromName} subject={subject} preheader={source.mode === "starter" ? letter.preheader : ""} now={nowLabel} emptySubject={t("noSubject")} />
            </div>
          </div>
        </section>
      )}

      <ConfirmDialog
        open={replaceWith !== null}
        onOpenChange={(open) => { if (!open) setReplaceWith(null) }}
        onConfirm={async () => { if (replaceWith) applyStarter(replaceWith) }}
        title={t("replaceTitle")}
        description={replaceWith ? t("replaceText", { name: t(KIND_TEXT[replaceWith].name) }) : ""}
        confirmLabel={t("replaceConfirm")}
        confirmVariant="default"
      />

      {/* The bar under the steps: back, where you are, forward. */}
      <div className="sticky bottom-0 z-10 -mx-1 flex items-center gap-3 border-t bg-background/95 px-1 py-3 backdrop-blur">
        {step > 1 && (
          <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => move((step - 1) as Step)}>
            <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> {t("back")}
          </Button>
        )}
        <span className="hidden min-w-0 flex-1 truncate text-sm text-muted-foreground sm:block">
          {t("barStep", { step })}{barNote ? ` · ${barNote}` : ""}
        </span>
        <span className="flex-1 sm:hidden" />
        {/* Without mail «Connect mail» above is the main button, so «Next» steps back. */}
        {step < 4 && step === 3 && !senderOk && (
          <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => move(4)}>
            <span className="sm:hidden">{t("next")}</span><span className="hidden sm:inline">{nextLabel[3]}</span> <ArrowRight className="ml-1 h-4 w-4" aria-hidden />
          </Button>
        )}
        {step < 4 && !(step === 3 && !senderOk) && (
          <Button className="shrink-0 whitespace-nowrap" onClick={() => move((step + 1) as Step)}>
            {/* On a phone the bar is 302 px: «Next» alone, the step's name is on the step itself. */}
            <span className="sm:hidden">{t("next")}</span><span className="hidden sm:inline">{nextLabel[step as Exclude<Step, 4>]}</span> <ArrowRight className="ml-1 h-4 w-4" aria-hidden />
          </Button>
        )}
        {step === 4 && canSend && (
          <Button className="shrink-0 whitespace-nowrap sm:hidden" onClick={() => { void send() }} disabled={sending}>
            {sending ? t("sending") : when === "tomorrow" ? t("scheduleShort") : t("sendShort")}
          </Button>
        )}
      </div>
    </div>
  )
}
