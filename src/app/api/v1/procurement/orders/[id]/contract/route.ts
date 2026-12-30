import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { notFound } from "@/lib/procurement/access"
import { askForOrderContract } from "@/lib/procurement/contracts"
import { organizationHasModule } from "@/lib/org-module-check"

/** «Müqavilə hazırla»: the order asks «Müqavilələr» for its contract. Asked twice, it answers with the same one. */
export const POST = withRlsAuth("procurement", "write", async (_req, { orgId, userId }, { params }: { params: Promise<{ id: string }> }) => {
  if (!(await organizationHasModule(orgId, "contracts"))) return NextResponse.json({ error: "NO_CONTRACTS", code: "NO_CONTRACTS" }, { status: 409 })
  const contract = await askForOrderContract(orgId, userId, (await params).id)
  return contract ? NextResponse.json({ success: true, data: { contract } }) : notFound()
})
