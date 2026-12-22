/** The campaign in Excel: receipts, winners, participants. With whole phone numbers, so only for those who run it. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { campaignSheets } from "@/lib/loyalty/campaign/admin"
import { exportWords } from "@/lib/loyalty/campaign/export-words"
import { refuse } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("loyalty", "write", async (req, auth, { params }) => {
  const asked = req.cookies.get("NEXT_LOCALE")?.value
  const locale = asked === "ru" || asked === "en" ? asked : "az"
  const file = await campaignSheets(auth.orgId, (await params).id, exportWords(locale))
  if (!file) return refuse(404, "NOT_FOUND")
  const bytes = await buildXlsxWorkbook(file.sheets).xlsx.writeBuffer()
  return new NextResponse(new Uint8Array(bytes as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDispositionAttachment(`${file.name.replace(/[^\p{L}\p{N} ._-]/gu, " ")}.xlsx`),
      "Cache-Control": "no-store",
    },
  })
})
