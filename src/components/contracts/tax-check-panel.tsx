"use client"

/**
 * «Проверка в налоговой» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): the answer of the tax
 * registry about the other side, as six rows and one verdict — in the wizard beside the VÖEN, and on the
 * counterparty's card. Before the press it already names the six things it will ask, so the person knows what the
 * button does; while it asks, the same rows wait; after, each row says good / to look at / bad / not learned.
 *
 * A question is a warning, not a ban — the verdict says so. The rules are src/lib/clm/counterparty-check.ts.
 */
import type { ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, ArrowRight, CheckCircle2, Circle, Clock, HelpCircle, Info, Loader2, RefreshCw, SearchX, ShieldCheck, ShieldQuestion, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { moneyText } from "@/lib/clm/contract-documents"
import { CHECK_KEYS, checkIsOld, checkRows, questionsOf, unknownOf, type CheckRow, type CheckState } from "@/lib/clm/counterparty-check"
import type { StoredTaxCheck } from "@/lib/clm/counterparty-check-store"

type Translate = (key: string, values?: Record<string, string | number>) => string

export type TaxCheckState =
  | { state: "idle" }
  | { state: "busy" }
  | { state: "done"; check: StoredTaxCheck }
  | { state: "notfound" }
  | { state: "unavailable" }

const ROW_ICON: Record<CheckState, typeof CheckCircle2> = {
  good: CheckCircle2,
  info: Info,
  warn: AlertTriangle,
  bad: XCircle,
  unknown: HelpCircle,
}

const ROW_TONE: Record<CheckState, string> = {
  good: "text-emerald-600 dark:text-emerald-400",
  info: "text-sky-600 dark:text-sky-400",
  warn: "text-amber-600 dark:text-amber-400",
  bad: "text-red-600 dark:text-red-400",
  unknown: "text-muted-foreground",
}

const ROW_SURFACE: Record<CheckState, string> = {
  good: "",
  info: "",
  warn: "bg-amber-50/70 dark:bg-amber-950/25",
  bad: "bg-red-50/70 dark:bg-red-950/25",
  unknown: "",
}

interface Props {
  value: TaxCheckState
  /** The contract's signer for the other side; undefined on the counterparty card (no contract there). */
  signer?: string | null
  /** «Сделать подписантом»: the wizard takes the registry's director as the signer. */
  onMakeSigner?: (name: string) => void
  /** «Проверить снова»; without it there is no such button. */
  onRecheck?: () => void
  /** Where the panel stands: the wizard (a column beside the fields) or the card (wide, rows in two columns). */
  layout?: "column" | "wide"
  /** The wizard says the date is kept on the counterparty's card; the card itself does not. */
  where?: "wizard" | "card"
}

export function TaxCheckPanel({ value, signer, onMakeSigner, onRecheck, layout = "column", where = "wizard" }: Props) {
  const t = useTranslations("taxCheck") as unknown as Translate
  const locale = useLocale()
  const day = (iso: string) => formatDate(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric" })
  const moment = (iso: string) => formatDate(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })

  const rows: CheckRow[] | null = value.state === "done" ? checkRows(value.check.facts, signer) : null
  const questions = rows ? questionsOf(rows) : 0
  const unknown = rows ? unknownOf(rows) : 0
  const old = value.state === "done" && checkIsOld(value.check.checkedAt)

  const rowValue = (row: CheckRow): string => {
    if (row.state === "unknown") return t("unknownValue")
    switch (row.key) {
      case "activity":
        return row.state === "good" ? t("activityOn") : t("activityOff")
      case "vat":
        return value.state === "done" && value.check.facts.card.vatPayer ? t("vatYes") : t("vatNo")
      case "risky":
        return row.state === "bad" ? t("riskyYes") : t("riskyNo")
      case "representative":
        return row.name ?? "—"
      case "changes":
        return row.changes?.length ? t(`changed_${row.changes[0].field}`) : t("changesNone")
      case "debt":
        return row.state === "bad" ? `${moneyText(row.amount ?? 0)} AZN` : t("debtNone")
    }
  }

  const rowNote = (row: CheckRow): string => {
    if (row.state === "unknown") return t("unknownNote")
    switch (row.key) {
      case "activity":
        return row.state === "good" ? t("activityOnNote") : t("activityOffNote")
      case "vat":
        return t("vatNote")
      case "risky":
        return row.state === "bad" ? (row.date ? t("riskyYesNoteSince", { date: day(row.date) }) : t("riskyYesNote")) : t("riskyNoNote")
      case "representative":
        if (row.state === "good") return t("repSame")
        if (row.state === "info") return t("repInfo")
        return signer?.trim() ? t("repOther", { name: signer.trim() }) : t("repNone")
      case "changes":
        return row.changes?.length
          ? row.changes.map((change) => t("changeAt", { what: t(`field_${change.field}`), date: day(change.date) })).join("; ")
          : t("changesNoneNote")
      case "debt":
        return row.date ? t(row.state === "bad" ? "debtYesNote" : "debtNoneNote", { date: day(row.date) }) : ""
    }
  }

  const head = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b px-4 py-3">
      <h3 className="font-semibold">{t("title")}</h3>
      <span className="text-xs text-muted-foreground">{t("subtitle")}</span>
    </div>
  )

  const listClass = cn("divide-y", layout === "wide" && "lg:grid lg:grid-cols-2 lg:divide-y-0 lg:gap-x-6")

  // Before the press and while it asks: the six things, so the person sees what the button will ask.
  const placeholderRows = (busy: boolean) => (
    <ul className={listClass} aria-hidden={busy ? undefined : true}>
      {CHECK_KEYS.map((key) => (
        <li key={key} className="flex items-center gap-3 px-4 py-2.5 text-sm" data-testid={`tax-check-wait-${key}`}>
          {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground/60" aria-hidden />}
          <span className="min-w-0 flex-1 text-muted-foreground">{t(`row_${key}`)}</span>
          {busy ? <span className="h-3 w-20 animate-pulse rounded bg-muted" /> : <span className="text-muted-foreground">—</span>}
        </li>
      ))}
    </ul>
  )

  const verdict = (tone: "none" | "ok" | "ask" | "partial", icon: typeof CheckCircle2, title: string, text: string, extra?: ReactNode) => {
    const Icon = icon
    return (
      <div
        className={cn(
          "flex items-start gap-3 px-4 py-3",
          tone === "ok" && "bg-emerald-50 dark:bg-emerald-950/30",
          tone === "ask" && "bg-amber-50 dark:bg-amber-950/30",
          tone === "partial" && "bg-muted/50",
        )}
        data-testid="tax-check-verdict"
        data-tone={tone}
      >
        <span
          className={cn(
            "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
            tone === "ok" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300" : tone === "ask" ? "bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300" : "bg-muted text-muted-foreground",
          )}
        >
          <Icon className={cn("h-5 w-5", icon === Loader2 && "animate-spin")} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-snug">{title}</p>
          <p className="text-sm text-muted-foreground">{text}</p>
          {extra}
        </div>
      </div>
    )
  }

  let body: ReactNode
  if (value.state === "busy") {
    body = (
      <>
        {verdict("none", Loader2, t("busyTitle"), t("busyText"))}
        {placeholderRows(true)}
      </>
    )
  } else if (value.state === "notfound") {
    body = verdict("none", SearchX, t("notFoundTitle"), t("notFoundText"))
  } else if (value.state === "unavailable") {
    body = verdict(
      "none",
      ShieldQuestion,
      t("unavailableTitle"),
      t("unavailableText"),
      onRecheck && (
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={onRecheck} data-testid="tax-check-retry">
          <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden /> {t("retry")}
        </Button>
      ),
    )
  } else if (value.state === "done" && rows) {
    const tone = questions > 0 ? "ask" : unknown > 0 ? "partial" : "ok"
    body = (
      <>
        {tone === "ask"
          ? verdict("ask", AlertTriangle, t("verdictAsk", { count: questions }), t("verdictAskText"))
          : tone === "partial"
            ? verdict("partial", ShieldQuestion, t("verdictPartial"), t("verdictPartialText", { count: unknown }))
            : verdict("ok", ShieldCheck, t("verdictOk"), where === "wizard" ? t("verdictOkWizard") : t("verdictOkCard"))}
        <ul className={listClass}>
          {rows.map((row) => {
            const Icon = ROW_ICON[row.state]
            return (
              <li key={row.key} className={cn("flex items-start gap-3 px-4 py-2.5 text-sm", ROW_SURFACE[row.state])} data-testid={`tax-check-row-${row.key}`} data-state={row.state}>
                <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", ROW_TONE[row.state])} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-muted-foreground">{t(`row_${row.key}`)}</span>
                    <span className={cn("font-semibold", (row.state === "bad" || row.state === "warn") && ROW_TONE[row.state], row.state === "unknown" && "font-normal text-muted-foreground")}>{rowValue(row)}</span>
                  </div>
                  {rowNote(row) && <p className="text-xs text-muted-foreground">{rowNote(row)}</p>}
                  {row.fix === "make_signer" && onMakeSigner && row.name && (
                    <Button type="button" size="sm" variant="outline" className="mt-1.5 h-8" onClick={() => onMakeSigner(row.name!)} data-testid="tax-check-make-signer">
                      <ArrowRight className="mr-1.5 h-4 w-4" aria-hidden /> {t("makeSigner")}
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
        <div className={cn("flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground", old && "bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200")} data-testid="tax-check-when">
          <span className="flex min-w-0 items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              {value.check.checkedBy?.name ? t("checkedBy", { when: moment(value.check.checkedAt), name: value.check.checkedBy.name }) : t("checkedAt", { when: moment(value.check.checkedAt) })}
              {old ? ` ${t("checkedOld")}` : where === "wizard" ? ` ${t("keptOnCard")}` : ""}
            </span>
          </span>
          {onRecheck && (
            <Button type="button" size="sm" variant={old ? "default" : "outline"} className="h-8" onClick={onRecheck} data-testid="tax-check-recheck">
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden /> {t("recheck")}
            </Button>
          )}
        </div>
      </>
    )
  } else {
    body = (
      <>
        {verdict("none", ShieldCheck, t("idleTitle"), where === "wizard" ? t("idleText") : t("idleTextCard"),
          where === "card" && onRecheck ? (
            <Button type="button" size="sm" className="mt-2" onClick={onRecheck} data-testid="tax-check-first">
              <ShieldCheck className="mr-1.5 h-4 w-4" aria-hidden /> {t("checkNow")}
            </Button>
          ) : undefined,
        )}
        {placeholderRows(false)}
      </>
    )
  }

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card" aria-live="polite" data-testid="tax-check" data-state={value.state}>
      {head}
      {body}
    </section>
  )
}
