import { readFile } from "fs/promises"
import path from "path"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { openTenantFileBytes } from "@/lib/crypto/tenant-file-encryption"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { answer, refuse } from "@/lib/manufacturing/http"

type Ctx = { params: Promise<{ file: string }> }

const TYPE: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" }

/** A drawing of this organization — named by one of its recipes or orders; anything else is the same 404. */
export const GET = withRlsAuth("manufacturing", "read", (_req, { orgId }, { params }: Ctx) => answer(async () => {
  const { file } = await params
  const extension = /^[0-9a-f]{32}\.(jpg|png|webp|pdf)$/u.exec(file)?.[1]
  if (!extension) return refuse("NOT_FOUND", 404)
  const owner = await prisma.productionSpec.findFirst({ where: { organizationId: orgId, drawingFile: file }, select: { id: true } })
    ?? await prisma.productionOrder.findFirst({ where: { organizationId: orgId, drawingFile: file }, select: { id: true } })
  if (!owner) return refuse("NOT_FOUND", 404)
  const stored = await readFile(path.join(runtimePublicUploadDirectory("production-drawings"), file)).catch(() => null)
  if (!stored) return refuse("NOT_FOUND", 404)
  const bytes = await openTenantFileBytes(orgId, stored)
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": TYPE[extension],
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      // The name is the content's own: a new drawing is a new name.
      "Cache-Control": "private, max-age=86400, immutable",
    },
  })
}))
