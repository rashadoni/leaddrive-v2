import { STATUS_TO_STAGE } from "@/lib/tasks/board-columns"
import { orgStageVocabulary } from "@/lib/deal-stage-vocabulary"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { isValidTimezone } from "@/lib/timezone"

/**
 * What «open», «done» and «late» mean, once for the screens and for Da Vinci (owner, 2026-12-15: «Да, по
 * рекомендациям» to the audit that found ten places where the two counted the same thing differently: the dashboard
 * had won deals in its open pipeline and finished tasks among the overdue, the assistant counted draft invoices as
 * debt). A new screen or AI tool that counts any of these takes the rule from here.
 *
 *  - deals: closed = the organization's won and lost stages in every spelling (`orgStageVocabulary`);
 *  - tasks: finished = every status the board shows in its «done» column (completed and cancelled included);
 *  - tickets: closed = resolved or closed; leads: closed = converted or lost;
 *  - invoices: owed = the finance screens' open statuses, late after the due day of the organization's own calendar;
 *  - «today», «this month»: the person's zone, else the organization's, else Baku — where most organizations work and
 *    no zone was ever set on production.
 */
export const TASK_DONE_STATUSES: readonly string[] = Object.entries(STATUS_TO_STAGE).filter(([, stage]) => stage === "done").map(([status]) => status)
export const TICKET_CLOSED_STATUSES: readonly string[] = ["resolved", "closed"]
export const LEAD_CLOSED_STATUSES: readonly string[] = ["converted", "lost"]
export const INVOICE_OWED_STATUSES: readonly string[] = OPEN_INVOICE_STATUSES

export const openTaskWhere = () => ({ status: { notIn: [...TASK_DONE_STATUSES] } })
export const overdueTaskWhere = (now: Date) => ({ ...openTaskWhere(), dueDate: { lt: now } })
export const openTicketWhere = () => ({ status: { notIn: [...TICKET_CLOSED_STATUSES] } })
export const openLeadWhere = () => ({ status: { notIn: [...LEAD_CLOSED_STATUSES] } })
/** `today` is the organization's day as a due date is kept (lib/finance/today): due on it is still in time. */
export const overdueInvoiceWhere = (today: Date) => ({ status: { in: [...INVOICE_OWED_STATUSES] }, balanceDue: { gt: 0 }, dueDate: { lt: today } })

export interface DealStageRule { won: readonly string[]; lost: readonly string[]; closed: readonly string[]; isWon(stage: string): boolean; isLost(stage: string): boolean }

export async function dealStageRule(orgId: string): Promise<DealStageRule> {
  const { wonStages, lostStages, closedStages } = await orgStageVocabulary(orgId)
  const won = new Set(wonStages)
  const lost = new Set(lostStages)
  return { won: wonStages, lost: lostStages, closed: closedStages, isWon: (stage) => won.has(stage), isLost: (stage) => lost.has(stage) }
}

/** A deal still in play: not in any won or lost stage. */
export const openDealWhere = (rule: DealStageRule) => (rule.closed.length ? { stage: { notIn: [...rule.closed] } } : {})

export const DEFAULT_REPORTING_ZONE = "Asia/Baku"
export function reportingZone(userZone?: string | null, orgZone?: string | null): string {
  if (isValidTimezone(userZone)) return userZone as string
  if (isValidTimezone(orgZone)) return orgZone as string
  return DEFAULT_REPORTING_ZONE
}
