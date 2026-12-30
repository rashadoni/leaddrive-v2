import type { Metadata } from "next"
import { SupplierInfo } from "@/components/procurement/supplier/supplier-info"

// The questions as they stand now: never a stored copy.
export const dynamic = "force-dynamic"
export const revalidate = 0
/** What a messenger shows of a pasted link: it names neither the buyer nor what is asked. */
export const metadata: Metadata = { title: "Məlumat sorğusu · Запрос информации", robots: { index: false, follow: false, nocache: true } }

/** A supplier's own page of an information request (src/lib/procurement/info). */
export default async function SupplierInfoPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string | string[] }> }) {
  const { token } = await params
  const { lang } = await searchParams
  return <SupplierInfo key={token} token={token} initialLang={lang === "az" || lang === "ru" || lang === "en" ? lang : null} />
}
