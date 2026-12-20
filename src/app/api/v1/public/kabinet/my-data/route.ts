import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireAttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { readOwnDossierView } from "@/lib/mtm/employee-dossier-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"

/** «Mənim məlumatlarım»: the person's own file as HR keeps it — read only, the three numbers masked. */
export const GET = withKabinet(async (_req, self) => {
  const view = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const timezone = await requireAttendanceSelf(tx, self)
    return readOwnDossierView(tx, self.organizationId, self.agentId, currentDateKey(new Date(), timezone))
  })
  return kabinetJson({ success: true, data: view })
})
