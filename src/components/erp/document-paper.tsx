"use client"

/** What stands beside the steps: the document as the sheet that will be printed, and what the warehouse will hold after it. */
import { Fragment } from "react"
import { useTranslations } from "next-intl"
import { useDocumentContract } from "@/components/erp/document-contract"
import { shown, type DocumentWork } from "@/components/erp/document-state"
import { Block } from "@/components/erp/work-parts"
import { SCALE } from "@/lib/erp/document-math"
import { documentDateText, onlyServices, STOCK_DIRECTION } from "@/lib/erp/documents"
import { sumIn } from "@/components/erp/currency-parts"
import { afterLine, plainQuantity } from "@/lib/erp/warehouse-work"
import { fromUnits } from "@/lib/erp/document-math"
import { cn } from "@/lib/utils"

const Said = ({ children }: { children: string }) => <mark className="rounded bg-[#ffe9d9] px-1 font-semibold text-inherit">{children}</mark>

export function DocumentPaper({ work }: { work: DocumentWork }) {
  const t = useTranslations("erpWork.paper")
  const words = useTranslations("erpDocuments")
  const { kind, card, form, entities, warehouses, figures, totals, lineForm } = work
  const contract = useDocumentContract(work)
  if (!form) return null
  const named = (id: string, written: string | undefined) => (id ? warehouses.find((one) => one.id === id)?.name ?? written ?? "" : "")
  const warehouse = named(form.warehouseId, card?.warehouseName)
  const toWarehouse = named(form.toWarehouseId, card?.toWarehouseName)
  const organization = entities.find((one) => one.id === form.legalEntityId)?.name ?? ""
  const lines = form.lines.filter((line) => line.itemId)
  /** The goods first, then the services, each under a word of its own (card 047p). */
  const apart = work.mixed && lines.some((line) => line.service)
  const inOrder = apart ? [...lines.filter((line) => !line.service), ...lines.filter((line) => line.service)] : lines
  const priced = lineForm === "vat", vat = priced && !work.currency && !work.vatFree
  /** A surplus is priced only when its price is written (rule B-442). */
  const sums = priced || (lineForm === "price" && /[1-9]/.test(totals.total))
  const onTop = form.priceMode === "on_top"
  return (
    <div className="rounded-lg bg-white px-5 py-5 text-[0.82rem] leading-relaxed text-[#26221e] shadow-md ring-1 ring-black/5" data-testid="document-paper">
      <p className="text-[#7a726a]">{[organization, documentDateText(form.date).slice(0, 16)].filter(Boolean).join(" · ")}</p>
      <p className="mb-2 mt-1.5 text-[0.98rem] font-bold leading-snug">{words(`kinds.${kind}`)}{card ? ` ${card.number}` : ""}</p>
      {form.counterpartyName && <p>{t(kind === "sale" ? "buyer" : "supplier")} <Said>{form.counterpartyName}</Said></p>}
      {contract && <p data-testid="paper-contract">{t("contract")} <Said>{contract}</Said></p>}
      {form.withoutWarehouse && <p data-testid="paper-no-warehouse">{t("warehouse")} <Said>{t("notNeeded")}</Said></p>}
      {warehouse && !(work.mixed && onlyServices(kind, lines)) && <p>{t("warehouse")} <Said>{warehouse}</Said>{toWarehouse && <> → <Said>{toWarehouse}</Said></>}</p>}
      {form.basis.trim() && <p>{words("head.basis")}: <Said>{form.basis.trim()}</Said></p>}
      {form.incomingNumber && <p>{words("head.incomingNumber")} <Said>{form.incomingNumber}</Said></p>}
      {work.due && form.counterpartyName && <p data-testid="paper-due">{t("due")} <Said>{work.due.day.split("-").reverse().join(".")}</Said></p>}
      {lines.length === 0 ? <p className="mt-3 border-t border-[#ece7e1] pt-3 text-[#7a726a]">{t(form.operation === "services" ? "emptyService" : "empty")}</p> : (
        <table className="mt-3 w-full border-collapse tabular-nums">
          <tbody>
            {inOrder.slice(0, 14).map((line, index) => {
              const one = figures[form.lines.indexOf(line)]
              const ok = one && !("problem" in one) ? one : null
              return (
                <Fragment key={line.key}>
                {apart && (index === 0 || inOrder[index - 1].service !== line.service) && <tr><td colSpan={3} className="pb-0.5 pt-3 font-bold" data-testid={line.service ? "paper-services" : "paper-goods"}>{t(line.service ? "services" : "goods")}</td></tr>}
                <tr className="border-b border-[#ece7e1] align-top">
                  <td className="py-1.5 pr-2">{line.itemName}</td>
                  <td className="whitespace-nowrap py-1.5 text-right">{ok ? plainQuantity(ok.quantity) : line.quantity} {line.unit}</td>
                  {sums && <td className="whitespace-nowrap py-1.5 pl-2 text-right">{ok ? shown(ok.amount, SCALE.money) : "—"}</td>}
                </tr>
                </Fragment>
              )
            })}
            {lines.length > 14 && <tr><td colSpan={3} className="py-1.5 text-[#7a726a]">{t("moreLines", { count: lines.length - 14 })}</td></tr>}
          </tbody>
        </table>
      )}
      {sums && lines.length > 0 && (
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-1 tabular-nums" data-testid="paper-totals">
          {vat && onTop && <><dt>{t("net")}</dt><dd className="text-right">{shown(totals.amount, SCALE.money)}</dd></>}
          {vat && <><dt>{t(onTop ? "vat" : "vatInside")}</dt><dd className="text-right">{shown(totals.vat, SCALE.money)}</dd></>}
          <dt className="pt-1 text-[0.95rem] font-bold">{t("total")}</dt><dd className="pt-1 text-right text-[0.95rem] font-bold">{work.currency ? sumIn(totals.total, work.currency.code) : `${shown(totals.total, SCALE.money)} ₼`}</dd>
          {work.currency?.manats && <><dt>{t("inManats")}</dt><dd className="text-right" data-testid="paper-manats">{shown(work.currency.manats, SCALE.money)} ₼</dd></>}
        </dl>
      )}
    </div>
  )
}

