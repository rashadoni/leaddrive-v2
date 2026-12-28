/**
 * POST /api/v1/settings/invoice/requisites — «Bankın faylından götür» of «Maliyyə parametrləri»: our own requisites read
 * from a file of the bank. What it takes and answers is src/lib/clm/requisites-read-answer.ts; it writes nothing.
 *
 * Auth: settings:write — the right to change what it is read for.
 */
import { NextRequest } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { answerRequisitesRead } from "@/lib/clm/requisites-read-answer"

export const runtime = "nodejs"
export const maxDuration = 90

export const POST = withRlsAuth("settings", "write", (req: NextRequest, auth) => answerRequisitesRead(req, auth))
