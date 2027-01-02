import { NextResponse } from "next/server"

import { withStationTiming } from "@/lib/station-timing"
import { createLiveChainAccount } from "@/lib/voice-agent/live-chain-account"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// Our own voice service asks for the organization's OpenRouter key and says what the call cost
// (live-chain-account.ts). Its bearer is the pass of that one call, never the station's token.
const account = createLiveChainAccount()

export const POST = withStationTiming("live-chain", async (request: Request) => {
  const text = await request.text()
  let body: unknown = null
  try { body = text.length <= 1024 ? JSON.parse(text) : null } catch { /* answered as an invalid request */ }
  const answer = await account(request.headers.get("authorization"), body)
  return NextResponse.json(answer.body, { status: answer.status, headers: { "cache-control": "no-store" } })
})
