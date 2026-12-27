import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { eraseTrial, startWork } from "@/lib/erp/opening-check-store"

const seen = z.number().int().min(0).max(1_000_000)
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("erase"), legalEntityId: z.string().min(1).max(64), keepOpening: z.boolean(), seen }).strict(),
  z.object({ action: z.literal("start"), legalEntityId: z.string().min(1).max(64), erase: z.boolean(), seen }).strict(),
])
/** «Сбросить пробные данные» and «Начать работу» (ERP card 042a, rules A-03, A-76). `seen` — how many documents the person was shown. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const asked = parsed.data
  return ok(asked.action === "erase" ? await eraseTrial(orgId, userId, asked.legalEntityId, asked) : { check: await startWork(orgId, userId, asked.legalEntityId, asked) })
}))
