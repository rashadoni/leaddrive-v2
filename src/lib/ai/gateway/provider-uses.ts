/**
 * For «Настройки → Ключи ИИ»: per provider, the parts of the CRM that call it and that this organization has.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { getOrgModuleContext } from "@/lib/api-auth"
import { featureFlagsToArray, hasModule, type ModuleId } from "@/lib/modules"
import { AI_USES, PROVIDER_USES, SELF_KEY_PROVIDERS, type AiUseId } from "./features"

export type ProviderUse = {
  provider: (typeof SELF_KEY_PROVIDERS)[number]
  /** The provider's uses this organization has, in the provider's order. */
  uses: AiUseId[]
}

export async function providerUses(orgId: string): Promise<ProviderUse[]> {
  const [ctx, org] = await Promise.all([
    getOrgModuleContext(orgId),
    runWithTenant(orgId, () => prisma.organization.findUnique({ where: { id: orgId }, select: { features: true } })),
  ])
  const features = new Set(featureFlagsToArray(org?.features))
  const open = (id: AiUseId) => {
    const use = AI_USES[id] as { module: string; feature?: string }
    return hasModule(ctx, use.module as ModuleId) && (!use.feature || features.has(use.feature))
  }
  return SELF_KEY_PROVIDERS.map((provider) => ({ provider, uses: PROVIDER_USES[provider].filter(open) }))
}
