/**
 * Records the voice assistant can find by name and put on screen.
 *
 * Third time this lesson has been learned in this feature, and the first two
 * are why the file exists rather than another hand-written list:
 *
 *  - navigation destinations were listed by hand and shipped without `leads`;
 *  - read tools were written one per entity and shipped without quotes, boards
 *    and per-person breakdowns;
 *  - openable records were listed by hand — extended to eight types after the
 *    owner asked for invoices, then found on the very next attempt that boards
 *    were the ninth I had not thought of.
 *
 * Each time the hole was found by the owner, not by me, because a list cannot
 * tell you what is missing from it. So this file is paired with a test that
 * walks the app's own detail routes and fails when one is neither registered
 * nor explicitly excluded. The test is the guarantee; the list is just data.
 */

export type RecordDescriptor = {
  /** Route prefix; the id is appended, unless `param` says otherwise. */
  route: string
  /**
   * The id goes in THIS query parameter instead of a path segment.
   *
   * A booking has no page of its own: the salon's day is one screen and the
   * card opens over it (`/meetings?booking=<id>`). Appending the id as a path
   * would have produced a dead link, and a dead link read out as "open it" is
   * worse than no link.
   */
  param?: string
  /** Prisma model that holds the row. */
  model: string
  /** Columns matched against what the user said, in order of usefulness. */
  searchFields: string[]
}

/**
 * One canonical list for navigation, model input validation and authorization.
 * Adding a type here intentionally makes the typed descriptor/access maps and
 * the exhaustive search dispatcher fail until the new record is fully wired.
 */
export const RECORD_TYPE_NAMES = [
  "deal",
  "contact",
  "company",
  "lead",
  "ticket",
  "invoice",
  "project",
  "contract",
  "board",
  "product",
  "quote",
  "campaign",
  "complaint",
  "event",
  "task",
  "booking",
] as const

export type VoiceRecordType = (typeof RECORD_TYPE_NAMES)[number]

export const RECORD_TYPES = {
  deal: { route: "/deals", model: "deal", searchFields: ["name"] },
  contact: { route: "/contacts", model: "contact", searchFields: ["fullName"] },
  company: { route: "/companies", model: "company", searchFields: ["name"] },
  lead: { route: "/leads", model: "lead", searchFields: ["contactName", "companyName"] },
  ticket: { route: "/tickets", model: "ticket", searchFields: ["subject"] },
  invoice: { route: "/invoices", model: "invoice", searchFields: ["invoiceNumber"] },
  project: { route: "/projects", model: "project", searchFields: ["name"] },
  contract: { route: "/contracts", model: "contract", searchFields: ["title"] },
  // A board is a Division. `key` is searched because the card prints it
  // ("HHH", "MEETING") and that is what a person reads out loud.
  board: { route: "/boards", model: "division", searchFields: ["name", "key"] },
  product: { route: "/products", model: "product", searchFields: ["name", "sku"] },
  quote: { route: "/quotes", model: "quote", searchFields: ["quoteNumber"] },
  campaign: { route: "/campaigns", model: "campaign", searchFields: ["name"] },
  // Complaints are Ticket rows with a one-to-one ComplaintMeta relation; there
  // is deliberately no standalone Prisma `complaint` model.
  complaint: { route: "/complaints", model: "ticket", searchFields: ["subject"] },
  event: { route: "/events", model: "event", searchFields: ["name"] },
  task: { route: "/tasks", model: "task", searchFields: ["title"] },
  // Встречи (салон, мастер, клиент). Ищется по имени клиента и по номеру —
  // по тому, что звонящий называет о себе. Карточка открывается параметром,
  // а не путём: см. `param`.
  booking: { route: "/meetings", model: "booking", param: "booking", searchFields: ["name", "phone"] },
} satisfies Record<VoiceRecordType, RecordDescriptor>

/**
 * Detail routes that exist but must NOT be voice-openable, with the reason.
 *
 * Written down rather than merely absent: the test cannot tell a decision from
 * an oversight, and an oversight is exactly what keeps happening here.
 *
 *  - "internal"  — a tool surface, not a customer record (cobrowse sessions).
 *  - "config"    — a template or definition, not data to look at.
 *  - "nested"    — reachable only inside a parent; opening it alone is
 *                  meaningless without the context it sits in.
 *  - "pending"   — a real record type nobody has registered yet. Countable, and
 *                  meant to shrink.
 */
