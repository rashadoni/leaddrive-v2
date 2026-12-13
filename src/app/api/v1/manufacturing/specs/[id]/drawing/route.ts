import crypto from "crypto"
import { mkdir, unlink, writeFile } from "fs/promises"
import path from "path"
import { prisma, logAudit } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { withRlsAuth } from "@/lib/with-rls"
import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { validateUploadBytes } from "@/lib/upload-security"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { drawingView } from "@/lib/manufacturing/orders"

type Ctx = { params: Promise<{ id: string }> }

const MAX_BYTES = 10 * 1024 * 1024
const EXTENSION: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "application/pdf": ".pdf" }

/** An order keeps the drawing it was made with, so the bytes stay while any order names them. */
async function dropFile(orgId: string, file: string | null) {
  if (!file || !/^[0-9a-f]{32}\.(jpg|png|webp|pdf)$/u.test(file)) return
  const [orders, specs] = await Promise.all([
    prisma.productionOrder.count({ where: { organizationId: orgId, drawingFile: file } }),
    prisma.productionSpec.count({ where: { organizationId: orgId, drawingFile: file } }),
  ])
  if (orders + specs === 0) await unlink(path.join(runtimePublicUploadDirectory("production-drawings"), file)).catch(() => {})
}

/** The drawing or a photo of the thing, sealed with the organization's key. */
export const PUT = withRlsAuth("manufacturing", "write", (req, { orgId, userId }, { params }: Ctx) => answer(async () => {
  const { id } = await params
  if (!checkRateLimit(`production-drawing:${userId}`, { maxRequests: 30, windowMs: 60_000 })) return refuse("TOO_MANY", 429)
  const spec = await prisma.productionSpec.findFirst({ where: { id, organizationId: orgId }, select: { name: true, drawingFile: true } })
  if (!spec) return refuse("NOT_FOUND", 404)
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES + 64 * 1024) return refuse("FILE_TOO_BIG", 413)
  const form = await req.formData().catch(() => null)
  const file = form?.get("file")
  if (!(file instanceof File)) return refuse("INVALID", 400)
  if (file.size > MAX_BYTES) return refuse("FILE_TOO_BIG", 413)
  const extension = EXTENSION[file.type]
  if (!extension) return refuse("FILE_TYPE", 400)
  const bytes = Buffer.from(await file.arrayBuffer())
  if (validateUploadBytes(file.type, bytes)) return refuse("FILE_TYPE", 400)
  const name = `${crypto.randomBytes(16).toString("hex")}${extension}`
  const directory = runtimePublicUploadDirectory("production-drawings")
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, name), sealTenantFile(orgId, bytes))
  await prisma.productionSpec.updateMany({ where: { id, organizationId: orgId }, data: { drawingFile: name } })
  await dropFile(orgId, spec.drawingFile)
  logAudit(orgId, "file_added", "production_spec", id, spec.name, { userId })
  return ok({ drawing: drawingView(name) })
}))

export const DELETE = withRlsAuth("manufacturing", "write", (_req, { orgId, userId }, { params }: Ctx) => answer(async () => {
  const { id } = await params
  const spec = await prisma.productionSpec.findFirst({ where: { id, organizationId: orgId }, select: { name: true, drawingFile: true } })
  if (!spec) return refuse("NOT_FOUND", 404)
  await prisma.productionSpec.updateMany({ where: { id, organizationId: orgId }, data: { drawingFile: null } })
  await dropFile(orgId, spec.drawingFile)
  logAudit(orgId, "file_removed", "production_spec", id, spec.name, { userId })
  return ok({ drawing: null })
}))
