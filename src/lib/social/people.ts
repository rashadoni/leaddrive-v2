/** Who of the company can be told about its brands. */
import { isManagerOrAbove } from "@/lib/constants"
import { checkPermission, type Role } from "@/lib/permissions"
import { prisma } from "@/lib/prisma"
import { userOpensModule } from "@/lib/user-module-access"

export interface SocialReader { id: string; name: string | null; email: string; role: string; preferredLanguage: string | null }

/** Whoever can open the section; a reviewer from outside gets nothing. */
export async function socialReaders(organizationId: string): Promise<SocialReader[]> {
  const people: Array<Omit<SocialReader, "email"> & { email: string | null; hiddenModules: string[] }> = await prisma.user.findMany({
    where: { organizationId, isActive: true, platformSupport: false, role: { not: "reviewer" } },
    select: { id: true, name: true, email: true, role: true, hiddenModules: true, preferredLanguage: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  })
  return people.filter((person): person is typeof person & { email: string } => Boolean(person.email) && checkPermission(person.role as Role, "social", "read") && userOpensModule(person, "social"))
}

/** Those chosen; nobody chosen, or none of them left — the managers and administrators. */
export function recipients(chosen: readonly string[], people: readonly SocialReader[]): SocialReader[] {
  const named = people.filter((person) => chosen.includes(person.id))
  return named.length ? named : people.filter((person) => isManagerOrAbove(person.role))
}
