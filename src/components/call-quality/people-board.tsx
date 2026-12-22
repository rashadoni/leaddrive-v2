"use client"

/**
 * «Operatorlar» (owner 2026-12-20, «Шаг 2 плана»; mockup screen 3): every operator next to their own team —
 * the checklist's mark, the share of difficult calls beside it so the comparison is fair, and for the chosen
 * one: what goes well, what to work on, which calls to hear. The AI operator is a line like any other.
 *
 * A manager sees the whole team and the disagreements that wait for a decision; anyone else sees their own
 * line next to the team's and what became of their own disagreements — and the team's line only when the team
 * is one (the server sends none for a team of two: it would be the colleague's line). Somebody with no call of
 * their own in the period still gets the calls kept as examples. Nothing here is a consequence: the table
 * opens by how many calls each took, and too few calls show no mark at all.
 *
 * Reads GET /api/v1/conversation-insights/people (src/lib/call-quality/checklist-store.ts).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertCircle, ArrowRight, Bot, HeartHandshake, Headphones, Loader2, MessageSquareWarning, Scale, Sparkles, Target, ThumbsUp, Users } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import type { PeopleDispute, PeopleExample, PeoplePage, TeamLine } from "@/lib/call-quality/checklist-store"
import { AI_OPERATOR, PERSON_MIN_CALLS, UNKNOWN_OPERATOR, type QuestionStat } from "@/lib/call-quality/people"
import { questionText } from "./checklist-block"
import { signalShort } from "./words"
import { INSIGHTS_PATH } from "./queue-walk"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

/**
 * The table lays itself out by its OWN width, never the window's: beside the chosen operator's card it is a
 * narrow table on a wide screen, and the open menu takes another 260 px the window knows nothing about. Laid out
 * by the window, a 1280 px laptop gave six 52 px columns — «+30» stood on the next column and names were cut.
 *
 *  - Columns from 680 px of the table. Each column is at least as wide as the longest word of its heading in az,
 *    ru and en («недовольными» — 89 px) and the widest value under it, so at 680 px they fit exactly, with
 *    160 px for the name; wider, the room is shared out by the fr weights. Every line is a grid of its own, so
 *    the widths come from numbers, never from what a line holds — or the lines would not stand under the heading.
 *  - Narrower: the name, then «heading — value» pairs, two beside each other from 448 px.
 *  - The card stands beside the table only where the table keeps its columns: 680 + 16 + 340 → 1040 px of the board.
 *
 * Both widths are written in px on purpose: Tailwind orders container rules by size only within one unit, and
 * with `@md:` (rem) the two-beside-each-other rule came after the columns' and won over it at every width.
 *
 * `people-board-layout.test.ts` does this arithmetic on the classes below; change the numbers there with these.
 */
const COLUMNS =
  "@[680px]:grid-cols-[minmax(10rem,2.4fr)_minmax(3rem,0.7fr)_minmax(4.75rem,1.2fr)_minmax(3.5rem,1fr)_minmax(5.75rem,1.2fr)_minmax(3.75rem,0.9fr)_minmax(5.25rem,1.1fr)] @[680px]:gap-3"
const HEAD = `hidden @[680px]:grid @[680px]:items-end ${COLUMNS}`
const LINE = `grid grid-cols-1 @[448px]:grid-cols-2 gap-x-8 gap-y-0.5 @[680px]:items-center ${COLUMNS}`
/** The name stands over the pairs while there are no columns. */
const NAME = "col-span-full @[680px]:col-span-1 flex items-center gap-2.5 min-w-0 mb-1.5 @[680px]:mb-0"
const BESIDE = "@[1040px]:grid-cols-[minmax(0,1fr)_340px]"

type Row = PeoplePage["rows"][number]

