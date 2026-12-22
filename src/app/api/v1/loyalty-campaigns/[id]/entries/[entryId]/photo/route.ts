/** The photo of a receipt: unsealed for the staff of this organization, never cached. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { entryPhotoName } from "@/lib/loyalty/campaign/admin"
import { readReceiptPhoto } from "@/lib/loyalty/campaign/photos"
import { refuse } from "@/lib/loyalty/campaign/staff-http"

export const runtime = "nodejs"
type Ctx = { params: Promise<{ id: string; entryId: string }> }

export const GET = withRlsAuth<Ctx>("loyalty", "read", async (_req, auth, { params }) => {
  const { id, entryId } = await params
  const name = await entryPhotoName(auth.orgId, id, entryId)
  const photo = name ? await readReceiptPhoto(auth.orgId, name).catch(() => null) : null
  if (!photo) return refuse(404, "NOT_FOUND")
  return new NextResponse(new Uint8Array(photo.bytes), {
    headers: { "Content-Type": photo.type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" },
  })
})
