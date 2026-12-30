"use client"

/**
 * A written document as text (the owner's mock-up docs/mockups/erp-ux): what happened in a sentence, the goods with what
 * each did to the warehouse, what is made on its basis. «Dəyiş» opens the steps; the rest of the program's commands
 * (rule D-1.1) stands under «Daha çox».
 */
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, Loader2, Network, Pencil, Trash2, Undo2 } from "lucide-react"
import { DocumentRefusal } from "@/components/erp/document-refusal"
import { DocumentAccountsBlock } from "@/components/erp/document-accounts"
import { EntriesOfDocument } from "@/components/erp/document-entries"
import { EqaimeOfDocument } from "@/components/erp/document-eqaime"
import { CostBeside, CostOfDocument } from "@/components/erp/document-cost"
import { DocumentPaper } from "@/components/erp/document-paper"
import { CountDifference, CountedGoods } from "@/components/erp/document-count"
import { EqaimeNumber } from "@/components/erp/document-steps"
import type { DocumentWork } from "@/components/erp/document-state"
import { rateText } from "@/components/erp/currency-parts"
import { AdvanceTaken } from "@/components/erp/document-advances"
import { InManats, ofCard } from "@/components/erp/document-currency"
import { LABELS_PAGE } from "@/components/erp/labels"
import { newLandedAddress, WAY_PICTURE } from "@/components/erp/landed-parts"
import { DearerOfReceipt } from "@/components/erp/sale-prices"
import { LinkedDocuments } from "@/components/erp/linked-documents"
import { useMayPay, useMayWriteKind, useMayWriteOff } from "@/components/erp/use-may-write"
import { writeoffOf } from "@/components/erp/vat-writeoff-state"
import { PrintCommand } from "@/components/erp/print-parts"
import { Badge, Block, BLOCK, KIND_PICTURE, Picture, Tag, Tile, useDays, useDocumentSaying } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { isForeign, signOf } from "@/lib/erp/currency"
import { DOCUMENT_PAGES, documentDateText, onlyServices, paymentsOf, returnsOf, STOCK_DIRECTION, WITH_COUNTERPARTY } from "@/lib/erp/documents"
import { LANDED_WAYS } from "@/lib/erp/landed"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

