/**
 * Gemini's text model with function calling, for the WhatsApp order agent (agent.ts). The key is the
 * order organization's — its own or the platform's (src/lib/ai/gateway) — sent in a header, never
 * the address; every round goes into its journal as "whatsapp-orders".
 */
export const CHAT_ORDER_MODEL = "gemini-3.8-flash"

export type GeminiPart = {
  text?: string
  thought?: boolean
  /** Gemini 3 signs its function calls: the part goes back to the model exactly as it came. */
  thoughtSignature?: string
  functionCall?: { name: string; args?: Record<string, unknown> }
  /** A picture the pharmacy sent (photo.ts), as base64. */
  inlineData?: { mimeType: string; data: string }
  functionResponse?: { name: string; response: Record<string, unknown> }
}
export type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] }
export type FunctionDeclaration = { name: string; description: string; parameters?: Record<string, unknown> }
export type ChatModelRequest = { system: string; contents: GeminiContent[]; tools: FunctionDeclaration[] }
/** One round: the model's parts, or null when it gave no usable answer, asked twice (the pharmacy is then told a person will answer). */
export type ChatModel = (request: ChatModelRequest) => Promise<GeminiPart[] | null>

export type ChatModelAccess = { apiKey: string; journal?: (entry: { model: string; inputTokens: number; outputTokens: number }) => void }

/**
 * One request may take this long. Owner's trial, 2026-11-29: the round that writes out an order of ten
 * lines did not come back in 25 s, the turn ended and the pharmacy heard nothing.
 */
export const CHAT_ORDER_REQUEST_MS = 45_000

/** A round's outcome: the parts, «ask once more» (it may pass), «ask without the thinking level», or no answer. */
type Outcome = GeminiPart[] | "again" | "plain" | null

export function geminiChatModel(access: ChatModelAccess, fetcher: typeof fetch = fetch, timeoutMs = CHAT_ORDER_REQUEST_MS,
  pauseMs = 1_000): ChatModel {
  // Short thinking (Google: low | medium | high for this model, medium unless asked): the rounds are tool
  // calls and a list, and the thought was most of the wait and more than half of the bill (2026-11-29).
  let thinking = true
  const once = async (request: ChatModelRequest): Promise<Outcome> => {
    try {
      const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${CHAT_ORDER_MODEL}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": access.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.system }] },
          contents: request.contents,
          tools: [{ functionDeclarations: request.tools }],
          toolConfig: { functionCallingConfig: { mode: "AUTO" } },
          generationConfig: { temperature: 0.2, ...(thinking ? { thinkingConfig: { thinkingLevel: "low" } } : {}) },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) {
        // Google's own words on what it refused (field names, quota): the request's text is never echoed in them.
        const detail = await response.text().then((body) => body.replace(/\s+/gu, " ").slice(0, 300)).catch(() => "")
        console.warn("[whatsapp-orders] model refused", JSON.stringify({ status: response.status, detail }))
        // A request it calls malformed may be the thinking level it stopped taking: asked without it, once.
        if (response.status === 400 && thinking) return "plain"
        return response.status === 429 || response.status >= 500 ? "again" : null
      }
      const body = await response.json() as {
        candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[]
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
      }
      access.journal?.({
        model: CHAT_ORDER_MODEL,
        inputTokens: body.usageMetadata?.promptTokenCount ?? 0,
        // Thinking is billed as output.
        outputTokens: (body.usageMetadata?.candidatesTokenCount ?? 0) + (body.usageMetadata?.thoughtsTokenCount ?? 0),
      })
      const parts = body.candidates?.[0]?.content?.parts
      if (Array.isArray(parts) && parts.length) return parts
      console.warn("[whatsapp-orders] model empty", JSON.stringify({ finish: body.candidates?.[0]?.finishReason ?? null }))
      return "again"
    } catch (error) {
      console.warn("[whatsapp-orders] model failed", error instanceof Error ? error.name : typeof error)
      return "again"
    }
  }
  return async (request) => {
    let asked = 0
    for (;;) {
      const outcome = await once(request)
      if (outcome === "plain") { thinking = false; continue }
      if (outcome !== "again") return outcome
      // What may pass — no answer in time, a busy or failing service, an empty answer — is asked once more.
      if (++asked > 1) return null
      if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs))
    }
  }
}

/** What the model said to the pharmacy in a round: its text parts, without thoughts. */
export function replyText(parts: readonly GeminiPart[]): string {
  return parts.filter((part) => typeof part.text === "string" && !part.thought).map((part) => part.text).join("").trim()
}
