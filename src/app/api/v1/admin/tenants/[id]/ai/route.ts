import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { requireSuperAdmin } from "@/lib/superadmin-guard"
import { runWithRlsBypass } from "@/lib/rls-context"
import { changeTenantAiTogether, readTenantAi } from "@/lib/tenant-ai-access"

const changeSchema = z.object({
  id: z.string().min(1).max(64),
  mode: z.enum(["off", "suggest", "auto"]),
})
/** One choice, or a whole section of the list at once. */
const patchSchema = z.union([
  z.object({ changes: z.array(changeSchema).min(1).max(50) }).transform(({ changes }) => changes),
  changeSchema.transform((change) => [change]),
])

const ATTEMPTS = 3

/**
 * PATCH /api/v1/admin/tenants/[id]/ai — AI scenarios (or the assistant) of one tenant. Each press is
 * its own save over the tenant as it is now, like the module switches next to it.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth

  const { id } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid AI change", code: "INVALID" }, { status: 400 })
  const changes = parsed.data

  return runWithRlsBypass(async () => {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const tenant = await prisma.organization.findUnique({
        where: { id },
        select: { id: true, name: true, plan: true, addons: true, features: true, modules: true, updatedAt: true },
      })
      if (!tenant) return NextResponse.json({ error: "Tenant not found", code: "NOT_FOUND" }, { status: 404 })

      const change = changeTenantAiTogether(tenant, changes)
      if (!change) return NextResponse.json({ error: "Unknown AI scenario or mode", code: "UNKNOWN_SCENARIO" }, { status: 400 })

      const saved = await prisma.organization.updateMany({
        where: {
          id,
          updatedAt: tenant.updatedAt,
          features: { equals: tenant.features ?? Prisma.AnyNull },
          modules: { equals: tenant.modules ?? Prisma.AnyNull },
        },
        data: change,
      })
      if (saved.count === 0) continue

      const before = readTenantAi(tenant)
      const after = readTenantAi({ ...tenant, ...change })
      for (const { id: scenario, mode } of changes) {
        logAudit(auth.orgId, "update", "tenant", id, tenant.name, {
          oldValue: { ai: scenario, mode: before.modes[scenario] ?? (before.assistant ? "auto" : "off") },
          newValue: { ai: scenario, mode },
        })
      }
      return NextResponse.json({ data: after })
    }
    return NextResponse.json({ error: "Tenant is being changed by someone else. Try again.", code: "TENANT_UPDATE_CONFLICT" }, { status: 409 })
  })
}
