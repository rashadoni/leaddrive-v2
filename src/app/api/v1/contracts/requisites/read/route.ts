/**
 * POST /api/v1/contracts/requisites/read — «Реквизиты из файла» in the contracts module; what it takes and answers is
 * src/lib/clm/requisites-read-answer.ts.
 *
 * Auth: contracts:write — the same as making a contract.
 */
import { NextRequest } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { orgHasModule, moduleDisabledResponse } from "@/lib/api-auth"
import { answerRequisitesRead } from "@/lib/clm/requisites-read-answer"

export const runtime = "nodejs"
export const maxDuration = 90

export const POST = withRlsAuth("contracts", "write", async (req: NextRequest, auth) => {
  if (auth.role !== "superadmin" && !(await orgHasModule(auth.orgId, "contracts"))) return moduleDisabledResponse("contracts")
  return answerRequisitesRead(req, auth)
})
