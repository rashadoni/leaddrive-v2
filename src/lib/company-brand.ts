/**
 * The name a company reads the program under, asked of the database (lib/brand.ts says the rule, lib/product-line.ts
 * whose client it is), and the address its letters lead to. Server only.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { APP_URL } from "@/lib/domains"
import { companyAddress, type Brand } from "@/lib/brand"
import { productLineOf } from "@/lib/product-line"

/** What `productLineOf` reads, for a `select`. */
export const COMPANY_BRAND_SELECT = { slug: true, plan: true, addons: true, modules: true, features: true, settings: true } as const

const KEPT_MS = 60_000
const kept = new Map<string, { brand: Brand; slug: string | null; until: number }>()

/** A minute per company: every document asks, and a module switched on reaches the next page soon enough. Never throws. */
export async function readCompanyBrand(orgId: string | null | undefined, now = Date.now()): Promise<{ brand: Brand; slug: string | null }> {
  const plain = { brand: "leaddrive" as Brand, slug: null }
  if (!orgId) return plain
  const known = kept.get(orgId)
  if (known && known.until > now) return known
  try {
    const org = await runWithTenant(orgId, () => prisma.organization.findUnique({ where: { id: orgId }, select: COMPANY_BRAND_SELECT }))
    if (!org) return plain
    const answer = { brand: productLineOf(org) as Brand, slug: org.slug as string, until: now + KEPT_MS }
    kept.set(orgId, answer)
    return answer
  } catch {
    return plain
  }
}

/** Where a letter to this company's people leads: StaffDrive's client goes to its StaffDrive address, the rest as ever. */
export async function companyAppUrl(orgId: string | null | undefined): Promise<string> {
  const { brand, slug } = await readCompanyBrand(orgId)
  return brand === "staffdrive" && slug ? companyAddress(slug, brand) : APP_URL
}

/** Tests only. */
export function forgetCompanyBrands(): void {
  kept.clear()
}
