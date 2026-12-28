"use client"

/**
 * «Ayrılmış pul» (owner 2026-12-28, docs/mockups/funds — «Давай, строй»; the former «Fondlar»). Not all the money on the
 * account is the company's own: the tax and the salaries sit in it. The band says how much is free; every envelope says
 * whether it fills up by its day; what the bank already sent is asked about. Nothing here moves money in the bank.
 */
import { useMemo, useState } from "react"
import Link from "next/link"
import { ArrowDown, CircleHelp, Loader2, Plus, Upload } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { HERO, LIGHT, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { ENVELOPE_KINDS, neediest, paint } from "@/lib/finance/envelopes/plan"
import type { EnvelopeBoard, EnvelopeView, FreeMoney } from "@/lib/finance/envelopes/types"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { cents } from "@/lib/finance/open-items"
import { cn } from "@/lib/utils"
import { EnvelopeAsks } from "./asks"
import { EnvelopeTile } from "./envelope-tile"
import { FUNDS_PATH, KindIcon, useEnvelopeWords, useFunds } from "./kit"
import { moveNow, type Direction } from "./move-form"
import { Moves } from "./moves"

export function EnvelopeBoardPage() {
  const { t } = useEnvelopeWords()
  const { canWrite } = useFinanceAccess()
  const { data, failed, read } = useFunds<EnvelopeBoard>("")
  const [guide, setGuide] = useState(false)
  const [form, setForm] = useState<{ id: string; direction: Direction } | null>(null)
  const colours = useMemo(() => paint(data?.envelopes ?? []), [data])
  const names = useMemo(() => new Map((data?.envelopes ?? []).map((one) => [one.id, { name: one.name, currency: one.currency }])), [data])
  const done = () => void read()
  const moneyOf = (currency: string) => data?.money.find((one) => one.currency === currency) ?? null
  const paceOf = (currency: string) => data?.pace[currency]?.perDay ?? 0
  const unused = ENVELOPE_KINDS.filter((kind) => kind === "other" || kind === "purchase" || !data?.envelopes.some((one) => one.kind === kind))

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="envelope-board">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight @max-[620px]:basis-full">{t("title")}<HelpButton slug="finance-funds" variant="label" /></h1>
        <Button variant="ghost" className="h-11 !rounded-xl text-[15px] max-[420px]:px-1.5" aria-expanded={guide} data-testid="funds-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
        {canWrite && data && data.envelopes.length > 0 && <Button asChild data-crm-accent="" className="h-11 !rounded-xl px-5 text-[15px] max-[480px]:flex-1"><Link href={`${FUNDS_PATH}/new`} data-testid="funds-new"><Plus aria-hidden />{t("new")}</Link></Button>}
      </header>
      {guide && (
        <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="funds-guide-text">
          {["where", "who", "back"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}
        </section>
      )}
      {failed && !data && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={done}>{t("again")}</Button></p>}
      {!data && !failed && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-64 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-80 animate-pulse rounded-[22px] bg-muted" /></div>}

      {data && (data.envelopes.length === 0 ? <FirstEnvelope money={data.money[0]} canWrite={canWrite} /> : <>
        <FreeHero data={data} colours={colours} canWrite={canWrite} perDay={paceOf} onDone={done} />
        <EnvelopeAsks asks={data.asks} canWrite={canWrite} onDone={done} />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @[600px]:grid-cols-2 @[960px]:grid-cols-3">
          {data.envelopes.map((one) => (
            <EnvelopeTile key={one.id} envelope={one} colour={colours.get(one.id)!} money={moneyOf(one.currency)} perDay={paceOf(one.currency)} today={data.today} canWrite={canWrite}
              form={form?.id === one.id ? form.direction : null} onForm={(direction) => setForm(direction && { id: one.id, direction })} onDone={done} />
          ))}
          {/* What is left of the last row: no hole beside a lonely envelope. */}
          {canWrite && (
            <section className={cn("grid content-start gap-3 rounded-[22px] border-2 border-dashed p-4 @[760px]:p-5", data.envelopes.length % 2 === 0 && "@[600px]:col-span-2", ["@[960px]:col-span-3", "@[960px]:col-span-2", "@[960px]:col-span-1"][data.envelopes.length % 3])} data-testid="funds-more">
              <h2 className="text-[18px] font-bold tracking-tight">{t("more")}</h2>
              <Kinds kinds={unused} small />
              <p className="text-[14.5px] leading-snug text-muted-foreground">{t("stays")}</p>
            </section>
          )}
        </div>
        <Moves moves={data.moves} names={names} currency={data.money[0].currency} today={data.today} />
      </>)}
      {data && data.closed.length > 0 && (
        <section className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1 text-[14.5px] text-muted-foreground" data-testid="funds-closed">{t("closed")}
          {data.closed.map((one) => <Link key={one.id} href={`${FUNDS_PATH}/${one.id}`} className="rounded font-semibold underline underline-offset-4 hover:text-foreground">{one.name}</Link>)}
        </section>
      )}
    </div>
  )
}

function Kinds({ kinds, small }: { kinds: readonly (typeof ENVELOPE_KINDS)[number][]; small?: boolean }) {
  const { t } = useEnvelopeWords()
  return (
    <div className={small ? "flex flex-wrap gap-2" : "grid grid-cols-1 gap-2.5 @[340px]:grid-cols-2 @[760px]:grid-cols-4"}>
      {kinds.map((kind) => (
        <Link key={kind} href={`${FUNDS_PATH}/new?kind=${kind}`} data-testid={`kind-${kind}`} className={cn("flex items-center gap-2.5 rounded-xl border bg-card font-semibold leading-tight transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", small ? "min-h-11 px-3 text-[14.5px]" : "min-h-[62px] px-3.5 text-[15.5px]")}>
          <KindIcon kind={kind} className={small ? "h-6 w-6" : "h-8 w-8"} />{t(`kind.${kind}`)}
        </Link>
      ))}
    </div>
  )
}

/** The wide bar: what each envelope holds, and what is free. Under each other where the screen is narrow. */
function Cut({ money, envelopes, colours }: { money: FreeMoney; envelopes: readonly EnvelopeView[]; colours: ReadonlyMap<string, string> }) {
  const { t, round } = useEnvelopeWords()
  const mine = envelopes.filter((one) => one.currency === money.currency && one.sum > 0).sort((a, b) => b.sum - a.sum)
  // Four by name, and the rest together: narrower than a name nothing is said.
  const [named, rest] = mine.length > 5 ? [mine.slice(0, 4), mine.slice(4)] : [mine, []]
  const free = Math.max(0, money.free ?? 0)
  const piece = "flex min-w-0 items-center justify-between gap-x-3 rounded-[14px] px-3.5 py-2.5 text-left text-[#24170d] @[620px]:min-w-[98px] @[620px]:flex-col @[620px]:items-start @[620px]:justify-center"
  const inside = (name: string, sum: number) => <><span className="max-w-full truncate text-[14px] font-medium">{name}</span><b className="whitespace-nowrap text-[17px] font-bold tracking-tight tabular-nums">{round(sum, money.currency)}</b></>
  const grow = (sum: number) => ({ flexGrow: Math.max(sum, 0.01), flexBasis: 0 })
  return (
    <div className="flex flex-col gap-1 @[620px]:min-h-[74px] @[620px]:flex-row" role="group" aria-label={t("hero.cut")} data-testid="funds-cut">
      {named.map((one) => <Link key={one.id} title={one.name} href={`${FUNDS_PATH}/${one.id}`} className={cn(piece, "transition-[filter] hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white")} style={{ ...grow(one.sum), background: colours.get(one.id) }}>{inside(one.name, one.sum)}</Link>)}
      {rest.length > 0 && <div className={cn(piece, "bg-[#c6b8ab]")} style={grow(rest.reduce((sum, one) => sum + one.sum, 0))}>{inside(t("hero.rest", { count: rest.length }), cents(rest.reduce((sum, one) => sum + one.sum, 0)))}</div>}
      {free > 0 && <div className={cn(piece, "order-first bg-[#fff8f1] @[620px]:order-none")} style={grow(free)}>{inside(t("hero.freePiece"), free)}</div>}
    </div>
  )
}

function FreeHero({ data, colours, canWrite, perDay, onDone }: { data: EnvelopeBoard; colours: ReadonlyMap<string, string>; canWrite: boolean; perDay: (currency: string) => number; onDone: () => void }) {
  const words = useEnvelopeWords()
  const { t, money: exact, round, day } = words
  const [busy, setBusy] = useState(false)
  const own = data.money[0]
  const { currency, cash, free, setAside } = own
  const needs = neediest(data.envelopes, (one) => perDay(one.currency), data.today)
  const purse = needs && data.money.find((one) => one.currency === needs.envelope.currency)
  // Offered only when there is something to add from.
  const add = canWrite && needs && purse?.free != null && purse.free >= needs.lack ? needs : null
  const press = async () => {
    if (!add) return
    setBusy(true)
    try { await moveNow(add.envelope, "in", add.lack, words, onDone) } catch (error) { toast.error(words.refusal(error)); onDone() } finally { setBusy(false) }
  }
  const strong = (chunk: React.ReactNode) => <b className="whitespace-nowrap font-semibold text-[#fff8f2]">{chunk}</b>
  const source = [own.on && t("hero.on", { day: day(own.on) }), own.unknown > 0 && t("hero.unknown", { count: own.unknown })].filter(Boolean).join(" ")
  return (
    <section className={HERO} data-testid="funds-hero">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 p-4 @[760px]:p-7">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
            <p className="text-[#dcc9ba]">{t(free === null ? "hero.aside" : "hero.free")}</p>
            <strong className={cn("whitespace-nowrap text-[38px] font-bold leading-none tracking-[-0.035em] tabular-nums @[1010px]:text-[48px]", free !== null && free < 0 && "text-[#ffb3a8]")} data-testid="funds-free">{exact(free ?? setAside, currency)}</strong>
            <p className="max-w-[62ch] text-[#dcc9ba]">{free === null ? t("hero.noBank") : free < 0 ? t.rich("hero.over", { cash: round(cash!, currency), aside: round(setAside, currency), b: strong }) : t.rich("hero.of", { cash: round(cash!, currency), aside: round(setAside, currency), b: strong })}</p>
            {source && <p className="text-[13.5px] text-[#dcc9ba]">{source}</p>}
            {data.money.slice(1).map((one) => <p key={one.currency} className="text-[#dcc9ba]" data-testid={`funds-${one.currency}`}>{one.free === null ? t("hero.otherAside", { currency: one.currency, sum: exact(one.setAside, one.currency) }) : t("hero.other", { currency: one.currency, sum: exact(one.free, one.currency), aside: exact(one.setAside, one.currency) })}</p>)}
          </div>
          {free === null && canWrite ? <Link href="/finance/bank?job=bank-statement" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="funds-upload"><Upload aria-hidden />{t("hero.upload")}</Link>
            : add && <button type="button" className={cn(LIGHT, "h-auto max-w-full py-2 max-[480px]:w-full")} data-testid="funds-add" disabled={busy} onClick={() => void press()}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : <ArrowDown aria-hidden />}<span className="min-w-0 [overflow-wrap:anywhere]">{t("hero.add", { sum: round(add.lack, add.envelope.currency), name: add.envelope.name })}</span></button>}
        </div>
        <Cut money={own} envelopes={data.envelopes} colours={colours} />
      </div>
    </section>
  )
}

function FirstEnvelope({ money, canWrite }: { money: FreeMoney; canWrite: boolean }) {
  const { t, round } = useEnvelopeWords()
  return (
    <>
      <section className={HERO} data-testid="funds-first">
        <div className="grid gap-5 p-4 @[760px]:p-7">
          <div className="grid gap-2">
            <h2 className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]">{t("first.title")}</h2>
            <p className="max-w-[62ch] text-[#dcc9ba]">{t("first.text")}</p>
          </div>
          {money.cash !== null && <p className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-[14px] bg-[#fff8f1] px-4 py-3 text-[#24170d]"><span className="font-medium">{t("first.cash")}</span><b className="whitespace-nowrap text-[19px] font-bold tabular-nums">{round(money.cash, money.currency)}</b></p>}
        </div>
      </section>
      {canWrite && (
        <section className={cn(PANEL, "grid gap-3.5 p-4 @[760px]:p-5")}>
          <h2 className="text-[18px] font-bold tracking-tight">{t("first.start")}</h2>
          <Kinds kinds={ENVELOPE_KINDS} />
          <p className="text-[14.5px] text-muted-foreground">{t("stays")}</p>
        </section>
      )}
    </>
  )
}
