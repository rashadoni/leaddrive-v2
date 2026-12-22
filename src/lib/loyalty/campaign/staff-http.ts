/** Receipt campaigns — who the staff's request comes from, and how a refusal is answered. */
import { NextResponse } from "next/server"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"
import type { SaveOutcome, StaffActor } from "./admin"

export function staffActor(auth: { orgId: string; userId: string; role: string }): StaffActor {
  return {
    userId: auth.userId,
    mayManage: checkPermission(auth.role as Role, "loyalty", "write", orgRoleAccess(auth.orgId)),
    mayHand: mayOperateTill(auth.role),
  }
}

export const refuse = (status: number, code: string, extra: Record<string, unknown> = {}) => NextResponse.json({ success: false, error: code, code, ...extra }, { status })
export const answer = (data: unknown) => NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } })

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null)
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
}

export function saveAnswer(outcome: SaveOutcome) {
  switch (outcome.kind) {
    case "gone":
      return refuse(404, "NOT_FOUND")
    case "name":
      return refuse(400, "RULES", { problem: "name" })
    case "problem":
      return refuse(400, "RULES", { problem: outcome.problem, ...(outcome.row === undefined ? {} : { row: outcome.row }) })
    case "finished":
      return refuse(409, "FINISHED")
    case "nothing":
      return refuse(409, "NOTHING_CHANGED")
    case "below_won":
      return refuse(409, "BELOW_WON", { prize: outcome.prize })
    default:
      return answer({ id: outcome.id, proposed: outcome.kind === "proposed" })
  }
}
