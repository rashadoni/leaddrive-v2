/**
 * The pharmacy's own phrases of a line call, kept to replay the call on the line stand
 * (owner 2026-12-10, «Да, сохранять»): sealed with the organization's key, read back in
 * order only for it, and gone after 90 days. The export route answers only with the cron secret.
 */
import { mkdtemp, readFile, readdir, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", () => ({ runtimePrivateUploadDirectory: (name: string) => `${state.root}/${name}` }))
vi.mock("@/lib/crypto/tenant-data-keys", () => ({ ensureTenantDataKeys: vi.fn(async () => undefined) }))

import { resetMasterKekCache } from "@/lib/crypto/tenant-pii-encryption"
import { isTenantFileEnvelope } from "@/lib/crypto/tenant-file-encryption"
import {
  callerPhraseOrganizations, keepCallerPhrase, purgeExpiredCallerPhrases, readCallerPhrases, RETENTION_DAYS,
} from "@/lib/calls/station-caller-phrases"
import { POST } from "@/app/api/cron/zeytun-call-phrases/route"

const TEST_KEK = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
const ORG = "cmorgaaaaaaaaaaaaaaaaaaaa"
const OTHER_ORG = "cmorgbbbbbbbbbbbbbbbbbbbb"
const CALL = "e78377dd-8bbe-416b-b5cc-24173d2c2370"
const OLD_CALL = "5b431f53-63a4-4e4a-8676-a7ae86c71e67"
const phrase = (text: string) => Buffer.from(`pcm of ${text}`)

beforeAll(async () => { state.root = await mkdtemp(path.join(tmpdir(), "caller-phrases-")) })
afterAll(async () => { await rm(state.root, { recursive: true, force: true }) })
beforeEach(() => { process.env.TENANT_PII_MASTER_KEY = TEST_KEK; process.env.CRON_SECRET = "cron-secret-for-tests"; resetMasterKekCache() })
afterEach(() => { delete process.env.TENANT_PII_MASTER_KEY; delete process.env.CRON_SECRET; resetMasterKekCache() })

describe("the pharmacy's kept phrases", () => {
  it("are sealed on disk and read back in order, once per number, only for their organization", async () => {
    expect(await keepCallerPhrase(ORG, CALL, 2, phrase("Teriks iki dənə"))).toBe(true)
    expect(await keepCallerPhrase(ORG, CALL, 1, phrase("Salam, bəli, düzdür"))).toBe(true)
    // The station resends a phrase: the first one stays.
    expect(await keepCallerPhrase(ORG, CALL, 1, phrase("something else"))).toBe(false)
    const stored = await readFile(path.join(state.root, "call-phrases", ORG, CALL, "000001.pcm"))
    expect(isTenantFileEnvelope(stored)).toBe(true)
    expect(stored.includes(Buffer.from("Salam"))).toBe(false)
    expect(await readCallerPhrases(ORG, CALL)).toEqual([
      { seq: 1, pcm: phrase("Salam, bəli, düzdür") }, { seq: 2, pcm: phrase("Teriks iki dənə") }])
    expect(await readCallerPhrases(OTHER_ORG, CALL)).toEqual([])
    expect(await callerPhraseOrganizations(CALL)).toEqual([ORG])
    await expect(keepCallerPhrase(ORG, "../escape", 1, phrase("x"))).rejects.toThrow("invalid_phrase_id")
    expect(await keepCallerPhrase(ORG, CALL, 0, phrase("x"))).toBe(false)
  })

  it(`are deleted ${RETENTION_DAYS} days after the call's last phrase, newer calls stay`, async () => {
    await keepCallerPhrase(ORG, OLD_CALL, 1, phrase("old"))
    const old = new Date(Date.now() - (RETENTION_DAYS + 1) * 24 * 3600_000)
    await utimes(path.join(state.root, "call-phrases", ORG, OLD_CALL, "000001.pcm"), old, old)
    expect(await purgeExpiredCallerPhrases()).toEqual({ deleted: 1 })
    expect(await readdir(path.join(state.root, "call-phrases", ORG))).toEqual([CALL])
  })

  it("are exported for the stand only with the cron secret", async () => {
    const ask = (secret?: string, call = CALL) => POST(new NextRequest(new URL(`http://localhost/api/cron/zeytun-call-phrases?call=${call}`),
      { method: "POST", headers: secret ? { authorization: `Bearer ${secret}` } : {} }))
    expect((await ask()).status).toBe(401)
    const answer = await ask("cron-secret-for-tests")
    expect(answer.status).toBe(200)
    const body = await answer.json() as { organizationId: string; phrases: Array<{ seq: number; audio: string }> }
    expect(body.organizationId).toBe(ORG)
    expect(body.phrases.map((item) => [item.seq, Buffer.from(item.audio, "base64").toString()]))
      .toEqual([[1, "pcm of Salam, bəli, düzdür"], [2, "pcm of Teriks iki dənə"]])
    expect((await ask("cron-secret-for-tests", "00000000-0000-4000-8000-000000000000")).status).toBe(404)
  })
})
