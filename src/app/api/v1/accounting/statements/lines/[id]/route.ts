import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { offerLine, tieLine } from "@/lib/erp/statement-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** The line offered again, with the payer or the receiver a person has named (rule D-37v). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const party = req.nextUrl.searchParams.get("counterparty")?.slice(0, 64) ?? ""
  return party ? ok({ offer: await offerLine(auth.orgId, (await params).id, party) }) : refuse("INVALID", 400)
}))

const schema = z.object({ payment: z.string().trim().min(1).max(64) }).strict()
/** «Это он»: the line is the payment typed by hand, nothing is written a second time (rule D-37b). */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  await tieLine(orgId, userId, (await params).id, parsed.data.payment)
  return ok({ tied: true })
}))
