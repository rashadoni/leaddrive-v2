"use client"
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { CalendarDays, Check, ChevronDown, Plus, Repeat, type LucideIcon } from "lucide-react"
import { Input } from "@/components/ui/input"
import { ProductQuickCreate } from "@/components/products/product-quick-create"
import { checkPermission, type Role } from "@/lib/permissions"
import { productPriceParts } from "@/lib/products/price-text"
import {
  highlightRange,
  matchesPickerQuery,
  packageOf,
  pickerLayout,
  type PickerGroupId,
} from "@/lib/products/picker-groups"

export interface CatalogProduct {
  id: string
  name: string
  sku: string | null
  productType: string
  price: number
  currency: string
  description?: string | null
  /** How the product is sold (src/lib/products/offer.ts) — a quote line takes all of it. */
  unit?: string | null
  billingPeriod?: string | null
  priceMode?: string | null
  priceTiers?: unknown
  optionalInQuote?: boolean | null
  /** Off — taken off sale («Satılır» unticked): shown apart, not picked as it is. */
  isActive?: boolean
}

/** How many products taken off sale the list names under the ones on sale. */
const NOT_FOR_SALE_SHOWN = 3

/** The mark of each block: what is paid every month, every year, once, and what the customer may add. */
const GROUP_LOOK: Record<PickerGroupId, { icon: LucideIcon; tone: string }> = {
  month: { icon: Repeat, tone: "bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300" },
  year: { icon: CalendarDays, tone: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
  once: { icon: Check, tone: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  optional: { icon: Plus, tone: "bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300" },
}

interface ProductComboboxProps {
  /** Current free-text product name (controlled). */
  value: string
  /** Fired on every keystroke (ad-hoc typing). */
  onNameChange: (name: string) => void
  /** Fired when a catalog product is picked. */
  onSelect: (p: CatalogProduct) => void
  disabled?: boolean
  placeholder?: string
  className?: string
  /** The currency a product made here is priced in — the deal's or the quote's, or its price would not fit the line. */
  currency: string
  /** A quote: a product «by the customer's wish» stands in a block of its own, as its line will. A deal has no such block. */
  optionalApart?: boolean
  /**
   * The list stands in the page's flow, under the field, and the page grows by it — instead of lying over the
   * page. For a place whose own frame cuts whatever hangs out of it: a deal's section is `overflow-hidden`, and
   * the list over it was cut to three rows (seen on a live deal the day the list was rebuilt).
   */
  inFlow?: boolean
}

/** The typed text marked inside a name. */
function Marked({ text, query }: { text: string; query: string }) {
  const range = highlightRange(text, query)
  if (!range) return <>{text}</>
  return (
    <>
      {text.slice(0, range[0])}
      <mark className="rounded-sm bg-primary/15 text-inherit">{text.slice(range[0], range[1])}</mark>
      {text.slice(range[1])}
    </>
  )
}

/** Free-text input + the catalog under it. Typing = ad-hoc line;
 *  picking an item = catalog line (parent autofills sku/type/price).
 *
 *  The catalog stands in the blocks the quote itself has (src/lib/products/picker-groups.ts; owner
 *  2026-12-22: the list showed the first eight by the alphabet, cut long names and mixed monthly,
 *  one-time and optional lines). Every product on sale is here, the buttons above keep one block,
 *  packages of one product stand in one row, a long name wraps instead of being cut, and typing
 *  finds «Süni» by «suni». The whole catalog is read when the list opens and searched in the page.
 *
 *  A product taken off sale is not picked as it is, but it is not hidden either (owner 2026-12-06: a new
 *  product created with «Satılır» unticked simply was not in the list, with no word why). It stands under
 *  the products on sale, greyed and named «not for sale»; someone who may change the catalog puts it on
 *  sale with one press and the line is added, anyone else is told who can.
 *
 *  A product the catalog does not have is made right here (owner 2026-12-14: «если нет продукта, не могу
 *  создать его») by whoever may change the catalog: name, price, how it is paid — and the line is added. */
export function ProductCombobox({ value, onNameChange, onSelect, disabled, placeholder, className, currency, optionalApart = false, inFlow = false }: ProductComboboxProps) {
  const to = useTranslations("productOffer")
  const locale = useLocale()
  const priceWords = useMemo(() => ({ onRequest: to("onRequest"), perMonth: to("perMonth"), perYear: to("perYear") }), [to])
  const { data: session } = useSession()
  // The catalog is changed by who may change prices — the same check the product page draws its buttons by.
  const mayChangeCatalog = checkPermission(((session?.user as { role?: string } | undefined)?.role || "viewer") as Role, "pricing", "write")
  const [products, setProducts] = useState<CatalogProduct[]>([])
  const [putting, setPutting] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  /** The one block the buttons above keep; "all" — every block. */
  const [only, setOnly] = useState<PickerGroupId | "all">("all")
  /** How many products stand below the list's window. */
  const [below, setBelow] = useState(0)
  // The short «new product» form, opened with the typed name.
  const [creatingName, setCreatingName] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const seqRef = useRef(0)

  // The catalog is read each time the list opens — products off sale come too, they are shown apart —
  // and typing searches what was read. The seq-guard drops an answer a later opening has overtaken.
  useEffect(() => {
    if (!open) return
    const seq = ++seqRef.current
    fetch("/api/v1/products")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j: { data?: CatalogProduct[] }) => {
        if (seq !== seqRef.current) return
        setProducts(Array.isArray(j.data) ? j.data : [])
        setLoaded(true)
      })
      .catch(() => {})
  }, [open])

  const typed = value.trim()
  const found = useMemo(() => products.filter((p) => matchesPickerQuery(p, typed)), [products, typed])
  const onSale = useMemo(() => found.filter((p) => p.isActive !== false), [found])
  const offSale = found.filter((p) => p.isActive === false).slice(0, NOT_FOR_SALE_SHOWN)
  const known = products.some((p) => p.name.trim().toLowerCase() === typed.toLowerCase())

  const layout = useMemo(() => pickerLayout(onSale, { optionalApart, locale }), [onSale, optionalApart, locale])
  // A button for every block the catalog has at all: a block the typed text emptied stays, greyed.
  const blocks = useMemo(
    () => pickerLayout(products.filter((p) => p.isActive !== false), { optionalApart, locale, limit: 0 }).groups.map((group) => group.id),
    [products, optionalApart, locale],
  )
  const shownGroups = layout.groups.filter((group) => group.rows.length > 0 && (only === "all" || only === group.id))
  const countOf = (id: PickerGroupId) => layout.groups.find((group) => group.id === id)?.count ?? 0

  const groupTitle = (id: PickerGroupId) => (id === "optional" ? to("blockOptional") : to(`block.${id}`))
  // In a quote the block says whether its lines enter the total; a deal counts every line.
  const groupNote = (id: PickerGroupId) => (!optionalApart ? null : id === "optional" ? to("notInTotal") : to("picker.inTotal"))
  const onceWord = to("block.once").toLocaleLowerCase(locale)

  function priceOf(product: CatalogProduct, groupId: PickerGroupId) {
    const parts = productPriceParts(product, priceWords, locale)
    // Among the options a line paid once says so: its neighbours are paid every month.
    const once = groupId === "optional" && parts.amount && (product.billingPeriod ?? "once") === "once" ? ` · ${onceWord}` : ""
    return { amount: parts.amount, per: `${parts.per}${once}` }
  }

  const measure = useCallback(() => {
    const list = listRef.current
    if (!list || list.scrollHeight - list.scrollTop - list.clientHeight < 8) { setBelow(0); return }
    const edge = list.getBoundingClientRect().bottom
    setBelow([...list.querySelectorAll("[data-product-option]")].filter((el) => el.getBoundingClientRect().top > edge - 24).length)
  }, [])
  // After every change of what the list holds: back to its top, and count what did not fit.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
    measure()
  }, [measure, open, loaded, only, typed, products])

  async function putOnSale(product: CatalogProduct) {
    setPutting(product.id)
    try {
      const res = await fetch(`/api/v1/products/${product.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: true }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success || !json.data) throw new Error(String(res.status))
      const saved = json.data as CatalogProduct
      setProducts((current) => current.map((p) => (p.id === saved.id ? saved : p)))
      onSelect(saved)
      setOpen(false)
    } catch {
      toast.error(to("putOnSaleFailed"))
    } finally {
      setPutting(null)
    }
  }

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])

  const pick = (product: CatalogProduct) => { onSelect(product); setOpen(false) }
  const rest = layout.total - layout.shown

  return (
    <div ref={wrapRef} className={`relative ${className ?? ""}`}>
      <Input
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => { onNameChange(e.target.value); setOnly("all"); setOpen(true) }}
        onFocus={() => setOpen(true)}
      />
      {open && !disabled && creatingName === null && loaded && (
        <div className={`${inFlow ? "relative" : "absolute z-50"} mt-1 w-full overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg`} data-testid="product-picker">
          {blocks.length > 1 && (
            <div className="flex flex-wrap gap-1.5 border-b bg-muted/30 px-3 py-2.5" role="group" aria-label={to("picker.blocks")}>
              {(["all", ...blocks] as const).map((id) => {
                const count = id === "all" ? layout.total : countOf(id)
                const on = only === id
                return (
                  <button
                    key={id}
                    type="button"
                    data-crm-color-role="toggle"
                    data-testid={`product-block-${id}`}
                    aria-pressed={on}
                    className={`inline-flex h-[30px] items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${
                      on
                        ? "border-primary/40 bg-primary/10 font-semibold text-primary"
                        : `border-border bg-card font-medium text-muted-foreground hover:border-input hover:text-foreground ${count === 0 ? "opacity-45" : ""}`
                    }`}
                    onClick={() => setOnly(id)}
                  >
                    <span>{id === "all" ? to("picker.all") : id === "optional" ? to("picker.optionalShort") : to(`block.${id}`)}</span>
                    <span className="text-xs font-semibold tabular-nums opacity-70">{count}</span>
                  </button>
                )
              })}
            </div>
          )}
          <div className="relative">
            <ul ref={listRef} onScroll={measure} className="max-h-[min(34rem,60vh)] overflow-y-auto">
              {shownGroups.map((group, index) => {
                const look = GROUP_LOOK[group.id]
                const note = groupNote(group.id)
                return (
                  <Fragment key={group.id}>
                    <li role="presentation" className={`flex items-center gap-2 px-3.5 pb-1 pt-3 ${index > 0 ? "mt-1.5 border-t" : ""}`} data-testid={`product-group-${group.id}`}>
                      <span className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-md ${look.tone}`}>
                        <look.icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="text-[13px] font-bold">{groupTitle(group.id)}</span>
                      {note && <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground max-sm:hidden">{note}</span>}
                    </li>
                    {group.rows.map((row) => {
                      if (row.kind === "family") {
                        const first = priceOf(row.products[0], group.id)
                        return (
                          <li key={`family:${row.name}`} className="px-3.5 pb-2 pt-1.5 sm:pl-11" data-testid="product-family">
                            <div className="flex items-baseline gap-2.5 text-sm font-medium">
                              <span className="min-w-0 break-words"><Marked text={row.name} query={typed} /></span>
                              {first.per && <span className="ml-auto shrink-0 whitespace-nowrap text-xs font-normal text-muted-foreground">{first.per}</span>}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {row.products.map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  data-product-option
                                  aria-label={`${p.name} · ${priceOf(p, group.id).amount}`}
                                  className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-[13px] tabular-nums hover:border-primary/60 hover:bg-primary/5"
                                  onClick={() => pick(p)}
                                >
                                  <span className="font-semibold"><Marked text={packageOf(p.name)?.label ?? p.name} query={typed} /></span>
                                  <span className="text-muted-foreground">{priceOf(p, group.id).amount}</span>
                                </button>
                              ))}
                            </div>
                          </li>
                        )
                      }
                      const p = row.product
                      const price = priceOf(p, group.id)
                      return (
                        <li key={p.id}>
                          <button
                            type="button"
                            data-product-option
                            className="group/option relative flex w-full flex-wrap items-baseline justify-between gap-x-3.5 gap-y-0.5 px-3.5 py-1.5 text-left text-sm hover:bg-muted sm:pl-11"
                            onClick={() => pick(p)}
                          >
                            <Plus className="absolute left-4 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-primary opacity-0 group-hover/option:opacity-100 sm:block" aria-hidden="true" />
                            <span className="min-w-0 flex-1 basis-44">
                              <span className="block break-words font-medium"><Marked text={p.name} query={typed} /></span>
                              {p.sku && <span className="block break-all font-mono text-xs text-muted-foreground">{p.sku}</span>}
                            </span>
                            {/* What it costs and how it is paid — a subscription is told from a one-time line before it is picked. */}
                            <span className="shrink-0 whitespace-nowrap text-[13px] tabular-nums" data-testid="product-option-price">
                              {price.amount && <span className="font-semibold">{price.amount}</span>}
                              {price.amount && price.per ? " " : ""}
                              {price.per && <span className="text-xs text-muted-foreground">{price.per}</span>}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </Fragment>
                )
              })}
              {offSale.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 border-t px-3.5 py-1.5 text-sm" data-testid="product-option-off-sale">
                  <span className="min-w-0">
                    <Link href={`/products/${p.id}`} target="_blank" className="block break-words text-muted-foreground hover:underline">{p.name}</Link>
                    <span className="block text-xs text-muted-foreground">
                      {to("notForSale")}{mayChangeCatalog ? "" : ` — ${to("notForSaleAskAdmin")}`}
                    </span>
                  </span>
                  {mayChangeCatalog && (
                    <button
                      type="button"
                      className="shrink-0 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                      disabled={putting !== null}
                      onClick={() => void putOnSale(p)}
                    >
                      {to("putOnSale")}
                    </button>
                  )}
                </li>
              ))}
              {found.length === 0 && (
                <li className="px-3.5 py-2.5 text-xs text-muted-foreground">
                  {typed ? to("quickCreate.notFound", { name: typed }) : to("quickCreate.catalogEmpty")}{mayChangeCatalog ? "" : ` ${to("quickCreate.askAdmin")}`}
                </li>
              )}
              {found.length > 0 && shownGroups.length === 0 && offSale.length === 0 && (
                <li className="px-3.5 py-2.5 text-xs text-muted-foreground" data-testid="product-block-empty">{to("picker.blockEmpty")}</li>
              )}
              {rest > 0 && only === "all" && (
                <li className="border-t px-3.5 py-2 text-xs text-muted-foreground" data-testid="product-picker-rest">{to("picker.rest", { count: rest })}</li>
              )}
            </ul>
            {below > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-14 items-end justify-center bg-gradient-to-b from-transparent to-popover pb-2">
                <button
                  type="button"
                  className="pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold shadow-md hover:border-primary/60 hover:text-primary"
                  data-testid="product-picker-below"
                  onClick={() => listRef.current?.scrollBy({ top: 320, behavior: "smooth" })}
                >
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  {to("picker.below", { count: below })}
                </button>
              </div>
            )}
          </div>
          {mayChangeCatalog && !(typed && known) && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t bg-muted/30 px-3.5 py-2.5 text-left text-sm font-medium text-primary hover:bg-primary/5"
              data-testid="product-create"
              onClick={() => { setCreatingName(typed); setOpen(false) }}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{typed ? to("quickCreate.createNamed", { name: typed }) : to("quickCreate.create")}</span>
            </button>
          )}
        </div>
      )}
      {creatingName !== null && !disabled && (
        <ProductQuickCreate
          name={creatingName}
          currency={currency}
          onCancel={() => setCreatingName(null)}
          onCreated={(product) => { setCreatingName(null); onSelect(product) }}
        />
      )}
    </div>
  )
}
