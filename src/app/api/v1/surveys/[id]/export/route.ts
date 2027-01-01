import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { fieldSight } from "@/lib/field-sight"

function csvEscape(v: unknown): string {
  if (v == null) return ""
  const s = String(v)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

export const GET = withRlsAuth("campaigns", "export", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params

  const survey = await prisma.survey.findFirst({ where: { id, organizationId: orgId } })
  if (!survey) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const responses = await prisma.surveyResponse.findMany({
    where: { surveyId: id },
    orderBy: { completedAt: "desc" },
  })

  // The address and the number a survey went to are the customer's own.
  const sight = await fieldSight(orgId, auth.role)
  const header = [
    "completedAt",
    "score",
    "category",
    "comment",
    "email",
    "phone",
    "channel",
    "ticketId",
    "contactId",
    "answers",
  ]
  const rows = responses.map((r: any) =>
    [
      r.completedAt.toISOString(),
      r.score ?? "",
      r.category ?? "",
      r.comment ?? "",
      sight.sees("contact", "email") ? r.email ?? "" : "",
      sight.sees("contact", "phone") ? r.phone ?? "" : "",
      r.channel ?? "",
      r.ticketId ?? "",
      r.contactId ?? "",
      JSON.stringify(r.answers ?? {}),
    ]
      .map(csvEscape)
      .join(","),
  )

  const csv = [header.join(","), ...rows].join("\n") + "\n"
  const filename = `survey-${survey.publicSlug}-${new Date().toISOString().slice(0, 10)}.csv`

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  })
})
