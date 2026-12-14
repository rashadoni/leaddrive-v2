import type { PrismaClient } from "@prisma/client"

import { prisma } from "@/lib/prisma"
import { ensureOrganizationTemplates } from "@/lib/pharmacy-orders/manager-notice"

import { inboundPilotConfigSchema, isLineGrant } from "./zeytun-inbound-pilot"
import { lineRegistry, zeytunLineHost } from "./zeytun-line-host"

type Registry = Pick<ReturnType<typeof lineRegistry>, "first" | "extras">

/** Every order line of the installation, the first one first: whatever is done for its orders is done for each. */
export async function lineHosts(registry: Registry = lineRegistry()): Promise<Array<ReturnType<typeof zeytunLineHost>>> {
  return [registry.first(), ...await registry.extras()]
}

/**
 * Each line's organization has the WhatsApp templates its orders speak with, asked for before anybody calls
 * (order-templates.ts). One organization's number, its key or Meta failing costs the others nothing.
 */
export async function ensureLineTemplates(registry: Registry = lineRegistry(),
  ensure: (orgId: string) => Promise<string[] | null> = orgId => ensureOrganizationTemplates(prisma as unknown as PrismaClient, orgId)) {
  const asked: Array<{ organizationId: string; templates: number }> = []
  for (const host of await lineHosts(registry)) {
    const grant = inboundPilotConfigSchema.safeParse(await host.loadConfig().catch(() => null))
    if (!grant.success || !isLineGrant(grant.data) || asked.some(one => one.organizationId === grant.data.orderOrganizationId)) continue
    const organizationId = grant.data.orderOrganizationId
    asked.push({ organizationId, templates: (await ensure(organizationId).catch(() => null))?.length ?? 0 })
  }
  return asked
}
