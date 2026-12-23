import { NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { withInboxSessionWrite } from "@/lib/inbox/route-auth"
import { inboxFileProblem, storeInboxFile } from "@/lib/inbox/inbox-upload"
import { MATERIAL_MAX_BYTES, materialTypeOf } from "@/lib/inbox/materials/limits"
import { acceptUploadPart, readUploadPartRequest } from "@/lib/upload-parts"
import { validateUploadBytes } from "@/lib/upload-security"

/**
 * POST /api/v1/inbox/upload/parts — a file for a customer in parts of 8 MB (src/lib/upload-parts): raw bytes,
 * `?upload=<32 hex>&index=&count=&size=&name=&type=`. The last part answers 201 with the same fields as
 * ../upload; the parts before it — 202.
 *
 * Until 2026-12-23 the composer offered 16 MB and a file over ten was refused as «Invalid form data»: the Next
 * proxy hands a route the first 10 MB of a body. «Materiallar» needs catalogues of up to 50 MB.
 */
export const POST = withInboxSessionWrite(async (req, auth) => {
  if (!checkRateLimit(`inbox-upload-part:${auth.orgId}`, { maxRequests: 240, windowMs: 60_000 })) {
    return NextResponse.json({ error: "Too many uploads, please slow down" }, { status: 429 })
  }
  const asked = readUploadPartRequest(req.url, auth, MATERIAL_MAX_BYTES)
  if (!asked.ok) return NextResponse.json({ error: asked.error, refusal: asked.refusal }, { status: asked.status })
  const { name, size } = asked.value
  // A browser names no type for some files, «octet-stream» for others: then the name says it.
  const said = (asked.value.type ?? "").toLowerCase().trim()
  const type = said && said !== "application/octet-stream" ? said : materialTypeOf(name)?.mime ?? said
  const problem = inboxFileProblem(name, type)
  if (problem) return NextResponse.json({ error: problem, refusal: "type" }, { status: 415 })

  // Formats whose first bytes we know are checked by them; an audio format we do not know is taken by its type.
  const headProblem = (head: Buffer) => (type.startsWith("audio/") && type !== "audio/ogg" ? null : validateUploadBytes(type, head))
  const taken = await acceptUploadPart("inbox", auth, asked.value, Buffer.from(await req.arrayBuffer()), headProblem)
  if (!taken.ok) return NextResponse.json({ error: taken.error, refusal: taken.refusal }, { status: taken.status })
  if (!taken.whole) return NextResponse.json({ success: true, data: { received: asked.value.index } }, { status: 202 })
  const contentProblem = headProblem(taken.whole)
  if (contentProblem) return NextResponse.json({ error: contentProblem, refusal: "content" }, { status: 400 })

  const url = await storeInboxFile(auth.orgId, name, taken.whole)
  return NextResponse.json({ success: true, data: { url, name, type, size } }, { status: 201 })
})
