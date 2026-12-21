import { createHmac, timingSafeEqual, randomUUID } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"

import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { prisma } from "@/lib/prisma"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import { PHONE_SAMPLE_RATE } from "./phone-audio"

/**
 * A person's call as two tracks (owner, 2026-12-20: «Звонки людей»).
 *
 * A call an operator takes in the CRM's browser softphone passes through the softphone relay as two separate
 * streams — the customer's from the station, the operator's from their browser. When the organization has
 * switched it on, the relay writes each to its own track and posts them here a minute at a time
 * (scripts/softphone-relay/recorder.mjs). Two tracks instead of one mixed file is the whole point: who said
 * what, who spoke over whom and who was silent are then read off the audio, not guessed.
 *
 * Three things keep this narrow:
 *  - the organization decides — `operatorCallAnalysis` on its VoIP channel, off until an administrator turns it
 *    on. A call is recorded only if the switch was on when its browser joined;
 *  - the relay cannot choose a call. It gets a grant for one call with the ticket's verification, signed with
 *    the ticket secret it does not hold, and every part must carry it;
 *  - the tracks are a customer's files: each part sealed with the organization's key, deleted as soon as the
 *    call is transcribed. What stays is the mixed recording a person plays, kept the recordings' 90 days.
 */

/** A part is this much of each track at most; the relay sends a minute. */
export const TRACK_PART_MAX_SECONDS = 61
export const TRACK_PART_MAX_BYTES = TRACK_PART_MAX_SECONDS * PHONE_SAMPLE_RATE * 2
/** The relay records an hour of a call and says so when it stopped there. */
export const TRACK_MAX_PARTS = 62
/** A recording whose parts stopped arriving without a last one (the relay restarted) is taken as it is after this. */
export const TRACK_STALE_MS = 10 * 60_000
/** A grant outlives the hour that is recorded and the retries after it. */
const GRANT_TTL_MS = 3 * 60 * 60_000
const GRANT_LABEL = "call-recording-grant:v1"
const ID = /^[A-Za-z0-9_-]{1,64}$/u

export interface RecordingGrantClaims {
  callLogId: string
  orgId: string
}

function grantSecret(): string | null {
  const secret = process.env.BROWSER_SOFTPHONE_TICKET_SECRET
  return secret && secret.length >= 32 ? secret : null
}

const signature = (body: string, secret: string) => createHmac("sha256", secret).update(`${GRANT_LABEL}\n${body}`).digest("base64url")

/** The relay's leave to record one call. Null when the installation has no ticket secret: nothing is recorded. */
export function issueRecordingGrant(claims: RecordingGrantClaims, now: number = Date.now()): string | null {
  const secret = grantSecret()
  if (!secret || !ID.test(claims.callLogId) || !ID.test(claims.orgId)) return null
  const body = Buffer.from(JSON.stringify({ c: claims.callLogId, o: claims.orgId, e: now + GRANT_TTL_MS })).toString("base64url")
  return `${body}.${signature(body, secret)}`
}

export function readRecordingGrant(grant: unknown, now: number = Date.now()): RecordingGrantClaims | null {
  const secret = grantSecret()
  if (!secret || typeof grant !== "string" || grant.length > 800) return null
  const [body, signed, ...rest] = grant.split(".")
  if (!body || !signed || rest.length > 0) return null
  const expected = Buffer.from(signature(body, secret))
  const received = Buffer.from(signed)
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { c?: unknown; o?: unknown; e?: unknown }
    if (typeof claims.c !== "string" || typeof claims.o !== "string" || typeof claims.e !== "number") return null
    if (!ID.test(claims.c) || !ID.test(claims.o) || claims.e <= now) return null
    return { callLogId: claims.c, orgId: claims.o }
  } catch {
    return null
  }
}

/** Whether the organization asked for its operators' calls to be recorded and analysed, on this VoIP channel. */
export function operatorCallAnalysisOn(settings: unknown): boolean {
  return Boolean(settings) && typeof settings === "object" && (settings as { operatorCallAnalysis?: unknown }).operatorCallAnalysis === true
}

/**
 * Whether this call is to be recorded as two tracks, and the leave to do it — for whoever records it: the
 * softphone relay for a call in the browser, the station for a call on the employee's own phone. The organization's
 * own decision — `operatorCallAnalysis` on the call's VoIP channel, off until an administrator turns it on. Never
 * fails the call: a switch that could not be read is a call that is not recorded. Call outside tenant RLS (no session).
 */
export async function recordingGrantForCall(orgId: string, call: { id: string; channelConfigId: string | null }): Promise<string | null> {
  try {
    const channel: { settings: unknown } | null = await prisma.channelConfig.findFirst({
      where: {
        organizationId: orgId,
        channelType: "voip",
        isActive: true,
        ...(call.channelConfigId ? { id: call.channelConfigId } : {}),
      },
      orderBy: { createdAt: "asc" },
      select: { settings: true },
    })
    if (!operatorCallAnalysisOn(channel?.settings)) return null
    return issueRecordingGrant({ callLogId: call.id, orgId })
  } catch {
    return null
  }
}

function tracksDirectory(orgId: string, callLogId: string) {
  if (!ID.test(orgId) || !ID.test(callLogId)) throw new Error("invalid_recording_id")
  return path.join(runtimePrivateUploadDirectory("call-recordings"), orgId, `${callLogId}.tracks`)
}

const partFile = (orgId: string, callLogId: string, part: number) => path.join(tracksDirectory(orgId, callLogId), `${part}.part`)

