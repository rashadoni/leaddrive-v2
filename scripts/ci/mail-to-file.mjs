/** Preloaded into a test server (`NODE_OPTIONS=--import …`): letters land in a file instead of going out. */
import { appendFileSync } from "node:fs"

const file = process.env.MAIL_TO_FILE
if (file && process.env.NODE_ENV !== "production") {
  const send = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    if (String(input?.url ?? input) !== "https://api.resend.com/emails") return send(input, init)
    appendFileSync(file, `${JSON.stringify(JSON.parse(init.body))}\n`)
    return Response.json({ id: "kept-in-a-file" })
  }
}
