/**
 * The outside of the stand where the «Kampaniyalar» help films are recorded: no message leaves, no receipt is read for
 * money. Loaded into the stand's own process:
 *
 *   FILM_DIR=<folder> NODE_OPTIONS="--require ./scripts/help-video/loyalty-campaign-film-hook.cjs" node server.js
 *
 *   - WhatsApp: the code that would have been sent is written to <FILM_DIR>/code;
 *   - the receipt reader answers with what the scenario put into <FILM_DIR>/reading.json;
 *   - <FILM_DIR>/roll, when there is one, is the number the next box is opened with: a film shows a prize without being
 *     recorded over and over until one comes up. The prize still has to be in stock and within the day's limit.
 *
 * For a stand on this computer only: it refuses to load when the database is elsewhere.
 */
const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")
const { syncBuiltinESMExports } = require("node:module")

const DIR = process.env.FILM_DIR
const host = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).hostname : ""
if (DIR && host) {
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("the film's stand-ins work only with a database on this computer")
  const read = (name) => { try { return fs.readFileSync(path.join(DIR, name), "utf8").trim() } catch { return "" } }
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === "string" ? input : input.url ?? input)
    if (url.startsWith("https://graph.facebook.com")) {
      const parameters = JSON.parse(init.body).template?.components?.find((component) => component.type === "body")?.parameters
      if (parameters) fs.writeFileSync(path.join(DIR, "code"), parameters[0].text)
      return json({ messages: [{ id: `wamid.film.${Date.now()}` }] })
    }
    if (url.startsWith("https://api.anthropic.com")) {
      await new Promise((resolve) => setTimeout(resolve, 2500))
      return json({
        id: "film", type: "message", role: "assistant", model: "film", stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
        content: [{ type: "tool_use", id: "film", name: "receipt", input: JSON.parse(read("reading.json") || '{"readable":false,"handwritten":false,"items":[]}') }],
      })
    }
    return real(input, init)
  }
  const randomInt = crypto.randomInt
  crypto.randomInt = (...args) => {
    const roll = args.length === 1 && args[0] === 10_000 ? read("roll") : ""
    return roll ? Number(roll) : randomInt(...args)
  }
  syncBuiltinESMExports()
}
