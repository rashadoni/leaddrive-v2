"use client"

/**
 * «E-qaimə nömrələri» one after another (the owner's mock-up docs/mockups/erp-ux): the document that waits longest, its
 * twelve digits, the next one. The number is written into the document itself (rules E-01, E-06), as from its own page.
 * The report «Наличие e-qaimə» with its period, print and file is the other look of the same page (rules E-03, E-04).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2 } from "lucide-react"
import { DocumentPaper } from "@/components/erp/document-paper"
import { useDocument } from "@/components/erp/document-state"
import { EqaimeReportPage } from "@/components/erp/eqaime-report"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { writeNumber } from "@/components/erp/month-open"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { HEADS } from "@/components/erp/stock-documents"
import { Badge, Block, BLOCK, KIND_PICTURE, LookSwitch, Picture, Pill, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { MissingEqaime, MissingEqaimeList } from "@/lib/erp/eqaime-store"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { BOOK_PAGES, isWarehouseKind, type DocumentKind } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

const DIGITS = 12

export function EqaimePage({ filter }: { /** «Организация:» (rule A-04), in both looks. */ filter?: ReactNode }) {
  const [look, setLook] = useLook()
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  if (look === "sheet") return <><div className="flex justify-end px-4 pt-4 md:px-6">{looks}</div><EqaimeReportPage filter={filter} /></>
  return <Queue filter={filter} looks={looks} ready={look !== null} onSheet={() => setLook("sheet")} />
}

type Side = "all" | "sale" | "receipt" | "after"
/** Returns, corrections and invoices of advances stand on a side of their own (card 040). */
const isOf = (one: MissingEqaime, side: Side) => side === "all" || (side === "after" ? one.kind !== "sale" && one.kind !== "receipt" : one.kind === side)

