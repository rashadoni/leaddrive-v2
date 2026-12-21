import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { requireAttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { readOwnDossierView } from "@/lib/mtm/employee-dossier-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"

/** «Mənim məlumatlarım» in the Time app: the person's own file as HR keeps it — read only, the three numbers masked. */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    const self = { organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }
    return attendanceRequestResponse(await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const timezone = await requireAttendanceSelf(tx, self)
      return readOwnDossierView(tx, self.organizationId, self.agentId, currentDateKey(new Date(), timezone))
    }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
