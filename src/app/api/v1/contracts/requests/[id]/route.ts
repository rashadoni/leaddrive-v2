import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { dropContractRequest, makeRequestedContract } from "@/lib/clm/contract-requests"

const schema = z.discriminatedUnion("act", [z.object({ act: z.literal("make") }).strict(), z.object({ act: z.literal("drop"), reason: z.string().trim().min(1).max(500) }).strict()])
/** «Yenidən yoxla» after a requisite was filled in, and «Müqavilə lazım deyil». */
export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: { params: Promise<{ id: string }> }) => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "INVALID", code: "INVALID" }, { status: 400 })
  const { id } = await params
  if (parsed.data.act === "make") return NextResponse.json({ success: true, data: await makeRequestedContract(orgId, id, userId) })
  return await dropContractRequest(orgId, userId, id, parsed.data.reason) ? NextResponse.json({ success: true }) : NextResponse.json({ error: "REQUEST_DONE", code: "REQUEST_DONE" }, { status: 409 })
})
