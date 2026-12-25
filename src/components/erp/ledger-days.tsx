"use client"

/**
 * «Счёт день за днём» — «Карточка счета» in the simple look (ERP card 028, rule D-7.5; the owner's pictures
 * docs/mockups/erp-reports): how much is there now, the line of it over the period, and every entry with what it left.
 */
import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Search } from "lucide-react"
import { AccountOfReport, Bar, flowOf, GOOD, GREEN, less, none, ORANGE, shareOf, sideOf, Sum, useAccountName, useSome, type Side } from "@/components/erp/ledger-parts"
import { Nothing, SimpleFrame, spanOf, type SimpleReport } from "@/components/erp/ledger-simple"
import { useLedgerWords } from "@/components/erp/ledger-state"
import { MINUS, signed } from "@/components/erp/operation-parts"
import { BLOCK, KIND_PICTURE, Picture, Pill, useDays } from "@/components/erp/work-parts"
import { Input } from "@/components/ui/input"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES } from "@/lib/erp/documents"
import type { CardRow } from "@/lib/erp/ledger-reports"
import { aboutText, contentText, paperText } from "@/lib/erp/ledger-sheet"
import { formatDate } from "@/lib/format-date"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

const DAY = 86_400_000
const dayAt = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)

/** The balance over the period: it steps where an entry was, and ends today or with the last entry. */
export function BalanceLine({ from, to, today, open, points }: { from: string; to: string; today: string; open: string; /** In the order of the days. */ points: readonly { date: string; balance: string }[] }) {
  const t = useTranslations("erpWork.ledger")
  const locale = useLocale()
  const [start, days] = [dayAt(from), Math.round((dayAt(to) - dayAt(from)) / DAY) + 1]
  const at = (iso: string) => Math.min(100, Math.max(0, ((dayAt(iso) - start) / DAY / days) * 100))
  const last = points.length ? points[points.length - 1].date.slice(0, 10) : from
  const end = [last, today < to ? today : to].sort()[1]
  const until = Math.min(100, at(end) + 100 / days)
  const amounts = [open, ...points.map((one) => one.balance)].map(Number)
  const [low, high] = [Math.min(0, ...amounts), Math.max(0, ...amounts)]
  const step = niceStep((high - low) / 3 || 1)
  const [bottom, top] = [Math.floor(low / step) * step, Math.max(Math.ceil(high / step) * step, step)]
  const y = (amount: number) => 100 - ((amount - bottom) / (top - bottom)) * 100
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, index) => bottom + index * step)
  let path = `M0 ${y(amounts[0])}`
  points.forEach((one, index) => { path += ` L${at(one.date)} ${y(amounts[index])} L${at(one.date)} ${y(amounts[index + 1])}` })
  path += ` L${until} ${y(amounts[amounts.length - 1])}`
  const marks = Array.from({ length: 4 }, (_, index) => new Date(start + Math.round((days * index) / 4) * DAY).toISOString())
  const short = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 })
  const said = (amount: number) => (Math.abs(amount) >= 1_000_000 ? t("millions", { n: short.format(amount / 1_000_000) }) : Math.abs(amount) >= 1000 ? t("thousands", { n: short.format(amount / 1000) }) : short.format(amount))
  return (
    <div className="mt-7" role="img" aria-label={t("line")} data-testid="balance-line">
      <div className="relative h-44">
        {ticks.map((amount) => (
          <span key={amount} className="absolute inset-x-0 border-t border-foreground/10 text-right text-xs leading-none text-muted-foreground" style={{ top: `${y(amount)}%` }}><span className="absolute bottom-1 right-0">{said(amount)}</span></span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
          <path d={`${path} L${until} ${y(0)} L0 ${y(0)} Z`} fill={ORANGE} opacity=".1" /><path d={path} fill="none" stroke={ORANGE} strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${until}%`, top: `${y(amounts[amounts.length - 1])}%`, background: ORANGE }} aria-hidden />
      </div>
      <div className="relative mt-1.5 h-4 text-xs text-muted-foreground" aria-hidden>{marks.map((one, index) => <span key={one} className={cn("absolute whitespace-nowrap", index % 2 === 1 && "max-sm:hidden")} style={{ left: `${at(one)}%` }}>{formatDate(one, locale, { day: "numeric", month: "short", timeZone: "UTC" })}</span>)}</div>
    </div>
  )
}
const niceStep = (rough: number) => { const power = 10 ** Math.floor(Math.log10(rough)); return ([1, 2, 2.5, 5, 10].find((one) => one * power >= rough) ?? 10) * power }

const ONLY = ["all", "in", "out"] as const

export function CardSimple({ work, looks }: SimpleReport) {
  const t = useTranslations("erpWork.ledger")
  const { words } = useLedgerWords()
  const nameOf = useAccountName()
  const { day } = useDays()
  const today = work.start?.today ?? ""
  const [only, setOnly] = useState<(typeof ONLY)[number]>("all")
  const [search, setSearch] = useState("")
  const card = work.formed?.data.card ?? null
  const asked = work.formed?.asked
  const side: Side = card ? sideOf(card.kind, card.money) : 1
  const total = card ? flowOf(card.money, side) : null
  const moves = side === 1 ? "came" : "grew"
  const turned = (balance: string) => (side === 1 ? balance : fromUnits(-toUnits(balance, SCALE.money), SCALE.money))
  const told = (card?.rows ?? []).map((row, index) => {
    /** A move inside the account changes nothing of what is there. */
    const sign = row.on === "both" ? 0 : (row.on === "debit") === (side === 1) ? 1 : -1
    const other = row.on === "debit" ? row.credit : row.debit
    const title = contentText(row.kind, row.content, row.document.kind, words) || paperText(row.document, row.reversal, words)
    const about = [...row.debit.about, ...row.credit.about].map((one) => aboutText(one, words))
    return { row, index, sign, other, title, text: foldWallText([title, row.document.number, other.code, nameOf(other.code, other.name), other.name, row.amount, signed(row.amount).replace(/[\s\u00a0\u202f]/g, ""), ...about].join(" ")) }
  })
  const asks = foldWallText(search.trim())
  const fits = told.filter((one) => (only === "all" || (only === "in" ? one.sign > 0 : one.sign < 0)) && (!asks || one.text.includes(asks))).reverse()
  const list = useSome(fits, 50)
  const days = [...new Set(list.some.map(({ row }) => row.date.slice(0, 10)))]
  const last = asked && (today >= asked.from && today < asked.to ? today : asked.to)
  return (
    <SimpleFrame work={work} looks={looks} title={t("titles.card")} controls={<AccountOfReport work={work} />}>
      {!card || !total || !asked ? <Nothing /> : (
        <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid min-w-0 gap-4">
            <section className={BLOCK} data-testid="card-now">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><span className="text-muted-foreground">{last === today ? t("leftToday", { day: day(last) }) : t("leftOn", { day: day(last!) })}</span><b className="block text-3xl font-extrabold leading-tight"><Sum amount={total.close} className="font-extrabold" /> ₼</b></div>
                <span className="text-sm text-muted-foreground">{t("wasOn", { day: day(asked.from) })} <b className="tabular-nums text-foreground">{signed(total.open)}</b></span>
              </div>
              <BalanceLine from={asked.from} to={asked.to} today={today} open={total.open} points={card.rows.map((row) => ({ date: row.date, balance: turned(row.balance) }))} />
            </section>
            <section className={cn(BLOCK, "@container")} data-testid="card-days">
              {days.length === 0 && <p className="py-4 text-center text-muted-foreground">{t(card.rows.length ? "notFound" : "nothing")}</p>}
              {days.map((iso, index) => (
                <div key={iso} className={cn(index > 0 && "mt-5")}>
                  <h2 className="mb-2.5 text-lg font-extrabold">{iso === today ? t("todayIs", { day: day(iso) }) : day(iso)}</h2>
                  <ul className="grid gap-2">{list.some.filter(({ row }) => row.date.slice(0, 10) === iso).map((one) => <Entry key={one.index} {...one} left={turned(one.row.balance)} good={side === 1} />)}</ul>
                </div>
              ))}
              {list.more}
            </section>
          </div>
          <aside className="grid gap-4">
            <section className={BLOCK} data-testid="card-over">
              <h2 className="mb-3 text-lg font-bold">{t(`over.${spanOf(asked)}`)}</h2>
              <dl className="grid gap-3">
                {([["in", total.up, side === 1], ["out", total.down, side !== 1]] as const).map(([key, amount, good]) => (
                  <div key={key}><dt className="flex items-baseline justify-between gap-3"><span className="text-muted-foreground">{t(`${moves}.${key}`)}</span><b className={cn("whitespace-nowrap text-lg font-extrabold tabular-nums", none(amount) ? "text-muted-foreground" : good ? GOOD : MINUS)}>{none(amount) ? "" : key === "in" ? "+" : "−"}{signed(amount)}</b></dt><dd className="mt-1"><Bar share={shareOf(amount, less(total.up, total.down).startsWith("-") ? total.down : total.up)} colour={good ? GREEN : ORANGE} /></dd></div>
                ))}
              </dl>
            </section>
            <section className={BLOCK}>
              <h2 className="mb-3 text-lg font-bold">{t("showOnly")}</h2>
              <div className="flex flex-wrap gap-2">{ONLY.map((one) => <Pill key={one} on={only === one} onPress={() => setOnly(one)} testId={`only-${one}`}>{one === "all" ? t("everything") : t(`${moves}.${one}`)}</Pill>)}</div>
              <div className="relative mt-3"><Search className="absolute left-3.5 top-3.5 size-5 text-muted-foreground" aria-hidden /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("whoOrNumber")} aria-label={t("whoOrNumber")} className="h-12 rounded-xl pl-11 text-base" data-testid="card-search" /></div>
            </section>
          </aside>
        </div>
      )}
    </SimpleFrame>
  )
}

function Entry({ row, sign, other, title, left, good }: { row: CardRow; sign: number; other: CardRow["debit"]; title: string; left: string; /** More on this account is good news: money, not a debt. */ good: boolean }) {
  const t = useTranslations("erpWork.ledger")
  const papers = useTranslations("erpWork.entries.papers")
  const nameOf = useAccountName()
  const { document } = row
  const taken = sign === 0 ? t("inside") : other.code ? t(sign > 0 ? "fromAccount" : "toAccount", { account: `${other.code} ${nameOf(other.code, other.name)}` }) : t("noAccount")
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-muted/60 p-3" data-testid={`entry-${row.documentId}-${row.n}`}>
      <Picture name={document.kind === "operation" ? (row.reversal ? "reversal" : "manual") : KIND_PICTURE[document.kind]} size="sm" />
      <span className="min-w-0 flex-1 basis-52">
        <Link href={`${BOOK_PAGES[document.kind]}/${row.documentId}`} className="block break-words font-bold leading-snug hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{title}</Link>
        <span className="block break-words text-sm leading-snug text-muted-foreground">{row.date.slice(11, 16)} · {row.reversal ? t("takenBack") : papers(document.kind)} <span className="whitespace-nowrap">{document.number}</span> · {taken}</span>
      </span>
      <span className="text-right @max-[34rem]:flex @max-[34rem]:w-full @max-[34rem]:items-baseline @max-[34rem]:justify-between">
        <b className={cn("block whitespace-nowrap text-lg font-extrabold tabular-nums", sign === 0 ? "text-muted-foreground" : (sign > 0) === good ? GOOD : MINUS)}>{sign === 0 ? "" : (sign > 0) === !row.amount.startsWith("-") ? "+" : "−"}{signed(row.amount.replace("-", ""))}</b>
        <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{t("left", { sum: signed(left) })}</span>
      </span>
    </li>
  )
}
