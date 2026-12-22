/**
 * The signing templates the CRM puts into the sender's WhatsApp account itself (src/lib/esign/signing-templates).
 *
 * 2026-12-22: the number LeadDrive writes from held neither `contract_sign_request` nor
 * `contract_signed_copy` — they were «to be created in WhatsApp Manager» since 1 December — so every signing
 * invitation had gone by e-mail only. Meta is stood in on `fetch` and answers the way Graph does; what is held
 * here is what Meta is asked, never the shape of a call:
 *  - an account that holds nothing is asked for both templates in az, ru and en, the copy with an uploaded
 *    sample file;
 *  - what Meta already holds — approved, waiting or refused — is never asked for again;
 *  - Meta not answering what it holds submits nothing;
 *  - the words obey the rules a template is refused for, and take exactly the values the sender passes.
 */
import { beforeEach, describe, expect, it } from "vitest"
import {
  SIGNING_TEMPLATE_LANGUAGES,
  ensureSigningTemplates,
  resetSigningTemplateRequests,
  sampleSignedDocument,
  signingTemplates,
} from "@/lib/esign/signing-templates"
import { resetSigningTemplateAvailability, sendSignedCopy, sendSigningInvitation } from "@/lib/esign/whatsapp-delivery"
import type { WhatsAppConfig } from "@/lib/whatsapp"

const SENDER: WhatsAppConfig = {
  id: "cfg-sender", organizationId: "org-sender", accessToken: "sender-key", phoneNumberId: "100200300",
  businessAccountId: "900800700", verifyToken: null, appSecret: null, displayName: "Sample sender",
}
const ORIGIN = "https://crm.example.test"
const NOW = Date.parse("2027-01-12T06:43:00Z")
const DAY = 24 * 60 * 60_000

type Held = { name: string; language: string; status: string; category: string }
type Submitted = { name: string; language: string; category: string; components: Array<Record<string, unknown>> }

/** Meta's side of the conversation: what the account holds, what it was asked to create, what was uploaded. */
function graph(opts: { held?: Held[]; listFails?: boolean; uploadFails?: boolean; refuse?: (template: Submitted) => boolean } = {}) {
  const held = [...(opts.held ?? [])]
  const submitted: Submitted[] = []
  const uploads: number[] = []
  const calls: string[] = []
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? "GET"
    const path = url.pathname.replace(/^\/v\d+\.\d+/, "")
    calls.push(`${method} ${path}`)
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
    // Every call carries the sender's key, and none carries it in the address.
    const authorization = new Headers(init?.headers).get("authorization") ?? ""
    expect(authorization).toMatch(/^(Bearer|OAuth) sender-key$/)
    expect(url.href).not.toContain("sender-key")

    if (path === `/${SENDER.businessAccountId}/message_templates` && method === "GET") {
      if (opts.listFails) return json({ error: { code: 4 } }, 400)
      const wanted = url.searchParams.get("name") ?? ""
      // Graph's `name` is a search, not an equality.
      return json({ data: held.filter((template) => template.name.includes(wanted)) })
    }
    if (path === `/${SENDER.businessAccountId}/message_templates` && method === "POST") {
      const template = JSON.parse(String(init?.body)) as Submitted
      if (opts.refuse?.(template)) return json({ error: { code: 100, error_subcode: 2388299, message: "Variables can't be at the start or end of the template" } }, 400)
      submitted.push(template)
      held.push({ name: template.name, language: template.language, status: "PENDING", category: template.category })
      return json({ id: `tpl-${submitted.length}`, status: "PENDING", category: template.category })
    }
    if (path === "/app") return json({ id: "555000111" })
    if (path === "/555000111/uploads" && method === "POST") {
      if (opts.uploadFails) return json({ error: { code: 1 } }, 500)
      return json({ id: "upload:session-1" })
    }
    if (path === "/upload:session-1" && method === "POST") {
      uploads.push((init?.body as Uint8Array).byteLength)
      return json({ h: "4:c2FtcGxl:handle" })
    }
    throw new Error(`unexpected request to Meta: ${method} ${url.href}`)
  }) as typeof fetch
  return { fetch: fetchStub, held, submitted, uploads, calls }
}

const valuesIn = (text: string) => [...text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]))

beforeEach(() => {
  resetSigningTemplateRequests()
  resetSigningTemplateAvailability()
})

