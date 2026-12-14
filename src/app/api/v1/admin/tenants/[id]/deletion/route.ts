import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireSuperAdmin } from "@/lib/superadmin-guard"
import { runWithRlsBypass } from "@/lib/rls-context"
import { readTenantWorkHistory } from "@/lib/tenant-provisioning"

/**
 * GET /api/v1/admin/tenants/[id]/deletion — what the «delete for good» window says before the button:
 * how much worked time goes with the client. Read when the window opens, so it is never yesterday's count.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth

  const { id } = await params
  return runWithRlsBypass(async () => {
    const tenant = await prisma.organization.findUnique({ where: { id }, select: { id: true } })
    if (!tenant) return NextResponse.json({ error: "Tenant not found", code: "NOT_FOUND" }, { status: 404 })
    return NextResponse.json({ data: { workHistory: await readTenantWorkHistory(id) } })
  })
}
