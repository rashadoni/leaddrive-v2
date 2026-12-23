import { z } from "zod"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { withRlsAuth } from "@/lib/with-rls"
import { PRICE_MODES } from "@/lib/erp/document-math"
import { readVatCalculation, writeVatCalculation } from "@/lib/erp/documents-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** «Параметры учёта → НДС → Способ расчёта НДС» (ERP card 014, rule N-09a): one for the whole tenant. */
export const GET = withRlsAuth("accounting", "read", (_req, { orgId, role }) => answer(async () => ok({
  vatCalculation: await readVatCalculation(orgId),
  mayWrite: checkPermission(role as Role, "accounting", "write", orgRoleAccess(orgId)),
})))

const schema = z.object({ vatCalculation: z.enum(PRICE_MODES) }).strict()

/** A new document opens with it; a written one keeps its own mode. */
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ vatCalculation: await writeVatCalculation(orgId, userId, parsed.data.vatCalculation) })
}))
