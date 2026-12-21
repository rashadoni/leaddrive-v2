"use client"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { Plus } from "lucide-react"
import { Input } from "@/components/ui/input"
import { ProductQuickCreate } from "@/components/products/product-quick-create"
import { checkPermission, type Role } from "@/lib/permissions"
import { productPriceText } from "@/lib/products/price-text"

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
}

/** Free-text input + filtered catalog dropdown. Typing = ad-hoc line;
 *  picking an item = catalog line (parent autofills sku/type/price).
 *
 *  A product taken off sale is not picked as it is, but it is not hidden either (owner 2026-12-06: a new
 *  product created with «Satılır» unticked simply was not in the list, with no word why). It stands under
 *  the products on sale, greyed and named «not for sale»; someone who may change the catalog puts it on
 *  sale with one press and the line is added, anyone else is told who can.
 *
 *  A product the catalog does not have is made right here (owner 2026-12-14: «если нет продукта, не могу
 *  создать его») by whoever may change the catalog: name, price, how it is paid — and the line is added. */
export function ProductCombobox({ value, onNameChange, onSelect, disabled, placeholder, className, currency }: ProductComboboxProps) {
  const to = useTranslations("productOffer")
  const locale = useLocale()
  const priceWords = { onRequest: to("onRequest"), perMonth: to("perMonth"), perYear: to("perYear") }
  const { data: session } = useSession()
  // The catalog is changed by who may change prices — the same check the product page draws its buttons by.
  const mayChangeCatalog = checkPermission(((session?.user as { role?: string } | undefined)?.role || "viewer") as Role, "pricing", "write")
  const [products, setProducts] = useState<CatalogProduct[]>([])
  const [putting, setPutting] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // The short «new product» form, opened with the typed name.
  const [creatingName, setCreatingName] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const seqRef = useRef(0)

  // Debounced server-side search: keys on value (which is the typed text) and open.
  // When closed or empty, search="" returns the catalog so the user sees options
  // immediately on open. Products off sale come too: they are shown apart. The seq-guard drops responses that arrive
  // out of order (e.g. "s" response arrives after "se" has already resolved).
  useEffect(() => {
    const q = (open ? value : "").trim()
    const seq = ++seqRef.current
    const handle = setTimeout(() => {
      fetch(`/api/v1/products?search=${encodeURIComponent(q)}&limit=20`)
        .then((r) => (r.ok ? r.json() : { data: [] }))
        .then((j: { data?: CatalogProduct[] }) => {
          if (seq !== seqRef.current) return // stale — a newer query superseded this response
          setProducts(Array.isArray(j.data) ? j.data : [])
          setLoaded(true)
        })
        .catch(() => {})
    }, 250)
    return () => clearTimeout(handle) // cancel pending debounce on each keystroke/unmount
  }, [value, open])

  const onSale = products.filter((p) => p.isActive !== false)
  const offSale = products.filter((p) => p.isActive === false).slice(0, NOT_FOR_SALE_SHOWN)

  const typed = value.trim()
  const known = products.some((p) => p.name.trim().toLowerCase() === typed.toLowerCase())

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

  return (
    <div ref={wrapRef} className={`relative ${className ?? ""}`}>
      <Input
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => { onNameChange(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
      />
      {open && !disabled && creatingName === null && loaded && (
        <ul className="absolute z-50 mt-1 w-full max-h-72 overflow-y-auto rounded-md border bg-popover text-popover-foreground shadow-md">
          {onSale.slice(0, 8).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex w-full items-baseline justify-between gap-3 px-3 py-1.5 text-left text-sm hover:bg-muted"
                onClick={() => { onSelect(p); setOpen(false) }}
              >
                <span className="min-w-0">
                  <span className="block truncate">{p.name}</span>
                  {p.sku && <span className="block truncate font-mono text-xs text-muted-foreground">{p.sku}</span>}
                </span>
                {/* What it costs and how it is paid — a subscription is told from a one-time line before it is picked. */}
                <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground" data-testid="product-option-price">{productPriceText(p, priceWords, locale)}</span>
              </button>
            </li>
          ))}
          {offSale.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 border-t px-3 py-1.5 text-sm" data-testid="product-option-off-sale">
              <span className="min-w-0">
                <Link href={`/products/${p.id}`} target="_blank" className="block truncate text-muted-foreground hover:underline">{p.name}</Link>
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
          {products.length === 0 && (
            <li className="px-3 py-2 text-xs text-muted-foreground">
              {typed ? to("quickCreate.notFound", { name: typed }) : to("quickCreate.catalogEmpty")}{mayChangeCatalog ? "" : ` ${to("quickCreate.askAdmin")}`}
            </li>
          )}
          {mayChangeCatalog && !(typed && known) && (
            <li className="border-t">
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-primary hover:bg-muted"
                data-testid="product-create"
                onClick={() => { setCreatingName(typed); setOpen(false) }}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{typed ? to("quickCreate.createNamed", { name: typed }) : to("quickCreate.create")}</span>
              </button>
            </li>
          )}
        </ul>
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
