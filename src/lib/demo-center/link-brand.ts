import { cache } from "react"
import { hashOneTimeToken } from "@/lib/one-time-token"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { validRawDemoToken } from "./access"
import { demoBrandOf, type DemoBrand } from "./brand"

/**
 * The partner whose demo a link opens (brand.ts), read before the page is
 * drawn: its title and tab icon are the partner's too. A link nobody issued,
 * or a database that did not answer, is LeadDrive's page, as it was.
 */
export const demoLinkBrand = cache(async (token: string): Promise<DemoBrand | null> => {
  if (!validRawDemoToken(token)) return null
  const grant = await runWithRlsBypass(() =>
    prisma.demoGrant.findUnique({
      where: { tokenHash: hashOneTimeToken(token) },
      select: { request: { select: { source: true } } },
    }),
  ).catch(() => null)
  return demoBrandOf(grant?.request.source)
})
