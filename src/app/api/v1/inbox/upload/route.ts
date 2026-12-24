import { NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { withInboxSessionWrite } from "@/lib/inbox/route-auth"
import { inboxFileProblem, storeInboxFile } from "@/lib/inbox/inbox-upload"

/**
 * Inbox attachment upload (media SEND, Slice 3). An authed agent picks a file in the composer; it is stored
 * sealed (lib/inbox/inbox-upload) and its URL comes back. POST /api/v1/inbox then names that URL to (a) keep it on
 * the outbound message and (b) deliver it through the channel.
 *
 * One request carries at most 10 MB past the Next proxy, so a heavier file goes to ./parts — the composer sends
 * everything there (lib/client/send-in-parts); this address stays for what fits in one request.
 */
const MAX_FILE_SIZE = 16 * 1024 * 1024 // 16 MB (WhatsApp's outbound video cap is the tightest)

export const POST = withInboxSessionWrite(async (req, { orgId }) => {
  // Authed, but a scripted/compromised session could still fill disk with 16MB writes.
  if (!checkRateLimit(`inbox-upload:${orgId}`, { maxRequests: 30, windowMs: 60_000 })) {
    return NextResponse.json({ error: "Too many uploads, please slow down" }, { status: 429 })
  }

  const formData = await req.formData().catch(() => null)
  if (!formData) return NextResponse.json({ error: "Invalid form data" }, { status: 400 })
  const file = formData.get("file") as File | null
  if (!file) return NextResponse.json({ error: "No file" }, { status: 400 })
  if (file.size > MAX_FILE_SIZE) return NextResponse.json({ error: "File too large (max 16 MB)" }, { status: 400 })
  const problem = inboxFileProblem(file.name, file.type)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })

  const url = await storeInboxFile(orgId, file.name, Buffer.from(await file.arrayBuffer()))
  return NextResponse.json(
    { success: true, data: { url, name: file.name, type: file.type, size: file.size } },
    { status: 201 },
  )
})
