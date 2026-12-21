import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { refuse, planogramDesk } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { MAX_PACK_IMAGE_BYTES, preparePackImage } from "@/lib/mtm/planogram/pack-image"

export const runtime = "nodejs"

/** A photo of a pack → its picture on the shelf. The same picture twice is one row. */
export const POST = withRouteFieldWebRlsAuth("write", planogramDesk(async (req, ctx) => {
  const form = await req.formData().catch(() => null)
  const file = form?.get("file")
  if (!(file instanceof File) || file.size < 1) return refuse(400, "MTM_SHELF_IMAGE_INVALID")
  if (file.size > MAX_PACK_IMAGE_BYTES) return refuse(413, "MTM_SHELF_IMAGE_TOO_LARGE")
  const image = await preparePackImage(Buffer.from(await file.arrayBuffer()), { keepBackground: form?.get("background") === "keep" })
  if (!image) return refuse(422, "MTM_SHELF_IMAGE_INVALID")
  const row = await prisma.mtmShelfImage.upsert({
    where: { organizationId_sha256: { organizationId: ctx.orgId, sha256: image.sha256 } },
    create: { organizationId: ctx.orgId, sha256: image.sha256, widthPx: image.widthPx, heightPx: image.heightPx, data: new Uint8Array(image.data) },
    update: {},
    select: { id: true, widthPx: true, heightPx: true },
  })
  return NextResponse.json({ success: true, data: row }, { status: 201 })
}))
