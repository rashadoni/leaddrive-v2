"use client"

/**
 * «Necə işləyir?» of a screen of the warehouse and the books (owner 2026-12-24: «там без подсказок трудно ориентироваться
 * по модулю»): three things in the order of the work and what to do when something went wrong. It stands in the page, under the
 * title, and covers nothing. The screens a person starts from open it by themselves the first time; «Aydındır» puts it away
 * for good in this browser, the button under the title brings it back. A new screen gets its words here
 * (`erpWork.guide.<id>`) and its drawings below; what is said must be what the program does.
 */
import { useCallback, useState, useSyncExternalStore } from "react"
import { useTranslations } from "next-intl"
import { CircleHelp } from "lucide-react"
import { BLOCK, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** The drawings of the three things; the names are the files of public/icons/warehouse, or of the folder they name. */
export const GUIDES = {
  panel: ["receive", "stock", "sale"],
  documents: ["documents", "draft", "receive"],
  stock: ["stock", "turnover", "negative"],
  count: ["count", "stock", "writeoff"],
  places: ["stock", "party", "documents"],
  partners: ["party", "receive", "sale"],
  books: ["documents", "eqaime", "cost"],
  eqaime: ["eqaime", "sale", "receive"],
  incoming: ["eqaime", "count", "receive"],
  access: ["own", "stock", "organization"],
  accounts: ["documents", "chart", "cost"],
  contracts: ["party", "receive", "cost"],
  missing: ["receive", "chart", "documents"],
  cost: ["opening", "receive", "sale"],
  entries: ["sale", "transfer", "documents"],
  operations: ["manual", "reversal", "draft"],
  ledger: ["turnover", "documents", "draft"],
  ledgerBalance: ["cost", "chart", "transfer"],
  ledgerAccount: ["chart", "stock", "documents"],
  ledgerCard: ["turnover", "eqaime", "documents"],
  ledgerAnalysis: ["receive", "cost", "sale"],
  ledgerOne: ["party", "cost", "chart"],
  ledgerJournal: ["documents", "transfer", "manual"],
  goodsMovement: ["stock", "turnover", "cost"],
  stockCheck: ["count", "stock", "negative"],
  // Money (card 031): these drawings are of public/icons/accounting.
  moneySettings: ["accounting/bank", "accounting/term", "accounting/pay"],
  bank: ["accounting/bank", "accounting/in", "draft"],
  cash: ["accounting/cash", "accounting/pay", "accounting/in"],
  payment: ["receive", "accounting/term", "draft"],
  statement: ["accounting/bank", "accounting/in", "accounting/other"],
  advanceInvoices: ["accounting/in", "vat", "documents"],
  // Card 036: debts that close one another, the act of both sides, the package for the portal, a supplier's service.
  adjustments: ["accounting/swap", "accounting/refund", "accounting/term"],
  reconciliations: ["party", "count", "documents/signed"],
  package: ["sale", "draft", "eqaime"],
  service: ["party", "accounting/fee", "accounting/term"],
  // Card 037: debts and money of the books, the invoices nobody paid, the papers of the cash desk.
  debts: ["party", "negative", "accounting/in"],
  moneyFlow: ["accounting/in", "accounting/pay", "accounting/bank"],
  unpaid: ["sale", "accounting/in", "manual"],
  cashBook: ["accounting/cash", "manual", "draft"],
  // Card 039: the VAT of a month.
  vatMonth: ["receive", "vat", "accounting/tax"],
  // Card 047d: the wages «Кадры» have written.
  wages: ["kabinet/team", "kabinet/pay", "production"],
  // Card 047i: money given, the receipts, the rest.
  currency: ["accounting/currency", "receive", "accounting/pay"],
  // Card 047k: what is paid at the border and to a carrier.
  landed: ["receive", "accounting/customs", "sale"],
  // Card 047l: what was earned, and its tax.
  profit: ["sale", "accounting/profit", "count"],
  // Card 047o: the balance sheet and the profit report in the official form.
  forms: ["count", "cost", "documents/pdf"],
  accountable: ["accounting/accountable", "accounting/spent-other", "accounting/cash"],
  // Card 047h: a thing taken into the books, its wear, its end.
  assets: ["accounting/asset-vehicle", "count", "writeoff"],
  // Card 040: goods that came back, goods that went back, another price.
  returns: ["reversal", "count", "accounting/refund"],
  // Card 047a: what the workshop made, what went into it.
  production: ["production", "count", "receive"],
  // Card 047c: what runs out soon, how much to order, the request.
  supply: ["low", "count", "documents"],
  // Card 047e: labels with barcodes.
  labels: ["receive", "label", "scan"],
  // Card 047f: goods kept for customers.
  reserve: ["reserve", "sale", "count"],
  // Card 047g: the prices of sale.
  prices: ["price", "party", "label"],
  // Card 040a: the VAT of a receipt that will not be taken.
  vatWriteoff: ["receive", "writeoff", "accounting/tax"],
  opening: ["opening", "documents", "count"],
  openingSuppliers: ["receive", "vat", "accounting/bank"],
  openingCustomers: ["sale", "accounting/in", "vat"],
  openingMoney: ["accounting/bank", "accounting/cash", "accounting/vatacc"],
  openingBudget: ["accounting/tax", "documents", "vat"],
  openingVat: ["receive", "documents", "accounting/tax"],
  // Card 042a: the balances beside the previous program, the VAT a person decides on, the work begun.
  openingCheck: ["documents", "count", "manual"],
  openingQuestions: ["receive", "vat", "documents"],
  openingStart: ["draft", "count", "organization"],
  // Card 044: the closing of a month.
  monthClose: ["documents", "count", "turnover"],
  // Card 047b: what each product came to.
  outputCost: ["production", "accounting/fee", "count"],
  // Card 045: bank and cash beside the statement, the books beside the entries.
  monthMoney: ["accounting/bank", "accounting/cash", "documents"],
  bookCheck: ["accounting/term", "chart", "manual"],
  // Card 046: up to which day nothing is changed.
  changeBan: ["count", "accounting/term", "eqaime"],
  // Card 047: a closed month opened again.
  monthOpen: ["reversal", "draft", "count"],
  // Card 048: the month beside the previous program.
  monthCompare: ["turnover", "party", "accounting/term"],
  express: ["count", "draft", "accounting/term"],
} as const
export type GuideId = keyof typeof GUIDES
/** Where a person starts from: these open by themselves the first time. */
const OPENS_ITSELF: readonly GuideId[] = ["panel", "books", "count"]

const KEY = (id: GuideId) => `ld-erp-guide:${id}`
const never = () => () => {}
const wasRead = (id: GuideId) => { try { return window.localStorage.getItem(KEY(id)) === "read" } catch { return true } }

export function useScreenGuide(id: GuideId) {
  /** null — nobody has pressed: the first visit decides. */
  const [pressed, setPressed] = useState<boolean | null>(null)
  const first = useSyncExternalStore(never, () => OPENS_ITSELF.includes(id) && !wasRead(id), () => false)
  const open = pressed ?? first
  const set = useCallback((next: boolean) => {
    setPressed(next)
    if (next) return
    try { window.localStorage.setItem(KEY(id), "read") } catch { /* it will open itself again, nothing worse */ }
  }, [id])
  return { id, open, set }
}
type ScreenGuide = ReturnType<typeof useScreenGuide>

/** Stands under the title of the screen. */
export function GuideButton({ guide }: { guide: ScreenGuide }) {
  const t = useTranslations("erpWork.guide")
  return (
    <button type="button" aria-expanded={guide.open} aria-controls={`guide-${guide.id}`} onClick={() => guide.set(!guide.open)} data-testid="guide-open"
      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg text-sm font-semibold text-orange-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">
      <CircleHelp className="size-4.5" aria-hidden /> {t("button")}
    </button>
  )
}

const FOLDERS = ["accounting", "kabinet"] as const
const Drawing = ({ name }: { name: string }) => { const from = FOLDERS.find((one) => name.startsWith(`${one}/`)); return from ? <Picture name={name.slice(from.length + 1)} from={from} /> : <Picture name={name} /> }

export function GuidePanel({ guide }: { guide: ScreenGuide }) {
  const t = useTranslations("erpWork.guide")
  if (!guide.open) return null
  return (
    <section id={`guide-${guide.id}`} className={cn(BLOCK, "@container border-2 border-primary/30")} aria-label={t("button")} data-testid="guide">
      <ol className="grid gap-x-8 gap-y-4 @[46rem]:grid-cols-3">
        {(["one", "two", "three"] as const).map((step, index) => (
          <li key={step} className="flex items-start gap-3.5">
            <span className="relative"><Drawing name={GUIDES[guide.id][index]} /><span className="absolute -left-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground" aria-hidden>{index + 1}</span></span>
            <span className="min-w-0"><b className="block text-[1.05rem] leading-snug">{t(`${guide.id}.${step}.name`)}</b><span className="mt-0.5 block text-[0.95rem] leading-snug text-muted-foreground">{t(`${guide.id}.${step}.text`)}</span></span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t pt-3.5">
        <p className="min-w-0 flex-1 basis-64 font-medium leading-snug">{t(`${guide.id}.trouble`)}</p>
        <Button variant="outline" className="min-h-10 max-sm:w-full" onClick={() => guide.set(false)} data-testid="guide-close">{t("clear")}</Button>
      </div>
    </section>
  )
}
