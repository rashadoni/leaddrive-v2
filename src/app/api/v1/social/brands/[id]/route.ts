import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { logAudit } from "@/lib/prisma"
import { cardViewer } from "@/lib/person-card/viewer"
import { brandSchema, invalid, refused } from "@/lib/social/brands/request"
import { readBrand, saveBrand, switchBrand } from "@/lib/social/brands/store"
import { withSocialMonitoringMutationFence } from "@/lib/social/with-monitoring-mutation-fence"
import { withRlsAuth } from "@/lib/with-rls"

type Context = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Context>("social", "read", async (_req: NextRequest, auth, context) => {
  const viewer = await cardViewer(auth)
  try {
    return NextResponse.json({ success: true, data: { ...(await readBrand(auth.orgId, (await context.params).id)), write: viewer.can("social", "write") } })
  } catch (error) { return refused(error) }
})

/** The whole form; `version` is the brand as the person saw it. */
export const PUT = withSocialMonitoringMutationFence<Context>("social", "write", async (req: NextRequest, auth, context) => {
  const parsed = brandSchema.extend({ version: z.string().min(1).max(64) }).safeParse(await req.json().catch(() => null))
  if (!parsed.success) return invalid(parsed.error.issues[0])
  const { version, ...input } = parsed.data
  try {
    const brand = await saveBrand(auth.orgId, auth.userId, (await context.params).id, version, input)
    await logAudit(auth.orgId, "update", "monitoring_profile", brand.id, brand.name)
    return NextResponse.json({ success: true, data: { ...brand, write: true } })
  } catch (error) { return refused(error) }
})

export const PATCH = withSocialMonitoringMutationFence<Context>("social", "write", async (req: NextRequest, auth, context) => {
  const parsed = z.object({ active: z.boolean() }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return invalid()
  try {
    const brand = await switchBrand(auth.orgId, auth.userId, (await context.params).id, parsed.data.active)
    await logAudit(auth.orgId, "update", "monitoring_profile", brand.id, `status:${parsed.data.active ? "active" : "paused"}`)
    return NextResponse.json({ success: true, data: { ...brand, write: true } })
  } catch (error) { return refused(error) }
})
