import type { Metadata } from "next"
import { QuoteClientView } from "@/components/cpq/quote-client-view"

// The quote as it stands now: never a stored copy.
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * What a messenger shows of a pasted link is the title, to everybody in the chat: it names neither the
 * seller, nor the customer, nor a price.
 */
export const metadata: Metadata = {
  title: "Kommersiya təklifi · Коммерческое предложение",
  robots: { index: false, follow: false, nocache: true },
}

/**
 * /q/[token] — a quote's own page for its customer, the button of the letter and the link the manager
 * sends (src/lib/cpq/client-link.ts). It reads nothing itself: the view asks
 * GET /api/v1/public/quotes/[token] in the customer's browser, so one route decides what a person with
 * no login is told — and a messenger fetching the address for a preview opens nothing.
 */
export default async function QuoteClientPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string | string[] }> }) {
  const { token } = await params
  const { lang } = await searchParams
  // The language the letter was written in, so the page the customer opens from it speaks the same.
  const initialLang = lang === "az" || lang === "ru" || lang === "en" ? lang : null
  return <QuoteClientView key={token} token={token} initialLang={initialLang} />
}
