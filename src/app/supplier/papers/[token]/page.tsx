import type { Metadata } from "next"
import { SupplierPapers } from "@/components/procurement/supplier/supplier-papers"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const metadata: Metadata = { title: "Sənədlər · Документы", robots: { index: false, follow: false, nocache: true } }

/** A supplier's own page for the papers a buyer asked them for (src/lib/procurement/supplier-card). */
export default async function SupplierPapersPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string | string[] }> }) {
  const { token } = await params
  const { lang } = await searchParams
  return <SupplierPapers key={token} token={token} initialLang={lang === "az" || lang === "ru" || lang === "en" ? lang : null} />
}
