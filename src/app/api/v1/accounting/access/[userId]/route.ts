import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { giveProfile } from "@/lib/erp/access-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ userId: string }> }
const body = z.object({ profile: z.string().max(40).nullable() }).strict()

/** A profile given to a person or taken away (null). */
export const PUT = withRlsAuth<Ctx>("accounting", "write", (req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).people) return refuse("RIGHTS", 403)
  const parsed = body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ person: await giveProfile(auth.orgId, auth.userId, (await params).userId, parsed.data.profile) })
}))
