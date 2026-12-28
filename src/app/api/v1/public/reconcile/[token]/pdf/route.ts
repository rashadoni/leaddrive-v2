/** «PDF yüklə» of the act a customer opens from its link, in the language the page is read in (`?lang=`). */
import { NextRequest, NextResponse } from "next/server"
import { actPdf, findAct } from "@/lib/invoices/reconcile/acts"
import { SHEET_LANGUAGES, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { runWithTenant } from "@/lib/rls-context"

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const found = await findAct((await params).token)
  if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const asked = req.nextUrl.searchParams.get("lang")
  try {
    const file = await runWithTenant(found.orgId, () => actPdf(found.orgId, found.id, (SHEET_LANGUAGES as readonly (string | null)[]).includes(asked) ? asked as SheetLanguage : undefined))
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return new NextResponse(new Uint8Array(file.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("[public/reconcile] pdf failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