export type TrackPartRefusal = "bad_part" | "out_of_order" | "closed" | "too_long"
export type TrackPartOutcome = { ok: true; repeated: boolean } | { ok: false; refusal: TrackPartRefusal }

/**
 * Take one part of a call's two tracks: the customer's half of the body, then the operator's, mu-law.
 *
 * Parts come one at a time and in order; part N is taken only when N-1 was. The same part again (the relay
 * did not hear our answer) is answered as taken and changes nothing. Call inside `runWithRlsBypass` or the
 * organization's tenant scope: the relay has no session.
 */
export async function acceptTrackPart(input: {
  orgId: string
  callLogId: string
  part: number
  last: boolean
  truncated: boolean
  body: Uint8Array
  now?: Date
}): Promise<TrackPartOutcome> {
  const { orgId, callLogId, part, last, truncated, body } = input
  const now = input.now ?? new Date()
  if (!Number.isInteger(part) || part < 0) return { ok: false, refusal: "bad_part" }
  if (part >= TRACK_MAX_PARTS) return { ok: false, refusal: "too_long" }
  if (body.length % 2 !== 0 || body.length > TRACK_PART_MAX_BYTES || (body.length === 0 && !last)) return { ok: false, refusal: "bad_part" }

  const row: { id: string; state: string; parts: number } | null = await prisma.callTrackRecording.findUnique({
    where: { callLogId },
    select: { id: true, state: true, parts: true },
  })
  if (!row && part !== 0) return { ok: false, refusal: "out_of_order" }
  if (row && part < row.parts) return { ok: true, repeated: true }
  if (row && row.state !== "receiving") return { ok: false, refusal: "closed" }
  if (row && part !== row.parts) return { ok: false, refusal: "out_of_order" }

  // Every part that was taken has its file, an empty last one too: a file that is not there then means one
  // thing only — the tracks are gone — and never «the call ended on a part's edge».
  await ensureTenantDataKeys(orgId)
  const target = partFile(orgId, callLogId, part)
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
  const temporary = `${target}.${randomUUID()}.tmp`
  await writeFile(temporary, sealTenantFile(orgId, body), { mode: 0o600 })
  await rename(temporary, target)

  const seconds = Math.round(body.length / 2 / PHONE_SAMPLE_RATE)
  const closing = last ? { state: "received", closedAt: now, truncated } : {}
  if (!row) {
    // Two first parts at once: the unique call id lets one in, and the other is the same part again.
    try {
      await prisma.callTrackRecording.create({
        data: { organizationId: orgId, callLogId, parts: 1, seconds, lastPartAt: now, ...closing },
      })
      return { ok: true, repeated: false }
    } catch (error) {
      if ((error as { code?: string } | null)?.code === "P2002") return { ok: true, repeated: true }
      throw error
    }
  }
  // Compare-and-set on the count read above: the same part posted twice at once is written once.
  const taken = await prisma.callTrackRecording.updateMany({
    where: { id: row.id, state: "receiving", parts: part },
    data: { parts: { increment: 1 }, seconds: { increment: seconds }, lastPartAt: now, ...closing },
  })
  return { ok: true, repeated: taken.count === 0 }
}

/** Both tracks of a call, each whole: mu-law bytes. Null when a part is missing — the tracks are then not used at all. */
export async function readTracks(orgId: string, callLogId: string, parts: number): Promise<{ customer: Buffer; operator: Buffer } | null> {
  const customer: Buffer[] = []
  const operator: Buffer[] = []
  for (let part = 0; part < parts; part += 1) {
    const stored = await readFile(partFile(orgId, callLogId, part)).catch((error: NodeJS.ErrnoException) => {
      if (error?.code === "ENOENT") return null
      throw error
    })
    // The week the tracks are kept may have run out under a call still waiting: then there are no tracks,
    // and what was already made of them (the recording a person plays) is left as it is.
    if (!stored) return null
    const body = await openTenantFileBytes(orgId, stored)
    const half = body.length / 2
    customer.push(body.subarray(0, half))
    operator.push(body.subarray(half))
  }
  return { customer: Buffer.concat(customer), operator: Buffer.concat(operator) }
}

export async function deleteTracks(orgId: string, callLogId: string): Promise<void> {
  await rm(tracksDirectory(orgId, callLogId), { recursive: true, force: true })
}

/**
 * Track folders nobody will read again: older than a week on disk. A call whose transcription failed for
 * good, or whose row went with its call, would otherwise keep two tracks of a conversation for ever.
 */
export const TRACKS_KEPT_MS = 7 * 24 * 60 * 60_000

export async function purgeAbandonedTracks(now: number = Date.now()): Promise<{ deleted: number; calls: string[] }> {
  const root = runtimePrivateUploadDirectory("call-recordings")
  let deleted = 0
  /** The calls whose tracks went: a recording still waiting for its words is told they will not come. */
  const calls: string[] = []
  for (const orgId of await readdir(root).catch(() => [] as string[])) {
    if (!ID.test(orgId)) continue
    for (const name of await readdir(path.join(root, orgId)).catch(() => [] as string[])) {
      if (!name.endsWith(".tracks") || !ID.test(name.slice(0, -7))) continue
      const folder = path.join(root, orgId, name)
      const info = await stat(folder).catch(() => null)
      if (!info?.isDirectory() || now - info.mtimeMs < TRACKS_KEPT_MS) continue
      await rm(folder, { recursive: true, force: true })
      deleted += 1
      calls.push(name.slice(0, -7))
    }
  }
  return { deleted, calls }
}
