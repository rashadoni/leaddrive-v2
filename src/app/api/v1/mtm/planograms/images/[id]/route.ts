import { prisma } from "@/lib/prisma"
import { refuse } from "@/lib/mtm/planogram/access"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

type Route = { params: Promise<{ id: string }> }

/** A pack's picture never changes under its id, so a browser keeps it for good. */
export const GET = withRouteFieldWebRlsAuth<Route>("read", async (_req, auth, { params }) => {
  const { id } = await params
  const row = await prisma.mtmShelfImage.findFirst({ where: { id, organizationId: auth.orgId }, select: { data: true } })
  if (!row) return refuse(404, "MTM_SHELF_IMAGE_NOT_FOUND")
  return new Response(new Uint8Array(row.data), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  })
})
