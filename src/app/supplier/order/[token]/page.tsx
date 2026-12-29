import type { Metadata } from "next"
import { SupplierOrder } from "@/components/procurement/supplier/supplier-order"

// The order as it stands now: never a stored copy.
export const dynamic = "force-dynamic"
export const revalidate = 0

/** What a messenger shows of a pasted link: it names neither the buyer nor what is bought. */
export const metadata: Metadata = { title: "Sifariş · Заказ · Order", robots: { index: false, follow: false, nocache: true } }

/** A supplier's own page of one order (src/lib/procurement/order-link). It reads nothing itself: one public route decides what a person without a login is told. */
export default async function SupplierOrderPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string | string[] }> }) {
  const { token } = await params
  const { lang } = await searchParams
  return <SupplierOrder key={token} token={token} initialLang={lang === "az" || lang === "ru" || lang === "en" ? lang : null} />
}
