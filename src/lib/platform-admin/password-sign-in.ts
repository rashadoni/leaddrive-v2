/**
 * Whether the CRM password still opens the platform administration.
 *
 * Until the administrator turns it off (devices page, once two devices are proven), it does, exactly as
 * before. Afterwards his CRM sign-in is an ordinary administrator's of his own company: auth.ts puts the
 * lesser role into the session, so everything that asks for `superadmin` — the administration, its API,
 * every cross-tenant exception — refuses at once, without each place having to know.
 */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"

export async function passwordOpensPlatform(userId: string): Promise<boolean> {
  const admin = await runWithRlsBypass(() => prisma.platformAdmin.findUnique({
    where: { userId },
    select: { passwordSignInOffAt: true },
  }))
  return !admin?.passwordSignInOffAt
}

/** The role a CRM session carries. Asks the database for a platform administrator only. */
export async function crmSessionRole(userId: string, role: string): Promise<string> {
  if (role !== "superadmin") return role
  return await passwordOpensPlatform(userId) ? role : "admin"
}
