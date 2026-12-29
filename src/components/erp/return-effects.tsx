"use client"

/**
 * «Что изменится?» (ERP card 040; the owner's pictures docs/mockups/erp-returns): the warehouse, the debt and the VAT before a return or a correction is
 * written — counted by the functions the server posts with, and said in words.
 */
import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { figure, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import type { ReturnLine, ReturnWork } from "@/components/erp/return-state"
import { BLOCK, Picture, useDays, type PictureFolder } from "@/components/erp/work-parts"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { RETURN_VAT_ACCOUNT } from "@/lib/erp/returns"
import { plainQuantity } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

const units = (sum: string) => toUnits(sum, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const pieces = (text: string) => toUnits(text, SCALE.quantity)
/** A sum inside a sentence keeps its «₼» beside it. */
const whole = (sum: string) => manat(sum).replace(/ /g, "\u00a0")
const plus = (sum: string) => (sum.startsWith("-") || !isSum(sum) ? manat(sum) : `+${manat(sum)}`)

export function Effect({ picture, from, name, big, text, more, testId }: { picture: string; from?: PictureFolder; name: string; big: ReactNode; text: ReactNode; more?: ReactNode; testId: string }) {
  return (
    <section className={cn(BLOCK, "flex flex-col gap-3")} data-testid={testId}>
      <div className="flex items-center gap-3"><Picture name={picture} from={from} /><h3 className="min-w-0 break-words font-bold leading-snug">{name}</h3></div>
      <div className="text-2xl font-extrabold leading-tight tabular-nums">{big}</div>
      <p className="text-sm leading-snug text-muted-foreground">{text}</p>
      {more}
    </section>
  )
}
export const FromTo = ({ from, to }: { from: string; to: string }) => <span className="flex flex-wrap items-baseline gap-x-2.5"><s className="text-lg font-medium text-muted-foreground">{figure(from)}</s><span className="text-orange-600" aria-hidden>→</span><span className="whitespace-nowrap">{manat(to)}</span></span>
const Small = ({ children }: { children: ReactNode }) => <small className="text-sm font-semibold text-muted-foreground">{children}</small>

const SHOWN = 3
/** «+40 шт. Кофе в зёрнах»: what comes to the warehouse or leaves it. */
function Goods({ lines, sign, rest }: { lines: readonly ReturnLine[]; sign: "+" | "−"; rest: (count: number) => string }) {
  return (
    <ul className="grid gap-0.5">
      {lines.slice(0, SHOWN).map((one) => <li key={one.line.lineNo} className="flex flex-wrap items-baseline gap-x-2"><span className="whitespace-nowrap">{sign}{plainQuantity(one.figures!.quantity)}</span><Small>{one.line.unit} · {one.line.itemName}</Small></li>)}
      {lines.length > SHOWN && <li><Small>{rest(lines.length - SHOWN)}</Small></li>}
    </ul>
  )
}
/** The batches so many pieces leave, the earliest first — as the program will take them. */
function takenFrom(line: ReturnLine): { number: string; date: string; quantity: string }[] {
  let left = pieces(line.figures!.quantity)
  return line.line.batches.flatMap((one) => {
    const part = left < pieces(one.quantity) ? left : pieces(one.quantity)
    left -= part
    return part > 0n ? [{ ...one, quantity: fromUnits(part, SCALE.quantity) }] : []
  })
}

export function ReturnEffects({ work }: { work: ReturnWork }) {
  const t = useTranslations("erpWork.returns.effects")
  const { day } = useDays(work.source.now.slice(0, 10), true)
  const { kind, source, form, lines, totals, parts, less, debtAfter, seesSums, goods, nothing } = work
  const party = source.counterpartyName
  const taking = lines.filter((one) => one.figures && isSum(one.figures.quantity))
  const warehouse = source.warehouses.find((one) => one.id === form.warehouseId)?.name ?? ""
  // Nothing is said about to change before anything is chosen.
  if (nothing || (!goods && !isSum(totals.total))) return null
  const rest = (count: number) => t("rest", { count })

  const stock = goods && (() => {
    const batches = goods === "out" && taking.length === 1 && seesSums ? takenFrom(taking[0]) : []
    const text = goods === "in" ? t("stockIn", { warehouse }) : batches.length
      ? t("stockOut", { batches: batches.map((one) => t("batch", { quantity: plainQuantity(one.quantity), unit: taking[0].line.unit, day: day(one.date) })).join(", ") }) : t("stockOutPlain", { warehouse })
    return <Effect key="stock" testId="effect-stock" picture="stock" name={t("stock")} big={<Goods lines={taking} sign={goods === "in" ? "+" : "−"} rest={rest} />} text={text} />
  })()

  const debt = seesSums && (() => {
    const name = t(kind === "customer_return" ? "debtBuyer" : "debtSupplier", { party })
    if (!less) return <Effect key="debt" testId="effect-debt" picture="party" name={name} big={<FromTo from={source.debt} to={debtAfter} />} text={t("dearer", { sum: whole(totals.total) })} />
    // All of it was paid: there is no debt to fall, the money itself goes the other way.
    const none = !isSum(parts.open)
    const text = !isSum(parts.paid) ? t(`unpaid.${kind}`) : t(none ? `paid.${kind}` : `half.${kind}`, { sum: whole(parts.paid) })
    return <Effect key="debt" testId="effect-debt" picture="party" name={none ? party : name} big={none ? <>{manat(parts.paid)} <Small>{t(`back.${kind}`)}</Small></> : <FromTo from={source.debt} to={debtAfter} />} text={text} />
  })()

  const invoiceVat = money(source.lines.reduce((sum, line) => sum + units(line.vat), 0n))
  // Bought with the VAT in the cost, it goes back in one sum: there is no VAT to speak of (card 047m).
  const vat = seesSums && !source.vatInCost && (isSum(totals.vat) || kind === "receipt_correction") && (() => {
    if (kind === "customer_return") return <Effect key="vat" testId="effect-vat" picture="tax" from="accounting" name={t("vat")} big={manat(totals.vat)} text={t(source.split ? "vatBuyer" : "vatBuyerCost", { account: form.vatAccount ?? RETURN_VAT_ACCOUNT })} />
    const after = money(units(invoiceVat) - units(totals.vat)), taken = source.vatTaken
    if (kind === "supplier_return") return <Effect key="vat" testId="effect-vat" picture="vat" name={t("vatOffset")} big={<FromTo from={invoiceVat} to={after} />} text={t(units(taken) > units(after) ? "vatTaken" : "vatLess")} />
    if (!less) return <Effect key="vat" testId="effect-vat" picture="vat" name={t("vatOffset")} big={plus(totals.vat)} text={t("vatMore")} />
    const back = totals.vat.replace("-", "")
    return <Effect key="vat" testId="effect-vat" picture="tax" from="accounting" name={t(form.restoreVat ? "budget" : "vatOffset")} big={form.restoreVat ? plus(back) : manat(totals.vat)} text={t(!form.restoreVat ? "vatLess" : isSum(taken) ? "restored" : "restoredEarly")}
      more={isSum(back) && <label className="mt-auto flex min-h-9 items-center gap-2.5 text-sm font-semibold"><input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={form.restoreVat} onChange={(event) => work.change({ restoreVat: event.target.checked })} data-testid="restore-vat" />{t("restore")}</label>} />
  })()

  const cost = !goods && <Effect key="cost" testId="effect-cost" picture="stock" name={t("cost")} big={plus(source.vatInCost ? totals.total : totals.net)} text={t(less ? "cheaper" : "costMore")} />
  const tiles = (goods ? [stock, debt, vat] : [debt, cost, vat]).filter(Boolean)
  return (
    <div className="space-y-3 pt-1" data-testid="return-effects">
      <h2 className="px-1 text-xl font-extrabold leading-tight">{t("title")}</h2>
      <div className={cn("grid gap-3", tiles.length === 3 ? "@[56rem]:grid-cols-3" : tiles.length === 2 && "@[40rem]:grid-cols-2")}>{tiles}</div>
    </div>
  )
}