describe("the signing templates the CRM asks Meta for", () => {
  it("asks an account that holds nothing for the invitation and the copy in az, ru and en", async () => {
    const meta = graph()
    const run = await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW, origin: ORIGIN })

    expect(run?.held).toEqual([])
    expect(meta.submitted.map((template) => `${template.name}:${template.language}`).sort()).toEqual([
      "contract_sign_request:az", "contract_sign_request:en", "contract_sign_request:ru",
      "contract_signed_copy:az", "contract_signed_copy:en", "contract_signed_copy:ru",
    ])
    expect(run?.submitted).toHaveLength(6)
    // A utility message, not a marketing one: four times cheaper, and deliverable outside the 24 hours.
    expect(new Set(meta.submitted.map((template) => template.category))).toEqual(new Set(["UTILITY"]))

    // The invitation's button opens the signing page, and its address ends with the signer's own token.
    for (const invitation of meta.submitted.filter((template) => template.name === "contract_sign_request")) {
      const buttons = invitation.components.find((component) => component.type === "BUTTONS") as { buttons: Array<{ type: string; url: string; text: string; example: string[] }> }
      expect(buttons.buttons).toHaveLength(1)
      expect(buttons.buttons[0].type).toBe("URL")
      expect(buttons.buttons[0].url).toBe(`${ORIGIN}/sign/{{1}}`)
      expect(buttons.buttons[0].example[0].startsWith(`${ORIGIN}/sign/`)).toBe(true)
      expect(buttons.buttons[0].text.length).toBeLessThanOrEqual(25)
    }
    // The copy carries a file, and Meta is shown a sample of it: one upload serves the three languages.
    expect(meta.uploads).toHaveLength(1)
    for (const copy of meta.submitted.filter((template) => template.name === "contract_signed_copy")) {
      expect(copy.components[0]).toEqual({ type: "HEADER", format: "DOCUMENT", example: { header_handle: ["4:c2FtcGxl:handle"] } })
    }
  })

  it("leaves alone what Meta already holds — approved, waiting or refused — and asks only for the rest", async () => {
    const meta = graph({ held: [
      { name: "contract_sign_request", language: "az", status: "APPROVED", category: "UTILITY" },
      { name: "contract_sign_request", language: "ru", status: "REJECTED", category: "UTILITY" },
      { name: "contract_signed_copy", language: "az", status: "PENDING", category: "UTILITY" },
      // English in a region is English: the sender tries `en` and then `en_US`.
      { name: "contract_signed_copy", language: "en_US", status: "APPROVED", category: "UTILITY" },
      // Another template whose name Graph's search also answers with: not ours.
      { name: "contract_sign_request_v2", language: "en", status: "APPROVED", category: "UTILITY" },
    ] })
    const run = await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW, origin: ORIGIN })

    expect(meta.submitted.map((template) => `${template.name}:${template.language}`).sort()).toEqual([
      "contract_sign_request:en", "contract_signed_copy:ru",
    ])
    expect(run?.held.map((template) => `${template.kind}:${template.language}:${template.status}`).sort()).toEqual([
      "copy:az:PENDING", "copy:en_US:APPROVED", "invitation:az:APPROVED", "invitation:ru:REJECTED",
    ])
  })

  it("submits nothing when Meta does not say what the account holds", async () => {
    const meta = graph({ listFails: true })
    expect(await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW, origin: ORIGIN })).toBeNull()
    expect(meta.submitted).toEqual([])
    expect(meta.calls.filter((call) => call.startsWith("POST"))).toEqual([])
  })

  it("has no account to ask without the number's WhatsApp account id", async () => {
    const meta = graph()
    expect(await ensureSigningTemplates({ ...SENDER, businessAccountId: null }, { fetch: meta.fetch, now: NOW, origin: ORIGIN })).toBeNull()
    expect(meta.calls).toEqual([])
  })

  it("submits nothing while no public address is configured: the button would open nowhere", async () => {
    const meta = graph()
    const run = await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW, origin: null })
    expect(run).toEqual({ held: [], submitted: [] })
    expect(meta.submitted).toEqual([])
  })

  it("takes the public address from the host's own configuration", async () => {
    const meta = graph()
    await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW, env: { NEXT_PUBLIC_BASE_URL: "https://app.example.test/" } })
    const invitation = meta.submitted.find((template) => template.name === "contract_sign_request")!
    const buttons = invitation.components.find((component) => component.type === "BUTTONS") as { buttons: Array<{ url: string }> }
    expect(buttons.buttons[0].url).toBe("https://app.example.test/sign/{{1}}")
  })

  it("does not ask again the same day for what Meta refused to take, and asks again the next", async () => {
    // Meta refuses the Russian invitation outright: it is not held afterwards.
    const refuse = (template: Submitted) => template.name === "contract_sign_request" && template.language === "ru"
    const meta = graph({ refuse })
    const first = await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW, origin: ORIGIN })
    expect(first?.submitted).toHaveLength(5)

    const before = meta.calls.filter((call) => call.startsWith("POST /900800700")).length
    await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW + 60 * 60_000, origin: ORIGIN })
    expect(meta.calls.filter((call) => call.startsWith("POST /900800700")).length).toBe(before)

    await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW + DAY + 60_000, origin: ORIGIN })
    expect(meta.calls.filter((call) => call.startsWith("POST /900800700")).length).toBe(before + 1)
  })

  it("still asks for the invitation when the sample file could not be uploaded", async () => {
    const meta = graph({ uploadFails: true })
    const run = await ensureSigningTemplates(SENDER, { fetch: meta.fetch, now: NOW, origin: ORIGIN })
    expect(meta.submitted.map((template) => template.name)).toEqual(["contract_sign_request", "contract_sign_request", "contract_sign_request"])
    expect(run?.submitted.every((template) => template.kind === "invitation")).toBe(true)
  })

  it("names the templates the sender sends by, when the host renames them", async () => {
    const env = { ESIGN_INVITATION_TEMPLATE: "sign_invite_x", ESIGN_COPY_TEMPLATE: "sign_copy_x" }
    expect(new Set(signingTemplates(ORIGIN, env).map((template) => template.name))).toEqual(new Set(["sign_invite_x", "sign_copy_x"]))
  })
})

