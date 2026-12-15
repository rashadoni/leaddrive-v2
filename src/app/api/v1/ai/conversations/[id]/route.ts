import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readConversation, removeConversation } from "@/lib/ai/conversations"

type Context = { params: Promise<{ id: string }> }
const missing = () => NextResponse.json({ error: "Conversation not found" }, { status: 404 })

export const GET = withRlsAuth("ai", "read", async (_req, { orgId, userId }, { params }: Context) => {
  const conversation = await readConversation({ orgId, userId }, (await params).id)
  return conversation ? NextResponse.json({ success: true, data: conversation }) : missing()
})

/** «read», as the chat itself: whoever may ask may also remove what they asked. Only their own is ever found. */
export const DELETE = withRlsAuth("ai", "read", async (_req, { orgId, userId }, { params }: Context) =>
  (await removeConversation({ orgId, userId }, (await params).id)) ? NextResponse.json({ success: true }) : missing())
