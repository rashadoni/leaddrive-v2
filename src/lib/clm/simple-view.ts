/**
 * «Простой вид договоров» (owner 2026-11-30, mock «Простой вид договоров»,
 * «Давай»): one switch of the organization. On — the contract card is a header,
 * a track of statuses, four figures, «what to do now» and four sections that
 * open on a click; the menu has five entries (deadlines since 2026-12-02, «Bizim rekvizitlər» for administrators since
 * 2026-12-03); approval is one click. Off — the
 * module as it was: every block on the card, nine menu entries, the approval
 * chain with stages, deadlines and delegates.
 *
 * On for everyone until an administrator turns it off: on 2026-11-30 no
 * organization used the blocks it hides (the contract AI flags were off for
 * all, and clients had next to no contracts). Nothing is deleted by it — the
 * hidden blocks' data stays, and their pages still open by address.
 *
 * Stored as `Organization.settings.contracts.simpleView`; absent means on.
 */

/** Menu entries of the contracts group the simple view leaves out of the sidebar. */
export const CONTRACTS_FULL_VIEW_HREFS: readonly string[] = [
  "/contracts/lifecycle",
  "/settings/intake-forms",
  "/contracts/request",
  "/settings/approval-rules",
  "/settings/approval-delegates",
]
// «/contracts/milestones» — «Сроки и обязательства» — stays in the simple view since 2026-12-02 (mock «Договор
// после подписи»): the deadlines of signed contracts are what a small firm needs after the signature.

function section(settings: unknown): Record<string, unknown> {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return {}
  const contracts = (settings as Record<string, unknown>).contracts
  return contracts && typeof contracts === "object" && !Array.isArray(contracts) ? (contracts as Record<string, unknown>) : {}
}

/** Is the simple view on for an organization with these settings? Only an explicit `false` turns it off. */
export function contractsSimpleViewOf(settings: unknown): boolean {
  return section(settings).simpleView !== false
}

/** The organization's settings with the switch set, everything else untouched. */
export function withContractsSimpleView(settings: unknown, simpleView: boolean): Record<string, unknown> {
  const base = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  return { ...base, contracts: { ...section(settings), simpleView } }
}

/** The sidebar's entries as the simple view shows them: the full-view pages left out. */
export function withoutFullViewEntries<T extends { href: string }>(items: readonly T[], simpleView: boolean): T[] {
  return simpleView ? items.filter((item) => !CONTRACTS_FULL_VIEW_HREFS.includes(item.href)) : [...items]
}
