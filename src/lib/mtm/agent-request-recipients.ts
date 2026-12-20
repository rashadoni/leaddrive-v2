import { prisma } from "@/lib/prisma"
import {
  coerceAgentRequestNotifyRoles,
  MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS,
  MTM_AGENT_REQUEST_NOTIFY_ROLES_KEY,
  type MtmAgentRequestNotifyRole,
} from "@/lib/mtm/agent-request-notify-roles"

/**
 * The company's «who is told of agents' requests» (agent-request-notify-roles.ts),
 * read for one notification. A read that fails tells every role that may
 * decide, as before the setting existed: a request nobody hears of is worse
 * than one heard of twice.
 */
export async function readAgentRequestNotifyRoles(organizationId: string): Promise<MtmAgentRequestNotifyRole[]> {
  try {
    const row = await prisma.mtmSetting.findFirst({
      where: { organizationId, key: MTM_AGENT_REQUEST_NOTIFY_ROLES_KEY },
      select: { value: true },
    }) as { value: unknown } | null
    return row ? coerceAgentRequestNotifyRoles(row.value) : [...MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS]
  } catch (error) {
    console.warn("[MTM/agent-request] notify roles were not read; telling every role", error)
    return [...MTM_AGENT_REQUEST_NOTIFY_ROLE_DEFAULTS]
  }
}
