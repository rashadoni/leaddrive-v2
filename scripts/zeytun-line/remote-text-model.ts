/**
 * The line's text model (gemini-3.8-flash) for the stands, run on prod over ssh: the Gemini key lives
 * only there (dialog-gemini-remote.mjs reads it and answers one JSON line a request). Used by the order
 * reader's replay and by the line stand's live reader (line-stand.ts --reader). Each request costs a
 * fraction of a cent; maxRequests bounds a run.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

import { ORDER_READER_MODEL } from "../../src/lib/voice-agent/pharmacy/zeytun-order-reader"

type Json = Record<string, unknown>
const HERE = dirname(fileURLToPath(import.meta.url))

export class RemoteGemini {
  private child: ChildProcessWithoutNullStreams
  private pending = new Map<string, (value: { ms: number; json?: Json; error?: string }) => void>()
  requests = 0
  ms = 0
  /** Tokens the model counted, for the run's price (src/lib/ai/gateway/pricing.ts). */
  inputTokens = 0
  outputTokens = 0
  constructor(private maxRequests: number) {
    const script = readFileSync(join(HERE, "dialog-gemini-remote.mjs")).toString("base64")
    const key = process.env.LEADDRIVE_PROD_SSH_KEY ?? join(homedir(), ".ssh/leaddrive_prod_2026_09_09")
    const host = process.env.LEADDRIVE_PROD_HOST ?? "root@13.140.132.245"
    this.child = spawn("ssh", ["-o", "BatchMode=yes", "-i", key, host,
      `node --input-type=module -e "$(printf %s '${script}' | base64 -d)"`], { stdio: ["pipe", "pipe", "pipe"] })
    this.child.stderr.on("data", (chunk) => process.stderr.write(`[prod] ${chunk}`))
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      const value = JSON.parse(line) as { id: string; ms: number; json?: Json; error?: string }
      this.pending.get(value.id)?.(value)
      this.pending.delete(value.id)
    })
  }
  async text(body: unknown): Promise<string | null> {
    if (++this.requests > this.maxRequests) throw new Error(`more than ${this.maxRequests} model requests`)
    const id = randomUUID()
    const answer = await new Promise<{ ms: number; json?: Json; error?: string }>((resolve) => {
      this.pending.set(id, resolve)
      this.child.stdin.write(`${JSON.stringify({ id, model: ORDER_READER_MODEL, body })}\n`)
    })
    this.ms += answer.ms
    if (answer.error) { process.stderr.write(`[reader] ${answer.error}\n`); return null }
    const usage = answer.json?.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } | undefined
    this.inputTokens += usage?.promptTokenCount ?? 0
    this.outputTokens += (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)
    const parts = ((answer.json?.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined)?.[0]?.content?.parts ?? [])
    return parts.map((part) => part.text ?? "").join("") || null
  }
  close() { this.child.stdin.end() }
}
