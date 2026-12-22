"use client"

/**
 * The invitation to «Помощник настройки» on a module's own screen (owner 2026-12-21, mock
 * `docs/mockups/menu-setup-davinci` — «Давай»). It is an offer, never a gate: «Позже» leaves a narrow line, «Больше
 * не показывать» leaves nothing — the helper then lives in «Настройки» only. Drawn on one screen (the company's
 * `home`), for someone who may change the settings, while a step is still not done.
 */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, Building2, Check, Landmark, MessagesSquare, Settings, SlidersHorizontal, Wallet, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SETUP_HELPER_PATH, type SetupHome, type SetupStepId } from "@/lib/setup-helper"
import { useSetupHelper } from "./use-setup-helper"

export const SETUP_STEP_ICONS: Record<SetupStepId, LucideIcon> = { company: Building2, tax: Landmark, bank: Wallet, channels: MessagesSquare }

/**
 * The sections the remaining steps set up, as the invitation names them: «Maliyyə və Kanallar». The company's details,
 * ƏDV and the bank account belong to the module the invitation stands on; the channels are their own section.
 */
export function setupNames(steps: readonly SetupStepId[], home: SetupHome, t: (key: string) => string): string {
  const names: string[] = []
  if (home !== "channels" && steps.some((step) => step !== "channels")) names.push(t(`names.${home}`))
  if (steps.includes("channels")) names.push(t("names.channels"))
  return names.join(t("names.and"))
}

export function SetupHelperInvite({ home, quiet = false, className = "" }: {
  home: SetupHome
  /** The screen has its own main button («New contract»): the invitation's is drawn in outline beside it. */
  quiet?: boolean
  className?: string
}) {
  const t = useTranslations("setupHelper")
  const { load, preference, setPreference } = useSetupHelper()
  if (load.state !== "ready" || load.data.home !== home || preference.view === "hidden") return null
  const steps = load.data.steps
  const left = steps.filter((step) => !step.done)
  if (left.length === 0) return null
  const done = steps.length - left.length

  if (preference.view === "later") {
    return (
      <div data-testid="setup-helper-strip" className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-4 py-3 text-sm ${className}`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden><SlidersHorizontal className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1 basis-48"><b className="font-semibold">{t("invite.waiting")}</b> · <span className="tabular-nums text-muted-foreground">{t("invite.progress", { done, count: steps.length })}</span></span>
        <Button asChild size="sm" variant="outline"><Link href={SETUP_HELPER_PATH} data-testid="setup-helper-continue">{t("invite.continue")}</Link></Button>
        <button type="button" data-testid="setup-helper-hide" className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setPreference({ ...preference, view: "hidden" })}>
          {t("invite.hide")}
        </button>
      </div>
    )
  }

  const ids = left.map((step) => step.id)
  return (
    <section data-testid="setup-helper-invite" aria-label={t("page.title")} className={`overflow-hidden rounded-2xl border border-border bg-card ${className}`}>
      <div className="bg-[radial-gradient(56rem_20rem_at_0%_0%,rgb(255_122_47/0.13),transparent_66%)] p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 max-w-2xl">
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{t("invite.title", { names: setupNames(ids, home, t), count: left.length })}</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">{t("invite.text", { minutes: left.length + 1 })}</p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Button asChild size="lg" variant={quiet ? "outline" : "default"} className="w-full px-4 sm:w-auto sm:px-8">
              <Link href={SETUP_HELPER_PATH} data-testid="setup-helper-start">{t(done > 0 ? "invite.continue" : "invite.start")}<ArrowRight className="ml-2 h-4 w-4" aria-hidden /></Link>
            </Button>
            <Button size="lg" variant={quiet ? "ghost" : "outline"} className="w-full px-4 sm:w-auto sm:px-6" onClick={() => setPreference({ ...preference, view: "later" })} data-testid="setup-helper-later">{t("invite.later")}</Button>
          </div>
        </div>
        <ol className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-3" data-testid="setup-helper-track">
          {left.map((step, index) => {
            const Icon = SETUP_STEP_ICONS[step.id]
            return (
              <li key={step.id} className="flex items-center gap-2">
                {index > 0 && <span className="hidden h-px w-6 bg-border sm:block" aria-hidden />}
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${index === 0 ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`} aria-hidden><Icon className="h-4 w-4" /></span>
                <span className="text-sm font-medium leading-tight">{t(`steps.${step.id}.title`)}<small className="block text-xs font-normal text-muted-foreground">{t("invite.minute")}</small></span>
              </li>
            )
          })}
        </ol>
      </div>
      <ul className="space-y-1 border-t border-border px-5 py-3 text-xs text-muted-foreground sm:px-6">
        <li className="flex items-center gap-2"><Settings className="h-3.5 w-3.5 shrink-0" aria-hidden />{t("invite.always")}</li>
        <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0" aria-hidden />{t("invite.without")}</li>
      </ul>
    </section>
  )
}
