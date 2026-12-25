import { NextRequest, NextResponse } from "next/server"
import { logAudit } from "@/lib/prisma"
import { cardViewer } from "@/lib/person-card/viewer"
import { brandSchema, invalid, refused } from "@/lib/social/brands/request"
import { createBrand, listBrands } from "@/lib/social/brands/store"
import { withSocialMonitoringMutationFence } from "@/lib/social/with-monitoring-mutation-fence"
import { withRlsAuth } from "@/lib/with-rls"

/** «Brendlər»: whom we follow and where we look. */
export const GET = withRlsAuth("social", "read", async (_req: NextRequest, auth) => {
  const viewer = await cardViewer(auth)
  return NextResponse.json({ success: true, data: { ...(await listBrands(auth.orgId)), write: viewer.can("social", "write") } })
})

export const POST = withSocialMonitoringMutationFence("social", "write", async (req: NextRequest, auth) => {
  const parsed = brandSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return invalid(parsed.error.issues[0])
  try {
    const brand = await createBrand(auth.orgId, auth.userId, parsed.data)
    await logAudit(auth.orgId, "create", "monitoring_profile", brand.id, brand.name)
    return NextResponse.json({ success: true, data: brand }, { status: 201 })
  } catch (error) { return refused(error) }
})
