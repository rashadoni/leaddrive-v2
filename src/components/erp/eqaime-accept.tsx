"use client"

/**
 * One incoming e-qaimə received (ERP card 024a; the owner's mock-up docs/mockups/eqaime-receipt, «Давай»): what each line
 * is — asked once for a supplier and one at a time — then how much came, then it is on the shelf. The document is an
 * ordinary «Поступление» of `document-state.tsx`: the warehouse, the contract, the commands and the refusals are its own.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, Search } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { ContractQuestion } from "@/components/erp/document-contract"
import { StockChange } from "@/components/erp/document-paper"
import { shown, useDocument, type FormLine } from "@/components/erp/document-state"
import { CHOICE, chosen, Organizations, Quantity, useStepItems, WarehouseCards } from "@/components/erp/document-steps"
import { EQAIME_PAGE } from "@/components/erp/eqaime-list"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { HEADS } from "@/components/erp/stock-documents"
import { Badge, Block, BLOCK, Picture, StepsBar, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { goodsLines, storedQuantity, type IncomingCard, type IncomingLine } from "@/lib/erp/eqaime-receipt"
import { fold, itemProblems } from "@/lib/erp/nomenclature"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

interface Answer { invoice: IncomingCard; sums: boolean; mayWrite: boolean; mayAddSupplier: boolean; mayAddItem: boolean }
type Step = "what" | "came" | "done"
const STEPS: readonly Step[] = ["what", "came", "done"]
interface Item { id: string; name: string; unit: string; stock?: string }
const MAIN = "min-h-12 px-7 text-base font-semibold max-sm:grow max-sm:px-4"
const SIDE = "min-h-12 px-5 text-base max-sm:px-3"
const money = (amount: string) => shown(amount, SCALE.money)
const unknownLines = (invoice: IncomingCard) => goodsLines(invoice.lines).filter((line) => !(line as IncomingLine).answer) as IncomingLine[]

export function EqaimeAcceptPage({ id }: { id: string }) {
  const t = useTranslations("erpWork.incoming")
  const problemText = useErpProblem()
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [step, setStep] = useState<"what" | "came">("what")
  /** The lines asked on this visit: their number stays while they are being answered. */
  const [asked, setAsked] = useState<number[]>([])
  const [at, setAt] = useState<number | null>(null)
  /** Another answer makes another document: the second step begins anew. */
  const [version, setVersion] = useState(0)
  const load = useCallback(async () => {
    try {
      const answer = await warehouseRequest<Answer>(`/eqaime/${encodeURIComponent(id)}`)
      const open = unknownLines(answer.invoice).map((line) => line.line)
      setData(answer)
      setAsked(open)
      setAt(open[0] ?? null)
      setStep(open.length ? "what" : "came")
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  }, [id, problemText])
  useEffect(() => { void load() }, [load])

  const invoice = data?.invoice
  const taken = (next: IncomingCard) => {
    setData((before) => before && { ...before, invoice: next })
    setVersion((times) => times + 1)
    const left = unknownLines(next)
    if (left.length) { setAt(left[0].line); return }
    setAt(null)
    setStep("came")
  }
  const body = () => {
    if (!data || !invoice) return null
    if (invoice.receipt) return <Received invoice={invoice} sums={data.sums} />
    if (invoice.refusal) return <Beside invoice={invoice} sums={data.sums}><Notice picture="negative" title={t("refusedTitle")} text={t(`reasons.${invoice.refusal}`)} testId="eqaime-refusal"><ToList /></Notice></Beside>
    if (invoice.similar) return <Beside invoice={invoice} sums={data.sums}><Similar invoice={invoice} mayWrite={data.mayWrite} onTied={() => void load()} /></Beside>
    if (!data.mayWrite) return <Beside invoice={invoice} sums={data.sums}><Notice picture="eqaime" title={t("onlyLook")} text={t("onlyLookText")} testId="eqaime-only-look"><ToList /></Notice></Beside>
    const goods = goodsLines(invoice.lines)
    if (step === "came" && !goods.some((line) => (line as IncomingLine).answer?.itemId)) {
      return (
        <Beside invoice={invoice} sums={data.sums}>
          <Notice picture="own" title={t("noGoods")} text={t("noGoodsText")} testId="eqaime-no-goods">
            {goods.length > 0 && <Button variant="outline" className="min-h-11" onClick={() => { setAt(goods[0].line); setStep("what") }}>{t("changeAnswers")}</Button>}
          </Notice>
        </Beside>
      )
    }
    if (step === "came") {
      return <Came key={version} id={id} data={data} onBack={() => { setAt((asked.length ? asked : goods.map((line) => line.line)).at(-1) ?? null); setStep("what") }} onSupplier={(supplier) => setData((before) => before && { ...before, invoice: { ...before.invoice, supplier: { ...before.invoice.supplier, name: supplier.name, companyId: supplier.id } } })} onRemembered={(next) => setData((before) => before && { ...before, invoice: next })} />
    }
    const line = invoice.lines.find((one) => one.line === at) ?? null
    const order = asked.length ? asked : goods.map((one) => one.line)
    const known = goods.filter((one) => (one as IncomingLine).answer?.itemId) as IncomingLine[]
    return (
      <Frame aside={<Paper invoice={invoice} sums={data.sums} at={at} />}>
        <Head picture="receive" title={t("receiving", { supplier: shortName(invoice.supplier.name) })} text={t("once")} />
        <Steps at="what" reached={unknownLines(invoice).length ? 0 : 1} onGo={(next) => { if (next === "came") setStep("came") }} />
        {line && (
          <>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <Tag tone="hot" testId="question-number">{t("question", { at: Math.max(1, order.indexOf(line.line) + 1), count: order.length })}</Tag>
              {known.length > 0 && <Tag tone="good"><Check className="size-3.5" aria-hidden /> {known.length === 1 ? t("knownOne", { item: known[0].answer!.itemName }) : t("knownMany", { count: known.length })}</Tag>}
            </div>
            <LineQuestion key={line.line} id={id} line={line} sums={data.sums} mayAddItem={data.mayAddItem} onSaved={taken}
              onBack={order.indexOf(line.line) > 0 ? () => setAt(order[order.indexOf(line.line) - 1]) : undefined} />
          </>
        )}
      </Frame>
    )
  }

  return (
    <div className="flex-1 space-y-4 p-4 md:p-6">
      <Link href={EQAIME_PAGE} className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4 shrink-0" aria-hidden /> {t("list")}</Link>
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="eqaime-failed">{failed}</p>}
      {!data && !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div>}
      {body()}
    </div>
  )
}

