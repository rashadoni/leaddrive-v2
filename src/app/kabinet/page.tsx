import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { KabinetApp } from "@/components/kabinet/kabinet-app"

export const dynamic = "force-dynamic"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("kabinet")
  return { title: t("pageTitle"), robots: { index: false, follow: false } }
}

/**
 * «Kabinetim» — the employee's own page from a computer (src/lib/mtm/kabinet). Without a company in the address it
 * takes the company's own address or the one this browser remembers, and asks only when there is none.
 */
export default function KabinetPage() {
  return <KabinetApp company={null} />
}
