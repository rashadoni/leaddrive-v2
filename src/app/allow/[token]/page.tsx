import type { Metadata } from "next"
import { DecisionView } from "@/components/access-gate/decision-view"

export const dynamic = "force-dynamic"
export const revalidate = 0

export const metadata: Metadata = {
  title: "Заявка на доступ",
  robots: { index: false, follow: false, nocache: true },
}

/**
 * /allow/[token] — where the buttons of the owner's letter lead (src/lib/access-gate). The page reads
 * nothing itself and opening it does nothing: the view asks and decides by POST, from this page only.
 * `?no=1`: he pressed «refuse» in the letter, so the page asks about that.
 */
export default async function AllowPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ no?: string | string[] }> }) {
  const { token } = await params
  const { no } = await searchParams
  return <DecisionView key={token} token={token} refusing={no === "1"} />
}
