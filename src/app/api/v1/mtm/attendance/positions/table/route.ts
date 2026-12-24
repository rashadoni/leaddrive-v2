/** «Ştat cədvəli»: `format=xlsx` — Excel, otherwise a PDF to print and approve. Without salaries for who may not see them. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { buildXlsxWorkbook } from "@/lib/export/tabular"
import { documentsFailure, documentsReviewer, fileResponse } from "@/lib/mtm/employee-documents-http"
import { drawStaffingTable } from "@/lib/mtm/position-paper-pdf"
import { readStaffingTable } from "@/lib/mtm/positions-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try {
    const table = await readStaffingTable(documentsReviewer(auth)), name = `Ştat cədvəli ${table.day}`
    if (new URL(req.url).searchParams.get("format") !== "xlsx") return fileResponse(drawStaffingTable(table), "application/pdf", `${name}.pdf`, true)
    const sheet = buildXlsxWorkbook([{
      name: "Ştat cədvəli",
      headers: ["Struktur bölməsi", "Vəzifə", "Ştat", "Tutulub", "Boş", ...(table.withPay ? ["Aylıq əmək haqqı", "Valyuta", "Aylıq fond"] : [])],
      rows: table.lines.map((line) => [line.unit, line.name, line.headcount, line.occupied, Math.max(0, line.headcount - line.occupied), ...(table.withPay ? [line.pay ? line.pay.cents / 100 : null, line.pay?.currency ?? null, line.pay ? (line.pay.cents * line.headcount) / 100 : null] : [])]),
    }])
    return fileResponse(Buffer.from(await sheet.xlsx.writeBuffer()), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${name}.xlsx`, false)
  } catch (error) { return documentsFailure(error) }
})
