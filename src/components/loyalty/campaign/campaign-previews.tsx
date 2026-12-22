"use client"

/**
 * What comes out of each step of the campaign's form, drawn beside it as it is typed: the shopper's own first page, a
 * receipt with the lines that count, a hundred boxes with the prizes among them, the poster with the QR.
 */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, CircleSlash, Gift, Plus, QrCode, Store } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PreviewFrame } from "@/components/loyalty/guided/guided"
import { chanceFromPercent, FULL_CHANCE, percentText, productOfLine } from "@/lib/loyalty/campaign/rules"
import { printedOf, type Draft } from "./campaign-draft"
import { WinLanding } from "./win-landing"
import { WIN_WORDS, type WinLocale } from "./win-words"
import "./win-view.css"
import "./campaign-previews.css"

const nothing = () => {}

export function PhonePreview({ draft }: { draft: Draft }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.preview")
  const locale = useLocale() as WinLocale
  const w = WIN_WORDS[locale] ?? WIN_WORDS.az
  const prizes = draft.prizes.map((prize) => prize.name.trim()).filter(Boolean)
  return (
    <PreviewFrame title={t("phone")} text={t("phoneText")} testId="preview-phone">
      <div className="lwp-fit"><div className="lwp-phone" inert aria-hidden>
        <div className="lwp-scale">
          <div className="lw lw-gold">
            <header className="lw-top"><b>{draft.name.trim() || t("noName")}</b><span className="lw-langs"><button type="button" tabIndex={-1} aria-pressed>{locale.toUpperCase()}</button></span></header>
            <WinLanding
              w={w} sms={false} signedIn={false} rules={false} onRules={nothing} onTake={nothing} onSignIn={nothing}
              offer={{ phase: "open", minItems: Number(draft.minItems) || 1, dailyReceipts: Number(draft.dailyReceipts) || 1, startsOn: draft.startsOn, endsOn: draft.endsOn, collectUntil: draft.collectUntil, products: [], prizes: prizes.length > 0 ? prizes : [t("noPrize")] }}
            />
          </div>
        </div>
      </div></div>
    </PreviewFrame>
  )
}

