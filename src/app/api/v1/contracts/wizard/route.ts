/**
 * The contract wizard. What it reads and writes is src/lib/clm/contract-wizard-server.ts, shared with
 * «MCP Connect» (src/lib/mcp), so a contract drafted by an assistant is made by the same rules.
 *
 * Auth: contracts:write.
 */
import { withRlsAuth } from "@/lib/with-rls"
import { contractWizardAnswer, contractWizardStart } from "@/lib/clm/contract-wizard-server"

export const GET = withRlsAuth("contracts", "write", (req, auth) => contractWizardStart(req, auth))

export const POST = withRlsAuth("contracts", "write", async (req, auth) =>
  contractWizardAnswer(await req.json().catch(() => null), auth, req.cookies?.get("NEXT_LOCALE")?.value ?? null))
