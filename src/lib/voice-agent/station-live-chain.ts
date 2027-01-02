/**
 * Our own voice service for the order line (owner, 2026-12-31: «заменяй тогда,
 * мне понравилась пробная схема»). It hears with a model of ours, keeps the
 * order in code and speaks the station's Gemini Live protocol, so the station
 * opens a call's session there instead of at Google.
 *
 * Which calls: only those whose caller is listed in a private file beside the
 * line's grant, `zeytun-live-chain.json`:
 *
 *   { "host": "voice.example", "port": 8444, "certSha256": "<64 hex>",
 *     "secret": "<32+ characters>", "phones": ["+994…"] }
 *
 * `"phones": "all"` (owner, 2027-01-02: «включи для всех», «мы переезжаем») sends every call of the order line there,
 * the hidden numbers too; a list again, or no file, and the next call is as it was.
 *
 * `"lines": ["<organization id>"]` beside it: only these organizations' order lines. The service holds one catalog, and a
 * second line sent there would sell the first one's goods at the first one's prices. Without the key — every line.
 *
 * `"catalogs": { "<organization id>": "<its own secret>" }`: the lines whose own catalog the service holds too, apart from
 * the first one's. The pass is signed with that line's secret, and the secret is how the service knows which catalog the
 * call is for: a pass of one line never opens the other. An organization here needs no place in `lines`.
 *
 * `"agents": ["<organization id>"]` or `"all"`: the consultations of those organizations, in and out (createAgentLiveChain).
 *
 * No file, a file of another shape, a caller not listed: nothing is added to
 * the session and the call runs on Google as before. A call that was sent to
 * the service stays there: the station asks it again for a few seconds and then
 * ends the call (owner, 2027-01-02: «прежнюю модель отключай»). The older model
 * is turned on by hand only: the file is taken away, from the next call on.
 *
 * The secret stays here and at the service: the station is handed a pass for
 * this one call, valid as long as the longest call.
 */
import { createHmac } from "node:crypto"
import { dirname, join } from "node:path"

import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { callOrganization } from "@/lib/voip/line-numbers"

import { readPrivate } from "./pharmacy/zeytun-private-file"

/** What a station says, among its capabilities, when it can open a session at our service. */
export const STATION_LIVE_CHAIN_CAPABILITY = "live-chain-1"
export const LIVE_CHAIN_FILE = "zeytun-live-chain.json"
export const LIVE_CHAIN_PASS_MS = 20 * 60_000

export type StationLiveChain = { host: string; port: number; certSha256: string; pass: string }
export type LiveChainConfig = { host: string; port: number; certSha256: string; secret: string; phones: string[] | "all"; agents: string[] | "all"; lines: string[] | null; catalogs: Record<string, string> }

const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/
const PHONE = /^\+[1-9]\d{7,14}$/
const PHONES_MAX = 50
const ORGANIZATION = /^[A-Za-z0-9_-]{8,64}$/
const AGENTS_MAX = 50

const organizations = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= AGENTS_MAX && value.every((id) => typeof id === "string" && ORGANIZATION.test(id))

/** Each line's own secret: none may be the first line's, or another's — it would open the wrong catalog. */
const ownSecrets = (value: unknown, first: string): value is Record<string, string> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const secrets = Object.values(value)
  return organizations(Object.keys(value)) && secrets.every(isSecret) && new Set([first, ...secrets]).size === secrets.length + 1
}
const isSecret = (value: unknown): value is string => typeof value === "string" && value.length >= 32 && value.length <= 256

export function parseLiveChain(raw: unknown): LiveChainConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const { host, port, certSha256, secret, phones, agents: named = [], lines: held = null, catalogs: own = {} } = raw as Record<string, unknown>
  if (named !== "all" && !organizations(named)) return null
  if (held !== null && !organizations(held)) return null
  const agents = named as string[] | "all", lines = held as string[] | null
  if (typeof host !== "string" || !HOST.test(host)) return null
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) return null
  if (typeof certSha256 !== "string" || !/^[0-9a-f]{64}$/.test(certSha256)) return null
  if (!isSecret(secret) || !ownSecrets(own, secret)) return null
  if (phones === "all") return { host, port, certSha256, secret, phones, agents, lines, catalogs: own }
  if (!Array.isArray(phones) || phones.length > PHONES_MAX || !phones.every((phone) => typeof phone === "string" && PHONE.test(phone))) return null
  return { host, port, certSha256, secret, phones: phones as string[], agents, lines, catalogs: own }
}

