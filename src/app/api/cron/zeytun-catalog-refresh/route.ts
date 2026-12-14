import { NextRequest, NextResponse } from "next/server"

import { requireCronAuth } from "@/lib/cron-auth"
import { loadZeytunPharmacyCompanies } from "@/lib/pharmacy-orders/pharmacy-companies-load"
import { ensureLineTemplates } from "@/lib/voice-agent/pharmacy/line-order-organizations"
import { refreshDemoCatalogs, type DemoCatalogResult } from "@/lib/voice-agent/pharmacy/line-demo-catalog"
import { warmExtraLines, warmZeytunLine } from "@/lib/voice-agent/pharmacy/zeytun-line-host"
import { refreshZeytunLineCatalog, refreshZeytunPharmacies } from "@/lib/voice-agent/pharmacy/zeytun-catalog-refresh"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/** Keeps Zeytun's phone-line catalog under a day old, its pharmacy
 * directory current, and the directory loaded into its companies (see the
 * libraries' notes). */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  const failed = (error: unknown) => {
    void error
    // A malformed connection file: say so without echoing any of it.
    return { outcome: "failed" as const, error: "invalid_configuration" }
  }
  const catalog = await refreshZeytunLineCatalog().catch(failed)
  const pharmacies = await refreshZeytunPharmacies().catch(failed)
  const companies = await loadZeytunPharmacyCompanies().catch((error: unknown) => {
    // The kind of failure only: a database error can quote a pharmacy's row.
    console.error("[zeytun-pharmacy-companies] load failed:", error instanceof Error ? error.name : typeof error,
      (error as { code?: unknown })?.code ?? "")
    return { outcome: "failed" as const, error: "load_failed" }
  })
  // A catalog the tick just downloaded is parsed here, not inside a call.
  const line = await warmZeytunLine().catch(() => ({ outcome: "failed" as const }))
  // Other organizations' lines (zeytun-line-host.ts): a demo line's catalog is made from the one just
  // refreshed, then each line is warmed as the first. None installed: two empty lists. Never this tick's failure.
  const demoCatalogs = await refreshDemoCatalogs().catch((): DemoCatalogResult[] => [])
  const lines = await warmExtraLines().catch(() => [])
  // A number that is new to phone orders gets its WhatsApp templates before the first order (order-templates.ts).
  const templates = (await ensureLineTemplates().catch(() => [])).reduce((sum, line) => sum + line.templates, 0)
  return NextResponse.json({ ...catalog, pharmacies, companies, line, ...(demoCatalogs.length ? { demoCatalogs } : {}),
    ...(lines.length ? { lines: lines.map(warmed => warmed.outcome) } : {}), ...(templates ? { templates } : {}) },
    { status: [catalog, pharmacies, companies].some(step => step.outcome === "failed") ? 502 : 200 })
}
