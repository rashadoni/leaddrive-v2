/**
 * The outside of the stand where the films of the Service Desk are recorded: no letter and no question leaves it.
 *
 *   FILM_DIR=<folder> NODE_OPTIONS="--require ./scripts/help-video/service-desk-film-net.cjs" node server.js
 *
 * Letters are kept in FILM_DIR (events-surveys-film-net.cjs). The model is a stand-in with the answers written here; that the
 * draft waits for a person, and what is done with it, is the application's.
 */
require("./events-surveys-film-net.cjs")

const real = globalThis.fetch
const LANGS = [["AZERBAIJANI", 0], ["RUSSIAN", 1], ["ENGLISH", 2]]
const REPLY = [
  "Salam, Kəmalə xanım! Gecikməyə görə üzr istəyirik. Paltaryuyan maşın bu gün saat 18:00-a qədər çatdırılacaq, kuryer gəlməzdən bir saat əvvəl sizə zəng edəcək.",
  "Здравствуйте, Кямаля! Просим прощения за задержку. Стиральную машину привезут сегодня до 18:00, курьер позвонит вам за час до приезда.",
  "Hello Kamala! We are sorry for the delay. The washing machine will arrive today by 18:00, and the courier will call you an hour before.",
]
const SUMMARY = [
  "Müştəri paltaryuyan maşını üç gündür gözləyir və ikinci dəfə yazır. Dəqiq çatdırılma vaxtını istəyir. Hələ cavab verilməyib.",
  "Клиентка ждёт стиральную машину три дня и пишет второй раз. Просит назвать точное время доставки. Ей ещё не ответили.",
  "The customer has waited three days for a washing machine and is writing for the second time. She wants an exact delivery time. No reply yet.",
]
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const says = (text) => json({ id: "msg_film", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })

globalThis.fetch = async (input, init) => {
  const url = String(typeof input === "string" ? input : input.url ?? input)
  if (!url.startsWith("https://api.anthropic.com/")) return real(input, init)
  const request = JSON.parse(String(init?.body ?? await input.clone().text()))
  const system = typeof request.system === "string" ? request.system : JSON.stringify(request.system ?? "")
  const at = (LANGS.find(([name]) => system.includes(name)) ?? LANGS[0])[1]
  if (/support agent/i.test(system) && /reply/i.test(system)) return says(REPLY[at])
  if (/^.{0,40}Summarize this support ticket/i.test(system)) return says(SUMMARY[at])
  return json({ error: { type: "invalid_request_error", message: "the film has no answer to this" } }, 400)
}
