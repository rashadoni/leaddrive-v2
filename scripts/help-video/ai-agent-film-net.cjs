/**
 * Preload of the «AI agent» film's stand: `NODE_OPTIONS="--require …/ai-agent-film-net.cjs" node server.js`.
 * The stand is the released build; nothing it would send outside leaves this computer. Meta takes every message,
 * and the model is a stand-in that answers what is written here for each question — worded as the real model
 * answered the same questions on 2026-12-22 (see «WhatsApp-ИИ называет цену из прайса компании» in CLAUDE.md).
 * What happens to an answer after that — the price guard, the reply, calling the team — is the application's.
 */
const real = globalThis.fetch
let sent = 0

const ANSWERS = [
  [/2 otaqlı/, "Salam! 2 otaqlı mənzil 145 000 AZN-dən başlayır. İlkin ödəniş 20%-dir."],
  [/parkinq/i, "Parkinq yeri 15 000 AZN-dir."],
  [/3 otaqlı/, "Salam! Bu mənzilin dəqiq qiymətini menecer təsdiqləməlidir. [CREATE_TICKET]"],
  // «AI müştərini xatırlayır» (inbox-sections-film-seed.ts): the price is the one the employee wrote a week before.
  [/7-ci mərtəbə/, "Salam, Elçin! 7-ci mərtəbədəki mənzil 172 000 AZN-dir. Baxışa hansı gün gəlmək istərdiniz?"],
  // No marker: on a number that keeps prices for the office the application calls a person by itself.
  [/penthaus/i, "Salam! Bütün variantları ofisimizdə göstərərik: Nizami küçəsi 100, hər gün 10:00–19:00. Sizi nə vaxt gözləyək?"],
]

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const says = (text) => json({
  id: "msg_film", type: "message", role: "assistant", model: "claude-haiku-5-5",
  content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
})

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input)
  let host = ""
  try { host = new URL(url).hostname } catch { /* a relative address: the stand's own */ }
  if (!host || host === "localhost" || host === "127.0.0.1") return real(input, init)
  if (host === "api.anthropic.com") {
    const request = JSON.parse(String(init?.body ?? await input.clone().text()))
    const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system ?? "")
    if (system.includes("судья качества")) return says('{"grounded":1,"complete":1,"accurate":1,"is_clarifying_question":false}')
    const last = request.messages.at(-1)?.content
    const question = typeof last === "string" ? last : JSON.stringify(last)
    const answer = ANSWERS.find(([asked]) => asked.test(question))
    return answer ? says(answer[1]) : json({ error: { type: "invalid_request_error", message: "the film has no answer to this" } }, 400)
  }
  // `id` — what an uploaded file is called («Materiallar»).
  if (host === "graph.facebook.com") return json({ messaging_product: "whatsapp", id: `film.media.${++sent}`, messages: [{ id: `wamid.film.out.${sent}` }], success: true })
  return json({})
}
