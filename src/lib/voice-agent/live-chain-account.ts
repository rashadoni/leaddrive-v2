/**
 * Whose money a call at our own voice service spends (station-live-chain.ts).
 * The service asks here with the pass the station was given for the call:
 *
 *  - `key` — the organization's own OpenRouter key, or null: it runs on
 *    LeadDrive's. It goes to our own service only, for this one call; for a
 *    consultation `rules` beside it — the organization's whole text, which the
 *    station's own limit would cut;
 *  - `spend` — what the call cost there, when it is over; `part` tells a repeat from a second session of the
 *    same call (a service that restarted). Journaled as the
 *    organization's own only when its key was used and it still holds one.
 *
 * The voice is the station's and comes with the call's result (call-spend.ts).
 */
import { createHmac, timingSafeEqual } from "node:crypto"

import { z } from "zod"

import { isAiUnavailable, journalAiCallOnCurrentKey, resolveAiKey } from "@/lib/ai/gateway/access"
import { recordAiUsage } from "@/lib/ai/gateway/usage"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"

import { createPhoneAgentHost } from "./phone-agent/host"
import { closingRule } from "./phone-agent/handler"
import { PHONE_AGENT_MARKER, phoneAgentMarker } from "./phone-agent/marker"
import { composePhoneAgentPrompt } from "./phone-agent/prompt"
import { agentOnLiveChain, readLiveChainSecrets } from "./station-live-chain"

const PASS = /^Bearer (([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(\d{10}))\.([0-9a-f]{64})$/
/** A call's spend may come a little after its pass ran out: the longest call ends at 15 minutes, the pass at 20. */
const LATE_SECONDS = 600
/** More than a call can cost: a number over it is a mistake, not a spend. */
const CALL_MAX_USD = 5

/** The call the pass was given for, or null. */
export function callOfPass(secret: string, header: string | null, now: number): string | null {
  const match = header?.match(PASS)
  if (!match || (Number(match[3]) + LATE_SECONDS) * 1000 < now) return null
  const expected = createHmac("sha256", secret).update(`live-chain-1.${match[1]}`).digest()
  return timingSafeEqual(Buffer.from(match[4], "hex"), expected) ? match[2] : null
}

export const liveChainAccountRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("key") }),
  z.strictObject({ action: z.literal("spend"), part: z.uuid(), usd: z.number().min(0).max(CALL_MAX_USD), own: z.boolean() }),
])

export type LiveChainAccountDependencies = {
  secrets: () => Promise<string[]>
  organizationOf: (callId: string) => Promise<string | null>
  ownKey: (organizationId: string) => Promise<string | null>
  /** The rules of a consultation, whole; null for a call of the order line. */
  rules?: (callId: string, organizationId: string) => Promise<string | null>
  journal: (organizationId: string, usd: number, own: boolean, callId: string) => Promise<void>
  now: () => number
}

const MODEL = "fish + mai + gpt-6.3-astra + gpt-6.1-terra"

/** The call, when its session was given as a consultation (phone-agent/handler.ts writes its record); null for the order line. */
async function consultation(callId: string, organizationId: string) {
  if (!await agentOnLiveChain(organizationId)) return null
  const call = await createPhoneAgentHost({ lineGrant: async () => null }).loadCall(callId)
  return call && phoneAgentMarker({ [PHONE_AGENT_MARKER]: call.marker }, callId) ? call : null
}

const defaults: LiveChainAccountDependencies = {
  secrets: readLiveChainSecrets,
  async organizationOf(callId) {
    const rows: Array<{ organizationId: string }> = await runWithRlsBypass(async () => await prisma.callLog.findMany({
      where: { provider: "asterisk", providerCallId: callId }, select: { organizationId: true }, take: 2,
    }))
    return rows.length === 1 ? rows[0].organizationId : null
  },
  async ownKey(organizationId) {
    try {
      const key = await resolveAiKey(organizationId, "openrouter")
      return key.keySource === "tenant" ? key.apiKey : null
    } catch (error) {
      // LeadDrive's OpenRouter key lives at the service, not here: without its own the organization has none in the CRM.
      if (isAiUnavailable(error)) return null
      throw error
    }
  },
  async rules(callId, organizationId) {
    const call = await consultation(callId, organizationId)
    return call?.settings ? composePhoneAgentPrompt({ settings: call.settings, tail: closingRule, outbound: call.direction === "outbound", whole: true }).prompt : null
  },
  async journal(organizationId, usd, own, callId) {
    const feature = await consultation(callId, organizationId).catch(() => null) ? "phone-agent" : "phone-line"
    const entry = { model: MODEL, costUsd: usd }
    if (own) await journalAiCallOnCurrentKey(organizationId, "openrouter", feature, entry)
    else await recordAiUsage({ orgId: organizationId, feature, provider: "openrouter", keySource: "platform", ...entry })
  },
  now: () => Date.now(),
}

/** The parts this process wrote: a repeat must not be paid twice. */
const SETTLED_MAX = 500

export function createLiveChainAccount(dependencies: LiveChainAccountDependencies = defaults) {
  const settled = new Set<string>()
  return async (header: string | null, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const secrets = await dependencies.secrets()
    const callId = secrets.map((secret) => callOfPass(secret, header, dependencies.now())).find(Boolean) ?? null
    if (!callId) return { status: 401, body: { error: "Unauthorized" } }
    const parsed = liveChainAccountRequest.safeParse(body)
    if (!parsed.success) return { status: 400, body: { error: "Invalid request" } }
    const organizationId = await dependencies.organizationOf(callId)
    if (!organizationId) return { status: 404, body: { error: "Unknown call" } }
    if (parsed.data.action === "key") {
      // Without them the service speaks by what the station was given: never a reason to drop the call.
      const rules = await dependencies.rules?.(callId, organizationId).catch(() => null)
      return { status: 200, body: { key: await dependencies.ownKey(organizationId), ...(rules ? { rules } : {}) } }
    }
    if (!settled.has(parsed.data.part)) {
      if (settled.size >= SETTLED_MAX) settled.delete(settled.values().next().value as string)
      settled.add(parsed.data.part)
      if (parsed.data.usd > 0) await dependencies.journal(organizationId, parsed.data.usd, parsed.data.own, callId)
    }
    return { status: 200, body: { ok: true } }
  }
}
