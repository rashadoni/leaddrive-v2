import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { badRequest } from "@/lib/procurement/access"
import { plannedCostsFor } from "@/lib/procurement/product-costs"
import { withRlsAuth } from "@/lib/with-rls"

const MAX_IDS = 200

/**
 * The purchase prices of several products in one currency, for the price of a discount in a quote. Only for who sees
 * them (`procurement-costs`); a price in another currency is left out — there are no exchange rates.
 */
export const GET = withRlsAuth("procurement-costs", "read", async (req, { orgId }) => {
  const params = new URL(req.url).searchParams
  const ids = [...new Set((params.get("ids") ?? "").split(",").map((id) => id.trim()).filter(Boolean))]
  const currency = params.get("currency") ?? ""
  if (!/^[A-Z]{3}$/.test(currency) || ids.length > MAX_IDS) return badRequest("Invalid input")
  const costs = await plannedCostsFor(prisma, orgId, ids, currency)
  return NextResponse.json({ success: true, data: Object.fromEntries([...costs].map(([id, price]) => [id, Number(price)])) }, { headers: { "Cache-Control": "private, no-store" } })
})
