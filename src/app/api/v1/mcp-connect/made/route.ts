import { NextResponse } from "next/server"
import { madeThrough } from "@/lib/mcp/made-through"
import { withRlsSessionAuth } from "@/lib/with-rls"

/** Was this record created through MCP Connect, and by which assistant: the badge on its card. Nothing of the record itself. */
export const GET = withRlsSessionAuth(async (req, auth) => {
  const type = req.nextUrl.searchParams.get("type") ?? "", id = req.nextUrl.searchParams.get("id") ?? ""
  if (!/^[a-z_]{2,40}$/.test(type) || !/^[\w-]{1,64}$/.test(id)) return NextResponse.json({ error: "Bad request" }, { status: 400 })
  return NextResponse.json({ data: { app: await madeThrough(auth.orgId, type, id) } })
})
