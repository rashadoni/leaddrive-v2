import { NextResponse } from "next/server"
import { issueDemoFormChallenge } from "@/lib/demo-center/form-challenge"

export const dynamic = "force-dynamic"

/**
 * GET /api/v1/public/trial/challenge — a fresh bot check for the sign-up page (`/start`), the same
 * one the demo request form solves (src/lib/demo-center/form-challenge.ts). Stateless: nothing is
 * stored until a request arrives with it.
 */
export function GET() {
  return NextResponse.json(issueDemoFormChallenge(), { headers: { "Cache-Control": "no-store" } })
}