export const NOT_OPENABLE: Record<string, "internal" | "config" | "nested" | "pending"> = {
  "cobrowse/[id]": "internal",
  "marketplace/demo/[id]": "internal",
  "forms/[id]": "config",
  // «Мы платим»: a supplier's bill, an old payment order or an e-qaimə — the id names which (bill-, order-, eqaime-).
  "finance/pay/[id]": "pending",
  "finance/e-qaime/[id]": "pending",
  "finance/funds/[id]": "pending",
  // An invoice that writes itself: a schedule, or a contract («c-<id>»).
  "invoices/recurring/[id]": "pending",
  // A customer's statement of account: the customer and the period, not a record of its own.
  "invoices/reconcile/[key]": "nested",
  // A contract template being written (src/components/contracts/template-page.tsx) — settings, not a record.
  "contracts/templates/[id]": "config",
  // An organization the books are kept for: its requisites and signatures.
  "accounting/settings/organizations/[id]": "config",
  // An entry made by hand or a document taken back (ERP card 027).
  "accounting/operations/[id]": "pending",
  "accounting/advance-invoices/[id]": "pending",
  // «Взаимозачет НДС» of a month (ERP card 039).
  "accounting/month/operation/[id]": "pending",
  "accounting/vat/[id]": "pending",
  "accounting/vat/writeoff/[id]": "pending",
  // A section of the opening balances (ERP card 042).
  "accounting/settings/opening/[section]": "config",
  // A correction of debts and an act of the settlements (ERP card 036).
  "accounting/adjustments/[id]": "pending",
  "accounting/reconciliations/[id]": "pending",
  // A car, a machine, a laptop the company works with (ERP card 047h).
  "accounting/accountable/person/[id]": "pending",
  "accounting/currency/[id]": "pending",
  "accounting/landed/[id]": "pending",
  "accounting/accountable/report/[id]": "pending",
  "accounting/assets/[id]": "pending",
  // A document of the bank or of the cash desk (ERP card 032).
  "accounting/bank/[way]": "pending",
  "accounting/cash/[way]": "pending",
  // An item of «Номенклатура»: the CRM product with the book's fields, not yet a record the assistant opens.
  "warehouse/nomenclature/[id]": "pending",
  "warehouse/warehouses/[id]": "pending",
  "warehouse/counterparties/[id]": "pending",
  // The stock documents (ERP cards 015–018).
  "warehouse/eqaime/[id]": "pending",
  "warehouse/receipts/[id]": "pending",
  "warehouse/sales/[id]": "pending",
  "warehouse/returns/[kind]": "pending",
  "warehouse/production/[id]": "pending",
  "warehouse/supply/[id]": "pending",
  "warehouse/requisitions/[id]": "pending",
  "warehouse/surpluses/[id]": "pending",
  "warehouse/write-offs/[id]": "pending",
  "warehouse/opening-stock/[id]": "pending",
  "warehouse/stocktakings/[id]": "pending",
  "warehouse/transfers/[id]": "pending",
  // The prices of one item through the year, and a kind of prices with its customers (ERP card 047g).
  "warehouse/prices/items/[id]": "nested",
  "warehouse/prices/kinds/[id]": "config",
  "settings/channels/connect/[channel]": "config",
  // Reached from the contracts and the personnel section: requisites, a person's own data.
  "contracts/counterparties/company/[id]": "pending",
  "contracts/counterparties/person/[id]": "pending",
  "mtm/attendance/people/[agentId]": "pending",
  "knowledge-base/[id]": "config",
  "surveys/[id]": "config",
  "loyalty/accounts/[id]": "nested",
  "offers/[id]": "pending",
  "health/[id]": "pending",
  "insurance/[id]": "pending",
  "energy/[id]": "pending",
  "media/[id]": "pending",
  // An employee's own section (their clients). Like the other MTM cards, not
  // registered for voice yet; nothing in it is read aloud until it is.
  "mtm/agents/[id]": "pending",
  "procurement/requests/[id]": "pending",
  "procurement/orders/[id]": "pending",
  "procurement/budgets/[id]": "pending",
  "procurement/tenders/[id]": "pending",
  "procurement/info/[id]": "pending",
  "procurement/suppliers/[id]": "pending",
  "procurement/auctions/[id]": "pending",
  "manufacturing/orders/[id]": "pending",
  // A document out for signature: a file and who signs it, seen only by those it concerns.
  "signatures/[id]": "pending",
  // One sending of a file to many people: the same people, the same rule.
  "signatures/batch/[id]": "pending",
  // A request and its decision: seen only by the author, the deciders and administrators.
  "requests/[id]": "pending",
  // One call as the conversation analysis read it: the customer's words and a supervisor's decisions.
  // Not registered for voice; nothing in it is read aloud until it is.
  "voip/insights/[id]": "pending",
  // What a kind of request asks and who decides it — settings, not a record.
  "requests/types/[key]": "config",
  // A boards team (its people's tasks). A grouping of people, not a record the
  // assistant reads aloud; like the boards themselves, not registered for voice.
  "boards/team/[teamId]": "pending",
  // The shelf editor: a drawing to work in, nothing in it to read aloud.
  "mtm/planograms/[id]": "pending",
  "mtm/contacts/[id]": "pending",
  "mtm/customers/[id]": "pending",
  "mtm/promotions/[id]": "pending",
  "mtm/tasks/[id]": "pending",
  // A pharmacy's phone order: callers' own words and prices, for a manager
  // to check. Not registered for voice, like the MTM cards above.
  "orders/[id]": "pending",
  // An operational surface for dispatching calls, not a customer record the
  // voice agent reads aloud. Keeping it unopenable holds the read-only line.
  "voip/call-queues/[id]": "internal",
}