/** `<call>.<until, seconds>.<signature>` — the service checks it with the same secret. */
export function liveChainPass(secret: string, callId: string, now: number): string {
  const signed = `${callId.toLowerCase()}.${Math.floor((now + LIVE_CHAIN_PASS_MS) / 1000)}`
  return `${signed}.${createHmac("sha256", secret).update(`live-chain-1.${signed}`).digest("hex")}`
}

export type LiveChainDependencies = {
  config: () => Promise<unknown>
  /** The number the call came from, or null when the call is not known or is not one inbound call. */
  callerOf: (callId: string) => Promise<string | null>
  organizationOf?: (callId: string) => Promise<string | null>
  now: () => number
}

/** The number an inbound call of the station's came from; null when it is not known or is not one call. */
export async function stationCaller(callId: string): Promise<string | null> {
  const rows: Array<{ fromNumber: string | null }> = await runWithRlsBypass(async () => await prisma.callLog.findMany({
    where: { provider: "asterisk", providerCallId: callId, direction: "inbound" }, select: { fromNumber: true }, take: 2,
  }))
  return rows.length === 1 ? rows[0].fromNumber : null
}

const defaults: LiveChainDependencies = {
  async config() {
    const grant = process.env.ZEYTUN_INBOUND_PILOT_FILE
    return grant ? readPrivate(join(dirname(grant), LIVE_CHAIN_FILE), 8192) : null
  },
  callerOf: stationCaller,
  organizationOf: callOrganization,
  now: () => Date.now(),
}

const named = (config: LiveChainConfig | null, organizationId: string) =>
  config !== null && (config.agents === "all" || config.agents.includes(organizationId))

/**
 * Whether this organization's consultations are held by our own service («Да, готовь», owner, 2027-01-02): it is in
 * `agents` of the same private file. Such a call takes the phone agent's branch of the station (phone-agent/handler.ts);
 * without the name in the file nothing about it changes.
 */
export async function agentOnLiveChain(organizationId: string, config: LiveChainDependencies["config"] = defaults.config): Promise<boolean> {
  return named(parseLiveChain(await config().catch(() => null)), organizationId)
}

/** The service for an agent's call of such an organization, or null. Never throws. */
export function createAgentLiveChain(dependencies: Pick<LiveChainDependencies, "config" | "now"> = defaults) {
  return async (callId: string, organizationId: string): Promise<StationLiveChain | null> => {
    const config = parseLiveChain(await dependencies.config().catch(() => null))
    return config && named(config, organizationId)
      ? { host: config.host, port: config.port, certSha256: config.certSha256, pass: liveChainPass(config.secret, callId, dependencies.now()) } : null
  }
}

/** The secrets the passes are signed with, every line's; none without the file. */
export async function readLiveChainSecrets(): Promise<string[]> {
  const config = parseLiveChain(await defaults.config().catch(() => null))
  return config ? [config.secret, ...Object.values(config.catalogs)] : []
}

/** Whether the call is held by our own service: Google's second ear, its order reader and its Live price are not for it. */
export async function callOnLiveChain(callId: string): Promise<boolean> {
  return await createStationLiveChain()(callId) !== null
}

/** The service for this call, or null — the ordinary call. Never throws. */
export function createStationLiveChain(dependencies: LiveChainDependencies = defaults) {
  return async (callId: string, organizationId?: string | null): Promise<StationLiveChain | null> => {
    try {
      const config = parseLiveChain(await dependencies.config())
      if (!config?.phones.length) return null
      let secret = config.secret
      if (config.lines || Object.keys(config.catalogs).length) {
        const organization = organizationId ?? await dependencies.organizationOf?.(callId) ?? ""
        if (Object.hasOwn(config.catalogs, organization)) secret = config.catalogs[organization]
        else if (config.lines && !config.lines.includes(organization)) return null
      }
      if (config.phones !== "all") {
        const caller = await dependencies.callerOf(callId)
        if (!caller || !config.phones.includes(caller)) return null
      }
      return { host: config.host, port: config.port, certSha256: config.certSha256, pass: liveChainPass(secret, callId, dependencies.now()) }
    } catch {
      return null
    }
  }
}
