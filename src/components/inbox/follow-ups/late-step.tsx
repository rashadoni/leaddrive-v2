"use client"

/**
 * «Susan müştərilər» — what a step past Meta's 23 hours does on the channels that no longer take free
 * words (lib/inbox/follow-ups, `late`). Two switches under the step, both off until somebody turns them on:
 * a paid WhatsApp template, with its price beside it, and a task to an employee where nothing can be written.
 *
 * The template is written in the window the CRM already has (WhatsAppTemplateCreateDialog); what the customer
 * will read is the same function the pass sends with (lib/inbox/follow-ups-template).
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { AlertTriangle, Loader2, Plus, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { WhatsAppTemplateCreateDialog } from "@/components/channels/whatsapp-template-create-dialog"
import { TEMPLATES_PER_CUSTOMER, TEMPLATE_LIMIT_DAYS } from "@/lib/inbox/follow-ups"
import { languageOfTemplate, pickTemplateLanguage, templateReminderText } from "@/lib/inbox/follow-ups-template"
import { templatePriceUsd, usdText } from "@/lib/whatsapp-price"
import type { FollowUpTemplate } from "@/lib/inbox/follow-ups-options"
import { cn } from "@/lib/utils"

/** `template`: null — switched off, "" — switched on and not chosen yet. */
export type DraftLate = { template: string | null; task: boolean }

export type TemplateChoice = {
  numbers: Array<{ id: string; name: string }>
  templates: FollowUpTemplate[]
  pending: string[]
  otherTemplates: number
}

type Props = {
  late: DraftLate
  /** The ticked channels this step's own words no longer reach. */
  past: readonly string[]
  pastNames: string
  /** Of them, the ones nothing is switched on for: the step does not go there. */
  lost: string
  everywhereLost: boolean
  /** Where the task goes instead of a message, in the reader's words. */
  taskChannels: string
  choice: TemplateChoice
  customerName: string
  /** What the made-up customer wrote: the preview is in their language, as the real message will be. */
  customerText: string
  locale: string
  stepLabel: string
  problem: string | null
  onChange: (late: DraftLate) => void
  /** Reads the templates again; `fromMeta` asks Meta first. False — it did not work. */
  onRefresh: (fromMeta: boolean) => Promise<boolean>
}