export function DocumentText({ work, fresh, onEdit }: { work: DocumentWork; /** It was posted a moment ago, here. */ fresh: boolean; onEdit: () => void }) {
  const t = useTranslations("erpWork.text")
  const words = useTranslations("erpDocuments")
  const mixedWords = useTranslations("erpWork.mixed")
  const kindWords = useTranslations(`erpWork.kinds.${work.kind}`)
  const { moment } = useDays()
  const say = useDocumentSaying()
  const { kind, card, commands, busy, failed, posted, marked, counting, pressOn, basedOn } = work
  const mayPay = useMayPay()
  const mayWriteOff = useMayWriteOff()
  const mayWrite = useMayWriteKind()
  const [more, setMore] = useState(false)
  const [linked, setLinked] = useState(false)
  const [numbering, setNumbering] = useState(false)
  // Pressed far down a long shelf, the page would open in its middle: what came of it stands at the top.
  const page = useRef<HTMLDivElement>(null)
  useEffect(() => { if (fresh && (page.current?.getBoundingClientRect().top ?? 0) < 0) page.current?.scrollIntoView?.({ block: "start" }) }, [fresh])
  if (!card) return null
  const way = STOCK_DIRECTION[kind]
  /** Services alone, or both in one document (card 047p). */
  const alone = work.mixed && onlyServices(kind, card.lines), both = work.mixed && !alone && card.lines.some((line) => line.service)
  const mayEdit = commands.includes("write")
  const wrote = posted && work.accountsOpen && kind !== "stocktaking"
  const needsNumber = posted && WITH_COUNTERPARTY.includes(kind) && !card.incomingNumber && /** A supplier abroad writes no e-qaimə. */ !isForeign(card.currency)
  // What a count makes stands in «Fərqi bağlayaq», each with what it is for.
  const making = commands.includes("basedOn") && !counting ? card.basedOn : []
  const payments = mayPay ? paymentsOf(kind, card.id, card.currency) : []
  // What follows an invoice: the goods of an act of services do not come back.
  const returns = work.services || alone || !commands.includes("write") ? [] : returnsOf(kind, card.id, card.currency).filter((one) => mayWrite(one.kind))
  /** «Списание НДС»: the VAT of this receipt the accountant decides not to take (card 040a, rule P-13). */
  const writesOff = kind === "receipt" && mayWriteOff && !card.vatInCost && card.lines.some((line) => /[1-9]/.test(line.vat ?? ""))
  /** Duty and carriage make its goods dearer (card 047k). */
  const landed = kind === "receipt" && !work.services && !alone && mayWriteOff && card.lines.length > 0 ? LANDED_WAYS : []
  /** What has come needs labels (card 047e, rule B-616). */
  const labels = (kind === "receipt" || kind === "surplus") && !work.services && !alone && commands.includes("write") && card.lines.length > 0
  /** Of a contract in currency: what is owed in it and what the goods are worth in manats (card 047j). */
  const inCurrency = card.sums === false ? null : ofCard(card)
  const quiet = commands.filter((one) => one === "unpost" || one === "mark" || one === "unmark")
  return (
    <div ref={page} className="@container scroll-mt-20" data-testid="document-text">
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="min-w-0 space-y-4">
          {fresh && posted && (
            <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-emerald-600/12 p-4 md:p-5" role="status" data-testid="document-done">
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span>
              <div className="min-w-0 flex-1"><p className="text-xl font-extrabold leading-tight">{work.services ? t("serviceDone") : alone ? mixedWords("done") : kindWords("done")}</p><p className="text-sm text-muted-foreground">{t("doneText", { number: card.number })}{both ? ` ${mixedWords(kind === "sale" ? "doneSale" : "doneReceipt")}` : ""}</p></div>
              <div className="flex flex-wrap gap-2 max-sm:w-full">
                {/* Made from a count, it leads back there: the other side of the difference may still be open. */}
                <Button asChild variant="outline" className="min-h-11 max-sm:flex-1">{card.stocktaking
                  ? <Link href={`${DOCUMENT_PAGES.stocktaking}/${card.stocktaking.id}`} data-testid="done-to-count">{t("toCount")}</Link>
                  : <Link href={`${DOCUMENT_PAGES[kind]}/new${work.services ? "?operation=services" : ""}`} data-testid="done-another">{work.services ? t("serviceAnother") : kindWords("another")}</Link>}</Button>
                <Button asChild variant="ghost" className="min-h-11 max-sm:flex-1"><Link href="/warehouse">{t("toPanel")}</Link></Button>
              </div>
            </div>
          )}
          {counting && posted && <CountDifference work={work} />}
          <section className={BLOCK}>
            <div className="mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-2">
              <Picture name={work.services ? "accounting/fee" : KIND_PICTURE[kind]} />
              <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-5rem)]">
                <h1 className={cn("text-2xl font-extrabold leading-tight", marked && "text-muted-foreground line-through")} data-testid="document-said">{work.services ? t("serviceSaid", { party: card.counterpartyName ?? "" }) : say({ ...card, count: card.lines.length, services: card.lines.filter((line) => line.service).length })}</h1>
                <p className="text-sm text-muted-foreground">{words(`kinds.${kind}`)} {card.number} · {moment(card.date)}</p>
              </div>
              <Tag tone={posted ? "good" : marked ? "bad" : "plain"} testId="document-state">{words(`states.${card.state}`)}</Tag>
            </div>
            <DocumentRefusal text={failed} invoiceId={card.invoice?.id} className="mb-3 rounded-xl px-4 py-3" />
            {marked && <p className="mb-3 rounded-xl bg-muted/60 px-4 py-3 text-muted-foreground" data-testid="document-marked">{words("markedHint")}</p>}
            {needsNumber && mayEdit && (
              <div className="mb-3 rounded-2xl bg-primary/8 p-3.5" data-testid="needs-eqaime">
                {numbering ? <EqaimeNumber work={work} onDone={() => setNumbering(false)} /> : (
                  <div className="flex flex-wrap items-center gap-3.5">
                    <Picture name="eqaime" size="sm" />
                    <div className="min-w-0 flex-1"><p className="font-bold leading-snug">{t("noNumber")}</p><p className="text-sm text-muted-foreground">{t("noNumberText")}</p></div>
                    <Button className="min-h-11 max-sm:w-full" onClick={() => setNumbering(true)} data-testid="write-eqaime">{t("writeNumber")}</Button>
                  </div>
                )}
              </div>
            )}
            {counting ? <CountedGoods work={work} /> : <ul className="divide-y" data-testid="document-goods">
              {card.lines.map((line) => (
                <li key={line.lineNo} className="flex items-center gap-3 py-2.5">
                  {line.service && work.mixed ? <Picture name="fee" from="accounting" size="sm" /> : <Badge name={line.itemName || "?"} size="sm" />}
                  <span className="min-w-0 flex-1"><span className="block break-words font-semibold leading-snug">{line.itemName}</span><span className="block text-sm text-muted-foreground">{line.service && work.mixed ? (line.intoPrice ? mixedWords("places.goods") : [mixedWords("service"), line.costAccount, line.costItemName].filter(Boolean).join(" · ")) : work.services ? [line.costAccount, line.costItemName].filter(Boolean).join(" · ") : line.warehouseName || card.warehouseName}{card.toWarehouseName ? ` → ${card.toWarehouseName}` : ""}</span></span>
                  <b className={cn("whitespace-nowrap text-lg tabular-nums", posted && kind !== "transfer" && !line.service && (way === "in" ? "text-emerald-700 dark:text-emerald-300" : way === "out" ? "text-orange-800 dark:text-orange-300" : ""))}>
                    {posted && kind !== "transfer" && !work.services && !line.service ? (way === "in" ? "+" : way === "out" ? "−" : "") : ""}{plainQuantity(line.quantity)} {line.unit}
                  </b>
                </li>
              ))}
              {!card.lines.length && <li className="py-3 text-muted-foreground">{words("lines.empty")}</li>}
            </ul>}
            {inCurrency && <div className="mt-3"><InManats {...inCurrency} testId="document-in-manats" /><p className="mt-2 text-sm text-muted-foreground" data-testid="document-at-rate">{t("atRate", { rate: `1 ${signOf(inCurrency.code)} = ${rateText(card.rate)} ₼` })}</p></div>}
            {posted && <AdvanceTaken advances={card.advances ?? []} kind={kind} total={inCurrency?.sum ?? card.totals.total} currency={inCurrency?.code} />}
            {(card.comment || card.basis || card.eqaimeEntry || card.stocktaking) && (
              <div className="mt-2 space-y-1 border-t pt-3 text-sm text-muted-foreground">
                {card.stocktaking && <p className="text-base"><Link href={`${DOCUMENT_PAGES.stocktaking}/${card.stocktaking.id}`} className="font-semibold text-primary hover:underline" data-testid="document-of-count">{t("byCount", { number: card.stocktaking.number })}</Link></p>}
                {card.basis && <p className="text-base text-foreground" data-testid="document-basis">{words("head.basis")}: {card.basis}</p>}
                {card.comment && <p className="text-base text-foreground">{card.comment}</p>}
                {card.eqaimeEntry && card.incomingNumber && <p data-testid="document-eqaime-entry">{words("head.eqaimeEntry", { name: card.eqaimeEntry.authorName, at: documentDateText(card.eqaimeEntry.at).slice(0, 16) })}</p>}
              </div>
            )}
            <div className="mt-5 flex flex-wrap items-center gap-2.5" data-testid="document-commands">
              {mayEdit && !marked && <Button variant="outline" className="min-h-11 px-6 text-base" onClick={onEdit} disabled={busy} data-testid="document-edit"><Pencil className="size-4" aria-hidden /> {t("edit")}</Button>}
              {!marked && <PrintCommand kind={kind} id={card.id} operation={card.operation} tall />}
              <Button variant="ghost" className="min-h-11 px-5 text-base text-orange-800 dark:text-orange-300" aria-expanded={more} onClick={() => setMore((open) => !open)} data-testid="document-more">{t("more")} <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} aria-hidden /></Button>
              {busy && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={words("loading")} />}
              {mayEdit && posted && <p className="min-w-0 basis-full text-sm text-muted-foreground" data-testid="edit-means">{t(counting ? "editCount" : "editMeans")}</p>}
            </div>
            {more && (
              <div className="mt-3 rounded-2xl bg-muted/60 p-3.5" data-testid="document-quiet">
                <div className="flex flex-wrap gap-2">
                  {quiet.map((one) => (
                    <Button key={one} variant="outline" className="min-h-10" onClick={() => void pressOn(one as "unpost" | "mark" | "unmark")} disabled={busy} data-testid={`command-${one}`}>
                      {one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}
                    </Button>
                  ))}
                  <Button variant="outline" className="min-h-10" aria-expanded={linked} onClick={() => setLinked((open) => !open)} data-testid="command-linked"><Network className="size-4" aria-hidden /> {words("commands.linked")}</Button>
                </div>
                {commands.includes("unpost") && <p className="mt-3 text-sm text-muted-foreground">{t("unpostText")}</p>}
              </div>
            )}
          </section>
          {/* Posted, it says what it wrote (rule D-1.1); a count writes nothing. */}
          {wrote && <EntriesOfDocument id={card.id} version={card.updatedAt} />}
          <CostOfDocument card={card} />
          {linked && <LinkedDocuments kind={kind} id={card.id} version={card.updatedAt} onClose={() => setLinked(false)} />}
          {(making.length > 0 || payments.length > 0 || returns.length > 0 || writesOff || labels || landed.length > 0) && posted && (
            <Block title={t("basedOn")} testId="based-on" className="@container">
              <div className="grid gap-2.5 @[34rem]:grid-cols-2">
                {payments.map((one) => <Tile key={one.kind} picture={KIND_PICTURE[one.kind]} name={t(one.kind === "cash_in" ? "make.paidCash" : one.kind === "bank_in" ? "make.paid" : "make.pay")} text={t("wholeInvoice")} href={one.href} testId={`based-on-${one.kind}`} />)}
                {making.map((target) => <Tile key={target} picture={KIND_PICTURE[target]} name={t(`make.${target}`)} text={t("linesGo")} onPress={() => void basedOn(target)} testId={`based-on-${target}`} />)}
                {returns.map((one) => <Tile key={one.kind} picture={KIND_PICTURE[one.kind]} name={t(`make.${one.kind}`)} text={t(one.kind === "receipt_correction" ? "newPrice" : "howMuchBack")} href={one.href} testId={`based-on-${one.kind}`} />)}
                {labels && <Tile picture="label" name={t("make.labels")} text={t("labelsText")} href={`${LABELS_PAGE}?document=${encodeURIComponent(card.id)}`} testId="based-on-labels" />}
                {landed.map((way) => <Tile key={way} picture={WAY_PICTURE[way]} from="accounting" name={t(`make.landed_${way}`)} text={t("intoPrice")} href={newLandedAddress(way, card.legalEntityId, card.id)} testId={`based-on-landed-${way}`} />)}
                {kind === "receipt" && <DearerOfReceipt itemIds={card.lines.map((line) => line.itemId)} />}
                {writesOff && <Tile picture={KIND_PICTURE.vat_writeoff} name={t("make.vat_writeoff")} text={t("vatOff")} href={writeoffOf(card.id)} testId="based-on-vat_writeoff" />}
              </div>
            </Block>
          )}
          <EqaimeOfDocument card={card} />
          {/* Not posted, it says which accounts it would take (rule A-46). */}
          {!wrote && <DocumentAccountsBlock work={work} />}
        </div>
        <aside className="min-w-0"><DocumentPaper work={work} /><CostBeside card={card} /></aside>
      </div>
    </div>
  )
}
