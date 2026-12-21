import { randomUUID } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"

import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"

/**
 * The pharmacy's own phrases of a line call, kept to replay the call on the line stand
 * (owner 2026-12-10, «Да, сохранять»: fixes are checked on real calls, not on a synthetic
 * caller — the stand did not reproduce what went wrong on the live ones).
 *
 * The station already posts each phrase it hears the pharmacy end (action utterance: PCM16,
 * 8 kHz, mono, at most 15 s) for the second ear; the call recording mixes both voices into one
 * track and cannot be replayed as the caller. Each phrase is a customer's file, like the
 * recording (station-recordings.ts): sealed with the organization's key, read back only
 * through the decoder, kept RETENTION_DAYS and then deleted by the same daily task.
 *
 *   call-phrases/<orgId>/<providerCallId>/<seq, 6 digits>.pcm
 */
export const RETENTION_DAYS = 90
const ORG = /^[A-Za-z0-9_-]{1,64}$/u
const CALL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
/** A call's phrases stop being kept after this many: a line call lasts at most 15 minutes. */
export const MAX_PHRASES_PER_CALL = 400

function phrasesRoot() {
  return runtimePrivateUploadDirectory("call-phrases")
}

function callDirectory(orgId: string, callId: string) {
  if (!ORG.test(orgId) || !CALL.test(callId)) throw new Error("invalid_phrase_id")
  return path.join(phrasesRoot(), orgId, callId)
}

/** Seal and keep one phrase of the pharmacy; a phrase already kept under this number stays as it was. */
export async function keepCallerPhrase(orgId: string, callId: string, seq: number, pcm: Uint8Array): Promise<boolean> {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_PHRASES_PER_CALL || pcm.byteLength < 2) return false
  const directory = callDirectory(orgId, callId)
  const target = path.join(directory, `${String(seq).padStart(6, "0")}.pcm`)
  if (await stat(target).then(() => true, () => false)) return false
  await ensureTenantDataKeys(orgId)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = `${target}.${randomUUID()}.tmp`
  await writeFile(temporary, sealTenantFile(orgId, pcm), { mode: 0o600 })
  await rename(temporary, target)
  return true
}

/** The call's phrases in order, decrypted, for an already authorized reader; empty when none are kept. */
export async function readCallerPhrases(orgId: string, callId: string): Promise<Array<{ seq: number; pcm: Buffer }>> {
  const directory = callDirectory(orgId, callId)
  const names = (await readdir(directory).catch(() => [] as string[])).filter((name) => /^\d{6}\.pcm$/u.test(name)).sort()
  const phrases: Array<{ seq: number; pcm: Buffer }> = []
  for (const name of names) {
    const stored = await readFile(path.join(directory, name)).catch(() => null)
    if (stored) phrases.push({ seq: Number(name.slice(0, 6)), pcm: await openTenantFileBytes(orgId, stored) })
  }
  return phrases
}

/** The organizations that keep phrases of this call (the export finds the call by its id alone). */
export async function callerPhraseOrganizations(callId: string): Promise<string[]> {
  if (!CALL.test(callId)) return []
  const organizations = await readdir(phrasesRoot()).catch(() => [] as string[])
  const found: string[] = []
  for (const orgId of organizations) {
    if (ORG.test(orgId) && await stat(path.join(phrasesRoot(), orgId, callId)).then((info) => info.isDirectory(), () => false)) found.push(orgId)
  }
  return found
}

/** Delete the phrases of calls older than RETENTION_DAYS; a call's age is its newest phrase's time on disk. */
export async function purgeExpiredCallerPhrases(now = Date.now()): Promise<{ deleted: number }> {
  const cutoff = now - RETENTION_DAYS * 24 * 60 * 60 * 1000
  let deleted = 0
  const organizations = await readdir(phrasesRoot()).catch(() => [] as string[])
  for (const orgId of organizations) {
    if (!ORG.test(orgId)) continue
    const calls = await readdir(path.join(phrasesRoot(), orgId)).catch(() => [] as string[])
    for (const callId of calls) {
      if (!CALL.test(callId)) continue
      const directory = path.join(phrasesRoot(), orgId, callId)
      const names = await readdir(directory).catch(() => [] as string[])
      let newest = 0
      for (const name of names) newest = Math.max(newest, (await stat(path.join(directory, name)).catch(() => null))?.mtimeMs ?? 0)
      if (newest < cutoff) {
        await rm(directory, { recursive: true, force: true })
        deleted++
      }
    }
  }
  return { deleted }
}