function Queue({ filter, looks, ready, onSheet }: { filter?: ReactNode; looks: ReactNode; ready: boolean; onSheet: () => void }) {
  const t = useTranslations("erpWork.eqaime")
  const problemText = useErpProblem()
  const [organization] = useLegalEntityFilter()
  const guide = useScreenGuide("eqaime")
  const [list, setList] = useState<MissingEqaimeList | null>(null)
  const [failed, setFailed] = useState("")
  const [side, setSide] = useState<Side>("all")
  /** Put off here: they stand after the others until the page is opened again. */
  const [later, setLater] = useState<readonly string[]>([])
  const [done, setDone] = useState<readonly { one: MissingEqaime; number: string }[]>([])
  useEffect(() => {
    if (!ready) return
    let live = true
    erpRequest<{ list: MissingEqaimeList }>(`/eqaime${organization ? `?${ORGANIZATION_PARAM}=${encodeURIComponent(organization)}` : ""}`)
      .then((answer) => { if (live) { setList(answer.list); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [organization, problemText, ready])
  const waiting = useMemo(() => {
    const written = new Set(done.map((one) => one.one.id))
    const left = (list?.documents ?? []).filter((one) => !written.has(one.id))
    return { left, turn: [...left.filter((one) => !later.includes(one.id)), ...later.flatMap((id) => left.filter((one) => one.id === id))] }
  }, [done, later, list])
  const mine = waiting.turn.filter((one) => isOf(one, side))
  const [picked, setPicked] = useState("")
  /** The page scrolls inside the CRM's own frame, not the window. */
  const page = useRef<HTMLDivElement>(null)
  const now = mine.find((one) => one.id === picked) ?? mine[0]
  const next = mine.filter((one) => one.id !== now?.id)
  const amount = (kind: Side) => waiting.left.filter((one) => isOf(one, kind)).length
  return (
    <div ref={page} className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="eqaime-queue">
      <div className="flex items-center justify-between gap-3">
        <Link href="/accounting" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("panel")}</Link>
        {looks}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1><GuideButton guide={guide} /></div>
        <div className="flex flex-wrap gap-2"><Button asChild variant="outline" className="min-h-11 bg-card"><Link href="/accounting/eqaime/package" data-testid="to-package">{t("toPackage")}</Link></Button><Button variant="outline" className="min-h-11 bg-card" onClick={onSheet}>{t("print")}</Button></div>
      </div>
      <GuidePanel guide={guide} />
      <div className="flex flex-wrap items-center gap-2">
        {list && (["all", "sale", "receipt", "after"] as const).filter((one) => one !== "after" || side === "after" || amount("after") > 0).map((one) => <Pill key={one} on={side === one} onPress={() => { setSide(one); setPicked("") }} testId={`eqaime-${one}`}>{t(`sides.${one}`)} · {amount(one)}</Pill>)}
        {filter && <span className="ml-auto max-sm:ml-0">{filter}</span>}
      </div>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="eqaime-failed">{failed}</p>}
      {!list ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div>
        : now ? <One key={now.id} one={now} left={mine.length} last={mine.length === 1} onWritten={(number) => { setDone((before) => [{ one: now, number }, ...before]); setPicked("") }} onLater={() => { setLater((before) => [...before.filter((id) => id !== now.id), now.id]); setPicked("") }} />
          : (
            <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")} data-testid="eqaime-done">
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span>
              <div className="min-w-0 flex-1"><h2 className="text-xl font-extrabold leading-tight">{t("allDone")}</h2><p className="text-muted-foreground">{t("allDoneText")}</p></div>
            </section>
          )}
      {next.length > 0 && (
        <Block title={t("next")} side={<Tag>{next.length}</Tag>} testId="eqaime-next">
          <ul className="divide-y">{next.slice(0, 20).map((one) => <Row key={one.id} one={one} onPress={() => { setPicked(one.id); page.current?.scrollIntoView?.({ block: "start" }) }} />)}</ul>
          {next.length > 20 && <p className="pt-3 text-sm text-muted-foreground">{t("andMore", { count: next.length - 20 })}</p>}
        </Block>
      )}
      {done.length > 0 && (
        <Block title={t("written")} side={<Tag tone="good">{done.length}</Tag>} testId="eqaime-written">
          <ul className="divide-y">{done.map(({ one, number }) => <Row key={one.id} one={one} number={number} />)}</ul>
        </Block>
      )}
    </div>
  )
}

function Row({ one, number, onPress }: { one: MissingEqaime; number?: string; onPress?: () => void }) {
  const t = useTranslations("erpWork.eqaime")
  const { moment } = useDays()
  const inside = (
    <>
      <Picture name={KIND_PICTURE[one.kind]} size="sm" />
      <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.counterpartyName || one.number}</b><span className="block text-sm text-muted-foreground">{number ?? `${t(`kinds.${one.kind}` as never)}, ${moment(one.date)}`}</span></span>
      <span className="text-right"><b className="block whitespace-nowrap tabular-nums">{formatFigure(one.total, SCALE.money)} ₼</b>{!number && one.late && <Tag tone="hot">{t("late")}</Tag>}</span>
    </>
  )
  const className = "flex w-full items-center gap-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  return <li>{onPress ? <button type="button" className={cn(className, "hover:bg-muted/50")} onClick={onPress} data-testid={`turn-${one.id}`}>{inside}</button> : <Link href={`${BOOK_PAGES[one.kind]}/${one.id}`} className={className}>{inside}</Link>}</li>
}

interface Turn { one: MissingEqaime; left: number; last: boolean; onWritten: (number: string) => void; onLater: () => void }
function One(turn: Turn) {
  const { kind } = turn.one
  return isWarehouseKind(kind) ? <OfDocument {...turn} kind={kind} /> : <OfNumber {...turn} />
}
/** A receipt or a sale is written as from its own page, with the paper of it beside. */
function OfDocument({ kind, ...turn }: Turn & { kind: DocumentKind }) {
  const work = useDocument({ kind, id: turn.one.id, back: { href: "/accounting/eqaime", label: "" }, fields: HEADS[kind] })
  const { form, failed, busy, editable, change, write, closed } = work
  const problemText = useErpProblem()
  const [refused, setRefused] = useState("")
  /** Of a closed month only the number is written (rule E-07). */
  const save = async () => {
    if (!closed || !form) return Boolean(await write("write"))
    setRefused("")
    try { await writeNumber(turn.one.id, form.incomingNumber, form.incomingDate); return true } catch (error) { setRefused(problemText(error)); return false }
  }
  return (
    <Digits {...turn} ready={form !== null} editable={editable || closed !== null} busy={busy} failed={failed || refused} date={form?.incomingDate ?? ""} goods={(form?.lines ?? []).slice(0, 3).map((line) => line.itemName).join(", ")}
      onNumber={(incomingNumber) => change({ incomingNumber })} onDate={(incomingDate) => change({ incomingDate })} onSave={save} aside={<DocumentPaper work={work} />} />
  )
}
/** Of a return, a correction or an invoice of an advance the number is written by itself. */
function OfNumber(turn: Turn) {
  const problemText = useErpProblem()
  const [form, setForm] = useState({ incomingNumber: "", incomingDate: "" })
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    setFailed("")
    try {
      await writeNumber(turn.one.id, form.incomingNumber, form.incomingDate)
      return true
    } catch (error) { setFailed(problemText(error)); return false } finally { setBusy(false) }
  }
  return (
    <Digits {...turn} ready editable busy={busy} failed={failed} date={form.incomingDate} goods=""
      onNumber={(incomingNumber) => setForm((before) => ({ ...before, incomingNumber }))} onDate={(incomingDate) => setForm((before) => ({ ...before, incomingDate }))} onSave={save} aside={null} />
  )
}

