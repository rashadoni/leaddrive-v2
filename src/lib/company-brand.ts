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
export const COMPANY_BRAND_SELECT = { slug: true, plan: true, addons: true, modules: true, features: true, settings: true, createdAt: true } as const

/**
 * From this day a new company is told its leaddrive.app address, so its letters lead there. The companies before it
 * work at leaddrivecrm.org (owner, 2026-12-29: «не хочу чтоб им опять менять ссылку»), and a letter that led them to
 * the other address would meet them with the sign-in page.
 */
const TOLD_NEW_ADDRESS_FROM = Date.parse("2026-12-30T00:00:00Z")

interface CompanyBrand { brand: Brand; slug: string | null; ownAddress: boolean }

const KEPT_MS = 60_000
const kept = new Map<string, CompanyBrand & { until: number }>()

/** A minute per company: every document asks, and a module switched on reaches the next page soon enough. Never throws. */
export async function readCompanyBrand(orgId: string | null | undefined, now = Date.now()): Promise<CompanyBrand> {
  const plain = { brand: "leaddrive" as Brand, slug: null, ownAddress: false }
  if (!orgId) return plain
  const known = kept.get(orgId)
  if (known && known.until > now) return known
  try {
    const org = await runWithTenant(orgId, () => prisma.organization.findUnique({ where: { id: orgId }, select: COMPANY_BRAND_SELECT }))
    if (!org) return plain
    const brand = productLineOf(org) as Brand
    const ownAddress = brand === "staffdrive" || (org.createdAt instanceof Date && org.createdAt.getTime() >= TOLD_NEW_ADDRESS_FROM)
    const answer = { brand, slug: org.slug as string, ownAddress, until: now + KEPT_MS }
    kept.set(orgId, answer)
    return answer
  } catch {
    return plain
  }
}

/** Where a letter to this company's people leads: to the address the company was told. */
export async function companyAppUrl(orgId: string | null | undefined): Promise<string> {
  const { brand, slug, ownAddress } = await readCompanyBrand(orgId)
  return ownAddress && slug ? companyAddress(slug, brand) : APP_URL
}

/** Tests only. */
export function forgetCompanyBrands(): void {
  kept.clear()
}
