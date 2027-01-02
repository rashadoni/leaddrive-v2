import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { AI_FILES_SETTINGS_KEY, readAiFilesSetting, type AiFilesSetting } from "@/lib/inbox/materials/ai-files"

/**
 * «AI fayl göndərir» — the organization's one switch (src/lib/inbox/materials/ai-files).
 *
 * GET — whether the inbox AI sends customers files from «Materiallar».
 * PUT — `{ enabled }`. Under `settings` write: from this press on every channel's AI may send whatever lies in the
 *       library, so it is an administrator's decision. Who switched it and when is kept beside the value and in the
 *       audit journal.
 *
 * Stored with `jsonb_set` under its own key, so a neighbour key saved at the same moment survives.
 */

async function stored(organizationId: string): Promise<AiFilesSetting | null> {
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
  return organization ? readAiFilesSetting(organization.settings) : null
}

export const GET = withRlsAuth("settings", "read", async (_req, auth) => {
  const setting = await stored(auth.orgId)
  if (!setting) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  return NextResponse.json({ data: setting })
})

export const PUT = withRlsAuth("settings", "write", async (req, auth) => {
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null
  if (!body || typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "Invalid setting", code: "INVALID", field: "enabled" }, { status: 400 })
  }
  const current = await stored(auth.orgId)
  if (!current) return NextResponse.json({ error: "Organization not found" }, { status: 404 })

  const value = { enabled: body.enabled, changedAt: new Date().toISOString(), changedBy: auth.userId ?? null }
  const path = `{${AI_FILES_SETTINGS_KEY}}`
  const count = await prisma.$executeRaw`
    UPDATE organizations
    SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ${path}::text[], ${JSON.stringify(value)}::jsonb, true)
    WHERE id = ${auth.orgId}
  `
  if (count !== 1) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  if (current.enabled !== value.enabled) {
    await logAudit(auth.orgId, "update", "organization", auth.orgId, "inbox AI files", {
      userId: auth.userId, oldValue: current, newValue: { enabled: value.enabled },
    })
  }
  return NextResponse.json({ data: { enabled: value.enabled } })
})
