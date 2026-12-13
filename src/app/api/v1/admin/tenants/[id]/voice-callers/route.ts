import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { z } from "zod"

import { logAudit, prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { requireSuperAdmin } from "@/lib/superadmin-guard"
import { normalizeLineNumber } from "@/lib/voip/line-numbers"

type Context = { params: Promise<{ id: string }> }

const addSchema = z.strictObject({
  phone: z.string().trim().min(5).max(32),
  /** The shared number; may be left out while the other clients have one between them. */
  line: z.string().trim().min(5).max(32).optional(),
  label: z.string().trim().max(80).optional(),
})

/**
 * Phones whose calls on another client's number are this client's (owner,
 * 2026-12-13: the demo organization answers a chosen phone on Zeytun's number).
 * The operator (superadmin) alone keeps the list: whoever writes a phone here
 * takes its calls away from the number's holder.
 */
async function listCallers(tenantId: string) {
  const [callers, lines] = await Promise.all([
    prisma.voiceLineCaller.findMany({ where: { organizationId: tenantId }, orderBy: { createdAt: "asc" },
      select: { id: true, callerE164: true, lineE164: true, label: true } }),
    prisma.voiceLineNumber.findMany({ where: { organizationId: { not: tenantId } }, orderBy: { createdAt: "asc" },
      select: { e164: true, organization: { select: { name: true } } } }),
  ])
  return { callers, lines: lines.map((line: { e164: string; organization: { name: string } }) => ({ e164: line.e164, holder: line.organization.name })) }
}

export async function GET(req: NextRequest, { params }: Context) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  return runWithRlsBypass(async () => NextResponse.json({ data: await listCallers(id) }))
}

export async function POST(req: NextRequest, { params }: Context) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const parsed = addSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 })
  const callerE164 = normalizeLineNumber(parsed.data.phone)
  if (!callerE164) return NextResponse.json({ error: "invalid_number" }, { status: 400 })
  return runWithRlsBypass(async () => {
    const tenant = await prisma.organization.findUnique({ where: { id }, select: { id: true } })
    if (!tenant) return NextResponse.json({ error: "not_found" }, { status: 404 })
    const shared: Array<{ e164: string }> = await prisma.voiceLineNumber.findMany({ where: { organizationId: { not: id } }, select: { e164: true } })
    const asked = parsed.data.line === undefined ? (shared.length === 1 ? shared[0].e164 : null) : normalizeLineNumber(parsed.data.line)
    if (!asked || !shared.some((line) => line.e164 === asked)) return NextResponse.json({ error: "invalid_line" }, { status: 400 })
    // The calls need a channel of this client to land on: its newest Asterisk one, as an assigned number without a channel.
    const channel = await prisma.channelConfig.findFirst({
      where: { organizationId: id, channelType: "voip", isActive: true, settings: { path: ["provider"], equals: "asterisk" } },
      orderBy: { createdAt: "desc" }, select: { id: true } })
    if (!channel) return NextResponse.json({ error: "no_channel" }, { status: 400 })
    try {
      const row = await prisma.voiceLineCaller.create({ data: { organizationId: id, channelConfigId: channel.id, lineE164: asked, callerE164,
        label: parsed.data.label || null, createdById: auth.userId }, select: { id: true } })
      // The phone is a person's: the journal names the row and the line, never the phone.
      await logAudit(id, "voice_line_caller_added", "voice_line_caller", row.id, asked, { userId: auth.userId })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const holder = await prisma.voiceLineCaller.findUnique({ where: { lineE164_callerE164: { lineE164: asked, callerE164 } },
          select: { organization: { select: { name: true } } } })
        return NextResponse.json({ error: "caller_taken", holder: holder?.organization.name ?? null }, { status: 409 })
      }
      throw error
    }
    return NextResponse.json({ data: await listCallers(id) }, { status: 201 })
  })
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const callerId = req.nextUrl.searchParams.get("callerId") ?? ""
  return runWithRlsBypass(async () => {
    const removed = await prisma.voiceLineCaller.deleteMany({ where: { id: callerId, organizationId: id } })
    if (removed.count !== 1) return NextResponse.json({ error: "not_found" }, { status: 404 })
    await logAudit(id, "voice_line_caller_removed", "voice_line_caller", callerId, undefined, { userId: auth.userId })
    return NextResponse.json({ data: await listCallers(id) })
  })
}
