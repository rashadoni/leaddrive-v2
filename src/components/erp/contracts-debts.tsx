"use client"

/**
 * «Договоры и долги» (ERP card 024; the owner's pictures docs/mockups/erp-contracts, «Давай»): whom we owe, by which
 * contract and for which invoice. The debt is the program's own book (rule R-01), nothing is added up here; the table —
 * the directory «Договоры» of the program — is the other look.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronDown, Loader2 } from "lucide-react"
import { ContractForm, type ContractStart } from "@/components/erp/contract-form"
import { sumIn } from "@/components/erp/currency-parts"
import { useContractText } from "@/components/erp/document-contract"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, BLOCK, LookSwitch, Picture, Tag, useDays, useLook, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { CONTRACT_KINDS, daysLeft, type Contract, type ContractKind } from "@/lib/erp/contracts"
import type { DebtContract, DebtInvoice, DebtParty, Debts } from "@/lib/erp/debts-store"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { foldWallText } from "@/lib/module-wall"
import { cn } from "@/lib/utils"

type Page = Debts & { mayWrite: boolean; mayCount: boolean }
const sum = (amount: string) => `${formatFigure(amount, SCALE.money)} ₼`
const some = (amount: string) => /[1-9]/.test(amount)
const dayText = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
/** So many stand before «Hamısını göstər»; more than that are also found by name. */
const FIRST = 8
const SIDES = CONTRACT_KINDS

