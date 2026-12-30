"use client"

/**
 * The pieces the screens of «Склад» are put together from (the owner's mock-up docs/mockups/erp-ux, in the language of
 * «Kadr uçotu»): a drawing on white, a badge of a name, a tile of one job, the bar of what is where, the two-look
 * switch. A new screen takes them from here.
 */
import { useCallback, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check } from "lucide-react"
import { hueOf, initialsOf } from "@/lib/erp/warehouse-work"
import type { BookKind, StockKind } from "@/lib/erp/documents"
import { cn } from "@/lib/utils"
import { Hint } from "@/components/hint"

/** The drawing of a document's kind: `public/icons/warehouse/<name>.svg`, or of the folder it names. */
export const KIND_PICTURE: Record<BookKind, string> = {
  receipt: "receive", sale: "sale", transfer: "transfer", surplus: "surplus", writeoff: "writeoff", requisition: "own", opening: "opening", stocktaking: "count", operation: "reversal", advance_invoice: "vat",
  bank_in: "accounting/in", bank_out: "accounting/pay", cash_in: "accounting/cash", cash_out: "accounting/cash", debt_adjustment: "accounting/swap", reconciliation: "documents/signed", vat_offset: "accounting/tax",
  customer_return: "receive", supplier_return: "transfer", receipt_correction: "cost", vat_writeoff: "writeoff", opening_balance: "opening", settlement: "draft", month_operation: "count", production: "production", asset_in: "accounting/asset-machine", asset_out: "writeoff", expense_report: "accounting/accountable", landed_cost: "accounting/customs",
}
const PICTURE = { sm: ["size-10 rounded-xl", 28], md: ["size-13 rounded-2xl", 36], lg: ["size-16 rounded-[1.15rem]", 46] } as const