/**
 * Тот же список, но типом `RecordDescriptor`.
 *
 * `satisfies` выше оставляет каждой записи её литеральный тип, и у тех, где
 * `param` не написан, этого свойства в типе нет вовсе — читать его у
 * объединения нельзя. Через эту функцию оно читается у всех одинаково.
 */
export function recordDescriptor(type: VoiceRecordType): RecordDescriptor {
  return RECORD_TYPES[type]
}

export function recordRoute(type: string, id: string): string | null {
  const d = RECORD_TYPES[type as VoiceRecordType] as RecordDescriptor | undefined
  if (!d) return null
  return d.param
    ? `${d.route}?${d.param}=${encodeURIComponent(id)}`
    : `${d.route}/${id}`
}

/**
 * The inverse: which record, if any, is this path showing?
 *
 * It reads the same table as `recordRoute`, so a record type added above is
 * understood in both directions at once. This is how "change the phone" finds
 * its lead — from the browser's own location, never from model output, and the
 * id is still re-checked against the caller's tenant and record filters on the
 * server before anything is prepared.
 */
export function recordFromPath(
  pathname: string,
): Readonly<{ type: VoiceRecordType; id: string }> | null {
  for (const type of RECORD_TYPE_NAMES) {
    // Запись, которую открывают параметром, по одному пути не узнаётся:
    // консоль передаёт `usePathname()`, где строки запроса нет вовсе. Значит
    // «та, что открыта на экране» для встреч пока не работает — и это лучше,
    // чем принять `/meetings` за какую-то одну встречу.
    if (recordDescriptor(type).param) continue
    const prefix = `${RECORD_TYPES[type].route}/`
    if (!pathname.startsWith(prefix)) continue
    const rest = pathname.slice(prefix.length)
    // A detail page only: `/leads/abc123`, not `/leads/abc123/edit` and not
    // a named sub-route like `/tasks/board`.
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(rest)) continue
    return { type, id: rest }
  }
  return null
}

/**
 * Types read_record can read. Lives here, in the client-safe module, because
 * the tool registry is imported by the browser voice console: importing it
 * from record-read.ts dragged @/lib/prisma (and node:async_hooks) into the
 * client compile and broke `next build` outright. Boards are absent on
 * purpose - their card is a task list, covered by get_boards_summary.
 */
export const VOICE_READABLE_TYPES = [
  "deal",
  "contact",
  "company",
  "lead",
  "ticket",
  "invoice",
  "project",
  "contract",
  "product",
  "booking",
] as const
export type VoiceReadableType = (typeof VOICE_READABLE_TYPES)[number]
