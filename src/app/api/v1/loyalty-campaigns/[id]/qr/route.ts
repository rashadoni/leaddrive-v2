/** The QR to print: the campaign's common one, or a store's own (`?store=`). */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { contentDispositionAttachment } from "@/lib/export/tabular"
import { campaignQrPng } from "@/lib/loyalty/campaign/admin"
import { refuse } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("loyalty", "read", async (req, auth, { params }) => {
  const qr = await campaignQrPng(auth.orgId, (await params).id, req.nextUrl.searchParams.get("store"))
  if (!qr) return refuse(404, "NOT_FOUND")
  return new NextResponse(new Uint8Array(qr.bytes), {
    headers: { "Content-Type": "image/png", "Content-Disposition": contentDispositionAttachment(`QR ${qr.name.replace(/[^\p{L}\p{N} ._-]/gu, " ")}.png`), "Cache-Control": "no-store" },
  })
})