describe("the words of the signing templates", () => {
  const all = signingTemplates(ORIGIN)

  it("are written in every language a signer is sent", () => {
    expect(all.map((template) => `${template.kind}:${template.language}`).sort()).toEqual(
      SIGNING_TEMPLATE_LANGUAGES.flatMap((language) => [`copy:${language}`, `invitation:${language}`]).sort(),
    )
  })

  it("neither begin nor end with a value, number the values in order, and give Meta a sample for each", () => {
    for (const template of all) {
      const body = template.components("handle").find((component) => component.type === "BODY") as { text: string; example: { body_text: string[][] } }
      const where = `${template.kind}:${template.language}`
      // Meta refuses a body that starts or ends with a value, punctuation aside (subcode 2388299).
      // `\W` is Latin-only in JavaScript: a Cyrillic greeting would read as «nothing before the value».
      expect(body.text, where).not.toMatch(/^[^\p{L}\p{N}]*\{\{\d+\}\}/u)
      expect(body.text, where).not.toMatch(/\{\{\d+\}\}[^\p{L}\p{N}]*$/u)
      expect(body.text, where).not.toMatch(/\n|\t| {2,}/)
      const values = valuesIn(body.text)
      expect(values, where).toEqual(values.map((_, index) => index + 1))
      expect(body.example.body_text[0], where).toHaveLength(values.length)
      for (const sample of body.example.body_text[0]) expect(sample.trim().length, where).toBeGreaterThan(0)
      expect(body.text.length, where).toBeLessThanOrEqual(1024)
    }
  })

  it("take exactly the values the sender passes — the invitation three and a link, the copy a file and one", async () => {
    const sent: Array<{ name: string; components: Array<{ type: string; sub_type?: string; parameters: unknown[] }> }> = []
    const meta = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith("/media")) return new Response(JSON.stringify({ id: "media-1" }), { status: 200 })
      const message = JSON.parse(String(init?.body)) as { template: { name: string; components: Array<{ type: string; sub_type?: string; parameters: unknown[] }> } }
      sent.push({ name: message.template.name, components: message.template.components })
      return new Response(JSON.stringify({ messages: [{ id: "wamid.sample" }] }), { status: 200 })
    }) as typeof fetch

    await sendSigningInvitation(SENDER, { to: "+447700900123", company: "Sample LLC", document: "Service agreement", validUntil: "31.01.2027", token: "tok", language: "az" }, { fetch: meta })
    await sendSignedCopy(SENDER, { to: "+447700900123", document: "Service agreement", pdf: await sampleSignedDocument(), filename: "agreement.pdf", language: "az" }, { fetch: meta })

    const byName = new Map(sent.map((message) => [message.name, message.components]))
    for (const template of all) {
      const components = template.components("handle")
      const body = components.find((component) => component.type === "BODY") as { text: string }
      const message = byName.get(template.name)!
      const where = `${template.kind}:${template.language}`
      expect(message.find((component) => component.type === "body")!.parameters, where).toHaveLength(valuesIn(body.text).length)
      // A button with a value in its address if and only if the send passes one; the same for the file.
      expect(message.some((component) => component.type === "button" && component.sub_type === "url"), where).toBe(components.some((component) => component.type === "BUTTONS"))
      expect(message.some((component) => component.type === "header"), where).toBe(components.some((component) => component.type === "HEADER"))
    }
  })

  it("the sample file Meta's reviewer sees is a PDF", async () => {
    const bytes = await sampleSignedDocument()
    expect(Buffer.from(bytes.slice(0, 5)).toString("latin1")).toBe("%PDF-")
    expect(bytes.byteLength).toBeGreaterThan(500)
  })
})