/** «Kofe İdxal MMC» in a heading is «Kofe İdxal». */
const shortName = (name: string) => name.replace(/[«»"“”]/g, "").replace(/\s+(MMC|ASC|QSC|ООО|LLC|LTD)\.?$/iu, "").trim() || name

function Frame({ children, aside }: { children: React.ReactNode; aside: React.ReactNode }) {
  return (
    <div className="@container">
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <section className={cn(BLOCK, "@container")}>{children}</section>
        <aside className="min-w-0">{aside}</aside>
      </div>
    </div>
  )
}
/** What is said of an invoice, with the invoice itself beside: the person sees which one it is. */
function Beside({ children, invoice, sums }: { children: React.ReactNode; invoice: IncomingCard; sums: boolean }) {
  return (
    <div className="@container">
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">{children}<Paper invoice={invoice} sums={sums} /></div>
    </div>
  )
}
function ToList() {
  const t = useTranslations("erpWork.incoming")
  return <Button asChild variant="outline" className="min-h-11"><Link href={EQAIME_PAGE} data-testid="to-list">{t("toList")}</Link></Button>
}
function Head({ picture, title, text }: { picture: string; title: string; text: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3.5">
      <Picture name={picture} size="lg" />
      <div className="min-w-0 flex-1 basis-56"><h1 className="break-words text-2xl font-extrabold leading-tight">{title}</h1><p className="mt-0.5 text-muted-foreground">{text}</p></div>
    </div>
  )
}
function Steps({ at, reached, onGo }: { at: Step; reached: number; onGo: (step: Step) => void }) {
  const t = useTranslations("erpWork.incoming.steps")
  return <StepsBar steps={STEPS.map((key) => ({ key, name: t(key) }))} at={at} reached={reached} onGo={onGo} />
}
function Notice({ picture, title, text, children, testId }: { picture: string; title: string; text: string; children?: React.ReactNode; testId: string }) {
  return (
    <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")} data-testid={testId}>
      <Picture name={picture} size="lg" />
      <div className="min-w-0 flex-1 basis-60"><h1 className="text-xl font-extrabold leading-tight">{title}</h1><p className="mt-1 text-muted-foreground">{text}</p></div>
      {children}
    </section>
  )
}

/** The invoice as the supplier wrote it, with our name under each line that is known. */
function Paper({ invoice, sums, at }: { invoice: IncomingCard; sums: boolean; at?: number | null }) {
  const t = useTranslations("erpWork.incoming.paper")
  const { day } = useDays()
  const extras = invoice.outside.filter((one) => one.kind !== "line")
  return (
    <div className="rounded-lg bg-white px-5 py-5 text-[0.82rem] leading-relaxed text-[#26221e] shadow-md ring-1 ring-black/5" data-testid="eqaime-paper">
      <p className="text-[#7a726a]">{[invoice.supplier.name, invoice.supplier.voen && `VÖEN ${invoice.supplier.voen}`].filter(Boolean).join(" · ")}</p>
      <p className="mt-1 break-all text-[0.98rem] font-bold leading-snug">{t("title", { serial: invoice.serial })}</p>
      <p className="mb-2 text-[#7a726a]">{day(`${invoice.day}T00:00:00`)}</p>
      <table className="w-full border-collapse tabular-nums">
        <tbody>
          {invoice.lines.map((line) => (
            <tr key={line.line} className="border-t border-[#ece7e1] align-top" data-paper-line={line.line}>
              <td className="break-words py-1.5 pr-2">
                {line.line === at ? <mark className="rounded bg-[#ffe9d9] px-1 font-semibold text-inherit">{line.name}</mark> : line.name}
                <span className="block text-[#7a726a]">{line.service || line.answer?.itemId === null ? t("notOnShelf") : `${plainQuantity(line.quantity)} ${line.unit}${sums ? ` × ${money(line.price)}` : ""}`}</span>
                {line.answer?.itemId && <b className="block text-[#157347]">→ {line.answer.itemName}</b>}
              </td>
              {sums && <td className="whitespace-nowrap py-1.5 text-right">{money(line.amount)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {sums && (
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-1 border-t border-[#ece7e1] pt-2 tabular-nums">
          <dt>{t("net")}</dt><dd className="text-right">{money(invoice.net)}</dd>
          <dt>{t("vat")}</dt><dd className="text-right">{money(invoice.vat)}</dd>
          {extras.map((one) => <span key={one.kind} className="contents"><dt>{t(`extra.${one.kind as "excise" | "roadTax" | "rest"}`)}</dt><dd className="text-right">{money(one.total)}</dd></span>)}
          <dt className="pt-1 text-[0.95rem] font-bold">{t("total")}</dt><dd className="pt-1 text-right text-[0.95rem] font-bold">{money(invoice.total)} ₼</dd>
        </dl>
      )}
    </div>
  )
}

/** «Bu, sizdə hansı maldır?»: the likely ones to press, any other found or made here; then how many of ours one of theirs holds. */
function LineQuestion({ id, line, sums, mayAddItem, onSaved, onBack, later = false }: {
  id: string; line: IncomingLine; sums: boolean; mayAddItem: boolean; onSaved: (invoice: IncomingCard) => void; onBack?: () => void
  /** Said for the next invoices: the goods of this one are on the shelf already. */
  later?: boolean
}) {
  const t = useTranslations("erpWork.incoming")
  const problemText = useErpProblem()
  const stood: Item | null = line.answer?.itemId ? { id: line.answer.itemId, name: line.answer.itemName, unit: line.answer.itemUnit } : null
  const [item, setItem] = useState<Item | null>(stood)
  const [factor, setFactor] = useState(line.answer?.itemId ? line.answer.factor : "")
  const [mode, setMode] = useState<"" | "find" | "new">("")
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  /** The same unit on both sides is one to one, unless the person says otherwise. */
  const [differs, setDiffers] = useState(Boolean(stood && stood.unit && fold(stood.unit) === fold(line.unit) && line.answer?.factor !== "1"))
  const same = Boolean(item && fold(item.unit) === fold(line.unit) && !differs)
  const by = same ? "1" : factor
  const typed = readNumber(by)
  const right = Boolean(typed && !typed.startsWith("-") && toUnits(typed, 6) > 0n)
  const offered = [...(item && !line.likely.some((one) => one.id === item.id) ? [item] : []), ...line.likely]
  const choose = (next: Item) => { setItem(next); setMode(""); if (next.id !== item?.id) { setFactor(""); setDiffers(false) } }
  const save = async (itemId: string | null) => {
    setTried(true)
    if (itemId && !right) return
    setBusy(true)
    try {
      onSaved((await warehouseRequest<{ invoice: IncomingCard }>(`/eqaime/${encodeURIComponent(id)}/lines`, { method: "PUT", body: { line: line.line, itemId, factor: itemId ? by : "1" } })).invoice)
    } catch (error) {
      setFailed(problemText(error))
      setBusy(false)
    }
  }
  return (
    <div data-testid={`line-question-${line.line}`}>
      <div className="rounded-2xl bg-muted/60 p-4">
        <p className="text-sm text-muted-foreground">{t("supplierWrote")}</p>
        <p className="break-words text-xl font-extrabold leading-snug" data-testid="supplier-words">{line.name}</p>
        <p className="tabular-nums">{sums ? t("bringsFor", { quantity: plainQuantity(line.quantity), unit: line.unit, price: money(line.price) }) : `${plainQuantity(line.quantity)} ${line.unit}`}</p>
      </div>
      <h2 className="mb-3 mt-6 text-xl font-extrabold leading-snug">{t("which")}</h2>
      {offered.length > 0 && (
        <div className="grid gap-2.5 @[34rem]:grid-cols-2" data-testid="likely-items">
          {offered.map((one) => (
            <button key={one.id} type="button" className={chosen(item?.id === one.id)} aria-pressed={item?.id === one.id} onClick={() => choose(one)} data-testid={`item-${one.id}`}>
              <Badge name={one.name} />
              <span className="min-w-0"><span className="block break-words font-bold leading-snug">{one.name}</span>{one.stock !== undefined && <span className="block text-sm leading-snug text-muted-foreground">{t("there", { amount: plainQuantity(one.stock), unit: one.unit })}</span>}</span>
              {item?.id === one.id && <Check className="ml-auto size-5 shrink-0 text-primary" aria-hidden />}
            </button>
          ))}
        </div>
      )}
      {!offered.length && !mode && <p className="text-muted-foreground" data-testid="nothing-likely">{t("nothingLikely")}</p>}
      <div className="mt-2.5 flex flex-wrap gap-2.5">
        <Button variant="outline" className="min-h-11" aria-pressed={mode === "find"} onClick={() => setMode(mode === "find" ? "" : "find")} data-testid="find-other">{t("findOther")}</Button>
        {mayAddItem && <Button variant="outline" className="min-h-11" aria-pressed={mode === "new"} onClick={() => setMode(mode === "new" ? "" : "new")} data-testid="add-new">{t("addNew")}</Button>}
        <Button variant="ghost" className="min-h-11 px-2 text-orange-800 dark:text-orange-300" onClick={() => void save(null)} disabled={busy} data-testid="not-goods">{t("notGoods")}</Button>
      </div>
      {mode === "find" && <FindItem onPick={choose} />}
      {mode === "new" && <NewItem line={line} onMade={choose} />}
      {tried && !item && <FieldProblem text={t("chooseItem")} testId="problem-item" />}
      {item && !same && (
        <>
          <h2 className="mb-3 mt-6 text-xl font-extrabold leading-snug">{t("howMany", { from: line.unit || t("oneUnit"), to: item.unit || t("oneUnit") })}</h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Quantity value={factor} label={t("howMany", { from: line.unit || t("oneUnit"), to: item.unit || t("oneUnit") })} invalid={tried && !right} onChange={setFactor} testId="factor" />
            <p className="text-lg text-muted-foreground" data-testid="brings">{right ? <>{plainQuantity(line.quantity)} {line.unit} × {by} = <b className="text-xl text-foreground">{plainQuantity(storedQuantity(line, by))} {item.unit}</b></> : t("typeHowMany")}</p>
          </div>
          {tried && !right && <FieldProblem text={t("factorNeeded")} testId="problem-factor" />}
        </>
      )}
      {item && same && <p className="mt-5 text-muted-foreground" data-testid="same-unit">{t("sameUnit", { unit: item.unit })} <button type="button" className="inline-flex min-h-6 items-center font-semibold text-orange-800 hover:underline dark:text-orange-300" onClick={() => setDiffers(true)} data-testid="unit-differs">{t("unitDiffers")}</button></p>}
      {later && <p className="mt-4 text-sm text-muted-foreground">{t("laterText")}</p>}
      {failed && <p className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="line-failed">{failed}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2.5">
        <Button className={MAIN} onClick={() => (item ? void save(item.id) : setTried(true))} disabled={busy} data-testid="line-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t(later ? "saveOnly" : "saveNext")}</Button>
        {onBack && <Button variant="ghost" className={cn(SIDE, "text-orange-800 dark:text-orange-300")} onClick={onBack} disabled={busy} data-testid="line-back">{t("backStep")}</Button>}
      </div>
    </div>
  )
}

function FindItem({ onPick }: { onPick: (item: Item) => void }) {
  const t = useTranslations("erpWork.incoming")
  const [text, setText] = useState("")
  const [found, setFound] = useState<Item[] | null>(null)
  useEffect(() => {
    if (!text.trim()) { setFound(null); return }
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<{ items: (Item & { erpKind?: string | null })[] }>(`/nomenclature?search=${encodeURIComponent(text.trim())}`)
        .then(({ items }) => { if (live) setFound(items.filter((one) => one.erpKind !== "services").slice(0, 8).map(({ id, name, unit }) => ({ id, name, unit: unit ?? "" }))) })
        .catch(() => { if (live) setFound([]) })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [text])
  return (
    <div className="mt-3 rounded-2xl border p-3" data-testid="find-item">
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder={t("findPlaceholder")} aria-label={t("findPlaceholder")} className="h-12 rounded-xl pl-12 text-base" autoComplete="off" data-testid="find-text" />
      </div>
      {found && (
        <div className="mt-2.5 grid gap-2 @[34rem]:grid-cols-2">
          {found.map((one) => <button key={one.id} type="button" className={cn(CHOICE, "min-h-14")} onClick={() => onPick(one)} data-testid={`found-${one.id}`}><Badge name={one.name} size="sm" /><span className="min-w-0 break-words font-semibold leading-snug">{one.name}</span></button>)}
          {!found.length && <p className="text-muted-foreground" data-testid="find-nothing">{t("findNothing")}</p>}
        </div>
      )}
    </div>
  )
}

/** A new item without leaving the invoice: the supplier's words and unit stand already. */
function NewItem({ line, onMade }: { line: IncomingLine; onMade: (item: Item) => void }) {
  const t = useTranslations("erpWork.incoming")
  const problemText = useErpProblem()
  const [name, setName] = useState(line.name.slice(0, 100))
  const [unit, setUnit] = useState("")
  const [units, setUnits] = useState<string[]>([])
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    warehouseRequest<{ units: { name: string }[] }>("/units").then((answer) => {
      if (!live) return
      const names = answer.units.map((one) => one.name)
      setUnits(names)
      setUnit((before) => before || (names.find((one) => fold(one) === fold(line.unit)) ?? names.find((one) => fold(one) === "ədəd") ?? names[0] ?? ""))
    }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [line.unit, problemText])
  const fields = { erpKind: "goods" as const, name: name.trim(), fullName: "", sku: "", folderId: "", unit, vatCode: "", nomenclatureGroupId: "", comment: "" }
  const problems = itemProblems(fields, units)
  const make = async () => {
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    try {
      const { id } = await warehouseRequest<{ id: string }>("/nomenclature", { method: "POST", body: { ...fields, vatRate: line.vatRate, price: 0, purchasePrice: null } })
      onMade({ id, name: fields.name, unit })
    } catch (error) {
      setFailed(problemText(error))
      setBusy(false)
    }
  }
  return (
    <div className="mt-3 rounded-2xl border p-3.5" data-testid="new-item">
      <div className="grid items-end gap-3 @[34rem]:grid-cols-[minmax(0,1fr)_9rem_auto]">
        <div><Label htmlFor="new-item-name">{t("newName")}</Label><Input id="new-item-name" value={name} onChange={(event) => setName(event.target.value)} className={cn("mt-1 h-11", tried && problems.name && PROBLEM_FIELD)} data-testid="new-item-name" autoComplete="off" /></div>
        <div><Label htmlFor="new-item-unit">{t("newUnit")}</Label>
          <select id="new-item-unit" value={unit} onChange={(event) => setUnit(event.target.value)} className={cn("mt-1 h-11 w-full rounded-md border border-input bg-background px-3", tried && problems.unit && PROBLEM_FIELD)} data-testid="new-item-unit">{units.map((one) => <option key={one} value={one}>{one}</option>)}</select></div>
        <Button variant="outline" className="min-h-11" onClick={() => void make()} disabled={busy} data-testid="new-item-make">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("make")}</Button>
      </div>
      {tried && (problems.name || problems.unit) && <FieldProblem text={t(problems.name === "tooLong" ? "nameTooLong" : problems.name ? "nameNeeded" : "unitNeeded")} testId="problem-new-item" />}
      <p className="mt-2 text-sm text-muted-foreground">{t("newText")}</p>
      {failed && <p className="mt-2 text-destructive" role="alert">{failed}</p>}
    </div>
  )
}

/** «Maşında nə var? Sayın»: the warehouse, the contract where it is not known, how much came; then — on the shelf. */
function Came({ id, data, onBack, onSupplier, onRemembered }: {
  id: string; data: Answer; onBack: () => void; onSupplier: (supplier: { id: string; name: string }) => void; onRemembered: (invoice: IncomingCard) => void
}) {
  const t = useTranslations("erpWork.incoming")
  const words = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const router = useRouter()
  const { invoice, sums } = data
  const work = useDocument({ kind: "receipt", id: null, back: { href: EQAIME_PAGE, label: t("list") }, fields: HEADS.receipt, eqaimeId: id })
  const goods = useStepItems(work, "", false, "")
  const { form, card, busy, failed, change, entities } = work
  const [asked, setAsked] = useState(false)
  const [making, setMaking] = useState(false)
  const [supplierFailed, setSupplierFailed] = useState("")
  /** What was there before the press: said beside what is there now. */
  const before = useRef(new Map<string, string>())
  const expected = useMemo(() => goodsLines(invoice.lines).flatMap((line) => {
    const { answer } = line as IncomingLine
    return answer?.itemId ? [{ line, itemId: answer.itemId, factor: answer.factor, quantity: storedQuantity(line, answer.factor) }] : []
  }), [invoice.lines])
  if (!form) return failed ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="document-failed">{failed}</p> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={words("loading")} /></div>
  if (card?.state === "posted") return <Done id={id} data={data} work={work} before={before.current} onRemembered={onRemembered} />

  const cameOf = (line: FormLine) => { const typed = readNumber(line.quantity); return typed && !typed.startsWith("-") ? toUnits(typed, SCALE.quantity) : null }
  const wantedOf = (index: number) => toUnits(expected[index]?.quantity ?? "0", SCALE.quantity)
  const differs = form.lines.some((line, index) => cameOf(line) !== null && cameOf(line) !== wantedOf(index))
  const nothing = form.lines.every((line) => cameOf(line) === 0n)
  const makeSupplier = async () => {
    setMaking(true)
    try {
      const { supplier } = await warehouseRequest<{ supplier: { id: string; name: string } }>(`/eqaime/${encodeURIComponent(id)}/supplier`, { method: "POST", body: {} })
      change({ counterpartyId: supplier.id, counterpartyName: supplier.name })
      onSupplier(supplier)
      setSupplierFailed("")
    } catch (error) {
      setSupplierFailed(problemText(error))
    } finally {
      setMaking(false)
    }
  }
  const accept = async (how: "post" | "write") => {
    setAsked(true)
    if (nothing || (how === "post" && work.problemFor(true))) return
    before.current = new Map(form.lines.map((line) => [line.itemId, goods.held(line.itemId) ?? "0.000"]))
    const written = await work.write(how)
    if (written && how === "write") router.push(`${DOCUMENT_PAGES.receipt}/${written.id}`)
  }
  const outside = invoice.lines.filter((line) => line.service || line.answer?.itemId === null)
  return (
    <Frame aside={<><Paper invoice={invoice} sums={sums} /><StockChange work={work} held={goods.held} /></>}>
      <Head picture="count" title={t("countTitle")} text={t("countText")} />
      <Steps at="came" reached={1} onGo={(step) => { if (step === "what") onBack() }} />
      {failed && <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="document-failed">{failed}</p>}
      {!form.counterpartyId && (
        <div className="mb-6 flex flex-wrap items-center gap-3.5 rounded-2xl bg-primary/8 p-3.5" data-testid="no-supplier-card">
          <Picture name="party" />
          <div className="min-w-0 flex-1 basis-56"><p className="font-bold leading-snug">{t("noSupplier", { supplier: invoice.supplier.name })}</p><p className="text-sm text-muted-foreground">{t(data.mayAddSupplier ? "noSupplierText" : "noSupplierAsk")}</p>
            {asked && <FieldProblem text={words("problems.counterpartyId")} testId="problem-counterpartyId-0" />}{supplierFailed && <p className="text-sm text-destructive" role="alert">{supplierFailed}</p>}</div>
          {data.mayAddSupplier && <Button variant="outline" className="min-h-11" onClick={() => void makeSupplier()} disabled={making} data-testid="make-supplier">{making && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("makeSupplier")}</Button>}
        </div>
      )}
      <h2 className="mb-3 text-xl font-extrabold leading-snug">{t("whichWarehouse")}</h2>
      <WarehouseCards work={work} field="warehouseId" asked={asked} onChoose={work.chooseWarehouse} />
      {entities.length > 1 && !form.legalEntityId && <><h2 className="mb-3 mt-7 text-xl font-extrabold leading-snug">{t("whichOrganization")}</h2><Organizations work={work} asked={asked} /></>}
      {/* Known by the last receipts it stands by itself, and nothing is asked. */}
      {(!form.contractId || work.newContract || (work.contracts ?? []).filter((one) => !one.closed).length > 1) && <ContractQuestion work={work} asked={asked} />}
      <h2 className="mb-1 mt-7 text-xl font-extrabold leading-snug">{t("howMuch")}</h2>
      <ul className="divide-y" data-testid="came-lines">
        {form.lines.map((line, index) => {
          const came = cameOf(line), wanted = wantedOf(index), off = came === null ? 0n : came - wanted
          const source = expected[index]
          return (
            <li key={line.key} className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-1 py-3 @[36rem]:grid-cols-[2.75rem_minmax(0,1fr)_auto_10rem]", off !== 0n && "rounded-2xl bg-primary/8 px-3")} data-came={line.itemId}>
              <Badge name={line.itemName} />
              <span className="min-w-0"><span className="block break-words font-bold leading-snug">{line.itemName}</span>
                {source && <span className="block text-sm tabular-nums text-muted-foreground">{source.factor === "1" ? t("inInvoice", { amount: plainQuantity(source.quantity), unit: line.unit }) : t("inInvoiceBy", { theirs: plainQuantity(source.line.quantity), theirUnit: source.line.unit, amount: plainQuantity(source.quantity), unit: line.unit })}</span>}</span>
              <span className="col-span-2 flex flex-wrap items-center justify-between gap-2 @[36rem]:contents">
                <Quantity value={line.quantity} label={line.itemName} invalid={asked && came === null} onChange={(quantity) => work.changeLine(line.key, { quantity })} testId={`came-${line.itemId}`} />
                <span className="text-right" data-testid={`off-${line.itemId}`}>{came === null ? null : off === 0n ? <Tag tone="good">{t("matches")}</Tag> : <Tag tone="hot">{t(off < 0n ? "missing" : "over", { amount: plainQuantity(fromUnits(off < 0n ? -off : off, SCALE.quantity)), unit: line.unit })}</Tag>}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {asked && nothing && <FieldProblem text={t("nothingCame")} testId="problem-nothing" />}
      <div className="mt-3 grid gap-2.5">
        {outside.map((line) => (
          <div key={line.line} className="flex flex-wrap items-center gap-3.5 rounded-2xl bg-muted/60 p-3" data-testid={`outside-${line.line}`}>
            <Picture name="own" />
            <div className="min-w-0 flex-1 basis-48"><p className="break-words font-bold leading-snug">{line.name}</p><p className="text-sm text-muted-foreground">{t("outsideText")}</p></div>
            {sums && <b className="whitespace-nowrap tabular-nums">{money(line.total)} ₼</b>}
          </div>
        ))}
        {differs && (
          <div className="flex flex-wrap items-center gap-3.5 rounded-2xl bg-primary/8 p-3" data-testid="difference-note">
            <Picture name="draft" />
            <div className="min-w-0 flex-1 basis-48"><p className="font-bold leading-snug">{t("differenceTitle")}</p><p className="text-sm text-muted-foreground">{t("differenceText")}</p></div>
          </div>
        )}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-2.5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:rounded-b-2xl max-sm:border-t max-sm:bg-card max-sm:p-3">
        <Button className={MAIN} onClick={() => void accept("post")} disabled={busy} data-testid="accept">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {t(differs ? "acceptCame" : "acceptAll")}</Button>
        <Button variant="outline" className={SIDE} onClick={() => void accept("write")} disabled={busy} data-testid="accept-draft">{t("keepDraft")}</Button>
        <Button variant="ghost" className={cn(SIDE, "text-orange-800 dark:text-orange-300")} onClick={onBack} disabled={busy} data-testid="came-back">{t("backStep")}</Button>
      </div>
    </Frame>
  )
}

function Done({ id, data, work, before, onRemembered }: { id: string; data: Answer; work: ReturnType<typeof useDocument>; before: Map<string, string>; onRemembered: (invoice: IncomingCard) => void }) {
  const t = useTranslations("erpWork.incoming")
  const { invoice, sums } = data
  const card = work.card!
  const page = `${DOCUMENT_PAGES.receipt}/${card.id}`
  const byItem = [...new Set(card.lines.map((line) => line.itemId))].map((itemId) => {
    const lines = card.lines.filter((line) => line.itemId === itemId)
    const came = lines.reduce((sum, line) => sum + toUnits(line.quantity, SCALE.quantity), 0n), was = toUnits(before.get(itemId) ?? "0", SCALE.quantity)
    return { itemId, name: lines[0].itemName, unit: lines[0].unit, came: fromUnits(came, SCALE.quantity), was: fromUnits(was, SCALE.quantity), now: fromUnits(was + came, SCALE.quantity) }
  })
  return (
    <div className="space-y-4" data-testid="eqaime-done">
      <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-4 md:p-5" role="status">
        <span className="grid size-13 shrink-0 place-items-center rounded-full bg-emerald-700 text-white"><Check className="size-7" aria-hidden /></span>
        <div className="min-w-0 flex-1 basis-56"><h1 className="text-2xl font-extrabold leading-tight">{t("doneTitle")}</h1><p>{t("doneText", { supplier: card.counterpartyName, count: byItem.length, number: card.number })}</p></div>
        <Button asChild variant="outline" className="min-h-11"><Link href={EQAIME_PAGE} data-testid="next-invoice">{t("next")}</Link></Button>
      </section>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Block title={t("shelf")} side={<Tag tone="good">{card.warehouseName}</Tag>}>
          <ul className="divide-y">
            {byItem.map((one) => (
              <li key={one.itemId} className="flex items-center gap-3 py-2.5" data-shelf={one.itemId}>
                <Badge name={one.name} />
                <span className="min-w-0 flex-1"><span className="block break-words font-bold leading-snug">{one.name}</span><span className="block text-sm tabular-nums text-muted-foreground">{t("wasIs", { was: plainQuantity(one.was), now: plainQuantity(one.now) })}</span></span>
                <b className="whitespace-nowrap text-lg tabular-nums text-emerald-800 dark:text-emerald-300">+{plainQuantity(one.came)} {one.unit}</b>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2.5">
            <Button asChild variant="outline" className="min-h-11"><Link href={page} data-testid="open-receipt">{t("seeDocument")}</Link></Button>
            <Button variant="outline" className="min-h-11" onClick={() => void work.basedOn("transfer")} disabled={work.busy} data-testid="send-on">{t("sendOn")}</Button>
          </div>
        </Block>
        <OneDebt invoice={invoice} sums={sums} document={{ number: card.number, posted: true, supplier: card.counterpartyName, total: card.totals.total }} difference={card.eqaime?.difference ?? "0.00"} />
      </div>
      <Remembered id={id} data={data} onRemembered={onRemembered} />
    </div>
  )
}

/** «Bir qaimə, bir borc»: the invoice, its receipt and what is owed for what came (rules E-12v, E-12g). */
function OneDebt({ invoice, sums, document, difference = "0.00" }: { invoice: IncomingCard; sums: boolean; document: { number: string; posted: boolean; supplier: string; total: string | null }; difference?: string }) {
  const t = useTranslations("erpWork.incoming")
  const row = "flex flex-wrap items-center gap-3.5 rounded-2xl bg-muted/60 p-3"
  const less = /[1-9]/.test(difference) && !difference.startsWith("-")
  return (
    <Block title={t("oneDebt")} testId="one-debt">
      <div className="grid gap-2.5">
        <div className={row}><Picture name="eqaime" /><div className="min-w-0 flex-1 basis-44"><p className="break-all font-bold leading-snug">{t("paper.title", { serial: invoice.serial })}</p><p className="text-sm text-muted-foreground">{t("numberInDocument")}</p></div><Tag tone="good">{t("tied")}</Tag></div>
        <div className={row}><Picture name="receive" /><div className="min-w-0 flex-1 basis-44"><p className="font-bold leading-snug">{t("receiptNumber", { number: document.number })}</p><p className="text-sm text-muted-foreground">{t("notTwice")}</p></div><Tag tone={document.posted ? "good" : "hot"}>{t(document.posted ? "posted" : "notPosted")}</Tag></div>
        {sums && document.total !== null && (
          <div className={row} data-testid="debt-row"><Picture name="cost" /><div className="min-w-0 flex-1 basis-44"><p className="font-bold leading-snug">{t("debtTo", { supplier: document.supplier })}</p>
            <p className="text-sm text-muted-foreground">{t(less ? "debtLess" : invoice.billed ? "debtBilled" : "debtText", { sum: money(difference) })}</p></div><b className="whitespace-nowrap tabular-nums">{money(document.total)} ₼</b></div>
        )}
      </div>
    </Block>
  )
}

/** «Yadda saxladıq»: what the supplier's words are from now on; an answer is changed for the next invoices. */
function Remembered({ id, data, onRemembered }: { id: string; data: Answer; onRemembered: (invoice: IncomingCard) => void }) {
  const t = useTranslations("erpWork.incoming")
  const [fix, setFix] = useState<number | null>(null)
  const known = data.invoice.lines.filter((line) => !line.service && line.answer)
  if (!known.length) return null
  const line = known.find((one) => one.line === fix)
  return (
    <Block title={t("remembered", { supplier: shortName(data.invoice.supplier.name) })} className="@container" testId="remembered">
      {line ? <LineQuestion key={line.line} id={id} line={line} sums={data.sums} mayAddItem={data.mayAddItem} later onSaved={(next) => { onRemembered(next); setFix(null) }} onBack={() => setFix(null)} /> : (
        <div className="grid gap-2.5 @[44rem]:grid-cols-2">
          {known.map((one) => (
            <div key={one.line} className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3" data-remembered={one.line}>
              <Badge name={one.answer!.itemName || one.name} />
              <span className="min-w-0 flex-1"><span className="block break-words text-sm text-muted-foreground">«{one.name}»</span>
                <b className="block break-words leading-snug">{one.answer!.itemId ? one.answer!.itemName : t("notGoodsMark")}</b>
                {one.answer!.itemId && <span className="block text-sm">1 {one.unit || t("oneUnit")} = {one.answer!.factor.replace(".", ",")} {one.answer!.itemUnit}</span>}</span>
              {data.mayWrite && <Button variant="outline" className="min-h-10 shrink-0" onClick={() => setFix(one.line)} data-testid={`fix-${one.line}`}>{t("change")}</Button>}
            </div>
          ))}
        </div>
      )}
    </Block>
  )
}

/** The invoice is on the warehouse already: its document, and nothing to press twice (rule E-12v). */
function Received({ invoice, sums }: { invoice: IncomingCard; sums: boolean }) {
  const t = useTranslations("erpWork.incoming")
  const { day } = useDays(undefined, true)
  const receipt = invoice.receipt!
  return (
    <>
      <Notice picture={invoice.refusal === "cancelled" ? "negative" : "receive"} title={t(invoice.refusal === "cancelled" ? "cancelledAfter" : receipt.state === "posted" ? "alreadyThere" : "alreadyDraft")}
        text={invoice.refusal === "cancelled" ? t("reasons.cancelledAfter") : t("alreadyText", { day: day(receipt.date), person: receipt.authorName || "—", number: receipt.number })} testId="eqaime-received">
        <Button asChild className="min-h-12 px-6 text-base font-semibold"><Link href={`${DOCUMENT_PAGES.receipt}/${receipt.id}`} data-testid="open-receipt">{t("openDocument")}</Link></Button>
      </Notice>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <OneDebt invoice={invoice} sums={false} document={{ number: receipt.number, posted: receipt.state === "posted", supplier: invoice.supplier.name, total: null }} />
        <Paper invoice={invoice} sums={sums} />
      </div>
    </>
  )
}

/** A receipt with this very number was typed by hand: it is tied to the invoice (rules E-12v, E-12g). */
function Similar({ invoice, mayWrite, onTied }: { invoice: IncomingCard; mayWrite: boolean; onTied: () => void }) {
  const t = useTranslations("erpWork.incoming")
  const { day } = useDays(undefined, true)
  const problemText = useErpProblem()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const similar = invoice.similar!
  const tie = async () => {
    setBusy(true)
    try {
      await warehouseRequest(`/eqaime/${encodeURIComponent(invoice.id)}/tie`, { method: "POST", body: { documentId: similar.id } })
      onTied()
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Notice picture="documents" title={t("similarTitle")} text={t("similarText", { number: similar.number, day: day(similar.date), serial: invoice.serial })} testId="eqaime-similar">
      <span className="flex flex-wrap gap-2.5">
        {mayWrite && <Button className="min-h-12 px-6 text-base font-semibold" onClick={() => void tie()} disabled={busy} data-testid="tie-receipt">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("tie")}</Button>}
        <Button asChild variant="outline" className="min-h-12"><Link href={`${DOCUMENT_PAGES.receipt}/${similar.id}`}>{t("openDocument")}</Link></Button>
      </span>
      {failed && <p className="basis-full text-destructive" role="alert">{failed}</p>}
    </Notice>
  )
}
