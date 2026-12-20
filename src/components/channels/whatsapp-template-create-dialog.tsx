"use client"

/**
 * Writing a WhatsApp template in words, not in Graph fields.
 *
 * The owner could not find where templates are created (2026-12-20): the only form was a collapsed
 * `<details>` at the bottom of the WhatsApp settings page, asking for a lowercase-latin name, a
 * category and «sample values». This dialog asks three things instead — what the message is for,
 * what it says, and what goes in the gaps — generates the rest, shows the message as the customer
 * will read it, and says in plain words what Meta answered.
 *
 * It is one dialog in two places: the inbox, where the operator needs a template to answer at all,
 * and the channel settings, where the number's templates are managed.
 */

import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Send, Plus, Sparkles } from "lucide-react"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  READY_TEMPLATES,
  draftFromReady,
  draftPlaceholders,
  draftPreview,
  draftProblems,
  emptyDraft,
  templateNameFrom,
  type TemplateDraft,
  type TemplateLocale,
} from "@/lib/whatsapp-template-draft"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The number the template belongs to: Meta approves it for one number, not for the company. */
  channelConfigId: string
  headers?: Record<string, string>
  /** Reload the list of templates once Meta has taken this one. */
  onSubmitted?: () => void
}

const LOCALES: TemplateLocale[] = ["az", "ru", "en"]
const localeOf = (value: string): TemplateLocale =>
  (LOCALES as string[]).includes(value) ? value as TemplateLocale : "az"

