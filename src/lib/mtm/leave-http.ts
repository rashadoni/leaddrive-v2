import type { NextRequest } from "next/server"
import type { AttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { leaveFail } from "@/lib/mtm/leave-store"

/** Leave is read and written by a person at a browser, never by an API key. */
export function leaveActor(auth: AttendanceAuth): AttendanceReviewer {
  if (auth.principalType !== "session") return leaveFail("FORBIDDEN", 403)
  return { organizationId: auth.orgId, userId: auth.userId, principalType: auth.principalType }
}
export async function leaveBody(req: NextRequest): Promise<unknown> {
  const body = await readJsonRequestWithinLimit(req, 8192)
  return body.ok ? body.value : leaveFail("INVALID", body.reason === "too_large" ? 413 : 400)
}
