import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { contentDispositionAttachment } from "@/lib/export/tabular"
import { TRIAL_EXPORT_WORDS, readCompanyTrial, trialDataWorkbook } from "@/lib/trial/company-trial"

export const dynamic = "force-dynamic"

/**
 * GET /api/v1/trial/export?lang=az|ru|en — the trial company's contacts, companies, leads and deals
 * as one Excel file. The administrator's; open during the trial and after it ends, for as long as
 * the data is kept.
 */
export const GET = withRls(async (req, { orgId, session }) => {
  if (session?.role !== "admin" && session?.role !== "superadmin") {
    return NextResponse.json({ error: "Only the administrator takes the data out", code: "ADMIN_ONLY" }, { status: 403 })
  }
  const trial = await readCompanyTrial(orgId)
  if (!trial) return NextResponse.json({ error: "The company is on no trial", code: "NOT_ON_TRIAL" }, { status: 409 })
  const lang = new URL(req.url).searchParams.get("lang")
  const workbook = await trialDataWorkbook(orgId, TRIAL_EXPORT_WORDS[lang === "ru" || lang === "en" ? lang : "az"])
  const file = await workbook.xlsx.writeBuffer()
  return new NextResponse(new Uint8Array(file as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDispositionAttachment(`leaddrive-${new Date().toISOString().slice(0, 10)}.xlsx`),
      "Cache-Control": "no-store",
    },
  })
})
