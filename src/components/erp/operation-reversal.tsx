"use client"

/**
 * «Отменить документ» (ERP card 027, rules D-4.4, D-4.5; the owner's pictures docs/mockups/erp-operations): which
 * document, on which day, and what will be taken back — from the shelf, from a debt, from the VAT, on the accounts. The
 * document itself stays in its month. «Таблица» is «Сторно документа» with every field of the program.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Printer } from "lucide-react"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { FieldProblem } from "@/components/contracts/field-problem"
import { EntryRow, useSideWords } from "@/components/erp/document-entries"
import { pressKey } from "@/components/erp/document-state"
import { BackToList, Done, MarkButton, OperationTitle, SheetCommands, SheetFoot, SheetHead, SheetTop, useSheetBack } from "@/components/erp/operation-manual"
import { isBelow, isSome, MINUS, negative, noteAddress, SEEN_AT_ONCE, SearchChoice, signed, useAboutWords } from "@/components/erp/operation-parts"
import { OPERATIONS_PAGE, type OperationStart } from "@/components/erp/operation-state"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { SettingsPage } from "@/components/erp/settings-page"
import { BLOCK, KIND_PICTURE, LookSwitch, Picture, useDays, useDocumentSaying, type Look, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { SCALE } from "@/lib/erp/document-math"
import { ADVANCE_INVOICE_KIND, BOOK_PAGES, documentDateText, OPERATION_KIND } from "@/lib/erp/documents"
import { isMoneyKind } from "@/lib/erp/money-documents"
import type { MovementEntry, Movements } from "@/lib/erp/movements-store"
import type { Effect, OperationCard, ReversedGlance } from "@/lib/erp/operations-store"
import { OPERATION_LIMITS, sumOf } from "@/lib/erp/operations"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"

type Found = ReversedGlance & { content: string; reversals: { id: string; number: string; date: string }[] }
interface Preview { document: Found; movements: Movements; effect: Effect }
const TEXT = "text-orange-800 dark:text-orange-300"

/** «Kofe İdxal MMC: 3 mal gəldi»: what the document was. */
export function useReversedWords() {
  const say = useDocumentSaying()
  const entries = useTranslations("erpWork.entries")
  const t = useTranslations("erpWork.operations")
  const { day } = useDays(undefined, true)
  const name = useCallback((one: ReversedGlance & { content?: string }) => (one.kind === OPERATION_KIND ? one.content || entries("papers.operation") : isMoneyKind(one.kind) ? one.counterpartyName ? t(`paid.${one.kind}`, { party: one.counterpartyName }) : entries(`papers.${one.kind}`) : one.kind === ADVANCE_INVOICE_KIND ? entries(`papers.${one.kind}`) : say({ kind: one.kind, state: "posted", counterpartyName: one.counterpartyName, warehouseName: one.counterpartyName || entries(`papers.${one.kind}`), toWarehouseName: "", count: one.items })), [entries, say, t])
  const about = useCallback((one: ReversedGlance) => [`${entries(`papers.${one.kind}`)} ${one.number}`, day(one.date), isSome(one.sum) ? `${signed(one.sum)} ₼` : ""].filter(Boolean).join(" · "), [day, entries])
  /** «Отменён приход от Kofe İdxal MMC»: the storno by the document it took back. */
  const taken = useCallback((one: ReversedGlance | null) => (one ? t(`${one.counterpartyName ? "takenOf" : "taken"}.${one.kind}` as never, { party: one.counterpartyName } as never) : t("taken.operation")), [t])
  return { name, about, taken }
}

/** «ноябрь», «noyabr». */
export function useMonthOnly() {
  const locale = useLocale()
  return useCallback((iso: string) => formatDate(`${iso.slice(0, 7)}-01T00:00:00Z`, locale, { month: "long", timeZone: "UTC" }).toLocaleLowerCase(locale), [locale])
}
const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7)

