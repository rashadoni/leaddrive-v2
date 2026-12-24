/**
 * Photos of documents — a till receipt, a supplier's bill, requisites — are read by OpenAI (owner, 2026-12-24: «там, где
 * распознавание фото, давай будем использовать OpenAI»). Compared the same day on 21 invented photos through the CRM's
 * own requests. GPT-6.2 Sol (the owner's own suggestion) made no mistake in ten readings of the hardest of them. GPT-6.1
 * Terra, half the price, read every receipt too but lost a digit of a long account number in small print; GPT-6 Luna
 * took letters for digits; Sonnet and Haiku gave a product on a tilted receipt the figures of its neighbour. PDFs and
 * texts stay with Claude.
 *
 * The caller's Claude tool is asked for as it is: one forced call, its input returned.
 */
import type Anthropic from "@anthropic-ai/sdk"
import { aiKeyFor } from "@/lib/ai/gateway/access"
import type { AiFeature } from "@/lib/ai/gateway/features"

export const PHOTO_READ_MODEL = "gpt-6.2-sol"

/** Room to reason, on top of the answer: reasoning is paid from `max_output_tokens`. */
const REASONING_TOKENS = 3000

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp" | "image/gif"

type ResponsesAnswer = {
  status?: string
  model?: string
  output?: Array<{ type?: string; name?: string; arguments?: string }>
  usage?: { input_tokens?: number; output_tokens?: number }
}

/** The tool call's input. Throws when the key is refused, the provider does not answer, or the answer is cut short. */
export async function readPhoto(input: {
  orgId: string
  feature: AiFeature
  photo: { bytes: Buffer; mime: PhotoMime }
  system: string
  ask: string
  tool: Anthropic.Tool
  answerTokens: number
  timeoutMs: number
}): Promise<Record<string, unknown>> {
  const access = await aiKeyFor(input.orgId, "openai", input.feature)
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${access.apiKey}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(input.timeoutMs),
    body: JSON.stringify({
      model: PHOTO_READ_MODEL,
      reasoning: { effort: "low" },
      // A client's document is not kept by the provider for later retrieval.
      store: false,
      max_output_tokens: input.answerTokens + REASONING_TOKENS,
      instructions: input.system,
      tools: [{ type: "function", name: input.tool.name, description: input.tool.description, parameters: input.tool.input_schema, strict: false }],
      tool_choice: { type: "function", name: input.tool.name },
      input: [{
        role: "user",
        content: [
          { type: "input_image", detail: "high", image_url: `data:${input.photo.mime};base64,${input.photo.bytes.toString("base64")}` },
          { type: "input_text", text: input.ask },
        ],
      }],
    }),
  })
  // The provider's own words may quote the request: only the status is said.
  if (!response.ok) throw new Error(`photo not read (OpenAI HTTP ${response.status})`)
  const answer = (await response.json()) as ResponsesAnswer
  access.journal({ model: answer.model ?? PHOTO_READ_MODEL, inputTokens: answer.usage?.input_tokens ?? 0, outputTokens: answer.usage?.output_tokens ?? 0 })
  const call = answer.output?.find((item) => item.type === "function_call" && item.name === input.tool.name)
  if (answer.status !== "completed" || !call?.arguments) throw new Error("photo not read (no complete answer)")
  const read: unknown = JSON.parse(call.arguments)
  if (!read || typeof read !== "object" || Array.isArray(read)) throw new Error("photo not read (not an object)")
  return read as Record<string, unknown>
}
