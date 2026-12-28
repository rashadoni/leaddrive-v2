import type { Metadata } from "next"
import { VacancyPageView } from "@/components/mtm/vacancy-page"
import { HIRING_LINK_SOURCES } from "@/lib/mtm/hiring"
import { readVacancyAdvert } from "@/lib/mtm/hiring-store"

export const dynamic = "force-dynamic"
export const revalidate = 0
/** What a messenger shows of a pasted link; the position is on the page itself. */
export const metadata: Metadata = { title: "Vakansiya", robots: { index: false, follow: false, nocache: true } }

/**
 * `/is/<token>` — a vacancy for people outside (src/lib/mtm/hiring-link.ts): the advertisement and a short form. `?m=` says where
 * the link was put up, `?lang=` the language. Shut for everybody until HIRING_PAGE_OPEN: then every link says «closed».
 */
export default async function VacancyPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ m?: string | string[] }> }) {
  const { token } = await params, { m } = await searchParams
  const advert = await readVacancyAdvert(token).catch(() => null)
  return <VacancyPageView key={token} token={token} advert={advert} source={HIRING_LINK_SOURCES.find((one) => one === m) ?? "site"} />
}
