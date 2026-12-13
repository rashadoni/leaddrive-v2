import { createTranslator } from "next-intl"
import { z } from "zod"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendancePrivateHeaders, attendanceRequestFailure } from "@/lib/mtm/attendance-request-http"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { leaveActor } from "@/lib/mtm/leave-http"
import { leaveFail, readLeaveOverview } from "@/lib/mtm/leave-store"
import { readLeaveOrders } from "@/lib/mtm/leave-orders"

const QuerySchema = z.object({ year: z.coerce.number().int().min(2000).max(2100) }).strict()
const dotted = (value: string | null | undefined) => value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : ""

/** Balances as they stand today, a calendar year of absences and, for HR, the journal of orders — in the reader's language. */
export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try {
    const parsed = QuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
    if (!parsed.success) return leaveFail("INVALID", 400)
    const { year } = parsed.data, actor = leaveActor(auth), cookie = req.cookies.get("NEXT_LOCALE")?.value
    const locale = cookie === "ru" || cookie === "en" ? cookie : "az"
    const t = createTranslator({ locale, messages: (await import(`../../../../../../../../messages/${locale}.json`)).default, namespace: "personnelLeave" })
    const overview = await readLeaveOverview(actor, { from: `${year}-01-01`, to: `${year}-12-31` })
    const people = new Map(overview.people.map(person => [person.id, person]))
    const sheets = [
      { name: t("tabs.balances"), headers: [t("employee"), t("position"), t("department"), t("hireDate"), t("workYearFrom"), t("workYearTo"), t("base"), t("extra"), t("carry"), t("total"), t("used"), t("planned"), t("left")],
        rows: overview.people.map(({ name, position, departmentName, balance }) => [name, position ?? "", departmentName ?? "", dotted(balance.hireDate), dotted(balance.workYear?.from), dotted(balance.workYear?.to),
          balance.baseDays, balance.extraDays, balance.carryDays, balance.entitledDays, balance.usedDays, balance.plannedDays, balance.remainingDays]) },
      { name: t("absencesSheet", { year: String(year) }), headers: [t("employee"), t("department"), t("kind"), t("from"), t("to"), t("daysColumn"), t("status")],
        rows: overview.spans.map(span => [people.get(span.agentId)?.name ?? "", people.get(span.agentId)?.departmentName ?? "", span.names[locale], dotted(span.from), dotted(span.to), span.days, t(span.status === "PENDING" ? "pending" : "stateApproved")]) },
    ]
    if (auth.canManagePersonnel) sheets.push({ name: t("ordersJournal"), headers: [t("orderNumber"), t("orderDate"), t("employee"), t("from"), t("to"), t("daysColumn"), t("workYearFrom"), t("workYearTo"), t("status")],
      rows: (await readLeaveOrders(actor)).orders.filter(order => order.year === year).map(order => [order.number, dotted(order.issuedOn), order.facts.employee, dotted(order.from), dotted(order.to), order.days, dotted(order.workYear.from), dotted(order.workYear.to), order.voidedAt ? t("orderVoided") : order.leaveCancelled ? t("orderLeaveCancelled") : ""]) })
    const bytes = Buffer.from(await buildXlsxWorkbook(sheets).xlsx.writeBuffer())
    return new Response(new Uint8Array(bytes), { headers: { ...attendancePrivateHeaders, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": contentDispositionAttachment(`leave-${year}.xlsx`) } })
  } catch (error) { return attendanceRequestFailure(error) }
})