export function ContractsAndDebts({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.contracts")
  const problemText = useErpProblem()
  const guide = useScreenGuide("contracts")
  const [look, setLook] = useLook()
  const [organization] = useLegalEntityFilter()
  const [side, setSide] = useState<ContractKind>("supplier")
  const [data, setData] = useState<Page | null>(null)
  const [failed, setFailed] = useState("")
  const [chosen, setChosen] = useState<string | null>(null)
  /** The card of a contract in the place of the company: a new one, or one of them. */
  const [form, setForm] = useState<{ contract: Contract | null; start: ContractStart } | null>(null)
  const [version, setVersion] = useState(0)
  const [counting, setCounting] = useState(false)
  const beside = useRef<HTMLDivElement>(null)
  const place = useMemo(() => new URLSearchParams({ side, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString(), [organization, side])

  useEffect(() => {
    let live = true
    erpRequest<Page>(`/contracts?${place}`).then((answer) => {
      if (!live) return
      setData(answer)
      setFailed("")
      setChosen((before) => (answer.parties.some((one) => one.id === before) ? before : answer.parties[0]?.id ?? null))
    }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [place, problemText, version])
  /** Under the list on a phone, what was pressed opens below: it is brought into sight. */
  const show = () => { if (typeof window !== "undefined" && window.innerWidth < 1024) requestAnimationFrame(() => beside.current?.scrollIntoView?.({ block: "start", behavior: "smooth" })) }
  const open = (next: NonNullable<typeof form>) => { setForm(next); show() }
  const recount = async () => {
    setCounting(true)
    try {
      for (let left = 1; left > 0;) {
        const answer = await erpRequest<{ done: number; left: number }>("/contracts", { method: "POST", body: {} })
        left = answer.done ? answer.left : 0
      }
      setVersion((times) => times + 1)
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setCounting(false)
    }
  }
  const party = data?.parties.find((one) => one.id === chosen) ?? null
  const start: ContractStart = { kind: side, party: null }
  const contractCard = form && data && (
    <ContractForm key={form.contract?.id ?? `new-${form.start.party?.id ?? ""}`} contract={form.contract} start={form.start} legalEntities={data.legalEntities} organization={organization}
      onClose={() => setForm(null)} onSaved={(saved) => { setForm(null); setSide(saved.kind); setChosen(saved.counterpartyId); setVersion((times) => times + 1) }} />
  )

  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="contracts-debts">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="contracts" from="modules" size="lg" />
        <div className="min-w-0 flex-1 basis-56"><h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1><p className="text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>
        {look && <LookSwitch look={look} onChange={(next) => { setForm(null); setLook(next) }} />}
        <div className="flex flex-wrap gap-2 max-sm:w-full"><Button asChild variant="outline" className="min-h-11 max-sm:flex-1"><Link href="/accounting/adjustments" data-testid="to-adjustments">{t("toAdjust")}</Link></Button><Button asChild variant="outline" className="min-h-11 max-sm:flex-1"><Link href="/accounting/reconciliations" data-testid="to-acts">{t("toAct")}</Link></Button></div>
        {data?.mayWrite && <Button className="min-h-12 px-6 text-base font-semibold max-sm:w-full" onClick={() => open({ contract: null, start })} data-testid="contract-new">{t("new")}</Button>}
      </section>
      <GuidePanel guide={guide} />
      {/* One organization has nothing to choose from. */}
      {data && data.legalEntities.length > 1 && <div className="flex justify-end">{filter}</div>}
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="debts-failed">{failed}</p>}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div> : (
        <>
          {data.uncounted > 0 && side === "supplier" && (
            <section className="flex flex-wrap items-center gap-3.5 rounded-2xl bg-primary/8 p-4" data-testid="debts-uncounted">
              <Picture name="receive" size="sm" />
              <div className="min-w-0 flex-1 basis-56"><p className="font-bold leading-snug">{t("uncounted", { count: data.uncounted })}</p><p className="text-sm text-muted-foreground">{t("uncountedText")}</p></div>
              {data.mayCount && <Button className="min-h-11 max-sm:w-full" disabled={counting} onClick={() => void recount()} data-testid="debts-recount">{counting && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("recount")}</Button>}
            </section>
          )}
          {side === "supplier" ? (
            <div className="grid gap-4 @[44rem]:grid-cols-3" data-testid="debt-figures">
              <Figure picture="party" value={sum(data.total)} text={t("weOwe")} testId="figure-total" />
              <Figure picture="receive" value={t("invoices", { count: data.invoices })} text={t("notPaid")} testId="figure-invoices" />
              <Figure picture="waiting" from="documents" value={t("count", { count: data.ending })} text={t("ending")} testId="figure-ending" />
            </div>
          ) : (
            <div className="grid gap-4 @[44rem]:grid-cols-2" data-testid="debt-figures">
              <Figure picture="contracts" from="modules" value={t("count", { count: data.parties.reduce((all, one) => all + one.contracts, 0) })} text={t("withCustomers")} testId="figure-contracts" />
              <Figure picture="waiting" from="documents" value={t("count", { count: data.ending })} text={t("ending")} testId="figure-ending" />
            </div>
          )}
          {look === "sheet" ? (
            <>
              {contractCard}
              <ContractsTable place={place} version={version} side={side} onSide={(next) => { setForm(null); setSide(next) }} mayWrite={data.mayWrite} onOpen={(contract) => { setForm({ contract, start }); if ((typeof window !== "undefined" ? window.scrollY : 0) > 0) window.scrollTo?.({ top: 0 }) }} />
            </>
          ) : (
            <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
              <Parties data={data} side={side} chosen={form ? null : chosen} onSide={(next) => { setForm(null); setSide(next) }} onChoose={(id) => { setForm(null); setChosen(id); show() }} />
              <div ref={beside} className="min-w-0 scroll-mt-20">
                {contractCard ?? (party ? (
                  <Party key={`${party.id}|${place}`} party={party} side={side} place={place} today={data.today} version={version} mayWrite={data.mayWrite} several={data.legalEntities.length > 1}
                    onOpen={(contract) => open({ contract, start })} onAdd={() => open({ contract: null, start: { kind: side, party: { id: party.id, name: party.name } } })} />
                ) : <Nobody side={side} />)}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Figure({ picture, from, value, text, testId }: { picture: string; from?: PictureFolder; value: string; text: string; testId: string }) {
  return (
    <section className={cn(BLOCK, "flex items-center gap-4")} data-testid={testId}>
      <Picture name={picture} from={from} size="sm" />
      <div className="min-w-0"><p className="text-2xl font-extrabold leading-tight tabular-nums">{value}</p><p className="text-sm text-muted-foreground">{text}</p></div>
    </section>
  )
}

function Sides({ side, onSide }: { side: ContractKind; onSide: (side: ContractKind) => void }) {
  const t = useTranslations("erpWork.contracts")
  return (
    <span className="inline-flex gap-1 rounded-xl border bg-card p-1" role="group" aria-label={t("whom")}>
      {SIDES.map((one) => (
        <button key={one} type="button" aria-pressed={side === one} onClick={() => onSide(one)} data-testid={`side-${one}`}
          className={cn("min-h-9 rounded-lg px-3.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", side === one ? "bg-primary/10 text-orange-800 dark:text-orange-300" : "text-muted-foreground hover:text-foreground")}>{t(`sides.${one}`)}</button>
      ))}
    </span>
  )
}

function Parties({ data, side, chosen, onSide, onChoose }: { data: Page; side: ContractKind; chosen: string | null; onSide: (side: ContractKind) => void; onChoose: (id: string) => void }) {
  const t = useTranslations("erpWork.contracts")
  const [search, setSearch] = useState("")
  const [all, setAll] = useState(false)
  const words = foldWallText(search.trim())
  const found = words ? data.parties.filter((one) => foldWallText(one.name).includes(words)) : data.parties
  const shownOnes = all || words ? found : found.slice(0, FIRST)
  const most = Math.max(...data.parties.map((one) => Number(one.debt)), 0)
  const about = (one: DebtParty) => [
    one.without ? t("without") : t("count", { count: one.contracts }),
    ...(side !== "supplier" ? [] : [one.invoices ? t("invoices", { count: one.invoices }) : t("noDebt")]),
  ].join(" · ")
  return (
    <section className={BLOCK} data-testid="debt-parties">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-extrabold leading-tight">{t(side === "supplier" ? "whom" : side === "customer" ? "customers" : "others")}</h2><Sides side={side} onSide={onSide} /></div>
      {side === "customer" && <Link href="/accounting/reports/debts" className="mb-3 block rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm font-semibold leading-snug text-orange-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300" data-testid="customers-later">{t("customersLater")}</Link>}
      {data.parties.length > FIRST && <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("find")} aria-label={t("find")} className="mb-3 h-11 rounded-xl text-base" data-testid="party-search" autoComplete="off" />}
      <ul className="grid gap-2.5">
        {shownOnes.map((one) => (
          <li key={one.id}>
            <button type="button" aria-pressed={chosen === one.id} onClick={() => onChoose(one.id)} data-testid={`debt-party-${one.id}`}
              className={cn("grid w-full gap-2.5 rounded-2xl border-2 border-transparent bg-muted/60 p-3.5 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen === one.id && "border-primary bg-primary/8 hover:border-primary")}>
              <span className="flex items-center gap-3">
                <Badge name={one.name} round />
                <span className="min-w-0 flex-1"><b className="block break-words leading-snug">{one.name}</b><span className="block text-sm leading-snug text-muted-foreground">{about(one)}</span></span>
                {side === "supplier" && <b className="whitespace-nowrap text-lg tabular-nums">{sum(one.debt)}</b>}
              </span>
              {side === "supplier" && <span className="block h-2 overflow-hidden rounded-full bg-foreground/10" aria-hidden>{most > 0 && Number(one.debt) > 0 && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (Number(one.debt) / most) * 100)}%` }} />}</span>}
            </button>
          </li>
        ))}
      </ul>
      {!found.length && <p className="py-3 text-muted-foreground" data-testid="parties-empty">{words ? t("notFound", { search: search.trim() }) : t(`nobody.${side}`)}</p>}
      {found.length > shownOnes.length && <Button variant="ghost" className="mt-2 min-h-10 text-orange-800 dark:text-orange-300" onClick={() => setAll(true)} data-testid="parties-all">{t("all", { count: found.length })}</Button>}
    </section>
  )
}

function Nobody({ side }: { side: ContractKind }) {
  const t = useTranslations("erpWork.contracts")
  const modules = useOrgModules()
  return (
    <section className={cn(BLOCK, "flex items-start gap-3.5")} data-testid="nobody">
      <Picture name={side === "supplier" ? "receive" : side === "customer" ? "sale" : "party"} />
      <div className="min-w-0 space-y-3"><div><h2 className="font-bold leading-snug">{t("start.title")}</h2><p className="mt-1 text-muted-foreground">{t(`start.${side}`)}</p></div>
        {side !== "other" && modules.has("warehouse") && <Button asChild variant="outline" className="min-h-11"><Link href={`${DOCUMENT_PAGES[side === "supplier" ? "receipt" : "sale"]}/new`}>{t(`start.${side}Button`)}</Link></Button>}
      </div>
    </section>
  )
}

/** Until when a contract stands, in the colour of what it asks for. */
function Term({ contract, today, soon }: { contract: Contract; today: string; soon: boolean }) {
  const t = useTranslations("erpWork.contracts")
  const { day } = useDays(today, true)
  if (contract.closed) return <Tag testId="contract-term">{t("isClosed")}</Tag>
  if (contract.without) return null
  const left = daysLeft(contract.validTo, today)
  if (left === null) return <Tag testId="contract-term">{t("endless")}</Tag>
  if (left < 0) return <Tag tone="bad" testId="contract-term">{t("over", { day: dayText(contract.validTo!) })}</Tag>
  return soon ? <Tag tone="hot" testId="contract-term">{t("ends", { day: day(contract.validTo!) })}</Tag> : <Tag tone="good" testId="contract-term">{t("until", { day: dayText(contract.validTo!) })}</Tag>
}

function Party({ party, side, place, today, version, mayWrite, several, onOpen, onAdd }: { party: DebtParty; side: ContractKind; place: string; today: string; version: number; mayWrite: boolean; /** More than one organization of our own. */ several: boolean; onOpen: (contract: Contract) => void; onAdd: () => void }) {
  const t = useTranslations("erpWork.contracts")
  const say = useContractText()
  const problemText = useErpProblem()
  const [data, setData] = useState<{ contracts: DebtContract[]; debt: string } | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<{ contracts: DebtContract[]; debt: string }>(`/contracts?${place}&party=${encodeURIComponent(party.id)}`).then((answer) => { if (live) { setData(answer); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [party.id, place, problemText, version])
  return (
    <section className={BLOCK} data-testid="debt-party">
      <div className="mb-4 flex items-center gap-3.5">
        <Badge name={party.name} round />
        <div className="min-w-0"><h2 className="break-words text-xl font-extrabold leading-tight">{party.name}</h2><p className="text-muted-foreground">{side !== "supplier" ? t("count", { count: party.contracts }) : some(party.debt) ? t("owed", { sum: sum(party.debt) }) : t("noDebt")}</p></div>
      </div>
      {failed && <p className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert">{failed}</p>}
      {!data ? !failed && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={party.name} /> : (
        <div className="grid gap-3">
          {data.contracts.map((one) => (
            <article key={one.id} className="rounded-2xl bg-muted/60 p-3.5" data-testid={`debt-contract-${one.id}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="min-w-0 flex-1 basis-40 break-words text-[1.05rem] font-bold leading-snug">{one.without ? say(one) : t("contract", { name: say(one) })}{several && <span className="block text-sm font-normal text-muted-foreground">{one.legalEntityName}</span>}</h3>
                <span className="flex items-center gap-2">
                  <Term contract={one} today={today} soon={one.endsSoon} />
                  {mayWrite && <Button variant="outline" size="sm" className="min-h-9 bg-card" onClick={() => onOpen(one)} data-testid={`open-contract-${one.id}`}>{t("open")}</Button>}
                </span>
              </div>
              {one.invoices.length > 0 ? <ul className="mt-2.5 divide-y border-t">{one.invoices.map((invoice) => <Invoice key={invoice.id} invoice={invoice} currency={invoice.currencyAmount === null ? null : one.currency} today={today} />)}</ul>
                : side === "supplier" && <p className="mt-1.5 text-sm text-muted-foreground">{t("noDebtByIt")}</p>}
            </article>
          ))}
        </div>
      )}
      {mayWrite && <Button variant="outline" className="mt-4 min-h-11 max-sm:w-full" onClick={onAdd} data-testid="contract-add">{t("add")}</Button>}
    </section>
  )
}

/** An invoice that is owed; a press shows the four numbers the program keeps of it (rule P-02). */
function Invoice({ invoice, currency, today }: { invoice: DebtInvoice; /** Of a debt in another currency (card 047j). */ currency: string | null; today: string }) {
  const t = useTranslations("erpWork.contracts")
  const modules = useOrgModules()
  const { day } = useDays(today)
  const [open, setOpen] = useState(false)
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen((before) => !before)} className="flex w-full items-center gap-3 rounded-lg py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`debt-invoice-${invoice.id}`}>
        <span className="min-w-0 flex-1"><span className="block break-words leading-snug">{invoice.incomingNumber ? t("invoice", { number: invoice.incomingNumber }) : t("receipt", { number: invoice.number })}</span><span className="block text-sm text-muted-foreground">{day(invoice.date)}{invoice.incomingNumber && ` · ${invoice.number}`}</span></span>
        <span className="text-right"><b className="block whitespace-nowrap tabular-nums">{currency ? sumIn(invoice.currencyAmount ?? "0", currency) : formatFigure(invoice.amount, SCALE.money)}</b>{currency && <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{formatFigure(invoice.amount, SCALE.money)} ₼</span>}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="mb-3 rounded-xl bg-card p-3" data-testid={`invoice-numbers-${invoice.id}`}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
            {(["charged", "chargedVat", "paid", "paidVat"] as const).map((one) => <div key={one}><dt className="text-sm text-muted-foreground">{t(`numbers.${one}`)}</dt><dd className="m-0 font-semibold tabular-nums">{formatFigure(invoice[one], SCALE.money)}</dd></div>)}
          </dl>
          {modules.has("warehouse") && <Button asChild variant="outline" size="sm" className="mt-3 min-h-9"><Link href={`${DOCUMENT_PAGES.receipt}/${invoice.id}`}>{t("openReceipt")}</Link></Button>}
        </div>
      )}
    </li>
  )
}

/** «Договоры» as the program lists them. */
function ContractsTable({ place, version, side, onSide, mayWrite, onOpen }: { place: string; version: number; side: ContractKind; onSide: (side: ContractKind) => void; mayWrite: boolean; onOpen: (contract: Contract) => void }) {
  const t = useTranslations("erpWork.contracts")
  const say = useContractText()
  const problemText = useErpProblem()
  const [rows, setRows] = useState<(Contract & { debt: string })[] | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(() => erpRequest<{ contracts: (Contract & { debt: string })[] }>(`/contracts?${place}&view=list`), [place])
  useEffect(() => {
    let live = true
    load().then((answer) => { if (live) { setRows(answer.contracts); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [load, problemText, version])
  const columns = ["name", "kind", "number", "date", "validTo", "party", "organization", "signed", "closed", ...(side === "supplier" ? ["debt"] as const : [])] as const
  return (
    <section className={cn(BLOCK, "space-y-3")} data-testid="contracts-table">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">{t("directory")}</h2><Sides side={side} onSide={onSide} /></div>
      {failed && <p className="text-destructive" role="alert">{failed}</p>}
      {!rows ? !failed && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("directory")} /> : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[60rem] text-sm">
            <thead><tr className="border-b bg-muted/40 text-left text-muted-foreground">{columns.map((one) => <th key={one} className={cn("whitespace-nowrap px-3 py-2 font-semibold", one === "debt" && "text-right")}>{t(`columns.${one}`)}</th>)}</tr></thead>
            <tbody>
              {rows.map((one) => (
                <tr key={one.id} className={cn("border-b last:border-b-0", one.closed && "text-muted-foreground")} data-row={one.id}>
                  <td className="px-3 py-2">{mayWrite ? <button type="button" className="text-left font-semibold text-primary hover:underline" onClick={() => onOpen(one)}>{one.without ? say(one) : one.name}</button> : one.without ? say(one) : one.name}</td>
                  <td className="whitespace-nowrap px-3 py-2">{t(`kinds.${one.kind}`)}</td>
                  <td className="px-3 py-2">{one.number}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{one.date && dayText(one.date)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{one.validTo && dayText(one.validTo)}</td>
                  <td className="px-3 py-2">{one.counterpartyName}</td>
                  <td className="px-3 py-2">{one.legalEntityName}</td>
                  <td className="px-3 py-2">{one.signed ? t("yes") : ""}</td>
                  <td className="px-3 py-2">{one.closed ? t("yes") : ""}</td>
                  {side === "supplier" && <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatFigure(one.debt, SCALE.money)}</td>}
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={columns.length} className="px-3 py-6 text-center text-muted-foreground">{t(`nobody.${side}`)}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
