/**
 * «Da Vinci на странице» (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci` — «Давай»): what Da Vinci can do
 * on the page the person is looking at — the jobs with a file that the CRM already has, gathered behind one button
 * in the header, and a question to ask.
 *
 * A job is never a new right and never a new screen: it is the address of the screen that already does it, with
 * `?job=<id>` (src/lib/client/page-job.ts) — that screen opens its own window, asks for its own permission and saves
 * with its own button. Da Vinci itself still only reads (owner, 2026-12-15).
 *
 * Pure: the header's button and its test both read this.
 */
import type { ModuleId } from "@/lib/modules"
import type { NewFeature } from "@/lib/new-features"

export const PAGE_JOB_IDS = ["bill-file", "bank-statement", "requisites-file", "template-word", "price-list"] as const
export type PageJobId = (typeof PAGE_JOB_IDS)[number]

export interface PageJob {
  id: PageJobId
  /** The module whose screen does the job. */
  module: ModuleId
  /** The right that screen asks for: a job is not offered to someone the screen would refuse. */
  scope: string
  action: "read" | "write"
  /** The screen that does it. */
  href: string
  /** Another module the screen stands on («AI agent» of the inbox needs Da Vinci's own module). */
  needs?: ModuleId
  /** Only an administrator: the screen's own route says so. */
  adminOnly?: boolean
  /** «Yeni» for its first two weeks (src/lib/new-features.ts). */
  feature?: NewFeature
}

export const PAGE_JOBS: Record<PageJobId, PageJob> = {
  "bill-file": { id: "bill-file", module: "finance", scope: "finance", action: "write", href: "/finance?tab=payables&job=bill-file", feature: "bill.from-file" },
  "bank-statement": { id: "bank-statement", module: "finance", scope: "finance", action: "write", href: "/finance?tab=bank&job=bank-statement" },
  // «Наши реквизиты» are the organization's settings: the page saves them with the right to change settings.
  "requisites-file": { id: "requisites-file", module: "contracts", scope: "settings", action: "write", href: "/contracts/requisites?job=requisites-file" },
  "template-word": { id: "template-word", module: "contracts", scope: "contracts", action: "write", href: "/contracts/templates/new?from=word" },
  "price-list": { id: "price-list", module: "omnichannel", needs: "ai", scope: "inbox", action: "read", adminOnly: true, href: "/inbox/ai-agent?job=price-list" },
}

/** The questions the button can offer: each is one Da Vinci answers from the records it reads. */
export const PAGE_QUESTIONS = ["stuckDeals", "leadSources", "newContacts", "overdueTasks", "openTickets", "silentQuotes", "overdueInvoices", "weekDeals"] as const
export type PageQuestion = (typeof PAGE_QUESTIONS)[number]

const under = (pathname: string, ...roots: string[]) => roots.some((root) => pathname === root || pathname.startsWith(`${root}/`))

/** The jobs of the section the page belongs to, the page's own first. `tab` — `?tab=` of «Finance». */
export function pageJobIds(pathname: string, tab: string | null = null): PageJobId[] {
  if (under(pathname, "/finance")) return tab === "bank" ? ["bank-statement", "bill-file"] : ["bill-file", "bank-statement"]
  if (under(pathname, "/contracts/requisites")) return ["requisites-file", "template-word"]
  if (under(pathname, "/contracts")) return ["template-word", "requisites-file"]
  if (under(pathname, "/inbox")) return ["price-list"]
  return []
}

/**
 * The question offered on the page, and the module whose records answer it. A page without a question of its own
 * gets one about deals, or — for an organization without «Sales» — about tasks.
 */
export function pageQuestion(pathname: string, has: (module: ModuleId) => boolean): PageQuestion {
  const own: Array<[string[], PageQuestion, ModuleId]> = [
    [["/deals", "/pipeline", "/forecast"], "stuckDeals", "sales"],
    [["/leads"], "leadSources", "sales"],
    [["/quotes"], "silentQuotes", "sales"],
    [["/contacts", "/companies"], "newContacts", "crm"],
    [["/tasks"], "overdueTasks", "crm"],
    [["/boards"], "overdueTasks", "boards"],
    [["/tickets", "/support", "/complaints"], "openTickets", "support"],
    [["/invoices", "/finance"], "overdueInvoices", "finance"],
  ]
  for (const [roots, question, module] of own) {
    if (under(pathname, ...roots) && has(module)) return question
  }
  return has("sales") ? "weekDeals" : "overdueTasks"
}
