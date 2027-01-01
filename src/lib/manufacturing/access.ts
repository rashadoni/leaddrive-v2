import { baseRoleOf } from "@/lib/role-ids"
import { checkPermission, type Role } from "@/lib/permissions"

/**
 * Who does what in the workshop. One permission, `manufacturing`:
 *   write — the foreman (and the administrator): recipes, orders, who does what;
 *   read  — sees the orders and works on the stages given to them by name.
 * There is no separate role «worker»: a worker is whoever a stage is given to.
 */
export const mayManageProduction = (role: string) => checkPermission(role as Role, "manufacturing", "write")

/** A deal's line goes to the workshop by whoever sells it, and is handed to the customer by them too. */
export const maySellFromDeal = (role: string) => checkPermission(role as Role, "deals", "write")

/**
 * Costs and profit: the rule of the purchase prices they are made of. A `viewer`
 * reads everything by its wildcard, and a viewer is what a worker's card usually
 * is — the price of the oak is not on the worker's phone, so the wildcard alone
 * does not open it.
 */
export function seesProductionCosts(role: string): boolean {
  if (baseRoleOf(role) === "viewer") return false
  return checkPermission(role as Role, "procurement-costs", "read")
}

/** Start, finish, «problem»: the person the stage is given to, or the foreman. */
export function mayWorkOnStage(role: string, userId: string | null | undefined, stage: { assigneeId: string | null }): boolean {
  return mayManageProduction(role) || (!!userId && stage.assigneeId === userId)
}
