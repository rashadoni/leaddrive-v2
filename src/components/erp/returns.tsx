"use client"

/**
 * «Возврат и изменение цены» (ERP card 040, rule V-01; the owner's mock-up docs/mockups/erp-returns): what happened, of which invoice, and the last of
 * them. «Cədvəl» is the program's list of the three documents.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2, Plus } from "lucide-react"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { useErpProblem, warehouseRequest } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { shortNumber } from "@/components/erp/vat-month-parts"
import { Badge, Block, BLOCK, KIND_PICTURE, LookSwitch, Picture, Pill, Tag, Tile, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BOOK_PAGES, documentDateText, isReturnKind, RETURN_KINDS, type ReturnKind } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { RETURN_FORMS } from "@/lib/erp/returns"
import type { ReturnGlance, ReturnSourceRow } from "@/lib/erp/returns-store"
import { cn } from "@/lib/utils"

export const newReturn = (kind: ReturnKind, sourceId: string) => `${BOOK_PAGES[kind]}/new?source=${encodeURIComponent(sourceId)}`
type Glance = Omit<ReturnGlance, "total"> & { total: string | null }
interface Written { documents: Glance[]; more: boolean; mayWrite: Record<ReturnKind, boolean> }
type Invoice = Omit<ReturnSourceRow, "total" | "left"> & { total: string | null; left: string | null }

const Wait = () => <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="returns-failed">{text}</p> : null)

export function ReturnsPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.returns")
  const problemText = useErpProblem()
  const guide = useScreenGuide("returns")
  const query = useSearchParams()
  const [organization] = useLegalEntityFilter()
  const [look, setLook] = useLook()
  const asked = query?.get("kind") ?? ""
  const [chosen, setChosen] = useState<ReturnKind | null>(isReturnKind(asked) ? asked : null)
  /** «Все»: the whole list in place of the last few. */
  const [all, setAll] = useState(query?.get("all") === "1")
  const [data, setData] = useState<(Written & { of: string }) | null>(null)
  const [failed, setFailed] = useState("")
  const whole = all || look === "sheet"
  const address = `/returns?${new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(whole ? {} : { last: "1" }) })}`
  useEffect(() => {
    if (!look) return
    let live = true
    warehouseRequest<Written>(address).then((next) => { if (live) { setData({ of: address, ...next }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [address, look, problemText])
  const may = data?.mayWrite
  const open = RETURN_KINDS.filter((kind) => may?.[kind])
  const kind = chosen && open.includes(chosen) ? chosen : open[0] ?? null
  const looks = look && <LookSwitch look={look} onChange={setLook} />
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="returns-page">
      <Link href="/warehouse" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "space-y-5")}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name="reversal" size="lg" />
          <div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("title")}</h1><p className="text-muted-foreground">{t(look === "sheet" || !open.length ? "titleText" : "what")}</p><GuideButton guide={guide} /></div>
          <span className="flex flex-wrap items-center gap-2.5">{filter}{looks}</span>
        </div>
        {look === "simple" && open.length > 0 && (
          <div className="grid gap-2.5 @[52rem]:grid-cols-3" data-testid="return-jobs">
            {open.map((one) => <Tile key={one} picture={KIND_PICTURE[one]} name={t(`jobs.${one}.name`)} text={t(`jobs.${one}.text`)} on={one === kind} onPress={() => setChosen(one)} testId={`job-${one}`} />)}
          </div>
        )}
      </section>
      <GuidePanel guide={guide} />
      <Failed text={failed} />
      {!data || !look ? !failed && <Wait /> : look === "sheet" ? <SheetList data={data} may={open} fresh={data.of === address} /> : <>
        {kind && <ReturnInvoices key={`${kind}|${organization}`} kind={kind} organization={organization} />}
        <Block title={t(all ? "all" : "last")} testId="returns-list" side={!all && (data.more || data.documents.length > 0) && <Button variant="outline" className="min-h-11" onClick={() => setAll(true)} data-testid="returns-all">{t("showAll")}</Button>}>
          {!data.documents.length ? <p className="text-muted-foreground" data-testid="returns-empty">{t("nothing")}</p> : <ul className="divide-y">{data.documents.map((one) => <li key={one.id}><WrittenRow one={one} /></li>)}</ul>}
          {all && data.more && data.of === address && <p className="pt-3 text-sm text-muted-foreground">{t("most", { count: data.documents.length })}</p>}
        </Block>
      </>}
    </div>
  )
}

