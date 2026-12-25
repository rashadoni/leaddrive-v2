export type PromiseStatus = "DONE" | "OVERDUE" | "OPEN"
/**
 * Who a promise was made to: the doctor of the visit, or the institution
 * itself when there was no doctor. It is kept when somebody of the reader's
 * own scope came back to that same client later — audit 2026-12-25: any
 * visit to the same clinic counted, to another doctor, a cancelled one, or
 * one by an agent outside the line.
 */
export function promiseStatus(
  promise: { customerId: string; contactId: string | null; checkInAt: Date; nextActionDueAt: Date },
  later: { byContact: Map<string, Date>; byCustomer: Map<string, Date> },
  now: Date,
): PromiseStatus {
  const last = promise.contactId ? later.byContact.get(promise.contactId) : later.byCustomer.get(promise.customerId)
  if (last && last.getTime() > promise.checkInAt.getTime()) return "DONE"
  return promise.nextActionDueAt < now ? "OVERDUE" : "OPEN"
}
