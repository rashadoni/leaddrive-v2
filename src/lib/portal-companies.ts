import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"

/** One address in more companies than this is not a customer; each one costs a password comparison or a letter. */
const MAX_COMPANIES_PER_ADDRESS = 5

/**
 * The companies whose portal this address may enter, for a request that came to the common address and names none.
 * All of them, the oldest contact first — never «whichever row came back»: any company can write somebody else's
 * customer into its own contacts, and that row must not stand in front of the real one.
 */
export async function portalCompaniesOfEmail(email: string, password: "set" | "unset"): Promise<string[]> {
  const rows: Array<{ organizationId: string }> = await runWithRlsBypass(async () => await prisma.contact.findMany({
    where: {
      email,
      isActive: true,
      portalAccessEnabled: true,
      portalPasswordHash: password === "set" ? { not: null } : null,
      organization: { isActive: true },
    },
    select: { organizationId: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    distinct: ["organizationId"],
    take: MAX_COMPANIES_PER_ADDRESS,
  }))
  return rows.map((row) => row.organizationId)
}
