import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { addPartyOfLine, offerLine, tieLine } from "@/lib/erp/statement-store"
import { counterpartyRights, rightsOf } from "@/lib/erp/warehouse-rights"
import { COUNTERPARTY_LIMITS } from "@/lib/erp/warehouses"

type Ctx = { params: Promise<{ id: string }> }

/** The line offered again, with the payer or the receiver a person has named (rule D-37v). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const party = req.nextUrl.searchParams.get("counterparty")?.slice(0, 64) ?? ""
  return party ? ok({ offer: await offerLine(auth.orgId, (await params).id, party) }) : refuse("INVALID", 400)
}))

const fresh = z.object({ name: z.string().trim().min(1).max(COUNTERPARTY_LIMITS.name) }).strict()
/** «Завести карточку»: the one the bank names becomes a counterparty, and the line is offered for it (rule D-37v). */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId, role, erpProfile }, { params }) => answer(async () => {
  if (!counterpartyRights({ orgId, role, erpProfile }).mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  const parsed = fresh.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ offer: await addPartyOfLine(orgId, userId, role, (await params).id, parsed.data.name) }, 201)
}))

const schema = z.object({ payment: z.string().trim().min(1).max(64) }).strict()
/** «Это он»: the line is the payment typed by hand, nothing is written a second time (rule D-37b). */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  await tieLine(orgId, userId, (await params).id, parsed.data.payment)
  return ok({ tied: true })
}))
