"use client"

/**
 * «Счета-фактуры на аванс» (ERP card 035, rule C-06b): the money that came ahead in a month, each payment with the VAT its document will
 * charge, and one press that makes the documents. The simple look says by a tag where the payment has charged its VAT already;
 * «Cədvəl» is the program's own form.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2 } from "lucide-react"
import { entriesAddress } from "@/components/erp/document-entries"
import { useGlance } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, Block, BLOCK, LookSwitch, Picture, Tag, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { AdvanceInvoiceRow, AdvanceInvoices } from "@/lib/erp/advance-invoices-store"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { BOOK_PAGES } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"

const PAGE = "/advance-invoices"
const figure = (text: string) => formatFigure(text, SCALE.money)
interface Answer extends AdvanceInvoices { from: string; to: string; legalEntityId: string; legalEntities: { id: string; name: string }[]; mayWrite: boolean }
interface Period { from: string; to: string; organization: string; document?: string }

export function AdvanceInvoicesPage({ document }: { /** One of the documents: its month is opened. */ document?: string }) {
  const t = useTranslations("erpWork.advanceInvoices")
  const table = useTranslations("erpWork.advanceInvoices.sheet")
  const problemText = useErpProblem()
  const guide = useScreenGuide("advanceInvoices")
  const [look, setLook] = useLook()
  const nameOf = useGlance()
  const query = useSearchParams()
  const [asked, setAsked] = useState<Partial<Period>>({ ...(query?.get("from") ? { from: query.get("from")! } : {}), ...(query?.get("to") ? { to: query.get("to")! } : {}), ...(query?.get("organization") ? { organization: query.get("organization")! } : {}), ...(document ? { document } : {}) })
  const [data, setData] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<number | null>(null)
  const words = new URLSearchParams(asked as Record<string, string>).toString()
  const read = useCallback(() => erpRequest<Answer>(`${PAGE}${words ? `?${words}` : ""}`), [words])
  useEffect(() => {
    let live = true
    read().then((answer) => { if (live) { setData(answer); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [read, problemText])
  const press = async (run: () => Promise<number | null>) => {
    setBusy(true)
    setFailed("")
    try {
      const count = await run()
      setData(await read())
      setMade(count)
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  const make = () => press(async () => (await erpRequest<{ made: number }>(PAGE, { method: "POST", body: { from: data!.from, to: data!.to, organization: data!.legalEntityId } })).made)
  const drop = (id: string) => press(async () => { await erpRequest(`${PAGE}/${encodeURIComponent(id)}`, { method: "DELETE" }); return null })
  const change = (patch: Partial<Period>) => { setMade(null); setAsked({ from: data?.from ?? "", to: data?.to ?? "", organization: data?.legalEntityId ?? "", ...patch }) }
  const waiting = data?.rows.filter((row) => !row.document) ?? []
  const place = (row: AdvanceInvoiceRow) => ({ ...row.payment, incomingNumber: "", dueDate: null })
  const sheet = look === "sheet"
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="advance-invoices">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/accounting/bank" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
        {look && <LookSwitch look={look} onChange={setLook} />}
      </div>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="vat" size="lg" />
        <div className="min-w-0 flex-1 basis-56"><h1 className="text-3xl font-extrabold leading-tight">{t("title")}</h1><p className="text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div>
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="advance-invoices-failed">{failed}</p>}
      {made !== null && <p className="flex items-center gap-3 rounded-2xl bg-emerald-600/12 px-4 py-3.5 font-semibold text-emerald-800 dark:text-emerald-300" role="status" data-testid="advance-invoices-made"><Check className="size-5 shrink-0" aria-hidden />{t("made", { count: made })}</p>}
      {!data ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("title")} /></div> : (
        <Block>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium">{t("from")}<Input type="date" value={data.from} max={data.to} onChange={(event) => event.target.value && change({ from: event.target.value })} className="mt-1.5 h-10 w-40 tabular-nums" data-testid="advance-from" /></label>
            <label className="text-sm font-medium">{t("to")}<Input type="date" value={data.to} min={data.from} onChange={(event) => event.target.value && change({ to: event.target.value })} className="mt-1.5 h-10 w-40 tabular-nums" data-testid="advance-to" /></label>
            {data.legalEntities.length > 1 && <label className="text-sm font-medium">{table("organization")}<select value={data.legalEntityId} onChange={(event) => change({ organization: event.target.value })} className="mt-1.5 block h-10 rounded-lg border border-input bg-background px-3 text-sm" data-testid="advance-organization">{data.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>}
          </div>
          {!data.rows.length ? <p className="rounded-2xl bg-muted/60 p-5 text-center text-muted-foreground" data-testid="advance-invoices-empty">{t("empty")}</p> : sheet ? (
            <div className="overflow-x-auto"><table className="w-full min-w-[60rem] text-sm" data-testid="advance-table">
              <thead><tr className="border-b text-left text-muted-foreground">{(["counterparty", "contract", "amount", "rate", "vat", "basis", "document", "date"] as const).map((one) => <th key={one} className={cn("px-2 py-2 font-medium", (one === "amount" || one === "vat") && "text-right")}>{table(one)}</th>)}</tr></thead>
              <tbody>{data.rows.map((row) => (
                <tr key={row.payment.id} className="border-b" data-testid={`advance-row-${row.payment.id}`}>
                  <td className="px-2 py-2">{row.counterpartyName}</td><td className="px-2 py-2">{row.contractName}</td><td className="px-2 py-2 text-right tabular-nums">{figure(row.amount)}</td><td className="px-2 py-2">{row.vatRate === "18" ? "18/118" : row.vatRate === "0" ? "0%" : table("noVat")}</td><td className="px-2 py-2 text-right tabular-nums">{figure(row.vat)}</td>
                  <td className="px-2 py-2"><Link href={`${BOOK_PAGES[row.payment.kind]}/${row.payment.id}`} className="text-orange-800 hover:underline dark:text-orange-300">{row.payment.number}</Link></td>
                  <td className="px-2 py-2">{row.document && <Link href={entriesAddress(row.document.id)} className="text-orange-800 hover:underline dark:text-orange-300">{row.document.number}</Link>}</td><td className="px-2 py-2 tabular-nums">{row.payment.date.slice(0, 10).split("-").reverse().join(".")}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr className="font-semibold"><td className="px-2 py-2.5" colSpan={2}>{table("total")}</td><td className="px-2 py-2.5 text-right tabular-nums">{figure(data.total)}</td><td /><td className="px-2 py-2.5 text-right tabular-nums">{figure(data.vat)}</td><td colSpan={3} /></tr></tfoot>
            </table><p className="mt-2 text-sm text-muted-foreground">{table("numbering")}</p></div>
          ) : (
            <ul className="grid grid-cols-1 gap-2.5">{data.rows.map((row) => (
              <li key={row.payment.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl bg-muted/60 p-3.5" data-testid={`advance-row-${row.payment.id}`}>
                <Badge name={row.counterpartyName} round size="sm" />
                <span className="min-w-0 flex-1 basis-52"><b className="block break-words leading-snug">{row.counterpartyName}</b><Link href={`${BOOK_PAGES[row.payment.kind]}/${row.payment.id}`} className="text-sm text-orange-800 hover:underline dark:text-orange-300">{nameOf(place(row))}</Link></span>
                {row.document ? <Tag tone="good">{t("ready")}</Tag> : row.charged && <Tag tone="hot" testId={`advance-charged-${row.payment.id}`}>{t("charged")}</Tag>}
                <span className="ml-auto text-right"><b className="block whitespace-nowrap tabular-nums">{figure(row.amount)} ₼</b><span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{t("vatOf", { sum: figure(row.vat) })}</span></span>
                {row.document && <span className="flex w-full flex-wrap items-center gap-2 border-t pt-2 text-sm"><Link href={entriesAddress(row.document.id)} className="font-semibold text-orange-800 hover:underline dark:text-orange-300">{t("written")}</Link>{data.mayWrite && <Button variant="ghost" size="sm" className="min-h-9 text-muted-foreground" disabled={busy} onClick={() => void drop(row.document!.id)} data-testid={`advance-drop-${row.payment.id}`}>{t("drop")}</Button>}</span>}
              </li>
            ))}</ul>
          )}
          {data.rows.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2.5">
              {data.mayWrite && <Button className="min-h-11 rounded-full px-7 text-base max-sm:w-full" disabled={busy || !waiting.length} onClick={() => void make()} data-testid="advance-make">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{sheet ? table("make") : waiting.length ? t("make", { count: waiting.length }) : t("allMade")}</Button>}
              <span className="text-sm text-muted-foreground" data-testid="advance-sums">{t("sums", { sum: figure(data.total), vat: figure(data.vat) })}</span>
            </div>
          )}
          {!sheet && waiting.some((row) => row.charged) && <p className="mt-3 rounded-2xl bg-primary/10 px-4 py-3 text-sm leading-snug" data-testid="advance-twice">{t("twice")}</p>}
        </Block>
      )}
    </div>
  )
}
