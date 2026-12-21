import { NextResponse } from "next/server"
import { isLogKind, listInteractionLogs } from "@/lib/ai/interaction-log"
import { withRls } from "@/lib/with-rls"

// GET — the AI journal page by page; `kind` — one of its parts (src/lib/ai/interaction-log.ts)
export const GET = withRls(async (req, { orgId }) => {
  const url = new URL(req.url)
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1") || 1)
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get("limit") || "20") || 20))
  const asked = url.searchParams.get("kind")
  const kind = isLogKind(asked) ? asked : null

  const { logs, counts } = await listInteractionLogs(orgId, { kind, skip: (page - 1) * limit, take: limit })
  const total = kind ? counts[kind] : counts.customers + counts.staff + counts.system

  return NextResponse.json({
    success: true,
    data: {
      logs,
      total,
      counts,
      page,
      totalPages: Math.ceil(total / limit),
    },
  })
})