export function LateStep(props: Props) {
  const t = useTranslations("inboxFollowUps")
  const { late, past, choice, locale } = props
  const [writingFor, setWritingFor] = useState<string | null>(null)
  const [number, setNumber] = useState("")
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const whatsapp = past.includes("whatsapp")
  const names = [...new Set(choice.templates.map((template) => template.name))]
  const chosen = choice.templates.filter((template) => template.name === late.template)
  const shown = pickTemplateLanguage(chosen, props.customerText)
  const having = new Set(chosen.map((template) => template.channelConfigId)).size
  const languages = [...new Set(chosen.map((template) => languageOfTemplate(template.language)))].filter((code) => code !== null)
  const languageName = (code: "az" | "ru" | "en") => t(code === "az" ? "langAz" : code === "ru" ? "langRu" : "langEn")
  /** The dearest of the numbers' categories: Meta may have put one name into two. */
  const price = Math.max(0, ...chosen.map((template) => templatePriceUsd(template.category)))
  const target = choice.numbers.find((candidate) => candidate.id === number)?.id ?? choice.numbers[0]?.id ?? null

  /** A template is recognised by its words, not by the name Meta wants: «Salam, Orxan! Sorğunuzla… · operator_reply». */
  const optionText = (name: string) => {
    const variant = pickTemplateLanguage(choice.templates.filter((template) => template.name === name), props.customerText)
    const words = variant ? templateReminderText(variant, props.customerName).replace(/\s+/g, " ") : ""
    return words ? `${words.length > 48 ? `${words.slice(0, 48).trimEnd()}…` : words} · ${name}` : name
  }

  const refresh = async (fromMeta: boolean) => {
    setRefreshing(true)
    setRefreshFailed(false)
    const worked = await props.onRefresh(fromMeta).catch(() => false)
    setRefreshFailed(!worked)
    setRefreshing(false)
  }

  return (
    <div className="mt-3 border-t pt-3" data-testid="follow-up-late">
      <p className="text-xs text-muted-foreground">{t("lateHint", { channels: props.pastNames })}</p>
      <ul className="divide-y">
        {whatsapp && (
          <li className="py-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium">{t("lateTemplate")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("lateTemplateHint", { max: TEMPLATES_PER_CUSTOMER, days: TEMPLATE_LIMIT_DAYS })}</p>
              </div>
              <Switch
                checked={late.template !== null}
                onCheckedChange={(on) => props.onChange({ ...late, template: on ? (names.length === 1 ? names[0] : "") : null })}
                aria-label={`${props.stepLabel}: ${t("lateTemplate")}`} data-testid="follow-up-late-template"
              />
            </div>

            {late.template !== null && (
              <div className="mt-3 space-y-2">
                {names.length > 0 ? (
                  <select
                    value={late.template} onChange={(event) => props.onChange({ ...late, template: event.target.value })}
                    aria-label={`${props.stepLabel}: ${t("lateTemplatePick")}`} data-testid="follow-up-late-template-name"
                    className={cn("h-9 w-full max-w-md rounded-md border bg-background px-2 text-sm", props.problem && "border-red-500")}
                  >
                    <option value="">{t("lateTemplatePick")}</option>
                    {late.template && !names.includes(late.template) && <option value={late.template}>{late.template}</option>}
                    {names.map((name) => <option key={name} value={name}>{optionText(name)}</option>)}
                  </select>
                ) : (
                  <p className="text-xs text-muted-foreground" data-testid="follow-up-late-no-templates">{t("lateNoTemplates")}</p>
                )}
                {props.problem && <p className="text-xs text-red-600" role="alert" data-testid="field-problem">{props.problem}</p>}

                {late.template && !shown && (
                  <p className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200" data-testid="follow-up-late-gone">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> <span>{t("lateTemplateGone")}</span>
                  </p>
                )}
                {shown && (
                  <>
                    <p className="max-w-[60ch] whitespace-pre-line text-sm [overflow-wrap:anywhere]" data-testid="follow-up-late-text">«{templateReminderText(shown, props.customerName)}»</p>
                    <p className="text-xs font-medium" data-testid="follow-up-late-price">
                      {t(price >= templatePriceUsd("MARKETING") ? "latePriceMarketing" : "latePriceUtility", { price: usdText(price, locale) })}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("lateLanguages", { languages: languages.map((code) => (locale === "en" ? languageName(code) : languageName(code).toLocaleLowerCase(locale))).join(", ") })}
                      {choice.numbers.length > 1 && having < choice.numbers.length ? ` ${t("lateNumbers", { n: having, all: choice.numbers.length })}` : ""}
                    </p>
                  </>
                )}
                {choice.pending.length > 0 && (
                  <p className="text-xs text-muted-foreground" data-testid="follow-up-late-pending">{t("latePending", { names: choice.pending.join(", ") })}</p>
                )}
                {choice.otherTemplates > 0 && <p className="text-xs text-muted-foreground">{t("lateOther", { n: choice.otherTemplates })}</p>}

                {target && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {choice.numbers.length > 1 && (
                      <select value={target} onChange={(event) => setNumber(event.target.value)} aria-label={t("lateNumberPick")} className="h-8 max-w-full rounded-md border bg-background px-2 text-xs">
                        {choice.numbers.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
                      </select>
                    )}
                    <Button type="button" variant="outline" size="sm" onClick={() => setWritingFor(target)} data-testid="follow-up-late-write">
                      <Plus className="h-3.5 w-3.5" aria-hidden /> {t("lateWrite")}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" disabled={refreshing} onClick={() => void refresh(true)} data-testid="follow-up-late-refresh">
                      {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden />} {t("lateRefresh")}
                    </Button>
                  </div>
                )}
                {refreshFailed && <p className="text-xs text-red-600" role="alert">{t("lateRefreshFailed")}</p>}
              </div>
            )}
          </li>
        )}
        <li className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("lateTask")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {props.taskChannels ? t("lateTaskHint", { channels: props.taskChannels }) : t("lateTaskFallback")}
            </p>
          </div>
          <Switch
            checked={late.task} onCheckedChange={(task) => props.onChange({ ...late, task })}
            aria-label={`${props.stepLabel}: ${t("lateTask")}`} data-testid="follow-up-late-task"
          />
        </li>
      </ul>
      {props.lost && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="follow-up-step-past-window">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{props.everywhereLost ? t("stepPastWindowAll") : t("stepPastWindow", { channels: props.lost })}</span>
        </p>
      )}

      {writingFor && (
        <WhatsAppTemplateCreateDialog
          open channelConfigId={writingFor}
          onOpenChange={(open) => { if (!open) setWritingFor(null) }}
          onSubmitted={() => void refresh(false)}
        />
      )}
    </div>
  )
}
