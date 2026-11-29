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
  functionResponse?: { name: string; response: Record<string, unknown> }
}
export type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] }
export type FunctionDeclaration = { name: string; description: string; parameters?: Record<string, unknown> }
export type ChatModelRequest = { system: string; contents: GeminiContent[]; tools: FunctionDeclaration[] }
/** One round: the model's parts, or null when it gave no usable answer (the turn then says nothing). */
export type ChatModel = (request: ChatModelRequest) => Promise<GeminiPart[] | null>

export type ChatModelAccess = { apiKey: string; journal?: (entry: { model: string; inputTokens: number; outputTokens: number }) => void }

export function geminiChatModel(access: ChatModelAccess, fetcher: typeof fetch = fetch, timeoutMs = 25_000): ChatModel {
  return async (request) => {
    try {
      const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${CHAT_ORDER_MODEL}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": access.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.system }] },
          contents: request.contents,
          tools: [{ functionDeclarations: request.tools }],
          toolConfig: { functionCallingConfig: { mode: "AUTO" } },
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) {
        // Google's own words on what it refused (field names, quota): the request's text is never echoed in them.
        const detail = await response.text().then((body) => body.replace(/\s+/gu, " ").slice(0, 300)).catch(() => "")
        console.warn("[whatsapp-orders] model refused", JSON.stringify({ status: response.status, detail }))
        return null
      }
      const body = await response.json() as {
        candidates?: { content?: { parts?: GeminiPart[] } }[]
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
      }
      access.journal?.({
        model: CHAT_ORDER_MODEL,
        inputTokens: body.usageMetadata?.promptTokenCount ?? 0,
        // Thinking is billed as output.
        outputTokens: (body.usageMetadata?.candidatesTokenCount ?? 0) + (body.usageMetadata?.thoughtsTokenCount ?? 0),
      })
      const parts = body.candidates?.[0]?.content?.parts
      return Array.isArray(parts) && parts.length ? parts : null
    } catch (error) {
      console.warn("[whatsapp-orders] model failed", error instanceof Error ? error.name : typeof error)
      return null
    }
  }
}

/** What the model said to the pharmacy in a round: its text parts, without thoughts. */
export function replyText(parts: readonly GeminiPart[]): string {
  return parts.filter((part) => typeof part.text === "string" && !part.thought).map((part) => part.text).join("").trim()
}
