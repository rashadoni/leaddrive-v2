"use client"

import { UPLOAD_PART_SIZE } from "@/lib/upload-part-size"

/**
 * Sends a file to a route of src/lib/upload-parts, one part of 8 MB after another. The last answer is the
 * finished file's. A dropped connection or a server restart costs one more try of the part, not the file.
 */
function newUploadId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export type SentInParts<T> =
  | { ok: true; data: T | null }
  /** `network` — nobody answered; otherwise the server's own word for the refusal. */
  | { ok: false; refusal: string; message?: string }

export async function sendInParts<T = unknown>(
  endpoint: string,
  file: Blob,
  name: string,
  onSent?: (bytes: number) => void,
): Promise<SentInParts<T>> {
  const size = file.size
  const count = Math.ceil(size / UPLOAD_PART_SIZE)
  const upload = newUploadId()
  let data: T | null = null
  for (let index = 0; index < count; index += 1) {
    const part = file.slice(index * UPLOAD_PART_SIZE, Math.min(size, (index + 1) * UPLOAD_PART_SIZE))
    const query = new URLSearchParams({ upload, index: String(index), count: String(count), size: String(size), name, type: file.type })
    let res: Response | null = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await pause(1500 * attempt)
      res = await fetch(`${endpoint}?${query}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/octet-stream" },
        body: part,
      }).catch(() => null)
      if (res && res.status < 500 && res.status !== 429) break
    }
    if (!res) return { ok: false, refusal: "network" }
    const json = (await res.json().catch(() => null)) as { data?: T; error?: string; refusal?: string } | null
    if (!res.ok) return { ok: false, refusal: json?.refusal ?? "server", message: json?.error }
    data = json?.data ?? null
    onSent?.(part.size)
  }
  return { ok: true, data }
}
