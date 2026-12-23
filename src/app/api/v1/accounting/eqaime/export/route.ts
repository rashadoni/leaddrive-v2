import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { answer, refuse } from "@/lib/erp/http"
import { eqaimeRequest, listMissingEqaime } from "@/lib/erp/eqaime-store"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { eqaimeSheet } from "@/lib/erp/report-sheet"

/** «Наличие e-qaimə» as an Excel file, in the reader's language (ERP card 019). */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const asked = eqaimeRequest(new URL(req.url).searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const [list, words, entity] = await Promise.all([
    listMissingEqaime(orgId, asked), reportWords(req),
    (asked.legalEntityId ? prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: asked.legalEntityId }, select: { name: true } }) : null) as Promise<{ name: string } | null> | null,
  ])
  return sheetFile(eqaimeSheet(list, { from: asked.from ?? "", to: asked.to ?? "" }, entity?.name ?? "", words.t), "e-qaime.xlsx")
}))
