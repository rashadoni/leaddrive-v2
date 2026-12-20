/**
 * GET /api/v1/contracts/:id/documents/pack/pdf — the contract, its documents and (for whoever sees invoices) its
 * invoices as one PDF (src/lib/clm/contract-pack-pdf.ts; owner 2026-12-20).
 *   ?lang=az|ru|en — the contract's and the documents' words (an invoice keeps its own); ?tz= — the sheets' times;
 *   ?download=1 — save, else open.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { checkPermission, type Role } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { buildContractPackPdf } from "@/lib/clm/contract-pack-pdf"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

type RouteContext = { params: Promise<{ id: string }> }

export const runtime = "nodejs"
export const maxDuration = 60

export const GET = withRlsAuth<RouteContext>("contracts", "read", async (req, auth, { params }) => {
  if (auth.role !== "superadmin" && !(await orgHasModule(auth.orgId, "contracts"))) return moduleDisabledResponse("contracts")
  const { id } = await params
  try {
    const search = new URL(req.url).searchParams
    // invoices only to whoever sees them on the contract's own screens: the right to read them and «Финансы» on
    const withInvoices = checkPermission(auth.role as Role, "invoices", "read") && (await readerHasModule(auth, "finance"))
    const file = await buildContractPackPdf(auth.orgId, id, { lang: search.get("lang"), tz: search.get("tz"), withInvoices })
    if (!file.ok) return NextResponse.json({ error: file.error, code: file.code }, { status: file.status })
    return new NextResponse(Buffer.from(file.bytes), { headers: pdfResponseHeaders(file.filename, search.get("download") === "1") })
  } catch (e) {
    console.error("[contracts/:id/documents/pack/pdf GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
