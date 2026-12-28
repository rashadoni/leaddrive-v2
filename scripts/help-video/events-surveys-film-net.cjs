/**
 * The outside of the stand where the films of «Tədbirlər» and «Sorğular» are recorded: no letter leaves it.
 * Loaded into the stand's own process and into the seed:
 *
 *   FILM_DIR=<folder> NODE_OPTIONS="--require ./scripts/help-video/events-surveys-film-net.cjs" node server.js
 *
 * A letter the application hands to Resend is «accepted» and kept in <FILM_DIR>/letters/<address>.html: the film
 * opens the very letter a guest or a client would have read. Everything else outside answers 503.
 *
 * For a stand on this computer only: it refuses to load when the database is elsewhere.
 */
const fs = require("node:fs")
const path = require("node:path")
const { createHmac } = require("node:crypto")

const DIR = process.env.FILM_DIR
const LOCAL = ["localhost", "127.0.0.1", "::1", "[::1]"]
if (DIR && process.env.DATABASE_URL) {
  if (!LOCAL.includes(new URL(process.env.DATABASE_URL).hostname)) throw new Error("the film's stand-ins work only with a database on this computer")
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  const real = globalThis.fetch
  let messages = 0
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === "string" ? input : input.url ?? input)
    if (url === "https://api.resend.com/emails") {
      const { to, html, subject } = JSON.parse(String(init.body))
      const address = String(Array.isArray(to) ? to[0] : to).toLowerCase()
      fs.mkdirSync(path.join(DIR, "letters"), { recursive: true })
      fs.writeFileSync(path.join(DIR, "letters", `${address}.html`), html)
      fs.writeFileSync(path.join(DIR, "letters", `${address}.subject`), subject)
      return json({ id: `film-${Date.now()}` })
    }
    // A WhatsApp message — an answer written from a client's card (person-cards-film-seed.ts), a link to sign and its
    // code (personnel-film-seed.mjs) — is «taken», goes nowhere and is kept in <FILM_DIR>/whatsapp.jsonl.
    if (url.startsWith("https://graph.facebook.com/") && url.includes("/message_templates")) {
      // The texts «Meta» holds (finance-more-film-seed.mjs approves them when the film's month has passed).
      const file = path.join(DIR, "meta-texts.json"), held = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []
      if (typeof init?.body !== "string") return json({ data: held })
      const { name, language } = JSON.parse(init.body)
      held.push({ id: String(900 + held.length), name, language, status: "PENDING", category: "UTILITY" })
      fs.mkdirSync(DIR, { recursive: true })
      fs.writeFileSync(file, JSON.stringify(held))
      return json(held.at(-1))
    }
    // A reminder of an invoice «arrives» and is read: Meta says so to the stand's own webhook, signed as Meta signs.
    if (/graph\.facebook\.com\/.+\/messages$/.test(url) && String(init?.body).includes("ld_invoice_reminder") && process.env.WHATSAPP_APP_SECRET) {
      const sent = JSON.parse(String(init.body)), id = `wamid.film.${Date.now()}.${++messages}`, first = messages === 1
      const tell = (status) => {
        const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "film", changes: [{ field: "messages", value: {
          messaging_product: "whatsapp", metadata: { phone_number_id: url.split("/").at(-2), display_phone_number: "" },
          statuses: [{ id, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: sent.to, biz_opaque_callback_data: sent.biz_opaque_callback_data }],
        } }] }] })
        const signature = "sha256=" + createHmac("sha256", process.env.WHATSAPP_APP_SECRET).update(body).digest("hex")
        real(`http://127.0.0.1:${process.env.PORT}/api/v1/webhooks/whatsapp`, { method: "POST", body, headers: { "content-type": "application/json", "x-hub-signature-256": signature } }).catch(() => {})
      }
      setTimeout(() => tell("delivered"), 1800)
      if (first) setTimeout(() => tell("read"), 4200)
      return json({ messaging_product: "whatsapp", messages: [{ id }] })
    }
    if (url.startsWith("https://graph.facebook.com/")) {
      if (typeof init?.body === "string") { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(path.join(DIR, "whatsapp.jsonl"), init.body + "\n") }
      return json({ messaging_product: "whatsapp", id: `film-media-${Date.now()}`, messages: [{ id: `wamid.film.${Date.now()}` }], success: true })
    }
    // A supplier's bill given as a file («Maliyyə»): what stands in the paper the seed made (finance-film-seed.mjs).
    if (url.startsWith("https://api.anthropic.com/v1/messages") && fs.existsSync(path.join(DIR, "bill.json"))) {
      const { model, tool_choice: tool } = JSON.parse(String(init.body))
      const input = JSON.parse(fs.readFileSync(path.join(DIR, "bill.json"), "utf8"))
      await new Promise((done) => setTimeout(done, 1500))
      return json({ id: "msg_film", type: "message", role: "assistant", model, stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: "toolu_film", name: tool?.name, input }] })
    }
    // A notification to an employee's phone: Google is not asked, the words are kept in <FILM_DIR>/push.jsonl and the phone
    // of the film shows them (time-phone/phone.mjs).
    if (url === "https://oauth2.googleapis.com/token") return json({ access_token: "film" })
    if (url.startsWith("https://fcm.googleapis.com/")) {
      fs.mkdirSync(DIR, { recursive: true })
      fs.appendFileSync(path.join(DIR, "push.jsonl"), init.body + "\n")
      return json({ name: `film/${Date.now()}` })
    }
    // The company's own bot («Maliyyə parametrləri»): Telegram knows it, and some seconds after it is connected somebody adds
    // it to the finance group — the stand's own webhook is told so, with the secret it gave.
    if (url.startsWith("https://api.telegram.org/bot")) {
      const method = url.split("/").pop(), body = typeof init?.body === "string" ? JSON.parse(init.body) : {}
      if (method === "getMe") return json({ ok: true, result: { id: 7000000001, is_bot: true, username: "numune_reklam_bot" } })
      if (method === "setWebhook") {
        const update = { update_id: Math.floor(Date.now() / 1000), my_chat_member: { chat: { id: -1007000001, type: "supergroup", title: "Maliyyə, Nümunə Reklam" }, from: { id: 7000000002, username: "kamran_e" }, new_chat_member: { status: "member" } } }
        setTimeout(() => { real(`http://127.0.0.1:${process.env.PORT}${new URL(body.url).pathname}`, { method: "POST", body: JSON.stringify(update), headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": body.secret_token } }).catch(() => {}) }, 6500)
      }
      return json({ ok: true, result: method === "sendMessage" ? { message_id: ++messages } : true })
    }
    let host = ""
    try { host = new URL(url).hostname } catch { /* a relative address stays inside */ }
    if (host && !LOCAL.includes(host)) return json({ error: "the film's stand has no outside" }, 503)
    return real(input, init)
  }
}
