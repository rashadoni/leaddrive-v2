/**
 * Who is writing to the bot, re-read on every message like a web session is on
 * every request: an active user of an active organization with Da Vinci, read
 * with their current role and hidden modules. A changed password or «log out
 * everywhere» after the link was made ends the link, as it ends sessions.
 * A reviewer under NDA never gets the bot.
 *
 * `need`: talking to the bot needs Da Vinci; deciding a request from its card
 * (lib/requests/telegram.ts) needs «Sorğular», taking a conversation from the
 * «customer unanswered» card (lib/inbox/unanswered-alert-telegram.ts) needs
 * Omni-Channel — and both work without the AI module.
 */
import { prisma } from "@/lib/prisma"
import { checkPermission, type Role } from "@/lib/permissions"
import { getOrgModuleContext } from "@/lib/api-auth"
import { hasModule } from "@/lib/modules"
import { effectiveHiddenModules, moduleContextForUser } from "@/lib/user-module-access"

export interface StaffActor {
  orgId: string
  userId: string
  role: Role
  hiddenModules: string[]
  name: string
}

/** What the person came to the bot for: the module that must be open to them, and the right they must hold in it. */
export type StaffNeed = "ai" | "approvals" | "omnichannel"
const NEED_SCOPE: Record<StaffNeed, string> = { ai: "ai", approvals: "requests", omnichannel: "inbox" }

export type ActorRefusal = "USER_INACTIVE" | "RELINK_REQUIRED" | "NO_AI_MODULE" | "NOT_ALLOWED"

export async function loadStaffActor(link: { organizationId: string; userId: string; linkedAt: Date }, need: StaffNeed = "ai"): Promise<{ ok: true; actor: StaffActor } | { ok: false; code: ActorRefusal }> {
  const user = await prisma.user.findFirst({
    where: { id: link.userId, organizationId: link.organizationId },
    select: { id: true, name: true, role: true, isActive: true, hiddenModules: true, passwordChangedAt: true, organization: { select: { isActive: true } } },
  })
  if (!user || !user.isActive || user.organization?.isActive !== true) return { ok: false, code: "USER_INACTIVE" }
  if (user.passwordChangedAt && user.passwordChangedAt > link.linkedAt) return { ok: false, code: "RELINK_REQUIRED" }
  const role = user.role as Role
  if (role === ("reviewer" as Role) || !checkPermission(role, NEED_SCOPE[need], "read")) return { ok: false, code: "NOT_ALLOWED" }

  const hiddenModules = effectiveHiddenModules(role, user.hiddenModules) as string[]
  const orgModules = moduleContextForUser(await getOrgModuleContext(link.organizationId), { hiddenModules })
  if (!hasModule(orgModules, need)) return { ok: false, code: need === "ai" ? "NO_AI_MODULE" : "NOT_ALLOWED" }

  return { ok: true, actor: { orgId: link.organizationId, userId: user.id, role, hiddenModules, name: user.name ?? "" } }
}