/** The document whose turn it is: twelve digits, «MT» stands already. */
function Digits({ one, left, last, onWritten, onLater, ready, editable, busy, failed, date, goods, onNumber, onDate, onSave, aside }: Turn & {
  ready: boolean; editable: boolean; busy: boolean; failed: string; date: string; goods: string; onNumber: (number: string) => void; onDate: (day: string) => void; onSave: () => Promise<boolean>; aside: ReactNode
}) {
  const t = useTranslations("erpWork.eqaime")
  const { moment } = useDays()
  const [digits, setDigits] = useState("")
  const [asked, setAsked] = useState(false)
  /** The document itself lacks something: it is filled in on its own page. */
  const [stopped, setStopped] = useState(false)
  const type = (text: string) => {
    const kept = text.replace(/\D/g, "").slice(0, DIGITS)
    setDigits(kept)
    onNumber(kept ? `MT${kept}` : "")
  }
  const whole = digits.length === DIGITS
  const save = async (event: FormEvent) => {
    event.preventDefault()
    setAsked(true)
    if (!whole) return
    if (await onSave()) onWritten(`MT${digits}`)
    else setStopped(true)
  }
  return (
    <div className={cn("grid items-start gap-4", aside && "@[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]")}>
      <form className={cn(BLOCK, "space-y-5")} onSubmit={(event) => void save(event)} data-testid="eqaime-one">
        <div className="flex items-center gap-3.5"><Picture name="eqaime" /><div className="min-w-0"><h2 className="text-xl font-extrabold leading-tight sm:text-2xl">{t("question")}</h2><p className="text-sm text-muted-foreground">{t("left", { count: left })}</p></div></div>
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/60 p-3">
          <Badge name={one.counterpartyName || "?"} />
          <span className="min-w-0 flex-1 basis-48"><b className="block break-words text-lg leading-snug">{one.counterpartyName || one.number}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`kinds.${one.kind}` as never)}, {moment(one.date)}{goods ? ` · ${goods}` : ""}</span></span>
          <span className="flex flex-col items-end gap-1 max-sm:w-full max-sm:flex-row max-sm:items-center max-sm:justify-between"><b className="whitespace-nowrap text-lg tabular-nums">{formatFigure(one.total, SCALE.money)} ₼</b>{one.late && <Tag tone="hot">{t("late")}</Tag>}</span>
        </div>
        <div>
          <Label htmlFor="eqaime-digits" className="text-base font-bold">{t("digits")}</Label>
          {/* One field under fourteen boxes: it takes a pasted number whole, with or without «MT». */}
          <div className="relative mt-2.5 w-fit max-w-full">
            <div className="grid grid-cols-[repeat(14,minmax(0,2.4rem))] gap-1 sm:gap-1.5" aria-hidden>
              {["M", "T"].map((letter) => <span key={letter} className="grid h-11 place-items-center rounded-lg bg-muted text-base font-bold text-muted-foreground sm:h-12 sm:text-lg">{letter}</span>)}
              {Array.from({ length: DIGITS }, (_, index) => <span key={index} className={cn("grid h-11 place-items-center rounded-lg border-2 text-base font-bold tabular-nums sm:h-12 sm:text-lg", digits[index] ? "border-primary/40 bg-primary/8" : index === digits.length ? "border-primary bg-card" : "border-border bg-card", asked && !whole && !digits[index] && "border-destructive/60")}>{digits[index] ?? ""}</span>)}
            </div>
            <input id="eqaime-digits" value={digits} onChange={(event) => type(event.target.value)} onPaste={(event) => { event.preventDefault(); type(event.clipboardData.getData("text")) }} inputMode="numeric" autoComplete="off" autoFocus disabled={!ready || !editable}
              className="absolute inset-0 size-full cursor-text rounded-lg bg-transparent text-transparent caret-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4" data-testid="eqaime-digits" />
          </div>
          {asked && !whole && <p className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300" role="alert" data-testid="eqaime-short">{t("short", { count: DIGITS - digits.length })}</p>}
        </div>
        <div className="max-w-56"><Label htmlFor="eqaime-date">{t("date")}</Label><Input id="eqaime-date" type="date" value={date} disabled={!ready || !editable} onChange={(event) => onDate(event.target.value)} className="mt-1.5 h-11 rounded-xl tabular-nums" data-testid="eqaime-date" /></div>
        {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="document-failed">{failed}</p>}
        {stopped && !failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="eqaime-stopped">{t("stopped")}</p>}
        {ready && !editable && <p className="rounded-xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="eqaime-reader">{t("reader")}</p>}
        <div className="flex flex-wrap items-center gap-2.5">
          <Button type="submit" className="min-h-12 px-7 text-base font-semibold max-sm:grow" disabled={busy || !ready || !editable} data-testid="eqaime-write">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t(last ? "writeLast" : "write")}</Button>
          {!last && <Button type="button" variant="outline" className="min-h-12 px-5" onClick={onLater} disabled={busy} data-testid="eqaime-later">{t("later")}</Button>}
          <Button asChild variant="ghost" className="min-h-12 px-4 text-orange-800 dark:text-orange-300"><Link href={`${BOOK_PAGES[one.kind]}/${one.id}`}>{t("open")}</Link></Button>
        </div>
      </form>
      {aside && <aside className="min-w-0">{aside}</aside>}
    </div>
  )
}
