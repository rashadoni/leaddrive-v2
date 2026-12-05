import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { connectCompanyMail, disconnectCompanyMail, readCompanyMail, setCompanyMailReplyTo } from "@/lib/company-mail/store"
import { companyMailProviderConfigured } from "@/lib/company-mail/provider"
import { companyMailResponse } from "@/lib/company-mail/http"

/**
 * «Настройки → Почта компании» (owner 2026-12-05, mockup «Почта компании» — «Давай»): the organization's
 * own sending address at its own domain. GET reads it; POST connects an address (or renames the sender on
 * the same domain); PATCH saves where customers' replies go; DELETE gives the domain up. Why and how —
 * src/lib/company-mail/store.ts.
 */

export const GET = withRlsAuth("settings", "read", async (_req, auth) => {
  return NextResponse.json({
    success: true,
    data: { mail: await readCompanyMail(auth.orgId), available: companyMailProviderConfigured() },
  })
})

const connectSchema = z.object({
  fromEmail: z.string().trim().min(3).max(254),
  fromName: z.string().trim().max(100).optional().nullable(),
}).strict()

export const POST = withRlsAuth("settings", "write", async (req: NextRequest, auth) => {
  const parsed = connectSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Send fromEmail and fromName.", code: "INVALID_BODY" }, { status: 400 })
  const org = await prisma.organization.findUnique({ where: { id: auth.orgId }, select: { name: true } })
  const result = await connectCompanyMail(auth.orgId, { ...parsed.data, organizationName: org?.name || "" }, auth.userId)
  if (result.ok && result.view.state !== "none") {
    await logAudit(auth.orgId, "company_mail_connect", "organization", auth.orgId, result.view.domain, {
      newValue: { fromEmail: result.view.fromEmail, fromName: result.view.fromName }, userId: auth.userId,
    }).catch(() => {})
  }
  return companyMailResponse(result)
})

const replySchema = z.object({ replyTo: z.string().trim().min(3).max(254) }).strict()

export const PATCH = withRlsAuth("settings", "write", async (req: NextRequest, auth) => {
  const parsed = replySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Send replyTo.", code: "INVALID_BODY" }, { status: 400 })
  return companyMailResponse(await setCompanyMailReplyTo(auth.orgId, parsed.data.replyTo))
})

export const DELETE = withRlsAuth("settings", "write", async (_req, auth) => {
  const before = await readCompanyMail(auth.orgId)
  const result = await disconnectCompanyMail(auth.orgId)
  if (result.ok && before.state !== "none") {
    await logAudit(auth.orgId, "company_mail_disconnect", "organization", auth.orgId, before.domain, {
      oldValue: { fromEmail: before.fromEmail, status: before.status }, userId: auth.userId,
    }).catch(() => {})
  }
  return companyMailResponse(result)
})
