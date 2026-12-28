import { NextResponse } from "next/server"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { readHiringSwitch } from "@/lib/mtm/hiring-store"
import { prisma } from "@/lib/prisma"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  return NextResponse.json({ success: true, data: { canManageRules: auth.canManagePersonnel, hiring: await readHiringSwitch(prisma, auth.orgId) } })
})
