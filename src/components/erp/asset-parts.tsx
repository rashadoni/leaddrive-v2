"use client"

/** The pieces the screens of «Оборудование» share (ERP card 047h; the owner's drawing docs/mockups/erp-equipment): the drawing of a thing, the bar «осталось | износ», the years ahead, the questions of how it wears. */
import { useCallback, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, ChevronDown } from "lucide-react"
import { CHOICE, chosen } from "@/components/erp/document-steps"
import { GO, manat } from "@/components/erp/payment-parts"
import { Percent } from "@/components/erp/price-parts"
import { Picture } from "@/components/erp/work-parts"
import { ASSET_KINDS, ASSET_PLACES, PLACE_ACCOUNTS, WEAR_METHODS, type AssetKind, type AssetPlace, type WearMethod, type WearYear } from "@/lib/erp/assets"
import { ASSETS_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { formatFigure } from "@/lib/erp/document-math"
import { monthCase } from "@/lib/erp/month-cases"
import { cn } from "@/lib/utils"

const withOrganization = (address: string, organization?: string, more: Record<string, string> = {}) => {
  const query = new URLSearchParams({ ...more, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString()
  return query ? `${address}?${query}` : address
}
export const assetAddress = (id: string) => `${ASSETS_PAGE}/${encodeURIComponent(id)}`
export const leaveAddress = (id: string) => `${assetAddress(id)}/leave`
export const newAssetAddress = (organization?: string) => withOrganization(`${ASSETS_PAGE}/new`, organization)
export const wearAddress = (month: string, organization?: string) => withOrganization(`${ASSETS_PAGE}/month`, organization, { month })
export const homeAddress = (organization?: string) => withOrganization(ASSETS_PAGE, organization)

/** A month in every case a sentence may need: «за декабрь 2026», «с января 2027»; «2026 dekabrda», «2027 yanvardan». */
export function useMonthWords() {
  const locale = useLocale()
  return useCallback((month: string) => {
    const say = (as: Parameters<typeof monthCase>[2]) => (locale === "az" ? `${month.slice(0, 4)} ${monthCase(locale, month, as)}` : `${monthCase(locale, month, as)} ${month.slice(0, 4)}`)
    return { month: say("name"), of: say("of"), from: say("from"), at: say("at"), whom: say("whom") }
  }, [locale])
}
/** The drawing of what the thing is: public/icons/accounting/asset-<kind>.svg. */
export const AssetPicture = ({ kind, size = "md" }: { kind: AssetKind; size?: "sm" | "md" | "lg" }) => <Picture name={`asset-${kind}`} from="accounting" size={size} />

/** A whole sum of manats for a card and a chart: «56 250 ₼»; the kopecks are said where the thing is opened. */
export const roundManat = (sum: string) => `${formatFigure(String(Math.round(Number(sum))), 0).replace("-", "−")}\u00a0₼`
/** «20.00» → «20», «12.50» → «12,5». */
export const percentText = (percent: string) => String(Number(percent)).replace(".", ",")

export function BackTo({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="assets-back"><ArrowLeft className="size-4" aria-hidden /> {children}</Link>
}

/** What is left of the thing, and what of it has gone into the costs. */
export function WearBar({ cost, worn, left, exact = false, testId }: { cost: string; worn: string; left: string; exact?: boolean; testId?: string }) {
  const t = useTranslations("erpWork.assets")
  const part = Number(cost) > 0 ? Math.max(0, Math.min(100, (Number(left) / Number(cost)) * 100)) : 0
  const say = exact ? manat : roundManat
  return (
    <span className="block" data-testid={testId}>
      <span className="flex h-4 overflow-hidden rounded-full bg-[#efb37c]" aria-hidden><span className="h-full bg-[#2ea160]" style={{ width: `${part}%` }} /></span>
      <span className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-muted-foreground">
        <span>{t("leftOf")} <b className="font-bold tabular-nums text-foreground">{say(left)}</b></span><span className="tabular-nums">{t("wornOf", { sum: say(worn) })}</span>
      </span>
    </span>
  )
}

/** The years as columns: green — what the thing is worth at the end of the year, striped — what the year took. */
export function YearsChart({ years, most, compact = false }: { years: readonly WearYear[]; /** What the tallest column is: what the thing cost. */ most: string; compact?: boolean }) {
  const t = useTranslations("erpWork.assets")
  const tall = compact ? 120 : 150, scale = Number(most) > 0 ? tall / Number(most) : 0
  return (
    <figure data-testid="asset-years">
      <div className="grid items-end gap-2" style={{ gridTemplateColumns: `repeat(${years.length}, minmax(0, 1fr))` }}>
        {years.map((one) => (
          <div key={one.year} className="min-w-0 text-center" data-testid={`year-${one.year}`}>
            <b className="block whitespace-nowrap text-[clamp(0.68rem,2.2cqw,0.9rem)] font-bold tabular-nums">{roundManat(one.left)}</b>
            <span className="mt-1 flex flex-col justify-end" aria-hidden>
              {Number(one.worn) > 0 && <span className="rounded-t-xl" style={{ height: Number(one.worn) * scale, background: "repeating-linear-gradient(135deg,#f6d9bd 0 6px,#fbeadb 6px 12px)" }} />}
              <span className={cn("bg-[#2ea160]", Number(one.worn) > 0 ? "" : "rounded-t-xl")} style={{ height: Math.max(3, Number(one.left) * scale) }} />
            </span>
            <small className="mt-1.5 block text-sm text-muted-foreground">{one.year}</small>
          </div>
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-[4px] bg-[#2ea160]" aria-hidden />{t("atYearEnd")}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-[4px] bg-[#f3cda9]" aria-hidden />{t("yearTook")}</span>
      </figcaption>
    </figure>
  )
}

export function KindChoice({ value, onChange }: { value: AssetKind; onChange: (kind: AssetKind) => void }) {
  const t = useTranslations("erpWork.assets.kinds")
  return (
    <span className="grid grid-cols-3 gap-2 @[34rem]:grid-cols-5" role="group" aria-label={t("ask")}>
      {ASSET_KINDS.map((kind) => (
        <button key={kind} type="button" aria-pressed={value === kind} onClick={() => onChange(kind)} className={cn(chosen(value === kind), "flex-col justify-center gap-2 px-1.5 py-3 text-center")} data-testid={`asset-kind-${kind}`}>
          <AssetPicture kind={kind} /><b className="block w-full break-words text-[0.95rem] font-bold leading-tight">{t(kind)}</b>
        </button>
      ))}
    </span>
  )
}

export function PlaceChoice({ value, onChange }: { value: AssetPlace; onChange: (place: AssetPlace) => void }) {
  const t = useTranslations("erpWork.assets.places")
  return (
    <span className="grid gap-2 @[34rem]:grid-cols-3" role="group" aria-label={t("ask")}>
      {ASSET_PLACES.map((place) => (
        <button key={place} type="button" aria-pressed={value === place} onClick={() => onChange(place)} className={cn(CHOICE, chosen(value === place), "flex-col items-start justify-start gap-0.5 px-3.5 py-3")} data-testid={`asset-place-${place}`}>
          <b className="block font-bold leading-snug">{t(`${place}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`${place}.text`)}</span>
        </button>
      ))}
    </span>
  )
}

export interface Terms { method: WearMethod; percent: string; place: AssetPlace; costAccount: string; itemGroupId: string }
export const NEW_TERMS: Terms = { method: "balance", percent: "20", place: "making", costAccount: "", itemGroupId: "" }
/** What of the terms goes to the server: the account only when it is not the one of the place. */
export const termsBody = ({ costAccount, ...terms }: Terms) => ({ ...terms, ...(costAccount && costAccount !== PLACE_ACCOUNTS[terms.place] ? { costAccount } : {}) })

/** «Сколько процентов за год?», and behind «Для бухгалтера» — how it is counted, the account and the group of products. */
export function WearQuestions({ terms, onChange, accounts, groups }: { terms: Terms; onChange: (terms: Terms) => void; accounts: readonly { code: string; name: string }[]; groups: readonly { id: string; name: string }[] }) {
  const t = useTranslations("erpWork.assets")
  const [open, setOpen] = useState(terms.costAccount !== "" && terms.costAccount !== PLACE_ACCOUNTS[terms.place])
  const put = useCallback((more: Partial<Terms>) => onChange({ ...terms, ...more }), [onChange, terms])
  const own = PLACE_ACCOUNTS[terms.place]
  const field = "h-11 w-full rounded-xl border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  return (
    <>
      <div className="mt-3"><Percent value={terms.percent} least={1} most={100} label={t("percentAsk")} onChange={(percent) => put({ percent })} /></div>
      <p className="mt-2 text-sm text-muted-foreground">{t("percentHint")}</p>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn("mt-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="asset-accountant">
        {t("forAccountant")} <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="mt-2 grid gap-4 @[34rem]:grid-cols-2" data-testid="asset-accountant-fields">
          <div className="grid gap-2 @[34rem]:col-span-2 @[34rem]:grid-cols-2" role="group" aria-label={t("methods.ask")}>
            {WEAR_METHODS.map((method) => (
              <button key={method} type="button" aria-pressed={terms.method === method} onClick={() => put({ method })} className={cn(chosen(terms.method === method), "flex-col items-start gap-0.5 px-3.5 py-3")} data-testid={`asset-method-${method}`}>
                <b className="block font-bold leading-snug">{t(`methods.${method}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`methods.${method}.text`)}</span>
              </button>
            ))}
          </div>
          <label className="block space-y-1.5"><span className="block text-sm font-semibold">{t("expenseAccount")}</span>
            <select className={field} value={terms.costAccount || own} onChange={(event) => put({ costAccount: event.target.value === own ? "" : event.target.value })} data-testid="asset-account">
              {!accounts.some((one) => one.code === own) && <option value={own}>{own}</option>}
              {accounts.map((one) => <option key={one.code} value={one.code}>{one.code} · {one.name}</option>)}
            </select>
          </label>
          {terms.place === "making" && groups.length > 0 && (
            <label className="block space-y-1.5"><span className="block text-sm font-semibold">{t("group")}</span>
              <select className={field} value={terms.itemGroupId} onChange={(event) => put({ itemGroupId: event.target.value })} data-testid="asset-group">
                <option value="">{t("groupAll")}</option>
                {groups.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
    </>
  )
}