/** A receipt as a store prints it: which lines the system counts, and whether it would pass. */
export function ReceiptPreview({ draft, onAddPrinted, canEdit }: { draft: Draft; onAddPrinted: (text: string, product: number) => void; canEdit: boolean }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.preview")
  const [line, setLine] = useState("")
  const needed = Math.max(1, Number(draft.minItems) || 1)
  const products = draft.products.map((row, index) => ({ id: String(index), name: row.name.trim(), printed: printedOf(row) })).filter((row) => row.name)
  const shown = products.slice(0, Math.min(3, needed))
  const lines = shown.map((product, index) => ({ text: (product.printed[0] ?? product.name).toLocaleUpperCase("az"), count: Math.floor(needed / shown.length) + (index < needed % shown.length ? 1 : 0) }))
  const known = line.trim() ? productOfLine(line, products) : null
  const store = draft.stores.find((row) => row.name.trim())?.name.trim() || t("store")
  return (
    <PreviewFrame title={t("receipt")} text={t("receiptText")} testId="preview-receipt">
      <div className="lwp-receipt" aria-hidden>
        <p className="lwp-store">{store}</p>
        <ul>
          {lines.length > 0 ? lines.map((row) => <li key={row.text} className="is-counted"><Check /><span>{row.text}</span><b>×{row.count}</b></li>) : <li className="is-empty"><span>{t("noProduct")}</span><b>×{needed}</b></li>}
          <li><i /><span>{t("other")}</span><b>×1</b></li>
        </ul>
        <p className={`lwp-stamp ${lines.length > 0 ? "is-ok" : ""}`}>{lines.length > 0 ? <><Check /> {t("passes", { count: needed })}</> : t("passesEmpty", { count: needed })}</p>
      </div>
      {products.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <label htmlFor="try-line" className="text-sm font-semibold">{t("try")}</label>
          <p className="mb-2 mt-0.5 text-sm leading-5 text-muted-foreground">{t("tryText")}</p>
          <Input id="try-line" value={line} maxLength={80} placeholder={t("tryExample")} onChange={(event) => setLine(event.target.value)} className="bg-card font-mono" data-testid="try-line" />
          {line.trim() && (known !== null ? (
            <p className="mt-2 flex items-start gap-1.5 text-sm font-medium text-emerald-800 dark:text-emerald-300" role="status" data-testid="try-known"><Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{t("tryKnown", { name: products.find((row) => row.id === known)?.name ?? "" })}</p>
          ) : (
            <div className="mt-2" role="status" data-testid="try-unknown">
              <p className="flex items-start gap-1.5 text-sm font-medium text-amber-900 dark:text-amber-200"><CircleSlash className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{t("tryUnknown")}</p>
              {canEdit && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {products.slice(0, 4).map((product) => (
                    <Button key={product.id} type="button" size="sm" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left" onClick={() => onAddPrinted(line.trim(), Number(product.id))} data-testid="try-add"><Plus /> {t("tryAdd", { name: product.name })}</Button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </PreviewFrame>
  )
}

/** Told apart by lightness as well as by hue; a seventh prize and on share the last one. */
export const PRIZE_COLORS = ["#ea580c", "#0f766e", "#f5b301", "#9f1239", "#65a30d", "#7c5e3c", "#a8a29e"]
export const prizeColor = (index: number) => PRIZE_COLORS[Math.min(index, PRIZE_COLORS.length - 1)]
/** The prize's own colour, with a picture that is read on it: dark on the light ones. */
export function PrizeTile({ index, large = false }: { index: number; large?: boolean }) {
  const color = prizeColor(index)
  return <span className={`grid shrink-0 place-items-center ${large ? "h-11 w-11 rounded-xl" : "h-8 w-8 rounded-lg"}`} style={{ backgroundColor: color, color: color === "#f5b301" || color === "#a8a29e" ? "#1b1404" : "#fff" }} aria-hidden><Gift className={large ? "h-[22px] w-[22px]" : "h-4 w-4"} /></span>
}

/** «Hər 100 qəbzdən»: a hundred boxes, the winning ones in the prize's colour. */
export function OddsPreview({ draft }: { draft: Draft }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.preview")
  const locale = useLocale()
  const rows = draft.prizes.map((row, index) => ({ index, name: row.name.trim() || t("prizeNo", { count: index + 1 }), chance: chanceFromPercent(row.chance) ?? 0 })).filter((row) => row.chance > 0)
  const sum = rows.reduce((total, row) => total + row.chance, 0)
  const over = sum > FULL_CHANCE
  // Whole boxes only: each prize takes its whole percents, what is left over goes to the largest remainders.
  const whole = rows.map((row) => ({ ...row, boxes: Math.floor(row.chance / 100), rest: row.chance % 100 }))
  const spare = Math.min(100, Math.round(sum / 100)) - whole.reduce((total, row) => total + row.boxes, 0)
  for (const row of [...whole].sort((a, b) => b.rest - a.rest).slice(0, Math.max(0, spare))) row.boxes += 1
  const boxes = whole.flatMap((row) => Array<number>(row.boxes).fill(row.index)).slice(0, 100)
  return (
    <PreviewFrame title={t("odds")} text={t("oddsText")} testId="preview-odds">
      <div className="grid grid-cols-10 gap-1.5" role="img" aria-label={t("oddsAlt", { wins: percentText(Math.min(sum, FULL_CHANCE), locale) })}>
        {Array.from({ length: 100 }, (_, index) => (
          <span key={index} data-win={boxes[index] === undefined ? undefined : ""} className="aspect-square rounded-[5px] border border-stone-300 bg-card transition-colors duration-200 dark:border-stone-700" style={boxes[index] === undefined ? undefined : { backgroundColor: prizeColor(boxes[index]), borderColor: prizeColor(boxes[index]) }} />
        ))}
      </div>
      <ul className="mt-4 space-y-2 text-sm">
        {rows.map((row) => (
          <li key={row.index} className="flex items-start gap-2.5">
            <span className="mt-0.5 h-4 w-4 shrink-0 rounded" style={{ backgroundColor: prizeColor(row.index) }} aria-hidden />
            <span className="min-w-0 flex-1 break-words font-medium">{row.name}</span>
            <span className="shrink-0 tabular-nums">{row.chance >= 100 ? t("ofHundred", { count: percentText(row.chance, locale) }) : t("oneOf", { count: Math.round(FULL_CHANCE / row.chance) })}</span>
          </li>
        ))}
        <li className="flex items-start gap-2.5 text-muted-foreground" data-testid="chance-sum">
          <span className="mt-0.5 h-4 w-4 shrink-0 rounded border border-stone-300 bg-card dark:border-stone-700" aria-hidden />
          {over ? <span className="font-medium text-red-700 dark:text-red-300">{t("over")}</span> : <><span className="flex-1">{t("empty")}</span><span className="tabular-nums">{t("ofHundred", { count: percentText(FULL_CHANCE - sum, locale) })}</span></>}
        </li>
      </ul>
    </PreviewFrame>
  )
}

/** The sheet that hangs in the store. */
export function PosterPreview({ draft, qr }: { draft: Draft; qr: string | null }) {
  const t = useTranslations("slice2.loyaltyCampaigns.guide.preview")
  const locale = useLocale() as WinLocale
  const w = WIN_WORDS[locale] ?? WIN_WORDS.az
  const stores = draft.stores.map((row) => row.name.trim()).filter(Boolean)
  return (
    <PreviewFrame title={t("poster")} text={stores.length > 0 ? t("posterStores", { count: stores.length }) : t("posterOne")} testId="preview-poster">
      <div className={`lwp-fit ${stores.length > 1 ? "lwp-posters" : ""}`} aria-hidden>
        <div className="lwp-poster">
          <p className="lwp-poster-name">{draft.name.trim() || t("noName")}</p>
          <p className="lwp-poster-head">{w.headline(Number(draft.minItems) || 1)}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made by the server */}
          {qr ? <img src={qr} alt="" /> : <span className="lwp-poster-qr"><QrCode strokeWidth={1.4} /></span>}
          <p className="lwp-poster-scan">{t("scan")}</p>
          <p className="lwp-poster-store"><Store /> {stores[0] ?? t("allStores")}</p>
        </div>
      </div>
      {stores.length > 1 && <p className="mt-6 text-sm text-muted-foreground">{t("posterMore", { count: stores.length - 1 })}</p>}
    </PreviewFrame>
  )
}
