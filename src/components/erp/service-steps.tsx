"use client"

/**
 * «Xidmət aldıq» (ERP card 036, rule CH-09; the owner's pictures docs/mockups/erp-crm-invoices): rent, the internet, a repair. Nothing comes to a warehouse:
 * from whom → which service, for how much and on what cost it goes → is it right. It is the same «Поступление» as of goods, with the
 * operation «Услуги (акт)»: the form, the commands and the refusals are of `document-state.tsx`.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, Plus, Trash2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { CostFields } from "@/components/erp/document-accounts"
import { asksContract, ContractQuestion, WhyContract } from "@/components/erp/document-contract"
import { DocumentPaper } from "@/components/erp/document-paper"
import { linePrice, shown, type DocumentWork, type FormLine } from "@/components/erp/document-state"
import { CheckStep, Organizations, Party, Question, type Step } from "@/components/erp/document-steps"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Block, BLOCK, Picture, Pill, StepsBar, Tag, Tile } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { BillGlance } from "@/lib/erp/bills-store"
import { PRICE_MODES, SCALE, type VatRate } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { fold } from "@/lib/erp/nomenclature"
import { cn } from "@/lib/utils"

const STEPS: readonly Step[] = ["who", "goods", "check"]
export const NEW_SERVICE = `${DOCUMENT_PAGES.receipt}/new?operation=services`
/** What companies are billed for most; one press writes the item into «Номенклатура» as a service. */
const USUAL = [["rent", "accounting/term"], ["internet", "accounting/swap"], ["repair", "own"], ["delivery", "sale"], ["advice", "documents/contract"], ["power", "accounting/fee"]] as const
/** A service the company named itself is not offered a second time by its usual name: «Ofis icarəsi» is the rent. */
const ALIKE: Record<(typeof USUAL)[number][0], readonly string[]> = {
  rent: ["icar", "аренд", "rent"], internet: ["internet", "интернет"], repair: ["temir", "ремонт", "repair"], delivery: ["catdir", "доставк", "deliver"], advice: ["muhasib", "huquq", "бухгалт", "юрист", "accountant", "lawyer"], power: ["isiq", "elektrik", "свет", "электр", "power"],
}
interface Service { id: string; name: string; unit: string; vatRate: VatRate | null }
const MAIN = "min-h-12 px-7 text-base font-semibold max-sm:grow max-sm:px-4"
const SIDE = "min-h-12 px-5 text-base max-sm:px-3"
const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join(".")