export function PeopleBoard({ days }: { days: number }) {
  const t = useTranslations("slice2.callQuality")
  const locale = useLocale()
  const [page, setPage] = useState<PeoplePage | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const reads = useRef(0)
  const cardRef = useRef<HTMLElement | null>(null)
  /** A line opens its card and shows that it did: on a phone the card stands below the table. */
  const choose = (key: string) => {
    setChosen(key)
    requestAnimationFrame(() => {
      const card = cardRef.current
      if (!card || typeof card.scrollIntoView !== "function") return
      if (card.getBoundingClientRect().top <= window.innerHeight * 0.7) return
      const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
      card.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" })
    })
  }

  const load = useCallback(async (period: number) => {
    const read = ++reads.current
    setLoading(true)
    setFailed(false)
    try {
      const res = await fetch(`/api/v1/conversation-insights/people?days=${period}`, { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      // Only the latest read is shown: a period chosen meanwhile is the one the person is looking at.
      if (read === reads.current) setPage(json.data as PeoplePage)
    } catch {
      if (read === reads.current) setFailed(true)
    } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(days)
  }, [load, days])

  if (loading && !page) {
    return (
      <MotionCard surface="card" className="p-12 text-center text-muted-foreground">
        <Loader2 className="w-6 h-6 animate-spin inline mr-2" />
        {t("loading")}
      </MotionCard>
    )
  }
  if (failed || !page) {
    return (
      <MotionCard surface="card" className="p-6 flex items-start gap-2 text-sm" data-testid="people-problem">
        <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
        <div>
          <p>{t("loadFailed")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void load(days)}>{t("retry")}</Button>
        </div>
      </MotionCard>
    )
  }

  const decimal = (value: number) => value.toFixed(1).replace(".", locale === "en" ? "." : ",")
  const day = (iso: string) => formatDateTime(iso, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "long" })
  const nameOf = (row: { key: string; name?: string | null }) =>
    row.key === AI_OPERATOR ? t("speakerAi") : row.key === UNKNOWN_OPERATOR ? t("people.unknown") : row.name?.trim() || t("people.noName")
  const initials = (name: string) => name.split(/\s+/u).filter(Boolean).slice(0, 2).map((part) => [...part][0]?.toUpperCase() ?? "").join("")

  // The chosen line; a reader who sees only their own has it chosen for them.
  const open = page.rows.find((row) => row.key === chosen) ?? (page.whole ? null : page.rows[0] ?? null)
  const card = open ? page.cards[open.key] : null
  const teamShare = page.team?.share ?? null

  /** The mark with how far it stands from the team's — the comparison the screen is about. */
  const mark = (row: Row | TeamLine, team = false) => {
    const nothing = "checkedCalls" in row ? row.checkedCalls === 0 : row.calls === 0
    if (row.share === null) return <span className="text-muted-foreground" title={t("people.fewCallsHint", { need: PERSON_MIN_CALLS })}>{nothing ? "—" : t("people.fewCalls")}</span>
    const apart = team || teamShare === null ? 0 : row.share - teamShare
    return (
      <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
        <span className="font-semibold tabular-nums">{row.share}%</span>
        {apart !== 0 && <span className={`text-xs tabular-nums ${apart > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>{apart > 0 ? `+${apart}` : `−${Math.abs(apart)}`}</span>}
      </span>
    )
  }

  const cells = (row: Row | TeamLine, team = false) => {
    const values: Array<[string, ReactNode]> = [
      [t("people.colCalls"), <span key="c" className="tabular-nums">{row.calls}</span>],
      [t("people.colChecklist"), mark(row, team)],
      [t("people.colDifficult"), <span key="d" className="tabular-nums">{row.difficultShare}%</span>],
      [t("people.colLeftUpset"), <span key="u" className="tabular-nums">{row.leftUpsetShare}%</span>],
      [t("people.colSaved"), <span key="s" className="tabular-nums">{row.saved}</span>],
      [t("people.colInterruptions"), <span key="i" className="tabular-nums">{row.interruptionsPerCall === null ? "—" : decimal(row.interruptionsPerCall)}</span>],
    ]
    return values.map(([label, value]) => (
      <div key={label} className="flex items-baseline justify-between gap-3 @[680px]:block min-w-0 text-sm">
        <span className="@[680px]:hidden text-xs text-muted-foreground">{label}</span>
        {value}
      </div>
    ))
  }

  const stat = (item: QuestionStat, weak: boolean) => (
    <li key={item.questionId} className="text-sm" data-testid={`people-${weak ? "work" : "strength"}-${item.questionId}`}>
      <span className="font-medium">{questionText(t, item)}</span>
      <span className="block text-xs text-muted-foreground">
        {weak ? t("people.statWeak", { share: item.share, no: item.no }) : t("people.statStrong", { share: item.share })}
        {item.teamShare !== null && ` · ${t("people.statTeam", { share: item.teamShare })}`}
      </span>
    </li>
  )

  const exampleLink = (example: PeopleExample) => (
    <li key={example.callId}>
      <Link href={`${INSIGHTS_PATH}/${example.callId}`} className="underline underline-offset-2" data-testid={`people-card-example-${example.callId}`}>
        {t("people.example", { name: example.ai ? t("speakerAi") : example.operator?.trim() || t("people.noName"), date: day(example.at) })}
      </Link>
    </li>
  )

  const dispute = (item: PeopleDispute) => (
    <li key={item.answerId} className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3 flex-wrap text-sm" data-testid={`people-dispute-${item.answerId}`}>
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {page.whole && <span>{item.operator?.trim() || t("people.noName")} · </span>}
          {questionText(t, item)}
          {!page.whole && <span className="ml-2 px-1.5 py-0.5 rounded-full bg-muted text-xs font-normal">{t(`checklist.disputeStatus.${item.status}`)}</span>}
        </p>
        <p className="text-muted-foreground line-clamp-2">«{item.note}»</p>
        {item.reply && <p className="text-xs text-muted-foreground mt-0.5">{t("checklist.disputeReply")}: {item.reply}</p>}
      </div>
      <Button asChild size="sm" variant="outline">
        <Link href={`${INSIGHTS_PATH}/${item.callId}`}>{t("openCall")} <ArrowRight aria-hidden="true" /></Link>
      </Button>
    </li>
  )

  return (
    <div data-testid="people-board" aria-busy={loading} className="@container">
      {page.disputes.length > 0 && (
        <MotionCard surface="card" className="p-4 mb-4 border-l-4 border-l-amber-500" data-testid="people-disputes">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <MessageSquareWarning className="w-4 h-4 text-amber-600" aria-hidden="true" />
            {page.whole ? t("people.disputesWaiting", { count: Math.max(page.disputesOpen, page.disputes.length) }) : t("people.disputesMine")}
          </h2>
          <ul className="mt-3 divide-y divide-border">{page.disputes.map(dispute)}</ul>
        </MotionCard>
      )}

      {page.whole && page.rows.length === 0 && (page.team?.calls ?? 0) === 0 ? (
        <MotionCard surface="card" className="p-8 text-center" data-testid="people-empty">
          <Users className="w-8 h-8 mx-auto text-muted-foreground" aria-hidden="true" />
          <p className="font-semibold mt-3">{t("people.emptyTitle")}</p>
          <p className="text-sm text-muted-foreground mt-1 max-w-xl mx-auto">{t("people.emptyDesc")}</p>
        </MotionCard>
      ) : (
        <div className={`grid grid-cols-1 ${BESIDE} gap-4 items-start`} data-testid="people-layout">
            {(page.rows.length > 0 || page.team) && (
            <MotionCard surface="card" className="@container p-4 @[1040px]:col-start-1" data-testid="people-table">
              <p className="text-xs text-muted-foreground mb-3">{page.whole ? t("people.sub") : t("people.subOwn")}</p>
              <div className={`${HEAD} text-xs text-muted-foreground pb-2 border-b border-border`} data-testid="people-head">
                <span>{t("people.colOperator")}</span>
                <span>{t("people.colCalls")}</span>
                <span>{t("people.colChecklist")}</span>
                <span title={t("people.difficultHint")}>{t("people.colDifficult")}</span>
                <span>{t("people.colLeftUpset")}</span>
                <span>{t("people.colSaved")}</span>
                <span title={t("people.interruptionsHint")}>{t("people.colInterruptions")}</span>
              </div>
              <ul className="divide-y divide-border">
                {page.rows.map((row: Row) => {
                  const name = nameOf(row)
                  const picked = open?.key === row.key
                  return (
                    <li key={row.key}>
                      <button
                        type="button"
                        onClick={() => choose(row.key)}
                        aria-pressed={picked}
                        data-testid={`people-row-${row.key}`}
                        className={`w-[calc(100%+1rem)] text-left py-3 px-2 -mx-2 rounded-lg ${LINE} hover:bg-muted/50 ${picked ? "bg-muted/60" : ""}`}
                      >
                        <span className={NAME}>
                          <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-xs font-semibold ${row.key === AI_OPERATOR ? "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300" : "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"}`}>
                            {row.key === AI_OPERATOR ? <Bot className="w-4 h-4" aria-hidden="true" /> : initials(name)}
                          </span>
                          <span className="font-medium min-w-0 break-words" title={name}>{name}</span>
                          {row.key === page.mine && <span className="px-1.5 py-0.5 rounded-full bg-muted text-[11px] shrink-0">{t("people.you")}</span>}
                        </span>
                        {cells(row)}
                      </button>
                    </li>
                  )
                })}
                {page.team && (
                  <li className={`py-3 px-2 -mx-2 ${LINE} font-medium`} data-testid="people-team">
                    <span className={NAME}>
                      <span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-muted"><Users className="w-4 h-4" aria-hidden="true" /></span>
                      <span className="min-w-0 break-words">{t("people.team")}</span>
                    </span>
                    {cells(page.team, true)}
                  </li>
                )}
              </ul>
              {!page.team && <p className="text-xs text-muted-foreground mt-3" data-testid="people-team-small">{t("people.teamSmall")}</p>}
              {page.capped && <p className="text-xs text-muted-foreground mt-3">{t("people.capped")}</p>}
            </MotionCard>
            )}

          <aside ref={cardRef} className="scroll-mt-24 @[1040px]:col-start-2 @[1040px]:row-start-1 @[1040px]:row-span-2">
            {!open || !card ? (
              <MotionCard surface="card" className="p-5 text-sm" data-testid="people-card-empty">
                <Target className="w-5 h-5 mb-2 text-muted-foreground" aria-hidden="true" />
                <p className="text-muted-foreground">{page.whole ? t("people.choose") : t("people.noOwnCalls")}</p>
                {/* The examples are for everybody — a newcomer with no call of their own most of all. */}
                {!page.whole && page.examples.length > 0 && (
                  <section className="mt-4">
                    <h3 className="text-sm font-semibold flex items-center gap-2 mb-1.5"><Headphones className="w-4 h-4 text-sky-600" aria-hidden="true" />{t("people.listen")}</h3>
                    <ul className="space-y-1.5">{page.examples.map(exampleLink)}</ul>
                  </section>
                )}
              </MotionCard>
            ) : (
              <MotionCard surface="card" className="p-5" data-testid="people-card">
                <h2 className="font-semibold">{nameOf(open)}</h2>
                <p className="text-xs text-muted-foreground">{t("people.cardSub", { calls: open.calls, days: page.days })}</p>

                {!open.enough && (
                  <p className="text-sm mt-3 rounded-lg bg-muted/60 p-2.5" data-testid="people-card-few">{t("people.cardFew", { need: PERSON_MIN_CALLS, have: open.checkedCalls })}</p>
                )}

                {card.strengths.length > 0 && (
                  <section className="mt-4">
                    <h3 className="text-sm font-semibold flex items-center gap-2 mb-1.5"><ThumbsUp className="w-4 h-4 text-emerald-600" aria-hidden="true" />{t("people.strengths")}</h3>
                    <ul className="space-y-2">{card.strengths.map((item) => stat(item, false))}</ul>
                  </section>
                )}

                {(card.workOn.length > 0 || card.interruptions || card.signals.length > 0) && (
                  <section className="mt-4">
                    <h3 className="text-sm font-semibold flex items-center gap-2 mb-1.5"><Sparkles className="w-4 h-4 text-amber-600" aria-hidden="true" />{t("people.workOn")}</h3>
                    <ul className="space-y-2">
                      {card.workOn.map((item) => stat(item, true))}
                      {card.interruptions && (
                        <li className="text-sm" data-testid="people-card-interruptions">
                          <span className="font-medium">{t("people.interrupts")}</span>
                          <span className="block text-xs text-muted-foreground">
                            {card.interruptions.team === null
                              ? t("people.interruptsOwn", { own: decimal(card.interruptions.own) })
                              : t("people.interruptsBy", { own: decimal(card.interruptions.own), team: decimal(card.interruptions.team) })}
                          </span>
                        </li>
                      )}
                    </ul>
                    {card.signals.length > 0 && (
                      <div className="mt-2 flex gap-1.5 flex-wrap" data-testid="people-card-signals">
                        {card.signals.map((signal) => (
                          <span key={signal.kind} className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                            {signalShort(t, signal.kind)} · {t("people.inCalls", { count: signal.calls })}
                          </span>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {card.strengths.length === 0 && card.workOn.length === 0 && !card.interruptions && card.signals.length === 0 && open.enough && (
                  <p className="text-sm text-muted-foreground mt-3">{t("people.nothingYet")}</p>
                )}

                {(card.ownCall || card.examples.length > 0) && (
                  <section className="mt-4">
                    <h3 className="text-sm font-semibold flex items-center gap-2 mb-1.5"><Headphones className="w-4 h-4 text-sky-600" aria-hidden="true" />{t("people.listen")}</h3>
                    <ul className="space-y-1.5 text-sm">
                      {card.ownCall && (
                        <li>
                          <Link href={`${INSIGHTS_PATH}/${card.ownCall.callId}`} className="underline underline-offset-2" data-testid="people-card-own-call">
                            {t("people.ownCall", { date: day(new Date(card.ownCall.at).toISOString()) })}
                          </Link>
                          <span className="block text-xs text-muted-foreground">{t("people.ownCallWhy", { no: card.ownCall.no })}</span>
                        </li>
                      )}
                      {card.examples.map(exampleLink)}
                    </ul>
                  </section>
                )}

                {open.abusive > 0 && (
                  <p className="text-sm mt-4 rounded-lg bg-sky-100/70 dark:bg-sky-950/40 p-2.5 flex items-start gap-2" data-testid="people-card-abusive">
                    <HeartHandshake className="w-4 h-4 shrink-0 mt-0.5 text-sky-700 dark:text-sky-300" aria-hidden="true" />
                    <span>{t("people.abusive", { count: open.abusive })}</span>
                  </p>
                )}

                {open.disputes.open + open.disputes.accepted + open.disputes.declined > 0 && (
                  <p className="text-xs text-muted-foreground mt-4 pt-3 border-t border-border" data-testid="people-card-disputes">
                    {t("people.disputesOf", { all: open.disputes.open + open.disputes.accepted + open.disputes.declined, accepted: open.disputes.accepted, open: open.disputes.open })}
                  </p>
                )}
              </MotionCard>
            )}
          </aside>

            <MotionCard surface="card" className="p-4 @[1040px]:col-start-1" data-testid="people-fair">
              <h3 className="text-sm font-semibold flex items-center gap-2 mb-2"><Scale className="w-4 h-4 text-primary/80" aria-hidden="true" />{t("people.fairTitle")}</h3>
              <ul className="space-y-1.5 text-xs text-muted-foreground list-disc pl-4">
                <li>{t("people.fair1")}</li>
                <li>{t("people.fair2")}</li>
                <li>{t("people.fair3", { need: PERSON_MIN_CALLS })}</li>
                <li>{t("people.fair4")}</li>
              </ul>
            </MotionCard>
        </div>
      )}
    </div>
  )
}