export type PictureFolder = "warehouse" | "modules" | "kabinet" | "documents" | "accounting"
/** The drawing stands on white in the dark theme too: its dark blue would be lost there. */
export function Picture({ name, size = "md", from = "warehouse" }: { name: string; size?: keyof typeof PICTURE; from?: PictureFolder }) {
  const [box, px] = PICTURE[size]
  return (
    <span className={cn("grid shrink-0 place-items-center bg-white shadow-sm", box)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/icons/${name.includes("/") ? name : `${from}/${name}`}.svg`} alt="" width={px} height={px} />
    </span>
  )
}

/** Warm, light grounds with dark letters: they read in both themes. */
const GROUNDS = ["bg-[#ffd3ab]", "bg-[#bfe8d9]", "bg-[#cfe3fb]", "bg-[#ffe39b]", "bg-[#f6cfd0]", "bg-[#dfe6b4]"]
export function Badge({ name, round = false, size = "md" }: { name: string; /** A company; goods stand on a square. */ round?: boolean; size?: "sm" | "md" }) {
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center font-bold text-[#26221e]", size === "sm" ? "size-10 text-sm" : "size-11 text-[0.95rem]", round ? "rounded-full" : "rounded-xl", GROUNDS[hueOf(name, GROUNDS.length)])}>
      {initialsOf(name)}
    </span>
  )
}

export const BLOCK = "rounded-2xl border bg-card p-4 shadow-xs md:p-5"
export function Block({ title, side, children, className, testId }: { title?: ReactNode; side?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section className={cn(BLOCK, className)} data-testid={testId}>
      {(title || side) && <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">{title && <h2 className="text-lg font-bold leading-tight">{title}</h2>}{side}</div>}
      {children}
    </section>
  )
}

const TILE = "flex min-h-20 w-full items-center gap-3.5 rounded-2xl border-2 border-transparent bg-muted/60 p-3 text-left transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
/** One job: a drawing, its name, a line of what it is. A link, or a press. */
export function Tile({ picture, from, name, text, href, onPress, on, testId, stacked = false, small = false }: {
  picture: string; from?: PictureFolder; name: ReactNode; text?: ReactNode; href?: string; onPress?: () => void; /** A tile that chooses. */ on?: boolean; testId?: string
  /** On a phone two stand in a row: the drawing over the words. */
  stacked?: boolean
  /** A shelf with a number: a smaller drawing, so that its word fits on a phone. */
  small?: boolean
}) {
  const className = cn(TILE, stacked && "max-sm:flex-col max-sm:items-start max-sm:gap-2.5", small && "max-sm:gap-2.5 max-sm:p-2.5", on && "border-primary bg-card hover:border-primary")
  const inside = (
    <>
      <Picture name={picture} from={from} size={small ? "sm" : "md"} />
      <span className="min-w-0">
        <span className="block break-words font-bold leading-snug">{name}</span>
        {text && <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{text}</span>}
      </span>
    </>
  )
  return href
    ? <Link href={href} className={className} data-testid={testId}>{inside}</Link>
    : <button type="button" onClick={onPress} aria-pressed={on} className={className} data-testid={testId}>{inside}</button>
}

/** A choice of a few: a pill, the chosen one on the orange ground. */
export function Pill({ on, onPress, children, testId }: { on: boolean; onPress: () => void; children: ReactNode; testId?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPress} data-testid={testId}
      className={cn("min-h-10 rounded-full border px-4 py-1.5 text-sm leading-snug max-sm:px-3 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/10 text-orange-800 dark:text-orange-300" : "bg-card text-muted-foreground hover:border-foreground/30")}>
      {children}
    </button>
  )
}

export function Tag({ tone = "plain", children, testId }: { tone?: "plain" | "good" | "hot" | "bad"; children: ReactNode; testId?: string }) {
  return (
    <span data-testid={testId} className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.8rem] font-semibold", {
      plain: "bg-muted text-muted-foreground", good: "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300",
      hot: "bg-primary/10 text-orange-800 dark:text-orange-300", bad: "bg-destructive/10 text-red-700 dark:text-red-300",
    }[tone])}>{children}</span>
  )
}

/** The colours of warehouses in bars: the first is the brand's. */
export const PLACE_COLOURS = ["#ea580c", "#3f9fe0", "#2ea160", "#e3a008", "#8a8178"]
export function PlacesBar({ places }: { places: readonly { id: string; amount: number }[] }) {
  const total = places.reduce((sum, one) => sum + Math.max(one.amount, 0), 0)
  return (
    <span className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
      {total > 0 && places.map((one, index) => (one.amount > 0 ? <span key={one.id} className="block h-full" style={{ width: `${(one.amount / total) * 100}%`, background: PLACE_COLOURS[index % PLACE_COLOURS.length] }} /> : null))}
    </span>
  )
}
export function PlacesLegend({ places }: { places: readonly { id: string; name: string; text: string }[] }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
      {places.map((one, index) => (
        <span key={one.id} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={{ background: PLACE_COLOURS[index % PLACE_COLOURS.length] }} aria-hidden />{one.name} <b className="font-semibold tabular-nums text-foreground">{one.text}</b>
        </span>
      ))}
    </span>
  )
}

/** The steps of a document: what is behind can be pressed, what is ahead waits. */
export function StepsBar<S extends string>({ steps, at, reached, onGo, finished }: { steps: readonly { key: S; name: string }[]; at: S; /** Which are really done, when being behind does not say it. */ finished?: readonly S[]; /** How far the person has been. */ reached: number; onGo: (key: S) => void }) {
  const now = steps.findIndex((one) => one.key === at)
  return (
    <ol className="mb-5 flex gap-2" data-testid="document-steps">
      {steps.map((one, index) => {
        const done = finished ? finished.includes(one.key) && index !== now : index < now
        return (
          <li key={one.key} className="min-w-0 flex-1">
            <button type="button" onClick={() => onGo(one.key)} disabled={index > reached} aria-current={index === now ? "step" : undefined} data-testid={`step-${one.key}`}
              className={cn("flex h-full min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-[0.95rem] font-semibold leading-tight max-sm:gap-1 max-sm:px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:text-[0.78rem]",
                index === now ? "bg-primary/10 text-orange-800 dark:text-orange-300" : done ? "bg-emerald-600/12 text-emerald-800 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
              {done && <Check className="size-4 shrink-0 max-sm:size-3.5" aria-hidden />}{one.name}
            </button>
          </li>
        )
      })}
    </ol>
  )
}

const DATE_LOCALE: Record<string, string> = { ru: "ru-RU", en: "en-GB" }
const AZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"]
/** «Bu gün», «22 dekabr», with the year when it is another; the browser has no Azerbaijani months of its own. */
export function useDays(today?: string, /** Inside a sentence: «bu gün». */ inside = false) {
  const t = useTranslations("erpWork")
  const locale = useLocale()
  const day = useCallback((iso: string) => {
    const text = iso.slice(0, 10)
    if (text === today) return t(inside ? "todayInside" : "today")
    const [year, month, date] = text.split("-").map(Number)
    const sameYear = !today || today.slice(0, 4) === String(year)
    if (locale === "az") return `${date} ${AZ_MONTHS[month - 1]}${sameYear ? "" : ` ${year}`}`
    return new Intl.DateTimeFormat(DATE_LOCALE[locale] ?? "en-GB", { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" }).format(new Date(`${text}T00:00:00Z`)).replace(/\s?г\.$/, "")
  }, [inside, locale, t, today])
  return { day, moment: useCallback((iso: string) => `${day(iso)}, ${iso.slice(11, 16)}`, [day]) }
}

/** What happened, in a sentence: «Kofe İdxal MMC: 3 mal gəldi». */
export function useDocumentSaying() {
  const t = useTranslations("erpWork.say")
  return useCallback((one: { kind: StockKind; state: string; counterpartyName: string; warehouseName: string; toWarehouseName: string; count: number; /** So many of the lines are services (card 047p). */ services?: number }) => {
    const goods = one.count - (one.services ?? 0)
    if ((one.kind === "receipt" || one.kind === "sale") && goods === 0 && one.services && one.counterpartyName) return t(`${one.kind}Services`, { party: one.counterpartyName })
    const values = { count: goods || one.count, party: one.counterpartyName, to: one.toWarehouseName, place: one.warehouseName }
    if ((one.kind === "receipt" || one.kind === "sale") && !one.counterpartyName) return t(`${one.kind}Nobody`, values)
    if (one.kind === "transfer" && !one.toWarehouseName) return t("transferNowhere", values)
    return t(one.kind, values)
  }, [t])
}

export type Look = "simple" | "sheet"
const LOOK_KEY = "ld-erp-look"
const LOOK_CHANGED = "ld-erp-look-changed"
const readLook = (): Look => {
  try { return window.localStorage.getItem(LOOK_KEY) === "sheet" ? "sheet" : "simple" } catch { return "simple" }
}
const watchLook = (changed: () => void) => {
  window.addEventListener(LOOK_CHANGED, changed)
  return () => window.removeEventListener(LOOK_CHANGED, changed)
}
/** Which look this person works in: remembered by the browser, the simple one until another is chosen. null — the server's page, before the browser is asked. */
export function useLook(): [Look | null, (look: Look) => void] {
  const look = useSyncExternalStore<Look | null>(watchLook, readLook, () => null)
  return [look, useCallback((next: Look) => {
    try { window.localStorage.setItem(LOOK_KEY, next) } catch { /* a browser without storage works in the simple look */ }
    window.dispatchEvent(new Event(LOOK_CHANGED))
  }, [])]
}
/** The last tiles of a wall of four in a row (two on a narrower one, from 34rem) take the width that is left: no row ends in a hole. */
export function fillRow(index: number, count: number): string {
  const rest = count % 4, last = index === count - 1
  return cn(last && count % 2 === 1 && "@[34rem]:col-span-2", rest === 1 && last && "@[64rem]:col-span-4", rest === 2 && index >= count - 2 && "@[64rem]:col-span-2")
}
/** A choice of two that stand side by side: «Нам должны / Мы должны». */
export function Segments<K extends string>({ options, value, onPick, label, testId }: { options: readonly { key: K; name: string }[]; value: K; onPick: (key: K) => void; label: string; testId: string }) {
  return (
    <span className="inline-flex max-w-full gap-1 rounded-full border bg-card p-1" role="group" aria-label={label} data-testid={testId}>
      {options.map((one) => (
        <button key={one.key} type="button" aria-pressed={value === one.key} onClick={() => onPick(one.key)} data-testid={`${testId}-${one.key}`}
          className={cn("min-h-9 rounded-full px-4 text-[0.95rem] font-bold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:px-3 max-sm:text-sm", value === one.key ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}>
          {one.name}
        </button>
      ))}
    </span>
  )
}
export function LookSwitch({ look, onChange }: { look: Look; onChange: (look: Look) => void }) {
  const t = useTranslations("erpWork.looks")
  return (
    <span className="inline-flex gap-1 rounded-full border bg-card p-1" role="group" aria-label={t("title")} data-testid="document-looks">
      {(["simple", "sheet"] as const).map((one) => (
        <Hint key={one} text={t(`${one}Hint`)}><button type="button" aria-pressed={look === one} onClick={() => onChange(one)} data-testid={`look-${one}`}
          className={cn("min-h-8 rounded-full px-3.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", look === one ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}>
          {t(one)}
        </button></Hint>
      ))}
    </span>
  )
}
/** The switch by itself, for a page whose form reads the look on its own. */
export function OwnLookSwitch() {
  const [look, setLook] = useLook()
  return look && <LookSwitch look={look} onChange={setLook} />
}