export function ServiceSteps({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.service")
  const steps = useTranslations("erpWork.steps")
  const words = useTranslations("erpDocuments")
  const guide = useScreenGuide("service")
  const { card, form, busy, failed, posted, entities, totals, write, problemFor, bill } = work
  const stepOf = (problem: { field: string; line: number }): Step => (problem.line > 0 ? "goods" : problem.field === "incomingNumber" ? "check" : "who")
  const missing = (at: Step) => { const problem = problemFor(true); return at === "goods" && !form?.lines.length ? "goods" : problem && stepOf(problem) === at ? at : null }
  const [step, setStep] = useState<Step>(() => (missing("who") || (!card && !form?.lines.length && !bill) ? "who" : missing("goods") ? "goods" : "check"))
  const [reached, setReached] = useState(() => STEPS.indexOf(step))
  const [asked, setAsked] = useState<Step | null>(null)
  const top = useRef<HTMLDivElement>(null)
  if (!form) return null
  const go = (next: Step) => { setStep(next); setAsked(null); setReached((before) => Math.max(before, STEPS.indexOf(next))); if ((top.current?.getBoundingClientRect().top ?? 0) < 0) top.current?.scrollIntoView?.({ block: "start" }) }
  const forward = async () => {
    // From a bill the screen opens on the service: what «От кого» lacks is asked before going on, not at the end.
    const at = missing("who") ?? missing(step)
    if (at) { if (at !== step) go(at); setAsked(at); return }
    // A contract told on the way is written before the next question.
    if (step === "who" && (await work.settleContract()) === null) return
    go(STEPS[STEPS.indexOf(step) + 1])
  }
  const post = () => { const at = missing("who") ?? missing("goods"); if (at) { go(at); setAsked(at); return } void write("post") }
  const buttons = (main: ReactNode, side?: ReactNode) => (
    <div className="mt-6 flex flex-wrap items-center gap-2.5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:rounded-b-2xl max-sm:border-t max-sm:bg-card max-sm:p-3" data-testid="step-buttons">
      {main}{side}{step !== "who" && <Button variant="ghost" className={cn(SIDE, "text-orange-800 dark:text-orange-300")} onClick={() => go(STEPS[STEPS.indexOf(step) - 1])} disabled={busy} data-testid="step-back">{steps("back")}</Button>}
    </div>
  )
  return (
    <div ref={top} className="@container scroll-mt-20" data-testid="service-steps">
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <section className={cn(BLOCK, "@container")}>
          <div className="mb-4 flex flex-wrap items-center gap-3.5"><Picture name="fee" from="accounting" /><div className="min-w-0 flex-1 basis-52"><h1 className="text-2xl font-extrabold leading-tight">{t(posted ? "edit" : "title")}</h1><p className="text-sm text-muted-foreground">{t("document")}{card ? ` ${card.number}` : ""}</p><p className="mt-1 leading-snug">{t("means")}</p><GuideButton guide={guide} /></div></div>
          {guide.open && <div className="mb-4"><GuidePanel guide={guide} /></div>}
          <StepsBar steps={STEPS.map((key) => ({ key, name: t(`step.${key}`) }))} at={step} reached={reached} onGo={go} />
          {failed && <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="document-failed">{failed}</p>}
          {bill && <p className="mb-4 rounded-2xl bg-primary/10 px-4 py-3 leading-snug" data-testid="of-bill"><b>{t("ofBill", { number: bill.number })}</b>{bill.title ? ` · ${bill.title}` : ""}</p>}
          {step === "who" && (
            <>
              {!card && !bill && <WaitingBills />}
              <Party work={work} asked={asked === "who"} />
              <ContractQuestion work={work} asked={asked === "who"} />
              {entities.length > 1 && <><Question second>{steps("organization")}</Question><Organizations work={work} asked={asked === "who"} /></>}
              {buttons(<Button className={MAIN} onClick={() => void forward()} disabled={busy || !entities.length} data-testid="step-next">{steps("next")}</Button>)}
            </>
          )}
          {step === "goods" && (
            <>
              <WhichStep work={work} asked={asked === "goods"} />
              {buttons(<Button className={MAIN} onClick={() => void forward()} data-testid="step-next">{steps("toCheck")}</Button>)}
              {asked === "goods" && !form.lines.length && <FieldProblem text={t("noService")} testId="problem-goods" />}
            </>
          )}
          {step === "check" && (
            <>
              <CheckStep work={work} onGo={go} />
              <p className="-mb-2 mt-5 text-sm leading-snug text-muted-foreground" data-testid="post-means">{t("postMeans")}</p>
              {buttons(<Button className={MAIN} onClick={post} disabled={busy} data-testid="step-post">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {steps("post", { total: shown(totals.total, SCALE.money) })}</Button>,
                !posted && <Button variant="outline" className={SIDE} onClick={() => void write("write", "/warehouse")} disabled={busy} data-testid="step-draft">{steps("draft")}</Button>)}
            </>
          )}
        </section>
        <aside className="grid min-w-0 gap-4"><DocumentPaper work={work} />{step === "who" && asksContract(work) && <WhyContract />}<Costs work={work} words={words} /></aside>
      </div>
    </div>
  )
}

/** «Nə dəyişəcək»: our debt, and the accounts the cost goes to. */
function Costs({ work, words }: { work: DocumentWork; words: (key: "lines.vat") => string }) {
  const t = useTranslations("erpWork.service")
  const { form, figures, totals, taken } = work
  const byAccount = useMemo(() => {
    const found = new Map<string, bigint>()
    form?.lines.forEach((line, index) => {
      const one = figures[index]
      if (!one || "problem" in one || !line.itemId) return
      const account = line.costAccount || taken.costs?.usual.account || ""
      const net = BigInt(one.total.replace(".", "")) - BigInt(one.vatEntry.replace(".", ""))
      found.set(account, (found.get(account) ?? 0n) + net)
    })
    return [...found]
  }, [figures, form?.lines, taken.costs])
  if (!/[1-9]/.test(totals.total)) return null
  const money = (sum: bigint) => { const text = sum.toString().padStart(3, "0"); return shown(`${text.slice(0, -2)}.${text.slice(-2)}`, SCALE.money) }
  const row = (key: string, name: string, sum: string) => <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2" data-testid={`service-change-${key}`}><span className="min-w-0 flex-1 basis-32 break-words">{name}</span><b className="whitespace-nowrap tabular-nums">+{sum} ₼</b></li>
  return (
    <Block title={t("changes")} testId="service-changes"><ul className="divide-y">
      {row("debt", t("weOwe", { party: form?.counterpartyName || t("supplier") }), shown(totals.total, SCALE.money))}
      {byAccount.map(([account, sum]) => row(`cost-${account}`, account ? t("costOn", { account, name: taken.costs?.accounts.find((one) => one.code === account)?.name ?? "" }) : t("cost"), money(sum)))}
      {/[1-9]/.test(totals.vat) && row("vat", words("lines.vat"), shown(totals.vat, SCALE.money))}
    </ul></Block>
  )
}

/** The bills «Финансы» has already, from the suppliers: the service is received by one press, nothing is typed twice. */
function WaitingBills() {
  const t = useTranslations("erpWork.service")
  const [bills, setBills] = useState<BillGlance[]>([])
  const [all, setAll] = useState(false)
  useEffect(() => {
    let live = true
    warehouseRequest<{ bills: BillGlance[] }>("/bills").then((answer) => { if (live) setBills(answer.bills) }).catch(() => { /* «Финансы» is closed to this person: the service is typed */ })
    return () => { live = false }
  }, [])
  if (!bills.length) return null
  return (
    <div className="mb-7" data-testid="waiting-bills">
      <div className="mb-3 flex flex-wrap items-center gap-3"><h2 className="text-xl font-extrabold leading-snug">{t("bills")}</h2><Tag tone="hot">{bills.length}</Tag></div>
      <ul className="grid gap-2.5 @[34rem]:grid-cols-2">{(all ? bills : bills.slice(0, 4)).map((one) => (
        <li key={one.id}><Link href={`${NEW_SERVICE}&bill=${encodeURIComponent(one.id)}`} className="flex min-h-[4.25rem] items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-3 transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`bill-${one.id}`}>
          <Picture name="fee" from="accounting" size="sm" /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.counterpartyName}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{[one.title, one.number, day(one.date)].filter(Boolean).join(" · ")}</span></span><b className="whitespace-nowrap tabular-nums">{shown(one.total, SCALE.money)}</b>
        </Link></li>
      ))}</ul>
      {bills.length > 4 && !all && <Button variant="ghost" className="mt-2 min-h-11 text-orange-800 dark:text-orange-300" onClick={() => setAll(true)}>{t("moreBills", { count: bills.length - 4 })}</Button>}
    </div>
  )
}

