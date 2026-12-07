"use client"

/**
 * The contract card of «Простой вид договоров» (owner 2026-11-30, mock
 * «Простой вид договоров», «Давай»; decisions in src/lib/clm/simple-card.ts):
 * a track of statuses, four figures, «what to do now» with its one button, and
 * sections that open on a click. The page keeps every handler it had — these
 * components only draw and say what was pressed.
 */
import { useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, Check, ChevronDown, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import {
  TRACK_STEPS,
  cardAmount,
  cardDay,
  daysLeft,
  trackPosition,
  type NextAction,
  type NextStep,
  type SigningSummary,
  type SimpleStage,
} from "@/lib/clm/simple-card"
import type { AutoRenewView } from "@/lib/clm/contract-auto-renewal"

// ── Track ────────────────────────────────────────────────────────────────

export function ContractStageTrack({ stage, signing, endDate }: { stage: SimpleStage; signing: SigningSummary; endDate: string | null }) {
  const t = useTranslations("contracts.simple")
  const at = trackPosition(stage)
  if (at === null) return null
  const until = cardDay(endDate)
  const note = (index: number): string | null => {
    if (index !== at) return null
    if (stage === "pending") return t("notePending")
    if (stage === "rejected") return t("noteRejected")
    if (stage === "signing") return t("noteSigning", { signed: signing.signed, total: signing.total })
    if (stage === "active" && until) return t("noteActiveUntil", { date: until })
    return null
  }
  const nowNote = note(at)
  return (
    <>
    {/* A phone: one bar of four and one line of words, instead of four boxes in two rows (mock «Договоры на телефоне»). */}
    <div className="space-y-1.5 sm:hidden" data-testid="contract-track-phone" aria-label={t("trackLabel")}>
      <div className="grid grid-cols-4 gap-1" aria-hidden>
        {TRACK_STEPS.map((step, index) => (
          <span key={step} className={`h-1.5 rounded-full ${index < at ? "bg-emerald-500" : index === at ? "bg-primary" : "bg-muted"}`} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {TRACK_STEPS.map((step, index) => (
          <span key={step}>
            {index > 0 && " · "}
            {index === at ? <b className="font-semibold text-foreground">{t(`step_${step}`)}{nowNote ? ` ${nowNote}` : ""}</b> : t(`step_${step}`)}
          </span>
        ))}
      </p>
    </div>
    <ol className="hidden grid-cols-2 gap-2 sm:grid sm:grid-cols-4" data-testid="contract-track" aria-label={t("trackLabel")}>
      {TRACK_STEPS.map((step, index) => {
        const state = index < at ? "done" : index === at ? "now" : "ahead"
        const sub = note(index)
        return (
          <li
            key={step}
            data-step={step}
            data-state={state}
            aria-current={state === "now" ? "step" : undefined}
            className={
              state === "done"
                ? "rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                : state === "now"
                  ? "rounded-lg border border-primary bg-primary/5 px-3 py-2 text-sm font-semibold"
                  : "rounded-lg border bg-card px-3 py-2 text-sm font-semibold text-muted-foreground"
            }
          >
            <span className="flex items-center gap-1.5">
              {state === "done" && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              {t(`step_${step}`)}
            </span>
            {sub && <span className="block text-xs font-normal text-muted-foreground">{sub}</span>}
          </li>
        )
      })}
    </ol>
    </>
  )
}

// ── Four figures ─────────────────────────────────────────────────────────

interface TileMoney {
  currency: string
  invoiced: number
  invoicedCount: number
  paid: number
  debt: number
  /** Invoices still in draft: not sent, so no debt yet — the tile says so instead of «no debt». */
  draftCount?: number
}

/**
 * One figure. `phone` is what a phone shows instead — a value and a line that fit two tiles to a
 * row of 302 px without wrapping («30.11.2027 tarixinədək» and «01.12.2026 tarixindən · 364 gün
 * qalıb» took five lines there). Both are in the page; the screen width picks one.
 */
function Tile({ label, value, sub, hint, tone, testId, phone }: {
  label: string
  value: string
  sub?: string | null
  hint: string
  tone?: "debt"
  testId: string
  /** `auto` — the phone's line says the contract renews by itself, in green. */
  phone?: { value?: string; sub?: string | null; tone?: "auto" }
}) {
  const valueClass = `mt-1 break-words text-[15px] font-bold leading-tight tabular-nums sm:text-lg ${tone === "debt" ? "text-destructive" : ""}`
  const subClass = "mt-0.5 text-xs text-muted-foreground"
  const phoneSubClass = phone?.tone === "auto" ? "mt-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400" : subClass
  const phoneValue = phone?.value ?? value
  const phoneSub = phone && "sub" in phone ? phone.sub : sub
  return (
    <Hint text={hint} side="bottom">
      <div tabIndex={0} className="min-w-0 rounded-xl border bg-card p-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/30 sm:p-4" data-testid={testId}>
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        {/* 15 px on a phone: two tiles to a row leave ~120 px, and «göndərilməyib» at 18 px broke mid-word. */}
        {phone ? (
          <>
            <div className={`${valueClass} sm:hidden`}>{phoneValue}</div>
            <div className={`${valueClass} hidden sm:block`}>{value}</div>
            {phoneSub && <div className={`${phoneSubClass} sm:hidden`}>{phoneSub}</div>}
            {sub && <div className={`${subClass} hidden sm:block`}>{sub}</div>}
          </>
        ) : (
          <>
            <div className={valueClass}>{value}</div>
            {sub && <div className={subClass}>{sub}</div>}
          </>
        )}
      </div>
    </Hint>
  )
}

export function ContractSimpleTiles({
  valueAmount,
  currency,
  startDate,
  endDate,
  signing,
  money,
  canSeeMoney,
  autoRenew,
  amountTerms,
  signingKnown = true,
  moneyKnown = true,
  moneyFailed = false,
}: {
  valueAmount: number | null
  currency: string | null
  startDate: string | null
  endDate: string | null
  signing: SigningSummary
  /** Null while it loads, and for a person who does not see invoices. */
  money: TileMoney | null
  canSeeMoney: boolean
  /** The contract renews by itself, or did and was told not to (src/lib/clm/contract-auto-renewal.ts). */
  autoRenew?: AutoRenewView | null
  /** The total is so many terms of one amount — after a renewal added a term to it. */
  amountTerms?: { terms: number; termAmount: number } | null
  /** False until the signing envelopes have been read: until then the tile says nothing rather than «not sent». */
  signingKnown?: boolean
  /** False until the document chain has reported the money: until then the debt says nothing rather than «no invoices yet». */
  moneyKnown?: boolean
  /** The money could not be read: the tile says so — neither «…» for ever nor «—», which reads as «no debt». */
  moneyFailed?: boolean
}) {
  const t = useTranslations("contracts.simple")
  const ta = useTranslations("contracts.autoRenew")
  const locale = useLocale()
  const start = cardDay(startDate)
  const end = cardDay(endDate)
  const left = daysLeft(endDate)
  // A contract that renews by itself is not counting down to an end: the line
  // says what happens on that day instead of how many days are left.
  const termSub =
    autoRenew?.state === "on"
      ? t("termAuto", { months: autoRenew.months })
      : [
          start ? t("termFrom", { date: start }) : null,
          left === null ? null : left < 0 ? t("termEnded") : t("termLeft", { days: left }),
          autoRenew?.state === "stopped" ? t("termNoAuto") : null,
        ]
          .filter(Boolean)
          .join(" · ")
  const signedOn = cardDay(signing.on)
  const signed = !signingKnown
    ? { value: "…", sub: null }
    : signing.kind === "open"
      ? { value: t("signedOpen", { signed: signing.signed, total: signing.total }), sub: signing.waitingFor ? t("signedWaiting", { name: signing.waitingFor }) : null }
      : signing.kind === "signed"
        ? { value: t("signedDone"), sub: signedOn }
        : signing.kind === "paper"
          ? { value: t("signedPaper"), sub: signedOn }
          : { value: t("signedNone"), sub: null }
  const hasInvoices = Boolean(money && (money.invoicedCount > 0 || money.debt > 0 || money.paid > 0))
  // A draft owes nothing, but «no invoice yet» over a contract that has one is untrue (prod walk 2026-12-04, after
  // «Создать документы»): the draft is named.
  const noDebtYet = money?.draftCount ? t("debtDrafts", { count: money.draftCount }) : t("debtNone")
  return (
    <div className={`grid grid-cols-2 gap-3 ${canSeeMoney ? "lg:grid-cols-4" : "lg:grid-cols-3"}`} data-testid="contract-simple-tiles">
      <Tile
        testId="tile-amount"
        label={t("tileAmount")}
        value={valueAmount !== null && Number.isFinite(valueAmount) ? `${cardAmount(valueAmount, locale)} ${currency ?? ""}`.trim() : t("amountNone")}
        sub={amountTerms ? t("amountTerms", { terms: amountTerms.terms, amount: cardAmount(amountTerms.termAmount, locale) }) : null}
        hint={t("hintAmount")}
      />
      <Tile
        testId="tile-term"
        label={t("tileTerm")}
        value={end ? t("termUntil", { date: end }) : t("termOpen")}
        sub={termSub || null}
        hint={autoRenew?.state === "on" ? t("hintTermAuto", { date: cardDay(autoRenew.deadline) ?? "" }) : t("hintTerm")}
        phone={{
          value: end ?? t("termOpen"),
          sub: autoRenew?.state === "on"
            ? ta("listAuto")
            : left === null ? (autoRenew?.state === "stopped" ? t("termNoAuto") : null) : left < 0 ? t("termEnded") : t("termLeft", { days: left }),
          tone: autoRenew?.state === "on" ? "auto" : undefined,
        }}
      />
      <Tile testId="tile-signed" label={t("tileSigned")} value={signed.value} sub={signed.sub} hint={t("hintSigned")} />
      {canSeeMoney && (
        <Tile
          testId="tile-debt"
          label={t("tileDebt")}
          value={moneyFailed ? t("debtUnread") : !moneyKnown ? "…" : money && hasInvoices ? `${cardAmount(money.debt, locale)} ${money.currency}` : "—"}
          sub={moneyFailed ? t("debtUnreadSub") : !moneyKnown ? null : money && hasInvoices ? t("debtSub", { invoiced: cardAmount(money.invoiced, locale), paid: cardAmount(money.paid, locale) }) : noDebtYet}
          tone={!moneyFailed && money && money.debt > 0 ? "debt" : undefined}
          hint={t("hintDebt")}
          phone={{ sub: moneyFailed ? t("debtUnreadSub") : !moneyKnown ? null : money && hasInvoices ? t("debtPaidSub", { paid: cardAmount(money.paid, locale) }) : noDebtYet }}
        />
      )}
    </div>
  )
}

// ── What to do now ───────────────────────────────────────────────────────

const BUTTON_KEY: Record<Exclude<NextAction, "paper" | "reopen">, string> = {
  send_for_signature: "btnSendForSignature",
  ask_approval: "btnAskApproval",
  approve: "btnApprove",
  return: "btnReturn",
  show_signing: "btnShowSigning",
  create_invoice: "btnCreateInvoice",
  open_invoice: "btnOpenInvoice",
  show_documents: "btnShowDocuments",
  keep_auto_renewal: "btnKeepAutoRenewal",
  stop_auto_renewal: "btnStopAutoRenewal",
  letter_non_renewal: "btnLetterNonRenewal",
  remind_client: "btnRemindClient",
  show_deadlines: "btnShowDeadlines",
  make_documents: "btnMakeDocuments",
  terminate_by_letter: "btnTerminateByLetter",
  write_text: "btnWriteText",
}

export function ContractNextStep({
  step,
  values,
  busy,
  onAction,
  onReturn,
  paperSlot,
  reopenSlot,
  detail,
}: {
  step: NextStep | null
  /** What the sentences name: the signer still awaited, the day it was sent; for a contract that renews by itself — days to the last day to object, that day, and the new end. */
  values: { name?: string | null; date?: string | null; days?: number | null; until?: string | null }
  /** The action being carried out; every button waits while there is one. */
  busy: NextAction | null
  onAction: (action: Exclude<NextAction, "paper" | "reopen" | "return">) => void
  /** «Return with a remark»: the remark is the director's words to the author. */
  onReturn: (reason: string) => void
  /** The existing «signed on paper» and «back to draft» buttons, drawn here when the step offers them. */
  paperSlot?: ReactNode
  reopenSlot?: ReactNode
  /** One more line under the sentence: the director's remark on a returned contract. */
  detail?: string | null
}) {
  const t = useTranslations("contracts.simple")
  const [returning, setReturning] = useState(false)
  const [reason, setReason] = useState("")
  if (!step) return null
  const sentence = (key: string) => t(key, { name: values.name ?? "", date: values.date ?? "", days: values.days ?? 0, until: values.until ?? "" })
  return (
    <section className="rounded-xl border border-primary/60 bg-card p-4" data-testid="contract-next-step" aria-label={t("nextTitle")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <div className="text-xs font-semibold uppercase tracking-wide text-primary">{t("nextTitle")}</div>
          <p className="mt-1 text-base font-semibold" data-testid="contract-next-text">{sentence(step.text)}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{sentence(step.why)}</p>
          {detail && <p className="mt-2 rounded-md bg-muted/60 p-2 text-sm" data-testid="contract-next-detail">{detail}</p>}
        </div>
        {step.actions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch max-sm:[&_button]:w-full">
            {step.actions.map((action, index) => {
              if (action === "paper") return <span key={action}>{paperSlot}</span>
              if (action === "reopen") return <span key={action}>{reopenSlot}</span>
              if (action === "return") {
                return (
                  <Button key={action} variant="outline" disabled={busy !== null} onClick={() => setReturning((open) => !open)} data-testid="next-return">
                    {t(BUTTON_KEY.return)}
                  </Button>
                )
              }
              return (
                <Button key={action} variant={index === 0 ? "default" : "outline"} disabled={busy !== null} onClick={() => onAction(action)} data-testid={`next-${action}`}>
                  {busy === action ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : index === 0 ? <ArrowRight className="mr-1.5 h-4 w-4" /> : null}
                  {t(BUTTON_KEY[action])}
                </Button>
              )
            })}
          </div>
        )}
      </div>
      {returning && (
        <div className="mt-3 space-y-2 border-t pt-3" data-testid="next-return-form">
          <label htmlFor="contract-return-reason" className="text-sm font-medium">{t("returnReasonLabel")}</label>
          <Textarea id="contract-return-reason" rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Hint text={reason.trim() ? null : t("returnReasonNeeded")} wrap>
            <Button variant="default" disabled={busy !== null || !reason.trim()} onClick={() => onReturn(reason.trim())} data-testid="next-return-confirm">
              {busy === "return" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {t("btnReturnConfirm")}
            </Button>
          </Hint>
        </div>
      )}
    </section>
  )
}

// ── Sections that open on a click ────────────────────────────────────────

/**
 * In the simple view a block of the card is a line — its name and one fact —
 * that opens in place. In the full view the same block is drawn as it always
 * was: `simple` false renders the children and nothing else.
 */
export function ContractSimpleSection({
  simple,
  id,
  title,
  summary,
  hint,
  defaultOpen = false,
  order,
  children,
}: {
  simple: boolean
  id: string
  title: string
  summary: string | null
  hint: string
  defaultOpen?: boolean
  /** Where the section stands among the card's blocks in the simple view. */
  order: number
  children: ReactNode
}) {
  const t = useTranslations("contracts.simple")
  if (!simple) return <>{children}</>
  return (
    <details id={id} open={defaultOpen || undefined} className="group rounded-xl border bg-card" style={{ order }} data-testid={id}>
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <Hint text={hint} side="bottom" align="start">
          <span className="text-base font-semibold">{title}</span>
        </Hint>
        <span className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground" data-testid={`${id}-summary`}>{summary}</span>
        <span className="flex items-center gap-1 text-sm font-semibold text-primary">
          <span className="group-open:hidden">{t("sectionOpen")}</span>
          <span className="hidden group-open:inline">{t("sectionClose")}</span>
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      {/* The block inside keeps its own card frame in the full view; here the section is the frame. */}
      {/* On a phone a block that is a <section> (the document chain) loses its own frame and padding too:
          three frames inside each other left a money tile 80 px wide, and «1 200,00 USD» broke in two. */}
      <div className="border-t p-3 [&>div]:border-0 [&>div]:shadow-none max-sm:[&>section]:border-0 max-sm:[&>section]:p-0 max-sm:[&>section]:shadow-none">{children}</div>
    </details>
  )
}

/** Opens a section of the simple card and brings it into view. */
export function openSimpleSection(id: string): void {
  const section = document.getElementById(id)
  if (!(section instanceof HTMLDetailsElement)) return
  section.open = true
  section.scrollIntoView?.({ behavior: "smooth", block: "start" })
}
