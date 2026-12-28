import { withRlsAuth } from "@/lib/with-rls"
import { readReportPlace } from "@/lib/erp/accountable-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What the form of a report needs beside itself; `person` — whose money it is about, `without` — the report that is being corrected (ERP card 047i). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const asked = (name: string) => req.nextUrl.searchParams.get(name) || undefined
  return ok({ place: await readReportPlace(auth.orgId, { legalEntityId: asked("organization"), personId: asked("person"), without: asked("without") }), mayWrite: rightsOf(auth).money })
}))
