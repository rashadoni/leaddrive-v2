import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"

import { inboundPilotConfigSchema, isLineGrant, lineOpening } from "./zeytun-inbound-pilot"
import { lineRegistry } from "./zeytun-line-host"
import { readLineSpeech } from "./zeytun-line-speech"

/**
 * The phone order line standing on a VoIP channel, with the words it says first.
 *
 * Owner, 2026-12-14: «где менять приветствие… главное чтоб оно работало при
 * каждом изменении». The VoIP page offered a greeting, rules and switches for
 * such a channel, and its calls read none of them: the line has its own speech
 * (Phone orders → Assistant's speech). The page asks here and points there.
 * Null for any other channel, and when the grant cannot be read: the page then
 * shows its ordinary fields.
 */
export async function orderLineOfChannel(organizationId: string, channelConfigId: string): Promise<{ opening: string } | null> {
  try {
    const grant = inboundPilotConfigSchema.safeParse(await (await lineRegistry().forOrganization(organizationId)).loadConfig())
    if (!grant.success || !isLineGrant(grant.data) || grant.data.organizationId !== organizationId
      || grant.data.channelConfigId !== channelConfigId) return null
    const orders = grant.data.orderOrganizationId ?? organizationId
    const organization: { settings: unknown } | null = await runWithRlsBypass(() =>
      prisma.organization.findUnique({ where: { id: orders }, select: { settings: true } }))
    const speech = readLineSpeech(organization?.settings)
    return { opening: lineOpening(speech.greeting, [], speech.company) }
  } catch (error) {
    console.warn("[voip-config] order line not read", error instanceof Error ? error.name : typeof error)
    return null
  }
}
