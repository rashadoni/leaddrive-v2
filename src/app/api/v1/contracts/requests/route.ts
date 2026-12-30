import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { listContractRequests } from "@/lib/clm/contract-requests"

/** What other modules asked a contract for (src/lib/clm/contract-requests.ts). */
export const GET = withRlsAuth("contracts", "read", async (_req, { orgId, role }) =>
  NextResponse.json({ success: true, data: { requests: await listContractRequests(orgId), mayWrite: checkPermission(role as Role, "contracts", "write") } }))