/** An entry with a minus, or back: what the storno writes of what the document has. */
const turned = (entry: MovementEntry): MovementEntry => {
  const side = (one: MovementEntry["debit"]) => ({ ...one, quantity: one.quantity === null ? null : negative(one.quantity, SCALE.quantity) })
  return { ...entry, debit: side(entry.debit), credit: side(entry.credit), amount: negative(entry.amount) }
}
const turnedEffect = ({ goods, debts, vat, money }: Effect): Effect => ({ money: money.map((one) => ({ ...one, amount: negative(one.amount, SCALE.money) })), goods: goods.map((one) => ({ ...one, quantity: negative(one.quantity, SCALE.quantity) })), debts: debts.map((one) => ({ ...one, amount: negative(one.amount) })), vat: vat.map((one) => ({ ...one, amount: negative(one.amount) })) })

function useReversal({ start, saved, wanted, onSaved }: { start: OperationStart; saved: OperationCard | null; wanted: string; onSaved: (card: OperationCard) => void }) {
  const problemText = useErpProblem()
  const [documentId, setDocumentId] = useState(saved?.reversed?.id ?? wanted)
  const [answer, setAnswer] = useState<{ of: string; preview: Preview | null; failed: string } | null>(null)
  const [date, setDate] = useState(saved?.date ?? start.date)
  const [content, setContent] = useState(saved?.content ?? "")
  const [comment, setComment] = useState(saved?.comment ?? "")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [asked, setAsked] = useState(false)
  const [dirty, setDirty] = useState(false)
  const key = useRef<string | null>(null)
  useEffect(() => {
    if (!documentId) return
    let live = true
    erpRequest<Preview>(`/operations/reversible?document=${encodeURIComponent(documentId)}`)
      .then((preview) => { if (live) setAnswer({ of: documentId, preview, failed: "" }) })
      .catch((error) => { if (live) setAnswer({ of: documentId, preview: null, failed: problemText(error) }) })
    return () => { live = false }
  }, [documentId, problemText])
  const now = answer?.of === documentId ? answer : null
  const touch = <T,>(set: (value: T) => void) => (value: T) => { key.current = null; setDirty(true); setFailed(""); set(value) }
  const write = async (): Promise<OperationCard | null> => {
    const preview = now?.preview
    if (busy) return null
    if (!preview) { setAsked(true); return null }
    setBusy(true)
    setFailed("")
    key.current ??= pressKey()
    try {
      const body = { legalEntityId: preview.document.legalEntityId, date, content, comment, reversedId: documentId, key: key.current }
      const { operation } = saved
        ? await erpRequest<{ operation: OperationCard }>(`/operations/${encodeURIComponent(saved.id)}`, { method: "PATCH", body: { ...body, updatedAt: saved.updatedAt } })
        : await erpRequest<{ operation: OperationCard }>("/operations", { method: "POST", body })
      key.current = null
      setDirty(false)
      onSaved(operation)
      return operation
    } catch (error) {
      setFailed(problemText(error))
      return null
    } finally {
      setBusy(false)
    }
  }
  const mark = async (marked: boolean) => {
    if (!saved || busy) return
    setBusy(true)
    try {
      onSaved((await erpRequest<{ operation: OperationCard }>(`/operations/${encodeURIComponent(saved.id)}/mark`, { method: "POST", body: { marked } })).operation)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  return {
    start, saved, documentId, preview: now?.preview ?? null, loading: Boolean(documentId) && !now, previewFailed: now?.failed ?? "", date, content, comment, busy, failed, asked, dirty, write, mark,
    pick: touch((id: string) => { setAsked(false); setDocumentId(id) }), setDate: touch(setDate), setContent: touch(setContent), setComment: touch(setComment),
    /** The stornos this document already has, besides the one that is open. */
    before: (now?.preview?.document.reversals ?? []).filter((one) => one.id !== saved?.id),
  }
}
type Reversal = ReturnType<typeof useReversal>

export function ReversalOperation({ start, saved, wanted, organization, look, setLook, written, onSaved }: {
  start: OperationStart; saved: OperationCard | null; /** `?document=`: opened from the document itself. */ wanted: string; organization: string; look: Look; setLook: (look: Look) => void; written: boolean; onSaved: (card: OperationCard) => void
}) {
  const work = useReversal({ start, saved, wanted, onSaved })
  const router = useRouter()
  const guard = useLeaveGuard(work.dirty)
  const [editing, setEditing] = useState(!saved)
  const write = async (then: "stay" | "close") => {
    const card = await work.write()
    if (!card) return
    if (then === "close") router.push(OPERATIONS_PAGE)
    else if (!saved) router.replace(`${OPERATIONS_PAGE}/${card.id}?written=1`)
    else setEditing(false)
  }
  const print = async () => {
    if (saved && !work.dirty) { window.open(noteAddress(saved.id), "_blank"); return }
    const tab = window.open("", "_blank")
    const card = await work.write()
    if (!card) { tab?.close(); return }
    if (tab) tab.location.href = noteAddress(card.id)
    if (!saved) router.replace(`${OPERATIONS_PAGE}/${card.id}?written=1`)
  }
  const looks = <LookSwitch look={look} onChange={setLook} />
  return (
    <>
      {look === "sheet" ? <ReversalSheet work={work} looks={looks} organization={organization} onWrite={write} onPrint={print} />
        : <ReversalSimple work={work} looks={looks} organization={organization} reading={!editing} written={written && !editing} onEdit={() => setEditing(true)} onWrite={() => void write("stay")} />}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

function ReversalSimple({ work, looks, organization, reading, written, onEdit, onWrite }: { work: Reversal; looks: ReactNode; organization: string; reading: boolean; written: boolean; onEdit: () => void; onWrite: () => void }) {
  const t = useTranslations("erpWork.operations")
  const { start, saved, preview, date, before } = work
  const guide = useScreenGuide("operations")
  const today = start.date.slice(0, 10)
  const { day } = useDays(today)
  const inside = useDays(today, true)
  const plain = useDays()
  const monthOf = useMonthOnly()
  const words = useReversedWords()
  const marked = saved?.state === "marked"
  const [other, setOther] = useState(Boolean(saved))
  const document: Found | null = !reading ? preview?.document ?? null : saved?.reversed ? { ...saved.reversed, content: "", reversals: [] } : null
  // A written one shows what it took itself; a marked one took nothing.
  const effect = reading ? saved?.effect ?? null : preview && turnedEffect(preview.effect)
  const entries = reading ? saved?.movements?.entries ?? [] : (preview?.movements.entries ?? []).map(turned)
  const movements = reading ? saved?.movements ?? null : preview?.movements ?? null
  const early = document !== null && date < document.date
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="operation-reversal">
      <BackToList />
      <GuidePanel guide={guide} />
      {written && <Done text={t("doneReversal")} saved={saved!} />}
      <div className={cn("grid items-start gap-4", document && "@[64rem]:grid-cols-[minmax(0,1fr)_24rem]")}>
        <section className={cn(BLOCK, "@container")}>
          <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
            <Picture name="reversal" size="lg" />
            <div className="min-w-0 flex-1 basis-60">
              <h1 className={cn("break-words text-2xl font-extrabold leading-tight sm:text-3xl", marked && "text-muted-foreground line-through")} data-testid="operation-title">{reading && saved ? saved.content || words.taken(saved.reversed) : t("whatReversal")}</h1>
              <p className="text-muted-foreground">{reading && saved ? [saved.number, saved.legalEntityName, inside.day(saved.date), saved.authorName].filter(Boolean).join(" · ") : t("stays")}</p>
              <GuideButton guide={guide} />
            </div>
            {looks}
          </div>
          {marked && <p className="mb-4 rounded-2xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="operation-marked">{t("markedText")}</p>}
          {work.loading ? <div className="flex justify-center py-12"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("whatReversal")} /></div> : !document ? (
            <>
              {work.previewFailed && <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="preview-failed">{work.previewFailed}</p>}
              <FindDocument organization={organization} today={today} onPick={work.pick} />
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border-2 border-primary bg-primary/8 p-3.5" data-testid="reversed-document">
                <Picture name={document.kind === OPERATION_KIND ? "manual" : KIND_PICTURE[document.kind]} />
                <span className="min-w-0 flex-1 basis-52"><b className="block break-words text-[1.05rem] leading-snug">{words.name(document)}</b><span className="block text-sm leading-snug text-muted-foreground">{words.about(document)}</span></span>
                {!reading && <Button variant="outline" className="min-h-11 bg-card max-sm:w-full" onClick={() => work.pick("")} data-testid="pick-another">{t("pickAnother")}</Button>}
              </div>
              {!reading && before.length > 0 && (
                <p className="mt-3 rounded-2xl bg-primary/10 px-4 py-3 leading-snug" role="alert" data-testid="already-taken"><b>{t("already", { day: inside.day(before[0].date) })}</b> {t("alreadyText")} <Link href={`${OPERATIONS_PAGE}/${before[0].id}`} className={cn("font-semibold hover:underline", TEXT)}>{t("openIt")}</Link></p>
              )}
              {!reading && (
                <>
                  <h2 className="mb-2.5 mt-6 text-xl font-extrabold leading-tight">{t("whichDay")}</h2>
                  <div className="grid gap-2.5 @[34rem]:grid-cols-2" data-testid="reversal-days">
                    <button type="button" aria-pressed={!other} onClick={() => { setOther(false); work.setDate(start.date) }} className={choice(!other)} data-testid="day-today"><b className="block leading-snug">{day(today)}, {plain.day(today)}</b><span className="block text-sm leading-snug text-muted-foreground">{sameMonth(document.date, today) ? t("dayStays") : t("monthStays", { month: monthOf(document.date) })}</span></button>
                    <button type="button" aria-pressed={other} onClick={() => setOther(true)} className={choice(other)} data-testid="day-other"><b className="block leading-snug">{t("otherDay")}</b><span className="block text-sm leading-snug text-muted-foreground">{other ? inside.day(date) : t("inCalendar")}</span></button>
                  </div>
                  {other && <div className="mt-2.5 max-w-64"><Label htmlFor="operation-day" className="font-semibold text-muted-foreground">{t("day")}</Label><Input id="operation-day" type="date" value={date.slice(0, 10)} onChange={(event) => event.target.value && work.setDate(`${event.target.value}${date.slice(10)}`)} className="mt-1 h-12 rounded-xl bg-card text-base tabular-nums" data-testid="operation-day" /></div>}
                  {early && <p className="mt-2.5 rounded-2xl bg-primary/10 px-4 py-3 leading-snug" role="alert" data-testid="day-early">{t("early", { day: inside.day(document.date) })}</p>}
                </>
              )}
              {effect && !marked && <><h2 className="mb-2.5 mt-6 text-xl font-extrabold leading-tight">{t(onlyLess(effect) ? (reading ? "whatMinusDone" : "whatMinus") : reading ? "whatTaken" : "whatTake")}</h2><EffectTiles effect={effect} kind={document.kind} done={reading} /></>}
              {entries.length > 0 && movements && <><h3 className="mb-2.5 mt-6 text-lg font-bold leading-tight">{t("onAccounts")}</h3><TakenEntries entries={entries} movements={movements} /></>}
              {!reading && (
                <div className="mt-5">
                  <Label htmlFor="operation-content" className="font-semibold text-muted-foreground">{t("why")}</Label>
                  <Input id="operation-content" value={work.content} maxLength={OPERATION_LIMITS.content} onChange={(event) => work.setContent(event.target.value)} placeholder={t("whySample")} className="mt-1 h-12 rounded-xl text-base md:text-base" data-testid="operation-content" autoComplete="off" />
                </div>
              )}
              {reading && saved?.comment && <p className="mt-4 whitespace-pre-line break-words rounded-2xl bg-muted/60 px-4 py-3">{saved.comment}</p>}
              {work.failed && <p className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="operation-failed">{work.failed}</p>}
              <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t pt-4">
                {reading && saved ? (
                  <>
                    {!marked && <Button asChild className="min-h-12 px-6 text-base font-semibold max-sm:w-full"><a href={noteAddress(saved.id)} target="_blank" rel="noreferrer" data-testid="operation-note"><Printer className="size-4.5" aria-hidden />{t("print")}</a></Button>}
                    {start.mayWrite && !marked && <Button variant="outline" className="min-h-12 px-5 text-base max-sm:flex-1" onClick={onEdit} data-testid="operation-edit">{t("change")}</Button>}
                    {start.mayWrite && <MarkButton marked={marked} busy={work.busy} onPress={() => void work.mark(!marked)} />}
                  </>
                ) : (
                  <>
                    <Button className="min-h-12 px-6 text-base font-semibold max-sm:w-full" disabled={work.busy || !start.mayWrite} onClick={onWrite} data-testid="operation-write">{work.busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("writeReversal")}</Button>
                    <Button asChild variant="ghost" className={cn("min-h-12 text-base font-semibold", TEXT)}><Link href={OPERATIONS_PAGE} data-testid="operation-close">{t("close")}</Link></Button>
                  </>
                )}
              </div>
            </>
          )}
        </section>
        {document && !work.loading && (
          <aside className="grid gap-4">
            {isSome(document.sum) && !marked && <HowItLooks document={document} date={date} sum={reading && saved ? saved.worth : negative(document.sum)} />}
            <Easier document={document} reading={reading} />
          </aside>
        )}
      </div>
    </div>
  )
}
const choice = (on: boolean) => cn("min-h-16 w-full rounded-2xl border-2 border-transparent bg-muted/60 px-4 py-2.5 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on && "border-primary bg-primary/8 hover:border-primary")

/** Everything of it is taken away: said as such. */
const onlyLess = ({ goods, debts, vat, money }: Effect) => goods.length + debts.length + vat.length + money.length > 0 && goods.every((one) => isBelow(one.quantity)) && [...debts, ...vat, ...money].every((one) => isBelow(one.amount))
/** What leaves the shelf, a debt and the VAT of invoices; what comes back stands with a plus. */
function EffectTiles({ effect, kind, done }: { effect: Effect; kind: ReversedGlance["kind"]; /** Of a written storno: it has happened. */ done: boolean }) {
  const t = useTranslations("erpWork.operations.effect")
  const { goods, debts, vat, money } = effect
  const first = goods[0]
  const plus = (text: string, amount: string) => (isBelow(amount) ? text : `+${text}`)
  const tiles: { key: string; picture: string; from?: PictureFolder; name: string; value: string; below: boolean; text: string }[] = [
    ...(first ? [{
      key: "goods", picture: "stock", name: t(isBelow(first.quantity) ? "goodsOut" : done ? "goodsBackDone" : "goodsBack"), below: isBelow(first.quantity),
      value: goods.length > 1 ? t("goodsCount", { count: goods.length }) : `${plus(plainQuantity(first.quantity).replace("-", "−"), first.quantity)} ${first.unit}`.trim(), text: goods.slice(0, 3).map((one) => one.name).join(", ") + (goods.length > 3 ? "…" : ""),
    }] : kind === "transfer" ? [{ key: "goods", picture: "transfer", name: t("moved"), value: t("movedBack"), below: false, text: t(done ? "movedTextDone" : "movedText") }] : []),
    ...money.map((one, index) => ({ key: `money-${index}`, picture: one.account ? "accounting/bank" : "accounting/cash", name: t(isBelow(one.amount) ? "moneyOut" : done ? "moneyBackDone" : "moneyBack"), value: `${plus(signed(one.amount), one.amount)} ₼`, below: isBelow(one.amount), text: one.account || t("cashDesk") })),
    ...debts.map((one, index) => ({ key: `debt-${one.side}-${index}`, picture: "party", name: t(`${isBelow(one.amount) || !money.length ? "debt" : "debtBack"}.${one.side}`), value: `${plus(signed(one.amount), one.amount)} ₼`, below: isBelow(one.amount), text: one.party })),
    ...vat.map((one) => ({ key: `vat-${one.side}`, picture: "vat", name: t(`vat.${one.side}`), value: `${plus(signed(one.amount), one.amount)} ₼`, below: isBelow(one.amount), text: t(`vatText.${one.side}`) })),
  ]
  if (!tiles.length) return <p className="rounded-2xl bg-muted/60 p-4 leading-snug text-muted-foreground" data-testid="effect-none">{t("none")}</p>
  return (
    <div className={cn("grid gap-2.5", (tiles.length === 2 || tiles.length === 4) && "@[36rem]:grid-cols-2", tiles.length > 2 && tiles.length !== 4 && "@[36rem]:grid-cols-3")} data-testid="reversal-effect">
      {tiles.map((one) => (
        <div key={one.key} className={cn("flex items-center gap-3.5 rounded-2xl bg-muted/60 p-3.5", tiles.length > 1 && "@[36rem]:block")} data-testid={`effect-${one.key}`}>
          <Picture name={one.picture} size="sm" />
          <span className={cn("block min-w-0", tiles.length > 1 && "@[36rem]:mt-2.5")}>
            <span className="block text-sm leading-snug text-muted-foreground">{one.name}</span>
            <span className={cn("block break-words text-xl font-extrabold leading-tight tabular-nums @[44rem]:text-2xl", one.below && MINUS)}>{one.value}</span>
            <span className="block break-words text-sm leading-snug text-muted-foreground">{one.text}</span>
          </span>
        </div>
      ))}
    </div>
  )
}

/** So many entries stand before «Показать все». */
const FIRST_ENTRIES = 6
function TakenEntries({ entries, movements }: { entries: readonly MovementEntry[]; movements: Movements }) {
  const t = useTranslations("erpWork.operations")
  const sideOf = useSideWords(movements.document.reversed ? { ...movements.document, ...movements.document.reversed } : movements.document)
  const [all, setAll] = useState(false)
  const shown = all ? entries : entries.slice(0, FIRST_ENTRIES)
  return (
    <>
      <ul className="grid gap-2.5" data-testid="taken-entries">{shown.map((entry, index) => <EntryRow key={index} debit={sideOf(entry.debit)} credit={sideOf(entry.credit)} amount={<span className={cn(isBelow(entry.amount) && MINUS)}>{signed(entry.amount)} ₼</span>} testId={`taken-${index + 1}`} />)}</ul>
      {entries.length > shown.length && <Button variant="ghost" className={cn("mt-2 min-h-10", TEXT)} onClick={() => setAll(true)} data-testid="taken-all">{t("allEntries", { count: entries.length })}</Button>}
    </>
  )
}

/** The document in its month, the storno in its own, and nothing left of the two. */
function HowItLooks({ document, date, sum }: { document: ReversedGlance; date: string; sum: string }) {
  const t = useTranslations("erpWork.operations.looks")
  const entries = useTranslations("erpWork.entries")
  const monthOf = useMonthOnly()
  const { day } = useDays()
  const same = sameMonth(document.date, date)
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
  const when = (iso: string) => (same ? day(iso) : capital(monthOf(iso)) + (iso.slice(0, 4) === document.date.slice(0, 4) && iso.slice(0, 4) === date.slice(0, 4) ? "" : ` ${iso.slice(0, 4)}`))
  const plus = (amount: string) => `${isBelow(amount) ? "" : "+"}${signed(amount)} ₼`
  // The document was corrected after its storno was written: the two no longer cancel.
  const together = sumOf([{ amount: document.sum }, { amount: sum }])
  return (
    <section className={BLOCK} data-testid="how-it-looks">
      <h2 className="mb-3 text-lg font-bold leading-tight">{t("title")}</h2>
      <ul className="grid gap-2.5">
        <li className="rounded-2xl bg-muted/60 p-3.5"><span className="block text-sm leading-snug text-muted-foreground">{t("stands", { when: when(document.date), paper: entries(`papers.${document.kind}`).toLocaleLowerCase() })}</span><b className="block text-2xl font-extrabold tabular-nums">{plus(document.sum)}</b></li>
        <li className="rounded-2xl bg-primary/10 p-3.5"><span className="block text-sm leading-snug text-muted-foreground">{t("taken", { when: when(date) })}</span><b className={cn("block text-2xl font-extrabold tabular-nums", isBelow(sum) && MINUS)}>{plus(sum)}</b></li>
        <li className={cn("rounded-2xl p-3.5", isSome(together) ? "bg-muted/60" : "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300")} data-testid="looks-together"><span className="block text-sm leading-snug">{t("together")}</span><b className="block text-2xl font-extrabold tabular-nums">{signed(together)} ₼</b></li>
      </ul>
    </section>
  )
}

/** While the month is open there is a shorter way: the document itself. */
function Easier({ document, reading }: { document: ReversedGlance; reading: boolean }) {
  const t = useTranslations("erpWork.operations.easier")
  const modules = useOrgModules()
  const manual = document.kind === OPERATION_KIND
  if (!manual && !modules.has("warehouse")) return null
  return (
    <section className={BLOCK} data-testid="easier-way">
      <h2 className="mb-1.5 text-lg font-bold leading-tight">{t(reading ? "itself" : "title")}</h2>
      <p className="mb-3 leading-snug text-muted-foreground">{t(reading ? "itselfText" : manual ? "manual" : "text")}</p>
      <Button asChild variant="outline" className="min-h-11"><Link href={`${BOOK_PAGES[document.kind]}/${document.id}`} data-testid="open-reversed">{t("open")}</Link></Button>
    </section>
  )
}

/** The posted documents to choose from: the newest first, others by the number or the counterparty. */
function FindDocument({ organization, today, onPick }: { organization: string; today: string; onPick: (id: string) => void }) {
  const t = useTranslations("erpWork.operations")
  const problemText = useErpProblem()
  const words = useReversedWords()
  const { day } = useDays(today, true)
  const [search, setSearch] = useState("")
  const [data, setData] = useState<{ documents: Found[]; more: boolean } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ ...(organization ? { organization } : {}), ...(search.trim() ? { search: search.trim() } : {}) }).toString()
      erpRequest<{ documents: Found[]; more: boolean }>(`/operations/reversible${query ? `?${query}` : ""}`).then((answer) => { if (live) { setData(answer); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [organization, problemText, search])
  return (
    <div data-testid="find-document">
      <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("findDocument")} aria-label={t("findDocument")} className="mb-3 h-12 rounded-xl text-base md:text-base" data-testid="document-search" autoComplete="off" />
      {failed && <p className="mb-3 text-destructive" role="alert">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("findDocument")} /></div> : (
        <ul className="grid gap-2.5" data-testid="found-documents">
          {data.documents.map((one) => (
            <li key={one.id}>
              <button type="button" onClick={() => onPick(one.id)} data-testid={`pick-${one.id}`} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border-2 border-transparent bg-muted/60 p-3 text-left transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Picture name={one.kind === OPERATION_KIND ? "manual" : KIND_PICTURE[one.kind]} size="sm" />
                <span className="min-w-0 flex-1 basis-48"><b className="block break-words leading-snug">{words.name(one)}</b><span className="block text-sm leading-snug text-muted-foreground">{words.about(one)}</span>{one.reversals.length > 0 && <span className={cn("block text-sm font-semibold leading-snug", TEXT)}>{t("already", { day: day(one.reversals[0].date) })}</span>}</span>
              </button>
            </li>
          ))}
          {!data.documents.length && <li className="py-4 text-muted-foreground" data-testid="found-nothing">{search.trim() ? t("foundNothing", { search: search.trim() }) : t("nothingPosted")}</li>}
        </ul>
      )}
      {data?.more && <p className="mt-3 text-sm text-muted-foreground">{t("foundMore")}</p>}
    </div>
  )
}

/** «Сторно документа»: the fields of the program's form, its table read from the document (rule D-4.5). */
function ReversalSheet({ work, looks, organization, onWrite, onPrint }: { work: Reversal; looks: ReactNode; organization: string; onWrite: (then: "stay" | "close") => void; onPrint: () => void }) {
  const t = useTranslations("erpWork.operations.sheet")
  const own = useTranslations("erpWork.operations")
  const words = useTranslations("erpDocuments")
  const back = useSheetBack()
  const say = useAboutWords()
  const reversed = useReversedWords()
  const { start, saved, preview, date, before, busy, failed } = work
  const marked = saved?.state === "marked"
  const editable = start.mayWrite && !marked
  const document = preview?.document ?? saved?.reversed ?? null
  const entries = useMemo(() => (work.dirty || !saved?.movements ? (preview?.movements.entries ?? []).map(turned) : saved.movements.entries), [preview, saved, work.dirty])
  const [found, setFound] = useState<{ documents: Found[]; more: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const search = (text: string) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const query = new URLSearchParams({ ...(organization ? { organization } : {}), ...(text.trim() ? { search: text.trim() } : {}) }).toString()
      erpRequest<{ documents: Found[]; more: boolean }>(`/operations/reversible${query ? `?${query}` : ""}`).then(setFound).catch(() => setFound({ documents: [], more: false }))
    }, text ? 250 : 0)
  }
  const named = (one: ReversedGlance) => `${words(`kinds.${one.kind}` as never)} ${words("numberOfDate", { number: one.number, date: documentDateText(one.date) })}`
  const cell = (side: MovementEntry["debit"]) => (
    <>
      <b className="block whitespace-nowrap tabular-nums" title={side.name || undefined}>{side.code ?? own("noAccount")}</b>
      {side.about.map((one, index) => <span key={index} className="block text-muted-foreground">{say(one.kind, one)}</span>)}
      {side.quantity !== null && <span className="block tabular-nums text-muted-foreground">{plainQuantity(side.quantity).replace("-", "−")} {side.unit}</span>}
    </>
  )
  const sum = signed(sumOf(entries))
  return (
    <SettingsPage back={back} title={<OperationTitle saved={saved} />} actions={<SheetCommands saved={saved} busy={busy} mayWrite={start.mayWrite} onWrite={onWrite} onPrint={onPrint} onMark={(next) => void work.mark(next)} />}>
      <SheetTop looks={looks} failed={failed || work.previewFailed} marked={marked} />
      {before.length > 0 && <p className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm" role="alert" data-testid="already-taken">{t("already", { number: before[0].number, date: documentDateText(before[0].date) })}</p>}
      <div className="space-y-5" data-testid="operation-sheet">
        <SheetHead saved={saved} date={date} legalEntityId={document?.legalEntityId ?? (start.legalEntities.length === 1 ? start.legalEntities[0].id : "")} start={start} editable={editable} fixed noOrganization={false} onDate={work.setDate} onOrganization={() => {}} content={work.content} onContent={work.setContent} amount={sum}>
          <div className="md:col-span-3">
            <Label htmlFor="operation-reversed">{t("reversed")}</Label>
            <div className="mt-1.5"><SearchChoice id="operation-reversed" label={t("reversed")} placeholder={t("pickDocument")} find={own("findDocument")} small disabled={!editable} invalid={work.asked && !document} chosen={document && named(document)} testId="operation-reversed"
              options={found && found.documents.slice(0, SEEN_AT_ONCE).map((one) => ({ key: one.id, name: named(one), text: reversed.name(one) }))} more={Boolean(found && (found.more || found.documents.length > SEEN_AT_ONCE))} onSearch={search} onPick={work.pick} /></div>
            {work.asked && !document && <FieldProblem text={t("pickDocument")} testId="problem-reversed" />}
          </div>
        </SheetHead>
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="operation-table">
            <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"><th className="w-10 px-3 py-2.5">{words("lines.no")}</th><th className="px-3 py-2.5">{t("debit")}</th><th className="px-3 py-2.5">{t("credit")}</th><th className="px-3 py-2.5 text-right">{t("amount")}</th></tr></thead>
            <tbody>
              {!entries.length && <tr><td colSpan={4} className="px-3 py-6 text-center text-muted-foreground" data-testid="lines-empty">{work.loading ? words("loading") : t("noEntries")}</td></tr>}
              {entries.map((one, index) => <tr key={index} className="border-b align-top last:border-b-0" data-line={index + 1}><td className="px-3 py-2.5 tabular-nums text-muted-foreground">{index + 1}</td><td className="px-3 py-2.5">{cell(one.debit)}</td><td className="px-3 py-2.5">{cell(one.credit)}</td><td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{signed(one.amount)}</td></tr>)}
            </tbody>
          </table>
        </div>
        <SheetFoot saved={saved} comment={work.comment} editable={editable} onComment={work.setComment} />
      </div>
    </SettingsPage>
  )
}
