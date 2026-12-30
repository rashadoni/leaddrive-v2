import { NextResponse } from "next/server"
import { z } from "zod"
import { askTurn, beginReading, endReading } from "@/lib/finance/e-qaime-auto/store"
import { withRlsAuth } from "@/lib/with-rls"

const voen = z.string().trim().regex(/^\d{10}$/)
const word = z.discriminatedUnion("step", [
  z.object({ step: z.literal("ask"), ownVoen: voen }),
  z.object({ step: z.literal("begin"), ownVoen: voen, byItself: z.boolean() }),
  z.object({ step: z.literal("end"), id: z.string().min(1).max(100), outcome: z.enum(["done", "failed", "signed_out"]) }),
])

/** The extension on the portal's page: may I read now, I began, I ended. */
export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = word.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", code: "BAD_REQUEST" }, { status: 400 })
  const said = parsed.data
  if (said.step === "ask") return NextResponse.json({ data: await askTurn(orgId, said.ownVoen) })
  if (said.step === "begin") return NextResponse.json({ data: await beginReading(orgId, userId, said.ownVoen, said.byItself) })
  const ended = await endReading(orgId, said.id, said.outcome)
  return ended ? NextResponse.json({ data: ended }) : NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
})
