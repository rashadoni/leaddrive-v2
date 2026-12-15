import { timingSafeEqual } from "node:crypto"
import { join } from "node:path"

import type { PrismaClient } from "@prisma/client"

import { getOrgModuleContext } from "@/lib/api-auth"
import { announceCallOrder } from "@/lib/pharmacy-orders/manager-notice"
import { prisma } from "@/lib/prisma"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { runWithRlsBypass } from "@/lib/rls-context"
import { shellPresentUserIds } from "@/lib/shell-events/presence"
import { processRole } from "@/lib/station-timing"
import { browserSoftphoneAllowed } from "@/lib/voip/browser-softphone"
import { callOrganization, organizationHoldsLine } from "@/lib/voip/line-numbers"

import { EXTRA_LINE_GRANT_FILE, extraLineFolders } from "./line-folders"
import { createInboundPilotHost } from "./zeytun-inbound-host"
import { inboundPilotConfigSchema, isLineGrant, rehearseInboundSession } from "./zeytun-inbound-pilot"

type Host = ReturnType<typeof createInboundPilotHost>
const KEY = Symbol.for("leaddrive.zeytunLineHost")

const hostOf = (configFile: string): Host => createInboundPilotHost({
  configFile,
  snapshotDirectory: process.env.ZEYTUN_CACHE_DIR ?? "",
  runtimeOrganizationId: process.env.VOICE_AGENT_ORGANIZATION_ID ?? "",
  database: prisma,
  orders: prisma as unknown as PrismaClient,
  holdsLine: organizationHoldsLine,
  transferAvailable: async (organizationId) => managerCanAnswer(organizationId),
  announceOrder: (organizationId, providerCallId) => announceCallOrder(prisma as unknown as PrismaClient, organizationId, providerCallId),
  organizationSettings: async (organizationId) => (await runWithRlsBypass(() =>
    prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })))?.settings ?? null,
})

/** The line's host, one per process: the session route, the refresh cron and
 * the startup hook are separate bundles and must share its parsed catalog. */
export function zeytunLineHost(): Host {
  const store = globalThis as typeof globalThis & { [KEY]?: Host }
  return store[KEY] ??= hostOf(process.env.ZEYTUN_INBOUND_PILOT_FILE ?? "")
}

/**
 * Other organizations' order lines (owner, 2026-12-13: the demo organization
 * takes orders by phone too, «чтоб через звонки принимали также в том
 * тенанте»). The first line is the grant file the installation names
 * (ZEYTUN_INBOUND_PILOT_FILE); every other line is a private folder beside it,
 * `lines/<name>/inbound-grant.json`, with a host of its own: its catalog, its
 * call claims and whatever private files stand beside its grant. A line has
 * none of the first line's files — no 1C connection, no operators' numbers —
 * unless they are put into its own folder.
 *
 * With no such folder there is one line and nothing here reads a request, a
 * call or the disk more often than once a minute: the first line answers as
 * it always did. A call belongs to the line whose grant names the call's
 * organization; any other call is the first line's, which refuses what is not
 * its own exactly as before.
 */
const EXTRA_LINES_LOOK_MS = 60_000
const CALL_ORGANIZATIONS_KEPT = 500
const CALL_ORGANIZATION_FOR_MS = 30 * 60_000

type LineHostLike = { loadConfig(): Promise<unknown> }
export type LineRegistry<H extends LineHostLike> = {
  first(): H
  /** The other lines' hosts; looked for on disk at most once a minute. */
  extras(): Promise<H[]>
  /** The line whose grant names this organization, else the first line. */
  forOrganization(organizationId: string | null | undefined): Promise<H>
  /** The line of the call's organization, else the first line. */
  forCall(callId: string): Promise<H>
}

export function createLineRegistry<H extends LineHostLike>(options: {
  firstGrantFile: string; first: () => H; hostOf: (grantFile: string) => H
  callOrganization: (callId: string) => Promise<string | null>; now?: () => number
}): LineRegistry<H> {
  const now = options.now ?? Date.now
  const made = new Map<string, H>()
  let looked: { at: number; hosts: H[] } | null = null
  const calls = new Map<string, { at: number; organizationId: string }>()
  async function extras(): Promise<H[]> {
    if (!options.firstGrantFile) return []
    if (looked && now() - looked.at < EXTRA_LINES_LOOK_MS) return looked.hosts
    const hosts = (await extraLineFolders(options.firstGrantFile)).map(({ folder }) => {
      const file = join(folder, EXTRA_LINE_GRANT_FILE)
      let host = made.get(file)
      if (!host) { host = options.hostOf(file); made.set(file, host) }
      return host
    })
    looked = { at: now(), hosts }
    return hosts
  }
  async function forOrganization(organizationId: string | null | undefined): Promise<H> {
    if (organizationId) {
      for (const host of await extras()) {
        // A grant that is absent, disabled or unreadable names no organization: the first line answers.
        const grant = await host.loadConfig().catch(() => null) as { organizationId?: unknown } | null
        if (grant && typeof grant === "object" && grant.organizationId === organizationId) return host
      }
    }
    return options.first()
  }
  async function forCall(callId: string): Promise<H> {
    if (!(await extras()).length) return options.first()
    let known = calls.get(callId)
    if (!known || now() - known.at >= CALL_ORGANIZATION_FOR_MS) {
      // A call's organization never changes; one that is not known yet is asked again.
      const organizationId = await options.callOrganization(callId).catch(() => null)
      if (!organizationId) return options.first()
      known = { at: now(), organizationId }
      calls.set(callId, known)
      while (calls.size > CALL_ORGANIZATIONS_KEPT) calls.delete(calls.keys().next().value!)
    }
    return forOrganization(known.organizationId)
  }
  return { first: options.first, extras, forOrganization, forCall }
}

