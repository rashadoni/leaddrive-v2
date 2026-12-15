"use client"

/**
 * «Как идёт программа» — the loyalty dashboard's first screen (owner
 * 2026-12-06, mockup «Панель лояльности» — «Давай»: «я смотрю на панель,
 * ничего не понимаю»). One sentence, four tiles, what to do now, who came by
 * week, the best customers, what deserves a look and the last events in words.
 *
 * Every number comes from GET /api/v1/loyalty-overview/summary, which
 * src/lib/loyalty/program-summary.ts decides; the screen only words it.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, Loader2 } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import type { MoneyFigure, ProgramSummary, SummaryPeriod } from "@/lib/loyalty/program-summary"
import type { ProgramEvent } from "@/lib/loyalty/program-summary-store"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { tillMoney } from "@/components/loyalty/till-money"
import { formatDate, formatDateTime } from "@/lib/format-date"
import { AwayAction, RemindAction, WalletInviteAction } from "@/components/loyalty/panel-actions"

type Summary = ProgramSummary & { events: ProgramEvent[]; mayRemind?: boolean }

const PERIODS: SummaryPeriod[] = [7, 30, 90]
const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

// Money as the till writes it — «572,40 ₼», not «572,4 AZN» (found filming the loyalty guides, 2026-12-07).
function moneyText(figure: MoneyFigure, locale: string): string {
  return tillMoney(figure.amount, figure.currency, locale)
}

export function ProgramPanel() {
  const t = useTranslations("slice2.loyaltyPanel")
  const to = useTranslations("slice2.loyaltyOverview")
  const locale = useLocale()
  const [days, setDays] = useState<SummaryPeriod>(30)
  const [data, setData] = useState<Summary | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (period: SummaryPeriod) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/v1/loyalty-overview/summary?days=${period}`, { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setData(json.data as Summary)
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(days)
  }, [load, days])

  // Through the app's formatDate: Chrome has no Azerbaijani date data and printed «M12 7» on the az panel.
  const shortDate = (iso: string) => formatDate(iso, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "short" })
  const when = (iso: string) => {
    const at = new Date(iso)
    const minutes = Math.round((Date.now() - at.getTime()) / 60_000)
    if (minutes < 1) return t("justNow")
    if (minutes < 60) return t("minutesAgo", { count: minutes })
    return formatDateTime(at, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  }

  function eventText(event: ProgramEvent): string {
    const points = Math.abs(event.points)
    switch (event.kind) {
      case "purchase":
        return t("evPurchase", { amount: event.amount ? moneyText({ ...event.amount, amount: event.amount.value, purchases: 1 }, locale) : "—", points })
      case "credit_by_hand":
        return event.reason ? t("evCreditByHandReason", { points, reason: event.reason }) : t("evCreditByHand", { points })
      case "debit_by_hand":
        return event.reason ? t("evDebitByHandReason", { points, reason: event.reason }) : t("evDebitByHand", { points })
      case "auto_earn":
        return t("evAutoEarn", { points })
      case "reward":
        return t("evReward", { reward: event.reward ?? "—", points })
      case "refund":
        return t("evRefund", { points })
      case "expire":
        return t("evExpire", { points })
      case "joined":
        return t("evJoined")
      case "till_points":
        return t("evTillPoints", { points })
      case "till_cancel":
        return event.points > 0 ? t("evTillCancelBack", { points }) : t("evTillCancelOff", { points })
    }
  }

  function confirmationPill(event: ProgramEvent) {
    if (event.kind !== "reward" || !event.confirmation) return null
    const tone =
      event.confirmation === "code"
        ? "bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-300"
        : "bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    return <span className={`ml-2 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{t(`confirmation.${event.confirmation}`)}</span>
  }

  const primary = data?.sales.now[0] ?? null
  const primaryBefore = primary ? data?.sales.before.find((figure) => figure.currency === primary.currency) ?? null : null
  const chartMax = Math.max(1, ...(data?.chart.map((bucket) => bucket.firstTime + bucket.returning) ?? [1]))
  type TodoItem = { key: string; text: string; href: string | null; action: string | null; control?: ReactNode }
  const todo: TodoItem[] = []
  if (data && data.todo.waiting > 0) todo.push({ key: "waiting", text: t("todoWaiting", { count: data.todo.waiting }), href: "/loyalty/pos", action: t("todoWaitingAction") })
  if (data?.todo.canClaim) {
    todo.push({
      key: "canClaim",
      text: t("todoCanClaim", { count: data.todo.canClaim.count, reward: data.todo.canClaim.reward.name }),
      href: null,
      action: null,
      control: data.mayRemind ? <RemindAction /> : undefined,
    })
  }
  if (data && data.todo.away > 0) todo.push({ key: "away", text: t("todoAway", { count: data.todo.away }), href: null, action: null, control: <AwayAction /> })
  if (data && data.todo.notInWallet) {
    todo.push({
      key: "notInWallet",
      text: t("todoNotInWallet", { count: data.todo.notInWallet }),
      href: null,
      action: null,
      control: data.mayRemind ? <WalletInviteAction /> : undefined,
    })
  }

  return (
    <div className="space-y-4" data-testid="loyalty-program-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <div role="group" aria-label={t("periodLabel")} className="flex rounded-lg border border-border bg-muted/40 p-0.5">
          {PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={days === period}
              onClick={() => setDays(period)}
              className={`h-8 rounded-md px-3 text-sm font-medium ${days === period ? "bg-background shadow-sm" : "text-muted-foreground"}`}
            >
              {t(`period${period}`)}
            </button>
          ))}
        </div>
      </div>

      {loading && !data && (
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
        </div>
      )}
      {failed && !data && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-300" role="alert">
          {t("loadFailed")}
          <Button size="sm" variant="outline" onClick={() => void load(days)}>
            {t("retry")}
          </Button>
        </div>
      )}

      {data && (
        <>
          <MotionCard className="rounded-xl border border-border bg-card p-4">
            <p className="text-base leading-7" data-testid="loyalty-panel-sentence">
              {data.came.now > 0
                ? t("sentence", { period: t(`periodIn${data.days}`), came: data.came.now, returning: data.came.returning, rewards: data.rewards.now })
                : t("sentenceEmpty", { period: t(`periodIn${data.days}`) })}
            </p>
          </MotionCard>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" data-tour-id="loyalty-kpis">
            <MotionCard className="rounded-xl border border-border bg-card p-4" data-testid="loyalty-tile-members">
              <p className="text-xs text-muted-foreground">{t("tileMembers")}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{loyaltyNumber(data.members.total, locale)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("tileMembersJoined", { count: data.members.joined })}
                {data.members.joinedThemselves > 0 && <> · {t("tileMembersThemselves", { count: data.members.joinedThemselves })}</>}
              </p>
            </MotionCard>
            <MotionCard className="rounded-xl border border-border bg-card p-4" data-testid="loyalty-tile-came">
              <p className="text-xs text-muted-foreground">{t("tileCame")}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{loyaltyNumber(data.came.now, locale)}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("tileBefore", { count: data.came.before })}</p>
            </MotionCard>
            <MotionCard className="rounded-xl border border-border bg-card p-4" data-testid="loyalty-tile-sales">
              <p className="text-xs text-muted-foreground">{t("tileSales")}</p>
              {primary ? (
                <>
                  <p className="mt-1 text-2xl font-bold tabular-nums">{moneyText(primary, locale)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("tileSalesAverage", { amount: moneyText({ ...primary, amount: Math.round((primary.amount / primary.purchases) * 100) / 100 }, locale) })}
                    {primaryBefore && <> · {t("tileSalesBefore", { amount: moneyText(primaryBefore, locale) })}</>}
                  </p>
                  {data.sales.now.slice(1).map((figure) => (
                    <p key={figure.currency} className="text-xs text-muted-foreground">+ {moneyText(figure, locale)}</p>
                  ))}
                </>
              ) : (
                <p className="mt-2 text-sm leading-5 text-muted-foreground">{data.sales.since ? t("tileSalesNone") : t("tileSalesNotYet")}</p>
              )}
            </MotionCard>
            <MotionCard className="rounded-xl border border-border bg-card p-4" data-testid="loyalty-tile-rewards">
              <p className="text-xs text-muted-foreground">{t("tileRewards")}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{loyaltyNumber(data.rewards.now, locale)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("tileRewardsPoints", { points: data.rewards.pointsSpent })} · {t("tileBefore", { count: data.rewards.before })}
              </p>
            </MotionCard>
          </div>

          <MotionCard className="rounded-xl border border-border bg-card p-4" data-tour-id="loyalty-next-actions" data-testid="loyalty-panel-todo">
            <h3 className="text-sm font-semibold">{t("todoTitle")}</h3>
            {todo.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t("todoNothing")}</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {todo.map((item) => (
                  <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>{item.text}</span>
                    {item.href && item.action && (
                      <Button size="sm" variant="outline" asChild>
                        <Link href={item.href}>{item.action}</Link>
                      </Button>
                    )}
                    {item.control}
                  </li>
                ))}
              </ul>
            )}
          </MotionCard>

          {(data.busyCards.length > 0 || data.rewards.withoutCode > 0) && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" role="alert" data-testid="loyalty-panel-check">
              <p className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4" /> {t("checkTitle")}
              </p>
              <ul className="mt-2 space-y-1.5">
                {data.busyCards.map((card) => (
                  <li key={card.accountId} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{t("checkBusyCard", { name: card.name, count: card.credits, by: card.by.join(", ") || "—" })}</span>
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/loyalty/accounts/${card.accountId}`}>{t("checkOpenCard")}</Link>
                    </Button>
                  </li>
                ))}
                {data.rewards.withoutCode > 0 && <li>{t("checkWithoutCode", { count: data.rewards.withoutCode })}</li>}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <MotionCard className="rounded-xl border border-border bg-card p-4" data-testid="loyalty-panel-chart">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{t("chartTitle")}</h3>
                <div className="flex gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-teal-600" />{t("chartFirst")}</span>
                  <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-indigo-500" />{t("chartReturning")}</span>
                </div>
              </div>
              <div className="mt-3 flex h-40 items-end gap-1.5" role="img" aria-label={t("chartTitle")}>
                {data.chart.map((bucket) => (
                  <div
                    key={bucket.from}
                    className="flex min-w-0 flex-1 flex-col justify-end"
                    title={t("chartBar", { first: bucket.firstTime, returning: bucket.returning })}
                  >
                    <div className="rounded-t-sm bg-indigo-500" style={{ height: `${(bucket.returning / chartMax) * 150}px` }} />
                    <div className="bg-teal-600" style={{ height: `${(bucket.firstTime / chartMax) * 150}px` }} />
                  </div>
                ))}
              </div>
              <div className="mt-1 flex gap-1.5 text-[10px] text-muted-foreground">
                {data.chart.map((bucket, index) => (
                  <span key={bucket.from} className="min-w-0 flex-1 truncate text-center">
                    {data.chart.length <= 7 || index % 2 === 0 ? shortDate(new Date(new Date(bucket.from).getTime() + 86_400_000).toISOString()) : ""}
                  </span>
                ))}
              </div>
            </MotionCard>

            <MotionCard className="rounded-xl border border-border bg-card p-4" data-tour-id="loyalty-top-members" data-testid="loyalty-panel-best">
              <h3 className="text-sm font-semibold">{t("bestTitle")}</h3>
              {data.best.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">{t("bestNone")}</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted-foreground">
                        <th className="py-1.5 font-medium">{t("colMember")}</th>
                        <th className="py-1.5 text-right font-medium">{t("colVisits")}</th>
                        <th className="py-1.5 text-right font-medium">{t("colSpent")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.best.map((row) => (
                        <tr key={row.accountId} className="border-t border-border">
                          <td className="py-1.5">
                            <Link href={`/loyalty/accounts/${row.accountId}`} className="hover:underline">{row.name}</Link>
                            {row.tier && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px]">{to.has(`tierLabels.${row.tier}`) ? to(`tierLabels.${row.tier}`) : row.tier}</span>}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">{row.visits}</td>
                          <td className="py-1.5 text-right tabular-nums">{row.spent ? moneyText(row.spent, locale) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </MotionCard>
          </div>

          <MotionCard className="rounded-xl border border-border bg-card p-4" data-tour-id="loyalty-recent-tx" data-testid="loyalty-panel-events">
            <h3 className="text-sm font-semibold">{t("eventsTitle")}</h3>
            {data.events.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t("eventsNone")}</p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="py-1.5 font-medium">{t("colWhen")}</th>
                      <th className="py-1.5 font-medium">{t("colMember")}</th>
                      <th className="py-1.5 font-medium">{t("colWhat")}</th>
                      <th className="py-1.5 font-medium">{t("colWho")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((event, index) => (
                      <tr key={`${event.at}-${index}`} className="border-t border-border align-top">
                        <td className="whitespace-nowrap py-1.5 pr-3 text-muted-foreground">{when(event.at)}</td>
                        <td className="py-1.5 pr-3">
                          <Link href={`/loyalty/accounts/${event.member.accountId}`} className="hover:underline">{event.member.name}</Link>
                        </td>
                        <td className="py-1.5 pr-3">{eventText(event)}{confirmationPill(event)}</td>
                        <td className="py-1.5 text-muted-foreground">
                          {event.by ?? (event.kind === "joined" ? t("byThemselves") : event.kind === "auto_earn" || event.kind === "expire" ? t("bySystem") : "—")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </MotionCard>
        </>
      )}
    </div>
  )
}
