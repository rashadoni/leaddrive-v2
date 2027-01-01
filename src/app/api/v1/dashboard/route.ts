import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { PAGE_SIZE } from "@/lib/constants"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { withRls } from "@/lib/with-rls"
import { readableActivities, readerMay } from "@/lib/reader-sections"
import { fieldSight } from "@/lib/field-sight"
import { buildTaskListWhere, parseTaskListFilters } from "@/lib/tasks/list-query"
import { orgStageVocabulary } from "@/lib/deal-stage-vocabulary"
import { openTaskWhere, openTicketWhere, overdueTaskWhere } from "@/lib/crm-metrics"

export const GET = withRls(async (_req, { orgId, session }) => {
  try {
    // Each figure only for somebody who could open its section (the same rule as dashboard/executive).
    const seesDeals = readerMay(session, "deals")
    const seesMoney = seesDeals && (await fieldSight(orgId, session?.role ?? "viewer")).sees("deal", "valueAmount")
    const seesContacts = readerMay(session, "contacts")
    const seesCompanies = readerMay(session, "companies")
    const seesTasks = readerMay(session, "tasks")
    const taskList = seesTasks ? await buildTaskListWhere(orgId, session?.userId ?? "", session?.role ?? "viewer", parseTaskListFilters(new URLSearchParams())) : null

    /*
     * Stage spellings first: this dashboard and the executive one must agree,
     * and they only do if both ask the same question. A literal "WON" here left
     * the org's largest deal out of revenue and inside the open pipeline.
     */
    const { wonStages, closedStages } = await orgStageVocabulary(orgId)

    const [
      companiesCount,
      contactsCount,
      activeDeals,
      dealsPipelineValue,
      openTickets,
      overdueTasks,
      recentActivities,
      myTasks,
    ] = await Promise.all([
      !seesCompanies ? 0 : prisma.company.count({ where: { organizationId: orgId, category: "client" } }),
      !seesContacts ? 0 : prisma.contact.count({ where: { organizationId: orgId } }),
      !seesDeals ? 0 : prisma.deal.count({ where: { organizationId: orgId, stage: { notIn: closedStages } } }),
      // Open = neither won nor lost, as the deals screen and Da Vinci count it (lib/crm-metrics).
      !seesMoney ? { _sum: { valueAmount: null } } : prisma.deal.aggregate({ where: { organizationId: orgId, stage: { notIn: closedStages } }, _sum: { valueAmount: true } }),
      !readerMay(session, "tickets") ? 0 : prisma.ticket.count({ where: { organizationId: orgId, ...openTicketWhere() } }),
      !seesTasks ? 0 : prisma.task.count({ where: { organizationId: orgId, ...overdueTaskWhere(new Date()) } }),
      !seesContacts && !seesCompanies ? [] : prisma.activity.findMany({ where: { organizationId: orgId, ...readableActivities(session) }, orderBy: { createdAt: "desc" }, take: PAGE_SIZE.DASHBOARD_RECENT, include: { contact: { select: { fullName: true } }, company: { select: { name: true } } } }),
      !taskList || taskList.blocked ? [] : prisma.task.findMany({ where: { organizationId: orgId, AND: [taskList.where, openTaskWhere()] }, orderBy: { dueDate: "asc" }, take: PAGE_SIZE.DASHBOARD_TASKS }),
    ]) as any[]

    // Engagement stats
    const [engagementHot, engagementWarm, engagementCold] = await Promise.all([
      !seesContacts ? 0 : prisma.contact.count({ where: { organizationId: orgId, engagementScore: { gte: 50 } } }),
      !seesContacts ? 0 : prisma.contact.count({ where: { organizationId: orgId, engagementScore: { gte: 20, lt: 50 } } }),
      !seesContacts ? 0 : prisma.contact.count({ where: { organizationId: orgId, engagementScore: { lt: 20 } } }),
    ])

    // Revenue by month (last 6 months)
    const sixMonthsAgo = new Date()
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)
    const deals = !seesMoney ? [] : await prisma.deal.findMany({
      where: { organizationId: orgId, stage: { in: wonStages }, createdAt: { gte: sixMonthsAgo } },
      select: { valueAmount: true, createdAt: true },
    })

    const revenueByMonth: Record<string, number> = {}
    for (const deal of deals) {
      const month = deal.createdAt.toISOString().slice(0, 7)
      revenueByMonth[month] = (revenueByMonth[month] || 0) + decimalToNumber(deal.valueAmount)
    }

    return NextResponse.json({
      success: true,
      data: {
        stats: {
          companies: companiesCount,
          contacts: contactsCount,
          activeDeals,
          pipelineValue: decimalToNumber(dealsPipelineValue._sum.valueAmount),
          openTickets,
          overdueTasks,
        },
        revenueByMonth,
        recentActivities,
        myTasks,
        engagementHot,
        engagementWarm,
        engagementCold,
      },
    })
  } catch (err) {
    console.error("Dashboard error:", err)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
