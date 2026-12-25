import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { savedSettingsSchema } from "@/lib/erp/ledger-reports"
import { saveSettings } from "@/lib/erp/ledger-reports-store"

/** «Сохранить настройки…» (ERP card 028, rule D-7.9): under a name, for the colleagues too. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = savedSettingsSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ saved: await saveSettings(orgId, userId, parsed.data) }, 201)
}))