/** «Anbarda nə dəyişəcək»: a bar for each of the first goods — what is there, and what comes or leaves. */
export function StockChange({ work, held }: { work: DocumentWork; held: (itemId: string) => string | undefined }) {
  const t = useTranslations("erpWork.paper")
  const way = STOCK_DIRECTION[work.kind]
  const lines = (work.form?.lines ?? []).filter((line) => line.itemId && !line.service && held(line.itemId) !== undefined)
  if (!way || !lines.length) return null
  return (
    <Block title={t("change")} className="mt-4" testId="stock-change">
      <ul className="grid gap-3.5">
        {lines.slice(0, 8).map((line) => {
          const { before, after, missing } = afterLine(way, held(line.itemId)!, line.quantity)
          const scale = Number([before, after, 1n].reduce((max, one) => (one > max ? one : max), 1n)) * 1.06
          const width = (units: bigint) => `${Math.max(0, Math.min(100, (Number(units) / scale) * 100))}%`
          return (
            <li key={line.key} className="grid gap-1.5" data-change={line.itemId}>
              <span className="flex justify-between gap-3 text-sm font-semibold"><span className="min-w-0 break-words">{line.itemName}</span>
                <span className={cn("whitespace-nowrap tabular-nums", missing > 0n && "text-destructive")}>{plainQuantity(fromUnits(before, SCALE.quantity))} → {plainQuantity(fromUnits(after, SCALE.quantity))}</span></span>
              <span className="relative block h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
                {way === "in" && <span className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width]" style={{ width: width(after) }} />}
                <span className="absolute inset-y-0 left-0 rounded-full bg-foreground/25 transition-[width]" style={{ width: width(before), ...(way === "in" ? { background: "color-mix(in srgb, currentColor 30%, hsl(var(--card)))" } : {}) }} />
                {way === "out" && <span className={cn("absolute inset-y-0 rounded-r-full transition-[width]", missing > 0n ? "bg-destructive" : "bg-primary")} style={{ left: width(after > 0n ? after : 0n), width: width(before - (after > 0n ? after : 0n)) }} />}
              </span>
            </li>
          )
        })}
      </ul>
      {lines.length > 8 && <p className="mt-3 text-sm text-muted-foreground">{t("moreLines", { count: lines.length - 8 })}</p>}
    </Block>
  )
}