const REGISTRY_KEY = Symbol.for("leaddrive.zeytunLineRegistry")
/** The installation's lines, one registry per process (as the first line's host). */
export function lineRegistry(): LineRegistry<Host> {
  const store = globalThis as typeof globalThis & { [REGISTRY_KEY]?: LineRegistry<Host> }
  return store[REGISTRY_KEY] ??= createLineRegistry({
    firstGrantFile: process.env.ZEYTUN_INBOUND_PILOT_FILE ?? "", first: zeytunLineHost, hostOf, callOrganization,
  })
}

const CALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
/** The station's own request: the same bearer token its handlers check. */
export function stationTokenMatches(request: Request, runtimeToken: string): boolean {
  const token = Buffer.from(runtimeToken)
  const sent = Buffer.from(request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._~-]{32,1024})$/iu)?.[1] ?? "")
  return token.length >= 32 && token.length <= 1024 && sent.length === token.length && timingSafeEqual(sent, token)
}

/**
 * The line a station request is for. With one line the request is not read at
 * all. With more, only the station's own request is read (a copy of it, up to
 * `maxBytes`): its call names the organization, the organization its line.
 * Anything unreadable is left to the first line, which answers it as before.
 */
export async function lineForStationRequest<H extends LineHostLike>(registry: LineRegistry<H>, request: Request,
  runtimeToken: string, maxBytes: number): Promise<H> {
  if (!(await registry.extras()).length || !stationTokenMatches(request, runtimeToken)) return registry.first()
  const body = await readJsonRequestWithinLimit(request.clone(), maxBytes).catch(() => null)
  const callId = body?.ok ? (body.value as { callId?: unknown } | null)?.callId : null
  return typeof callId === "string" && CALL_ID.test(callId) ? registry.forCall(callId.toLowerCase()) : registry.first()
}

/**
 * Whether a transfer would reach a person (owner, 2026-10-27: «перевод на
 * менеджера только в рабочее время или когда менеджер в сети»): someone who
 * may answer in the browser has the CRM open now. With nobody there the agent
 * hears "unavailable" and takes the order itself, instead of the pharmacy
 * listening to 30 s of ringing at night.
 */
export async function managerCanAnswer(organizationId: string,
  present: (orgId: string) => string[] = shellPresentUserIds,
  where: "local" | "role" = "role"): Promise<boolean> {
  // The open tabs are the web process's memory; the line's own process has
  // none and asks the web process (api/cron/zeytun-manager-presence).
  if (where === "role" && processRole() === "line") return askWebProcess(organizationId)
  const users = present(organizationId)
  if (!users.length) return false
  const { modules } = await getOrgModuleContext(organizationId)
  return users.some(userId => browserSoftphoneAllowed(modules, userId))
}

/**
 * The web process's answer, on loopback. Asked only when the agent requests a
 * transfer, never at the start of a call. No answer within 1.5 s, or any
 * failure, is "nobody can answer": the agent then takes the order itself,
 * which is what a pharmacy should get from a CRM too busy to say.
 */
export async function askWebProcess(organizationId: string,
  fetchImpl: typeof fetch = fetch, timeoutMs = 1500): Promise<boolean> {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const origin = process.env.WEB_APP_URL || "http://127.0.0.1:3001"
  try {
    const response = await fetchImpl(`${origin}/api/cron/zeytun-manager-presence`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-cron-secret": secret },
      body: JSON.stringify({ organizationId }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return false
    const value = await response.json() as { canAnswer?: unknown }
    return value?.canAnswer === true
  } catch {
    return false
  }
}

/**
 * Parse the line's catalog and pharmacy list before a call needs them.
 * 2026-10-26 live call: the first call after a deploy found the process cold,
 * parsing the 14 MB catalog and the pharmacy list took longer than the
 * station's 5 s for the session request, and the agent never spoke. Run at
 * start-up and after every refresh tick, so a call only ever reads memory.
 */
/** The other organizations' lines, warmed as the first one; a line that cannot be warmed costs the others nothing. */
export async function warmExtraLines(registry: LineRegistry<Host> = lineRegistry()) {
  const warmed: Array<Awaited<ReturnType<typeof warmZeytunLine>> | { outcome: "failed" }> = []
  for (const host of await registry.extras()) warmed.push(await warmZeytunLine(host).catch(() => ({ outcome: "failed" as const })))
  return warmed
}

export async function warmZeytunLine(host: Host = zeytunLineHost()) {
  const parsed = inboundPilotConfigSchema.safeParse(await host.loadConfig().catch(() => null))
  if (!parsed.success || !isLineGrant(parsed.data)) return { outcome: "not_configured" as const }
  const started = Date.now()
  await host.loadCatalog(parsed.data)
  // Any well-formed number loads the list; the answer itself is not used.
  await host.findPharmacies?.(parsed.data, "+994000000000").catch(() => [])
  // The waiting list learns what 1C has again (zeytun-waitlist.ts); a failure leaves it as it was.
  const arrived = await (host.markWaitlistArrivals?.(parsed.data) ?? Promise.resolve(0))
    .catch((error: unknown) => { console.warn("[zeytun-line] waitlist arrivals not marked", error instanceof Error ? error.name : typeof error); return 0 })
  if (arrived) console.log("[zeytun-line] waitlist arrived", JSON.stringify({ items: arrived }))
  // Everything else a call's first answer reads (owner, 2026-11-23: the first call after a deploy waited 2-6 s).
  const session = await rehearseInboundSession(parsed.data, host)
  return { outcome: "warm" as const, ms: Date.now() - started, session }
}
