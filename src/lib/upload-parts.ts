/**
 * A file sent in parts of 8 MB, put together on the server.
 *
 * One request carries 10 MB past the Next proxy (`proxyClientMaxBodySize`; beyond it the route gets a cut body
 * and cannot read it) and 20 MB past nginx. So a heavier file goes in order, one part per request, and the last
 * part gives the whole. First written for a task's files (Nazrin, 2026-11-15); the inbox needs the same since
 * 2026-12-23: its composer offered 16 MB and could take no more than ten.
 *
 * The parts wait on disk sealed with the organization's key, like the files themselves, under the uploader's own
 * folder: one person cannot add to, or finish, another's upload. A part sent again replaces itself; part 0 starts
 * the upload afresh; an upload left unfinished is swept after six hours.
 */
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { resolveRuntimePaths } from "@/lib/runtime-paths"
import { openTenantFileBytes, sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { UPLOAD_PART_SIZE } from "@/lib/upload-part-size"

const UPLOAD_ID = /^[0-9a-f]{32}$/u
const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/u
const STALE_MS = 6 * 60 * 60 * 1000

export type UploadPartsArea = "tasks" | "inbox"

export interface UploadPartRequest {
  upload: string
  index: number
  count: number
  size: number
  name: string
  type: string | null
}

export type UploadPartRefusal = { ok: false; status: number; refusal: string; error: string }
const refuse = (status: number, refusal: string, error: string): UploadPartRefusal => ({ ok: false, status, refusal, error })

/** `?upload=<32 hex>&index=&count=&size=&name=&type=` — refused before a byte of the body is read. */
export function readUploadPartRequest(url: string, account: { orgId: string; userId: string }, maxBytes: number): { ok: true; value: UploadPartRequest } | UploadPartRefusal {
  const q = new URL(url).searchParams
  const upload = q.get("upload") ?? ""
  const index = Number(q.get("index"))
  const count = Number(q.get("count"))
  const size = Number(q.get("size"))
  const name = (q.get("name") ?? "").normalize("NFC").trim()

  if (!UPLOAD_ID.test(upload)) return refuse(400, "request", "upload must be 32 hex characters")
  if (!SAFE_SEGMENT.test(account.orgId) || !SAFE_SEGMENT.test(account.userId)) return refuse(400, "request", "Unexpected account id")
  if (!name || name.length > 255 || /[\u0000-\u001f\u007f]/u.test(name)) return refuse(400, "request", "A file name is required")
  if (!Number.isSafeInteger(size) || size < 1) return refuse(400, "request", "File is empty")
  if (size > maxBytes) return refuse(413, "too_big", `File too large (max ${Math.round(maxBytes / 1024 / 1024)}MB)`)
  const expectedCount = Math.ceil(size / UPLOAD_PART_SIZE)
  if (!Number.isSafeInteger(count) || count !== expectedCount) return refuse(400, "request", `A file of ${size} bytes goes in ${expectedCount} parts`)
  if (!Number.isSafeInteger(index) || index < 0 || index >= count) return refuse(400, "request", "Part index out of range")
  return { ok: true, value: { upload, index, count, size, name, type: q.get("type") } }
}

function partsRoot(area: UploadPartsArea): string {
  return path.join(resolveRuntimePaths().runtimeRoot, "upload-parts", area)
}

/** Removes uploads nobody finished: org/user/upload folders untouched for six hours. */
async function sweepStaleParts(area: UploadPartsArea, now: number): Promise<void> {
  const root = partsRoot(area)
  for (const org of await readdir(root).catch(() => [] as string[])) {
    for (const user of await readdir(path.join(root, org)).catch(() => [] as string[])) {
      for (const upload of await readdir(path.join(root, org, user)).catch(() => [] as string[])) {
        const dir = path.join(root, org, user, upload)
        const info = await stat(dir).catch(() => null)
        if (info && now - info.mtimeMs > STALE_MS) await rm(dir, { recursive: true, force: true }).catch(() => {})
      }
    }
  }
}

/**
 * Takes one part. `checkHead` sees the first part before anything is kept: a «.mp4» that is not a video is
 * refused there, not after the whole file has crossed the network.
 */
export async function acceptUploadPart(
  area: UploadPartsArea,
  account: { orgId: string; userId: string },
  part: UploadPartRequest,
  body: Buffer,
  checkHead: (head: Buffer) => string | null,
): Promise<{ ok: true; whole: Buffer | null } | UploadPartRefusal> {
  const { index, count, size } = part
  const expectedLength = index < count - 1 ? UPLOAD_PART_SIZE : size - UPLOAD_PART_SIZE * (count - 1)
  if (body.length !== expectedLength) return refuse(400, "request", `Part ${index} must be ${expectedLength} bytes, got ${body.length}`)
  if (count === 1) return { ok: true, whole: body }

  const dir = path.join(partsRoot(area), account.orgId, account.userId, part.upload)
  if (index === 0) {
    const contentError = checkHead(body)
    if (contentError) return refuse(400, "content", contentError)
    await sweepStaleParts(area, Date.now())
    await rm(dir, { recursive: true, force: true })
  }
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, `${index}.part`), sealTenantFile(account.orgId, body))
  if (index < count - 1) return { ok: true, whole: null }

  const pieces: Buffer[] = []
  for (let piece = 0; piece < count; piece += 1) {
    const sealed = await readFile(path.join(dir, `${piece}.part`)).catch(() => null)
    if (!sealed) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      return refuse(409, "incomplete", `Part ${piece} never arrived; send the file again`)
    }
    pieces.push(await openTenantFileBytes(account.orgId, sealed))
  }
  await rm(dir, { recursive: true, force: true }).catch(() => {})
  const whole = Buffer.concat(pieces)
  if (whole.length !== size) return refuse(409, "incomplete", "The parts do not add up to the file; send it again")
  return { ok: true, whole }
}
