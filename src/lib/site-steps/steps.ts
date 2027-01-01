/**
 * From the marketing site to a sale, as a count of steps (owner 2027-01-01: «Страница и счётчик»; mockup
 * docs/mockups/sales-page). The site says «opened» and «pressed»; the rest — a request, the owner's answer, a trial,
 * a plan — the program already knows from its own rows.
 *
 * Nothing of a person is counted: no cookie, no identifier, no address. So «opened» is how many times, not how many
 * people, and the site's cookie policy says exactly that.
 *
 * Pure: the proxy, the route, the card and the tests read it.
 */
export const SITE_STEP_URI = "/api/v1/public/site-step"

export const SITE_PAGES = ["home", "sales", "solution", "compare", "blog", "other"] as const
export const SITE_STEPS = ["open", "press"] as const
export const SITE_SOURCES = ["instagram", "facebook", "google", "whatsapp", "tiktok", "direct", "other"] as const
export type SitePage = (typeof SITE_PAGES)[number]
export type SiteStep = (typeof SITE_STEPS)[number]
export type SiteSource = (typeof SITE_SOURCES)[number]
export type SiteStepSeen = { page: SitePage; step: SiteStep; source: SiteSource }

const oneOf = <T extends string>(words: readonly T[], value: unknown): T | null => words.find((word) => word === value) ?? null

/** What the site sent, or null. Only words of the lists above: the address is public. */
export function readSiteStep(text: string): SiteStepSeen | null {
  if (text.length > 200) return null
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (!body || typeof body !== "object") return null
  const { page, step, source } = body as Record<string, unknown>
  const seen = { page: oneOf(SITE_PAGES, page), step: oneOf(SITE_STEPS, step), source: oneOf(SITE_SOURCES, source) }
  return seen.page && seen.step && seen.source ? (seen as SiteStepSeen) : null
}

export const FUNNEL_STEPS = ["open", "press", "asked", "allowed", "started", "paid"] as const
export type FunnelStep = (typeof FUNNEL_STEPS)[number]
export const FUNNEL_DAYS = [7, 30] as const
export type SiteFunnel = {
  days: number
  steps: Array<{ step: FunnelStep; count: number; percent: number | null }>
  /** The step that keeps the smallest share of the one before it; null while there is too little to say. */
  worst: FunnelStep | null
  sources: Array<{ source: SiteSource; count: number }>
}
/** Fewer than this at a step says nothing about where people stop. */
export const WORST_FROM = 10

export function siteFunnel(days: number, counts: Record<FunnelStep, number>, sources: Partial<Record<SiteSource, number>>): SiteFunnel {
  let worst: { step: FunnelStep; share: number } | null = null
  const steps = FUNNEL_STEPS.map((step, index) => {
    const before = index ? counts[FUNNEL_STEPS[index - 1]] : 0
    // More than the step before it: requests also come from our other sites, and a share would be nonsense.
    const share = before > 0 && counts[step] <= before ? counts[step] / before : null
    if (share !== null && before >= WORST_FROM && share < 1 && (!worst || share < worst.share)) worst = { step, share }
    return { step, count: counts[step], percent: share === null ? null : Math.round(share * 100) }
  })
  return {
    days,
    steps,
    worst: (worst as { step: FunnelStep } | null)?.step ?? null,
    sources: SITE_SOURCES.map((source) => ({ source, count: sources[source] ?? 0 })).filter((row) => row.count > 0).sort((a, b) => b.count - a.count),
  }
}