function WhichStep({ work, asked }: { work: DocumentWork; asked: boolean }) {
  const t = useTranslations("erpWork.service")
  const problemText = useErpProblem()
  const { form, bill, addItem, change } = work
  const [services, setServices] = useState<{ items: Service[]; mayWrite: boolean } | null>(null)
  const [adding, setAdding] = useState(!form?.lines.length)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState("")
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    warehouseRequest<{ items: Service[]; mayWrite: boolean }>("/nomenclature?kind=services&document=receipt").then((answer) => { if (live) setServices(answer) }).catch((error) => { if (live) { setServices({ items: [], mayWrite: false }); setFailed(problemText(error)) } })
    return () => { live = false }
  }, [problemText])
  if (!form) return null
  const known = (services?.items ?? []).map((one) => fold(one.name))
  const usual = USUAL.filter(([key]) => !known.some((one) => one === fold(t(`usual.${key}`)) || ALIKE[key].some((stem) => one.includes(stem))))
  const take = (item: Service) => {
    addItem({ ...item, price: linePrice({}) })
    // Made from a bill, the first service is all of it: its sum has the VAT inside.
    if (bill && !form.lines.length) change({ priceMode: "in_sum" })
    setAdding(false)
    setName("")
  }
  const make = async (named: string) => {
    if (busy || !named.trim()) return
    setBusy(named)
    setFailed("")
    try {
      const { id } = await warehouseRequest<{ id: string }>("/nomenclature", { method: "POST", body: { erpKind: "services", name: named.trim(), fullName: "", sku: "", folderId: "", unit: "ədəd", vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", price: 0, purchasePrice: null } })
      take({ id, name: named.trim(), unit: "ədəd", vatRate: "18" })
    } catch (error) { setFailed(problemText(error)) } finally { setBusy("") }
  }
  return (
    <div data-testid="which-service">
      {form.lines.map((line, index) => <ServiceLine key={line.key} work={work} line={line} no={index + 1} asked={asked} total={bill && index === 0 ? bill.total : ""} />)}
      {!adding && <Button variant="outline" className="min-h-11" onClick={() => setAdding(true)} data-testid="service-another"><Plus className="size-4" aria-hidden /> {t("another")}</Button>}
      {adding && (
        <>
          <Question second={form.lines.length > 0}>{t("which")}</Question>
          {!services ? <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden /> : (
            <div className="grid gap-2.5 @[34rem]:grid-cols-2 @[52rem]:grid-cols-3" data-testid="services">
              {services.items.slice(0, 30).map((one) => <Tile key={one.id} picture="accounting/fee" name={one.name} onPress={() => take(one)} testId={`service-${one.id}`} />)}
              {services.mayWrite && usual.map(([key, picture]) => <Tile key={key} picture={picture} name={t(`usual.${key}`)} text={busy === t(`usual.${key}`) ? t("writing") : undefined} onPress={() => void make(t(`usual.${key}`))} testId={`usual-${key}`} />)}
            </div>
          )}
          {services?.mayWrite && (
            <form className="mt-4 flex flex-wrap items-end gap-2.5" onSubmit={(event) => { event.preventDefault(); void make(name) }}>
              <div className="min-w-0 flex-1 basis-56"><Label htmlFor="new-service">{t("ownName")}</Label><Input id="new-service" value={name} maxLength={150} onChange={(event) => setName(event.target.value)} placeholder={t("ownNameHint")} className="mt-1.5 h-11" autoComplete="off" data-testid="service-name" /></div>
              <Button type="submit" variant="outline" className="min-h-11" disabled={!name.trim() || Boolean(busy)} data-testid="service-make">{busy === name && busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />} {t("add")}</Button>
            </form>
          )}
          {failed && <p className="mt-3 text-destructive" role="alert" data-testid="service-failed">{failed}</p>}
        </>
      )}
    </div>
  )
}

/** One service: its sum in large, the VAT, and the cost it goes to. */
function ServiceLine({ work, line, no, asked, total }: { work: DocumentWork; line: FormLine; no: number; asked: boolean; /** The whole of the bill it was made from. */ total: string }) {
  const t = useTranslations("erpWork.service")
  const steps = useTranslations("erpWork.steps")
  const words = useTranslations("erpDocuments")
  const { form, changeLine, removeLine, change, isProblem, accountsOpen, taken } = work
  const [accounts, setAccounts] = useState(false)
  const price = line.price
  useEffect(() => {
    if (total && !price) changeLine(line.key, { price: shown(total, SCALE.money) })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the line is made
  }, [])
  const account = line.costAccount || taken.costs?.usual.account || ""
  const accountName = taken.costs?.accounts.find((one) => one.code === account)?.name ?? ""
  const wrong = (asked && !/[1-9]/.test(price)) || isProblem("price", no)
  return (
    <section className="mb-4 rounded-2xl bg-muted/60 p-4" data-testid={`service-line-${no}`}>
      <div className="mb-3 flex items-start justify-between gap-3"><h3 className="min-w-0 break-words text-lg font-bold leading-tight">{line.itemName}</h3><Button variant="ghost" size="sm" className="min-h-9 text-muted-foreground" onClick={() => removeLine(line.key)} data-testid={`service-remove-${no}`}><Trash2 className="size-4" aria-hidden /> {t("remove")}</Button></div>
      <div className="grid gap-4 @[40rem]:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <Label htmlFor={`service-price-${no}`}>{t(form?.priceMode === "in_sum" ? "sumWith" : "sumWithout")}</Label>
          <span className="mt-1.5 flex items-center gap-2.5"><Input id={`service-price-${no}`} value={price} inputMode="decimal" placeholder="0,00" maxLength={20} onChange={(event) => changeLine(line.key, { price: event.target.value })} className={cn("h-14 max-w-56 rounded-xl bg-card text-2xl font-extrabold tabular-nums md:text-2xl", wrong && PROBLEM_FIELD)} autoComplete="off" data-testid={`service-price-${no}`} /><b className="text-xl">₼</b></span>
          {wrong && <FieldProblem text={t("noPrice")} testId={`problem-price-${no}`} />}
          {no === 1 && <div className="mt-2.5 flex flex-wrap gap-2">{PRICE_MODES.map((mode) => <Pill key={mode} on={form?.priceMode === mode} onPress={() => change({ priceMode: mode })} testId={`service-mode-${mode}`}>{steps(`vat.${mode}`)}</Pill>)}</div>}
        </div>
        <div>
          <span className="block text-sm font-medium">{words("lines.vatRate")}</span>
          <div className="mt-1.5 flex flex-wrap gap-2">{(["18", "none", "0"] as const).map((rate) => <Pill key={rate} on={line.vatRate === rate} onPress={() => changeLine(line.key, { vatRate: rate })} testId={`service-rate-${no}-${rate}`}>{words(`rates.${rate}`)}</Pill>)}</div>
        </div>
      </div>
      {accountsOpen && taken.costs && (
        <div className="mt-4" data-testid={`service-cost-${no}`}>
          <span className="block text-sm font-medium">{t("whichCost")}</span>
          {account && !accounts ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-3 rounded-xl bg-card p-3"><span className="whitespace-nowrap rounded-md border px-1.5 text-sm font-bold tabular-nums">{account}</span><span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{accountName}</b>{!line.costAccount && <span className="text-sm text-muted-foreground">{t("byItself")}</span>}</span><Button variant="outline" size="sm" className="min-h-9" onClick={() => setAccounts(true)} data-testid={`service-cost-change-${no}`}>{t("change")}</Button></div>
          ) : <div className="mt-1.5 rounded-xl bg-card p-3"><CostFields work={work} value={line} idPrefix={`service-cost-${no}`} onChange={(next) => changeLine(line.key, next)} /></div>}
          {isProblem("costAccount", no) && <FieldProblem text={t("noCost")} testId={`problem-cost-${no}`} />}
        </div>
      )}
    </section>
  )
}
