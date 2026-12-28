import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { dealChange } from "@/lib/deals/deal-change"

/** How a company stands and what to do about it: pure rules of its card. */

export interface CardDeal { id: string; name: string; stage: string; valueAmount: number | string; currency: string; createdAt: string }
export interface TimelineEntry {
  id: string
  type: "activity" | "deal" | "ticket" | "call" | "email" | "message"
  title: string
  subtitle?: string
  date: string
  meta?: { activityType?: string; relatedType?: string | null; stage?: string; status?: string | null; direction?: string | null; duration?: number | null; channel?: string | null } & Record<string, unknown>
}

export type CompanyGroup = "removed" | "inactive" | "quiet" | "deals" | "contract" | "pharmacy" | "people" | "idle" | "empty"
export type CompanyAct = "deals" | "person" | "deal" | "contract" | "record"

/** A closed deal is not open under any spelling of its stage. */
export const isOpenDeal = (deal: { stage: string }) => !["WON", "LOST"].includes(canonicalDealStage(deal.stage))

/** After this many days with nothing written down a company with open deals is a forgotten one. */
export const QUIET_DAYS = 30

/** The newest entry that says somebody was in touch: not a deal, a ticket, a task or a change a deal wrote by itself. */
export function lastTouch(timeline: readonly TimelineEntry[]): string | null {
  const touched = timeline.filter((entry) => entry.type === "call" || entry.type === "email" || entry.type === "message"
    || (entry.type === "activity" && entry.meta?.activityType !== "task" && !changeOf(entry)))
  return touched.reduce<string | null>((last, entry) => (last && last >= entry.date ? last : entry.date), null)
}

/** The row a deal wrote into the history by itself, in the shape `useDealChangeWords` reads. */
export function changeOf(entry: TimelineEntry) {
  const row = { type: entry.meta?.activityType, relatedType: entry.meta?.relatedType, subject: entry.title }
  return entry.type === "activity" && dealChange(row) ? row : null
}

export function companyGroup(company: {
  status: string; category: string; externalSource: string | null; externalRemovedAt: string | null
  contacts: readonly unknown[]; deals: readonly { stage: string }[]
}, seen: { liveContracts: number; lastTouch: string | null }, now = Date.now()): CompanyGroup {
  if (company.externalRemovedAt) return "removed"
  if (company.status === "inactive" || company.category === "inactive") return "inactive"
  if (company.deals.some(isOpenDeal)) return seen.lastTouch && now - new Date(seen.lastTouch).getTime() > QUIET_DAYS * 86_400_000 ? "quiet" : "deals"
  if (seen.liveContracts > 0) return "contract"
  // A pharmacy of the 1C list orders by phone: no deal and no contact person is how it usually is.
  if (company.externalSource) return "pharmacy"
  if (company.contacts.length === 0) return "people"
  return company.deals.length > 0 ? "idle" : "empty"
}

/** The band's buttons; the first is what to do now. */
export function bandActs(group: CompanyGroup, may: { deal: boolean; contract: boolean; person: boolean; record: boolean }): CompanyAct[] {
  const order: CompanyAct[] = group === "removed" || group === "inactive" ? ["record"]
    : group === "quiet" ? ["record", "deals", "deal", "contract"]
    : group === "deals" ? ["deals", "record", "deal", "contract"]
    : group === "people" ? ["person", "deal", "contract", "record"]
    : ["deal", "contract", "record"]
  return order.filter((act) => act === "deals" || may[act])
}

/** A site is written down with or without «https://»; anything that is not a web address is not a link. */
export function siteHref(website: string): string | null {
  const text = website.trim()
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/]+:\d+(\/|$)/.test(text) ? text : `https://${text}`)
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null
  } catch { return null }
}

/** The stored status of a call → its key in `voip.statusLabels`. */
const CALL_STATUS: Record<string, string> = {
  initiated: "initiated", queued: "initiated", ringing: "ringing", "in-progress": "inProgress", answered: "inProgress", completed: "completed",
  "no-answer": "noAnswer", busy: "busy", failed: "failed", blocked: "failed", canceled: "canceled", cancelled: "canceled",
}
export const callStatusKey = (status: string | null | undefined) => CALL_STATUS[(status ?? "").replace(/_/g, "-")] ?? "unknown"

export const callLength = (seconds: number | null | undefined) => (seconds ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : null)
