/**
 * Preload of the stand the films of «Sosial Monitorinq» are recorded on: `NODE_OPTIONS="--require …" node server.js`.
 * Nothing leaves this computer: no search is started, no letter is sent. The model that drafts a reply is a stand-in —
 * its words are written here; everything done with them is the application's.
 */
const real = globalThis.fetch
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const REPLY = "Salam! Belə olduğuna görə çox təəssüf edirik. Qutunun şəklini və aldığınız mağazanın adını bizə mesajla göndərin, dəyişdirməyə kömək edək."

globalThis.fetch = async (input, init) => {
  let host = ""
  try { host = new URL(String(input?.url ?? input)).hostname } catch { /* a relative address: the stand's own */ }
  if (!host || host === "localhost" || host === "127.0.0.1") return real(input, init)
  if (host === "api.anthropic.com") {
    return json({
      id: "msg_film", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: "text", text: JSON.stringify({ reply: REPLY, tone: "apologetic", reasoning: "film" }) }],
    })
  }
  return json({ id: "film" })
}