export function WhatsAppTemplateCreateDialog({ open, onOpenChange, channelConfigId, headers = {}, onSubmitted }: Props) {
  const t = useTranslations("inboxV2")
  const tc = useTranslations("common")
  const locale = localeOf(useLocale())
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<TemplateDraft>(() => emptyDraft(locale))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [showDetails, setShowDetails] = useState(false)

  const placeholders = draftPlaceholders(draft.bodyText)
  const problems = useMemo(() => draftProblems(draft), [draft])
  const preview = draftPreview(draft)

  function pick(key: string | null) {
    setError(null)
    setSubmitted(null)
    setPickedKey(key)
    const ready = READY_TEMPLATES.find((candidate) => candidate.key === key)
    setDraft(ready ? draftFromReady(ready, locale) : emptyDraft(locale))
  }

  function change(patch: Partial<TemplateDraft>) {
    setError(null)
    setDraft((previous) => {
      const next = { ...previous, ...patch }
      // The name is generated from the words, until the person edits it themselves.
      if (patch.bodyText !== undefined && !showDetails && !pickedKey) {
        next.name = templateNameFrom(patch.bodyText.split(/[.!?\n]/)[0] ?? "")
      }
      return next
    })
  }

  async function submit() {
    if (problems.length || sending) return
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/v1/whatsapp/templates?channelConfigId=${encodeURIComponent(channelConfigId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "create",
          name: draft.name,
          language: draft.language,
          category: draft.category,
          bodyText: draft.bodyText,
          footerText: draft.footerText.trim() || null,
          sampleValues: draft.sampleValues.slice(0, placeholders.length),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!json?.success) {
        setError(typeof json?.error === "string" ? json.error : t("templateCreateFailed"))
        return
      }
      // Meta takes it as PENDING and answers later; the list shows the status.
      setSubmitted(typeof json?.template?.status === "string" ? json.template.status : "PENDING")
      onSubmitted?.()
    } catch {
      setError(t("templateCreateFailed"))
    } finally {
      setSending(false)
    }
  }

  const problemText = (problem: string) => t(`templateProblem.${problem}` as never)

  return (
    <Dialog open={open} onOpenChange={onOpenChange} widthClassName="max-w-[46rem]">
      <DialogHeader>
        <DialogTitle>{t("templateCreateTitle")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        {submitted ? (
          <div className="space-y-2 py-4" data-testid="inbox-template-created">
            <p className="text-sm font-semibold text-foreground">{t("templateCreatedTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("templateCreatedHint")}</p>
            <div className="rounded-lg border border-border/60 bg-muted/40 p-3 text-sm whitespace-pre-wrap">{preview}</div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">{t("templateCreateWhy")}</p>
            {/* Step 1 — what the message is for. A ready-made text needs nothing else. */}
            <div className="grid gap-1.5 sm:grid-cols-2">
              {READY_TEMPLATES.map((ready) => (
                <button
                  key={ready.key}
                  type="button"
                  data-testid="inbox-template-ready"
                  data-ready-key={ready.key}
                  aria-pressed={pickedKey === ready.key}
                  onClick={() => pick(ready.key)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left transition-colors",
                    pickedKey === ready.key ? "border-primary bg-primary/5" : "border-border/60 hover:bg-muted",
                  )}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Sparkles className="h-3 w-3 text-primary" aria-hidden="true" />
                    {ready.title[locale]}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{ready.about[locale]}</div>
                </button>
              ))}
              <button
                type="button"
                data-testid="inbox-template-own"
                aria-pressed={pickedKey === null && draft.bodyText.length > 0}
                onClick={() => pick(null)}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  pickedKey === null ? "border-primary bg-primary/5" : "border-border/60 hover:bg-muted",
                )}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Plus className="h-3 w-3 text-primary" aria-hidden="true" />
                  {t("templateOwnText")}
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{t("templateOwnTextHint")}</div>
              </button>
            </div>

            {/* Step 2 — the words, and the gaps in them. */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="wa-template-words" className="text-[11px] font-semibold text-foreground">
                  {t("templateWordsLabel")}
                </label>
                <button
                  type="button"
                  data-testid="inbox-template-add-gap"
                  onClick={() => change({ bodyText: `${draft.bodyText}{{${placeholders.length + 1}}}` })}
                  className="rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {t("templateAddGap")}
                </button>
              </div>
              <textarea
                id="wa-template-words"
                data-testid="inbox-template-body"
                rows={4}
                value={draft.bodyText}
                onChange={(event) => change({ bodyText: event.target.value })}
                placeholder={t("templateWordsPlaceholder")}
                className="w-full resize-y rounded-md border border-border/60 bg-background px-2.5 py-2 text-sm"
              />
              {/* «{{1}}» cannot live in the message catalogue: next-intl parses it as ICU and a
                  double brace is a malformed argument (messages-icu-valid). */}
              <p className="text-[11px] text-muted-foreground">{t("templateWordsHint", { gaps: "{{1}}, {{2}}" })}</p>
            </div>

            {placeholders.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-foreground">{t("templateSamplesTitle")}</div>
                {placeholders.map((_, index) => (
                  <input
                    key={index}
                    data-testid="inbox-template-sample"
                    data-index={index}
                    value={draft.sampleValues[index] ?? ""}
                    placeholder={t("templateValuePlaceholder", { number: index + 1 })}
                    onChange={(event) => {
                      const next = [...draft.sampleValues]
                      next[index] = event.target.value
                      change({ sampleValues: next })
                    }}
                    className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-sm"
                  />
                ))}
                <p className="text-[11px] text-muted-foreground">{t("templateSamplesWhy")}</p>
              </div>
            )}

            {/* Step 3 — what the customer will read, and only then the Meta fields. */}
            <div className="rounded-lg border border-border/60 bg-muted/40 p-3" data-testid="inbox-template-create-preview">
              <div className="text-[11px] font-semibold text-foreground">{t("templatePreview")}</div>
              <div className="mt-1 whitespace-pre-wrap text-sm text-foreground">{preview || "…"}</div>
            </div>

            <div>
              <button
                type="button"
                data-testid="inbox-template-details"
                onClick={() => setShowDetails((shown) => !shown)}
                className="text-[11px] font-medium text-muted-foreground underline-offset-2 hover:underline"
              >
                {t("templateDetails")}
              </button>
              {showDetails && (
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    {t("templateNameField")}
                    <input
                      data-testid="inbox-template-name"
                      value={draft.name}
                      onChange={(event) => change({ name: templateNameFrom(event.target.value) })}
                      className="w-full rounded-md border border-border/60 bg-background px-2 py-1 text-sm text-foreground"
                    />
                  </label>
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    {t("templateLanguageField")}
                    <select
                      data-testid="inbox-template-language"
                      value={draft.language}
                      onChange={(event) => change({ language: event.target.value })}
                      className="w-full rounded-md border border-border/60 bg-background px-2 py-1 text-sm text-foreground"
                    >
                      {LOCALES.map((code) => <option key={code} value={code}>{code}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    {t("templateFooterField")}
                    <input
                      data-testid="inbox-template-footer"
                      value={draft.footerText}
                      maxLength={60}
                      onChange={(event) => change({ footerText: event.target.value })}
                      className="w-full rounded-md border border-border/60 bg-background px-2 py-1 text-sm text-foreground"
                    />
                  </label>
                </div>
              )}
            </div>

            {problems.length > 0 && draft.bodyText.trim().length > 0 && (
              <ul className="space-y-0.5 text-[11px] text-muted-foreground" data-testid="inbox-template-problems">
                {problems.map((problem) => <li key={problem}>· {problemText(problem)}</li>)}
              </ul>
            )}
            {error && (
              <p role="alert" className="rounded-md bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300" data-testid="inbox-template-create-error">
                {error}
              </p>
            )}
          </div>
        )}
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {submitted ? tc("close") : tc("cancel")}
        </Button>
        {!submitted && (
          <Button
            type="button"
            data-testid="inbox-template-create-send"
            disabled={problems.length > 0 || sending}
            onClick={() => { void submit() }}
          >
            {sending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
            {t("templateCreateSend")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  )
}
