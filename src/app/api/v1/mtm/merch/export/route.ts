import { NextResponse } from "next/server"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { protectMtmExcelText } from "@/lib/mtm/excel-contract"
import { merchDesk, refuse } from "@/lib/mtm/merch/access"
import { merchSheet } from "@/lib/mtm/merch/export"
import { MERCH_PARTS } from "@/lib/mtm/merch/model"
import { merchBoard } from "@/lib/mtm/merch/office"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

export const GET = withRouteFieldWebRlsAuth("read", merchDesk(async (req, ctx) => {
  const search = new URL(req.url).searchParams
  const part = MERCH_PARTS.find((value) => value === search.get("part"))
  if (!part) return refuse(400, "MTM_MERCH_INVALID")
  const workbook = buildXlsxWorkbook([await merchSheet(await merchBoard(ctx), part, search.get("lang") ?? "az", ctx.timezone, protectMtmExcelText)])
  return new NextResponse(Buffer.from(await workbook.xlsx.writeBuffer()) as unknown as BodyInit, { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": contentDispositionAttachment(`merchandising-${part}.xlsx`),
    "Cache-Control": "no-store",
  } })
}))
