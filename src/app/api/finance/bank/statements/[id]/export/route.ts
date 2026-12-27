/** GET — the statement's file as the bank gave it. Under `export`: a reviewer reads the screen and takes no file away. */
import { NextResponse } from "next/server"
import { readStatementFileBytes } from "@/lib/finance/bank-statement/files"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, { orgId }, { params }) => {
  const { id } = await params
  const statement = await prisma.bankStatement.findFirst({ where: { id, organizationId: orgId }, select: { fileKey: true, fileName: true } })
  if (!statement) return NextResponse.json({ error: "STATEMENT_NOT_FOUND", code: "STATEMENT_NOT_FOUND" }, { status: 404 })
  const bytes = await readStatementFileBytes(orgId, statement.fileKey).catch(() => null)
  if (!bytes) return NextResponse.json({ error: "STATEMENT_NOT_FOUND", code: "STATEMENT_NOT_FOUND" }, { status: 404 })
  return new NextResponse(new Uint8Array(bytes), {
    headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(statement.fileName)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  })
})