/** What a written document waits for: the money, the other side's word about the e-qaimə — or nothing. */
export function ReturnWaits({ one }: { one: Pick<Glance, "kind" | "state" | "left" | "confirmedOn"> }) {
  const t = useTranslations("erpWork.returns.waits")
  const words = useTranslations("erpDocuments")
  if (one.state !== "posted") return <Tag tone={one.state === "marked" ? "bad" : "plain"}>{words(`states.${one.state}`)}</Tag>
  if (one.kind !== "receipt_correction" && isSum(one.left)) return <Tag tone="hot" testId="waits-money">{t(one.kind === "customer_return" ? "weOwe" : "theyOwe")}</Tag>
  if (!one.confirmedOn) return <Tag tone="hot" testId="waits-eqaime">{t("eqaime")}</Tag>
  return <Tag tone="good">{t("done")}</Tag>
}

function WrittenRow({ one }: { one: Glance }) {
  const t = useTranslations("erpWork.returns")
  const { day } = useDays()
  return (
    <Link href={`${BOOK_PAGES[one.kind]}/${one.id}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 py-3 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`return-${one.id}`}>
      <Picture name={KIND_PICTURE[one.kind]} size="sm" />
      <span className="min-w-0 flex-1 basis-52"><b className={cn("block break-words leading-snug", one.state === "marked" && "text-muted-foreground line-through")}>{one.counterpartyName}</b><span className="block text-sm text-muted-foreground">{t(`rows.${one.kind}`)} · {day(one.date)}</span></span>
      <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1"><ReturnWaits one={one} />{one.total !== null && <b className="min-w-28 whitespace-nowrap text-right text-lg font-extrabold tabular-nums">{manat(one.total)}</b>}</span>
    </Link>
  )
}

/** «Из какой накладной?»: the latest invoices, or the ones found by a name or a number. */
export function ReturnInvoices({ kind, organization }: { kind: ReturnKind; organization: string }) {
  const t = useTranslations("erpWork.returns")
  const problemText = useErpProblem()
  const { day } = useDays()
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ of: string; invoices: Invoice[] } | null>(null)
  const [failed, setFailed] = useState("")
  const query = new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(search.trim() ? { search: search.trim() } : {}) }).toString()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      warehouseRequest<{ invoices: Invoice[] }>(`/returns/${kind}/sources?${query}`).then(({ invoices }) => { if (live) { setFound({ of: query, invoices }); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    }, search.trim() ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [kind, problemText, query, search])
  const side = RETURN_FORMS[kind].side
  const paid = (one: Invoice) => {
    if (one.left === null || !isSum(one.total)) return null
    return !isSum(one.left) || one.left.startsWith("-") ? <Tag tone="good">{t("paid.whole")}</Tag> : one.left === one.total ? <Tag>{t("paid.none")}</Tag> : <Tag tone="hot">{t("paid.part", { sum: figure(one.left) })}</Tag>
  }
  return (
    <Block testId="return-invoices">
      <h2 className="text-xl font-extrabold leading-tight">{t(`which.${kind}`)}</h2><p className="mb-3.5 text-muted-foreground">{t("whichText")}</p>
      <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t(`find.${side}`)} aria-label={t(`find.${side}`)} className="mb-2 h-12 text-base" autoComplete="off" data-testid="invoice-search" />
      <Failed text={failed} />
      {!found ? !failed && <Wait /> : !found.invoices.length ? <p className="py-3 text-muted-foreground" data-testid="no-invoices">{t(search.trim() ? "notFound" : `none.${RETURN_FORMS[kind].source}`)}</p> : (
        <ul className={cn("divide-y", found.of !== query && "opacity-60")}>{found.invoices.map((one) => (
          <li key={one.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-3" data-testid={`invoice-${one.id}`}>
            <Badge name={one.counterpartyName || "?"} />
            <span className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{one.counterpartyName}</b><span className="block text-sm text-muted-foreground">{t(`invoice.${RETURN_FORMS[kind].source}`, { number: shortNumber(one.number), day: day(one.date), count: one.goods })}{one.returned ? ` · ${t("hadReturn")}` : ""}</span></span>
            <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2 max-sm:w-full max-sm:justify-between">{paid(one)}{one.total !== null && <b className="min-w-28 whitespace-nowrap text-right text-lg font-extrabold tabular-nums">{manat(one.total)}</b>}
              <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><Link href={newReturn(kind, one.id)} aria-label={t("chooseOf", { party: one.counterpartyName, number: shortNumber(one.number) })} data-testid={`choose-${one.id}`}>{t("choose")}</Link></Button></span>
          </li>
        ))}</ul>
      )}
    </Block>
  )
}

/** The program's lists of the three documents in one table; which of them — chosen over it. */
function SheetList({ data, may, fresh }: { data: Written; may: readonly ReturnKind[]; fresh: boolean }) {
  const t = useTranslations("erpWork.returns")
  const s = useTranslations("erpWork.returns.sheet")
  const words = useTranslations("erpDocuments")
  const [only, setOnly] = useState<ReturnKind | null>(null)
  const rows = data.documents.filter((one) => !only || one.kind === only)
  const TH = "px-3 py-2.5"
  return (
    <section className="rounded-xl border bg-card" data-testid="returns-sheet">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Pill on={only === null} onPress={() => setOnly(null)} testId="sheet-all">{s("all")}</Pill>
        {RETURN_KINDS.map((kind) => <Pill key={kind} on={only === kind} onPress={() => setOnly(kind)} testId={`sheet-${kind}`}>{words(`kinds.${kind}`)}</Pill>)}
        {only && may.includes(only) && <Button asChild variant="outline" className="ml-auto"><Link href={`${BOOK_PAGES[only]}/new`} data-testid="sheet-create"><Plus className="size-4" aria-hidden /> {words("commands.create")}</Link></Button>}
      </div>
      <div className={cn("overflow-x-auto", !fresh && "opacity-60")}><table className="w-full text-sm">
        <thead><tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground"><th className={TH}>{s("date")}</th><th className={TH}>{s("number")}</th><th className={TH}>{s("kind")}</th><th className={TH}>{s("counterparty")}</th><th className={TH}>{s("source")}</th><th className={cn(TH, "text-right")}>{s("total")}</th><th className={TH}>{s("eqaime")}</th><th className={TH}>{s("confirmed")}</th><th className={TH}>{s("organization")}</th></tr></thead>
        <tbody>{!rows.length && <tr><td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">{t("nothing")}</td></tr>}
          {rows.map((one) => (
            <tr key={one.id} className={cn("border-b last:border-b-0 hover:bg-muted/40", one.state === "marked" && "text-muted-foreground line-through")} data-testid={`sheet-row-${one.id}`}>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums">{documentDateText(one.date)}</td>
              <td className="whitespace-nowrap px-3 py-2"><Link href={`${BOOK_PAGES[one.kind]}/${one.id}`} className={cn("font-semibold hover:underline", GO)}>{one.number}</Link>{one.state === "draft" && <> <Tag>{words("states.draft")}</Tag></>}</td>
              <td className="px-3 py-2">{words(`kinds.${one.kind}`)}</td><td className="px-3 py-2">{one.counterpartyName}</td><td className="whitespace-nowrap px-3 py-2">{one.sourceNumber}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{one.total === null ? "" : figure(one.total)}</td>
              <td className="whitespace-nowrap px-3 py-2">{one.incomingNumber}</td><td className="whitespace-nowrap px-3 py-2 tabular-nums">{one.confirmedOn?.split("-").reverse().join(".") ?? ""}</td><td className="px-3 py-2">{one.legalEntityName}</td>
            </tr>
          ))}</tbody>
      </table></div>
      {data.more && <p className="border-t px-3 py-2.5 text-sm text-muted-foreground">{t("most", { count: data.documents.length })}</p>}
    </section>
  )
}
