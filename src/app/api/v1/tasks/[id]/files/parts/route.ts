import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"
import { acceptUploadPart, readUploadPartRequest } from "@/lib/upload-parts"
import { validateUploadBytes } from "@/lib/upload-security"
import { storeTaskFile } from "@/lib/tasks/task-file-store"
import { MAX_TASK_FILE_SIZE, TASK_FILE_EXTENSIONS, taskFileExtension, taskFileStoredType } from "@/lib/tasks/task-file-rules"

/**
 * POST /api/v1/tasks/[id]/files/parts — a card's file, sent in parts of 8 MB (src/lib/upload-parts).
 *
 * Nazrin, 2026-11-15: a promo video for a task answered «server error». Files of up to 100 MB are task files
 * since 2026-11-12, so the browser sends them in order, one part per request (raw bytes,
 * `?upload=<32 hex>&index=&count=&size=&name=&type=`), and the last part puts the file together and stores it the
 * one way a task file is stored (task-file-store.ts).
 */
function refuse(status: number, refusal: string, error: string) {
  return NextResponse.json({ error, refusal }, { status })
}

export const POST = withRlsAuth("tasks", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  // A 100 MB file is 13 parts and a folder may hold hundreds of small files.
  if (!checkRateLimit(`task-file-part:${auth.userId}`, { maxRequests: 600, windowMs: 60_000 })) {
    return NextResponse.json({ error: "Too many uploads. Please try again later." }, { status: 429 })
  }

  const asked = readUploadPartRequest(req.url, auth, MAX_TASK_FILE_SIZE)
  if (!asked.ok) return refuse(asked.status, asked.refusal, asked.error)
  const { name } = asked.value

  const mimeType = taskFileStoredType(name, asked.value.type)
  const ext = taskFileExtension(name)
  if (!mimeType || !ext || !TASK_FILE_EXTENSIONS.has(ext)) return refuse(415, "type", "File type not allowed")

  try {
    const task = await prisma.task.findFirst({ where: { id, organizationId: auth.orgId, deletedAt: null }, select: { id: true } })
    if (!task) return refuse(404, "notask", "Task not found")

    const taken = await acceptUploadPart("tasks", auth, asked.value, Buffer.from(await req.arrayBuffer()), (head) => validateUploadBytes(mimeType, head))
    if (!taken.ok) return refuse(taken.status, taken.refusal, taken.error)
    if (!taken.whole) return NextResponse.json({ success: true, data: { received: asked.value.index } }, { status: 202 })

    const stored = await storeTaskFile({ organizationId: auth.orgId, taskId: id, userId: auth.userId, name, mimeType, bytes: taken.whole })
    if (!stored.ok) return refuse(stored.refusal === "too_big" ? 413 : 400, stored.refusal, stored.message)
    return NextResponse.json({ success: true, data: { id: stored.id } }, { status: 201 })
  } catch (e) {
    console.error("[task-files parts POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
