import { prisma } from "@/lib/prisma"
import { DEFAULT_CURRENCY } from "@/lib/currency"
import { runWithTenant } from "@/lib/rls-context"

/**
 * The currency an organisation works in — what a new invoice, offer, deal or
 * product starts in.
 *
 * Browser code used `DEFAULT_CURRENCY` for this, i.e.
 * `process.env.NEXT_PUBLIC_DEFAULT_CURRENCY || "USD"`. Next.js inlines
 * NEXT_PUBLIC_* at BUILD time and the deploy build never set it, so in the
 * browser it was "USD" while the server (PM2 env) read "AZN" — verified in the
 * live chunks on 2026-09-22. A new invoice started in dollars even in the one
 * organisation that had set «Default currency: AZN» in Invoice settings, which
 * no form read.
 *
 * Order: the default the organisation chose in Invoice settings; else its base
 * currency (the `Currency` row marked `isBase`); else the deployment's default.
 * It only picks a code — nothing is converted (there are no exchange rates).
 *
 * Reads tenant tables: call it inside the route's RLS context (`withRls`).
 */
export async function resolveOrgDefaultCurrency(orgId: string): Promise<string> {
  return (await readOrgChosenCurrency(orgId)) ?? currencyCode(DEFAULT_CURRENCY) ?? "USD"
}

/**
 * The currency the organisation itself named (Invoice settings, else its base currency), or null. For a
 * record a command makes with nobody at a currency field: an organisation that chose nothing keeps the
 * column's own default rather than whatever the process environment says.
 */
export async function readOrgChosenCurrency(orgId: string): Promise<string | null> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const settings = (org?.settings ?? null) as Record<string, unknown> | null
  const invoice = (settings?.invoice ?? null) as Record<string, unknown> | null
  const configured = currencyCode(invoice?.defaultCurrency)
  if (configured) return configured

  const base: { code: string } | null = await prisma.currency.findFirst({
    where: { organizationId: orgId, isBase: true, isActive: true },
    select: { code: true },
  })
  return currencyCode(base?.code)
}

/** An ISO-4217-shaped code, upper-cased, or null. */
function currencyCode(value: unknown): string | null {
  if (typeof value !== "string") return null
  const code = value.trim().toUpperCase()
  return /^[A-Z]{3}$/.test(code) ? code : null
}

const DOCUMENT_CACHE_MS = 60_000
const documentCache = new Map<string, { code: string; until: number }>()

/**
 * The organisation's currency for the page being rendered (root layout → `OrgCurrencySeed`), so that an amount
 * without a currency of its own is shown in it from the first frame. Kept a minute per organisation: every
 * document asks, and a changed setting reaching the next page within a minute is enough. Never throws — a
 * failed read leaves the browser on the deployment's default, as before.
 */
export async function readOrgCurrencyForDocument(orgId: string | null | undefined, now = Date.now()): Promise<string | null> {
  if (!orgId) return null
  const cached = documentCache.get(orgId)
  if (cached && cached.until > now) return cached.code
  try {
    const code = await runWithTenant(orgId, () => resolveOrgDefaultCurrency(orgId))
    documentCache.set(orgId, { code, until: now + DOCUMENT_CACHE_MS })
    return code
  } catch {
    return null
  }
}

/** Tests only. */
export function resetOrgCurrencyDocumentCache(): void {
  documentCache.clear()
}
