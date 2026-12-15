import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { requireSuperAdmin } from "@/lib/superadmin-guard"
import { runWithRlsBypass } from "@/lib/rls-context"
import { changeTenantModules, readTenantModules } from "@/lib/tenant-module-access"
import { settingsWithAnsweredRequests } from "@/lib/tenant-requests"

const patchSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(64),
  enabled: z.boolean(),
})

const ATTEMPTS = 3

/**
 * PATCH /api/v1/admin/tenants/[id]/modules — the switches of the module card.
 * Each press is its own save, computed from the tenant as it is now; somebody
 * else's save in between is read again instead of being written over.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth

  const { id } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid module change", code: "INVALID" }, { status: 400 })
  const { ids, enabled } = parsed.data

  return runWithRlsBypass(async () => {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const tenant = await prisma.organization.findUnique({
        where: { id },
        select: { id: true, name: true, plan: true, addons: true, features: true, modules: true, settings: true, updatedAt: true },
      })
      if (!tenant) return NextResponse.json({ error: "Tenant not found", code: "NOT_FOUND" }, { status: 404 })

      const change = changeTenantModules(tenant, ids, enabled)
      if (!change.ok) {
        return NextResponse.json({
          error: change.code === "MODULE_REQUIRED" ? "Another enabled module needs this one" : "Unknown module",
          code: change.code,
          id: change.id,
          ...(change.code === "MODULE_REQUIRED" ? { requiredBy: change.requiredBy } : {}),
        }, { status: change.code === "MODULE_REQUIRED" ? 409 : 400 })
      }

      const settings = enabled ? settingsWithAnsweredRequests(tenant.settings, ids) : null
      const saved = await prisma.organization.updateMany({
        where: {
          id,
          updatedAt: tenant.updatedAt,
          features: { equals: tenant.features ?? Prisma.AnyNull },
          modules: { equals: tenant.modules ?? Prisma.AnyNull },
        },
        data: {
          features: change.features,
          modules: change.modules,
          ...(settings ? { settings: settings as Prisma.InputJsonValue } : {}),
        },
      })
      if (saved.count === 0) continue

      logAudit(auth.orgId, "update", "tenant", id, tenant.name, {
        oldValue: { features: tenant.features, modules: tenant.modules },
        newValue: { modulesSwitched: ids, enabled, features: change.features, modules: change.modules },
      })
      return NextResponse.json({
        data: readTenantModules({ plan: tenant.plan, addons: tenant.addons, features: change.features, modules: change.modules }),
      })
    }
    return NextResponse.json({ error: "Tenant is being changed by someone else. Try again.", code: "TENANT_UPDATE_CONFLICT" }, { status: 409 })
  })
}
