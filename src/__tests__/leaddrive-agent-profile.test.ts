/**
 * LeadDrive's own AI agent profile (src/lib/demo-center/journey/
 * leaddrive-agent-profile.ts): the prompt, style and knowledge the demo shows
 * as «the ready setup», and the one its agent answers prospects with on
 * WhatsApp. What a sales agent says is what LeadDrive promises, so the rules
 * the profile was written under are held here.
 */
import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import { LEADDRIVE_AGENT_PROFILE as P, LEADDRIVE_AGENT_PROMPT_WITH_STYLE } from "@/lib/demo-center/journey/leaddrive-agent-profile"
import { LEADDRIVE_AGENT_SOURCES } from "@/lib/demo-center/leaddrive-agent-sources"
import { guardOmnichannelCommitments } from "@/lib/inbox/omnichannel-commitment-rules"

// The e-sign provider module is asked what DocuSign does today; it reaches for
// the database client at import, and nothing here needs a database.
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

const everything = [P.greeting, P.systemPrompt, P.style, P.knowledgeBase, P.guardWording, ...P.articles.flatMap((article) => [article.title, article.body]), ...P.sampleReplies.map((reply) => reply.agent)]

describe("LeadDrive's own agent profile", () => {
  it("has the three parts the demo shows: a prompt, a style and a knowledge base", () => {
    expect(P.systemPrompt).toMatch(/^# Rol/m)
    expect(P.systemPrompt).toMatch(/^# Məqsəd/m)
    expect(P.systemPrompt).toMatch(/^# Qaydalar/m)
    expect(P.style).toMatch(/^# Ünsiyyət tərzi/m)
    expect(P.knowledgeBase.length).toBeGreaterThan(500)
    expect(P.knowledgeBase.length).toBeLessThanOrEqual(6_000)
    expect(P.articles.length).toBeGreaterThanOrEqual(10)
    for (const article of P.articles) expect(LEADDRIVE_AGENT_SOURCES[article.title]?.length, article.title).toBeGreaterThan(0)
    expect(Object.keys(LEADDRIVE_AGENT_SOURCES).sort()).toEqual(P.articles.map((article) => article.title).sort())
  })

  it("holds the prompt the product's one prompt field shows: the rules, then the style — and not how to word around our guard", () => {
    expect(LEADDRIVE_AGENT_PROMPT_WITH_STYLE).toBe(`${P.systemPrompt.trim()}\n\n${P.style.trim()}`)
    expect(LEADDRIVE_AGENT_PROMPT_WITH_STYLE).not.toContain(P.guardWording.split("\n")[1].slice(0, 40))
    expect(P.guardWording).toMatch(/^# /)
  })

  it("ships nothing of where its facts came from: the profile reaches the browser, its sources stay on the server", () => {
    const profileSource = readFileSync(path.join(process.cwd(), "src/lib/demo-center/journey/leaddrive-agent-profile.ts"), "utf8")
    expect(profileSource).not.toMatch(/\/home\/|\/mnt\/|sources:/)
    const pages = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name)
      return statSync(full).isDirectory() ? pages(full) : /\.(ts|tsx)$/.test(name) ? [full] : []
    })
    for (const file of [...pages(path.join(process.cwd(), "src/components")), ...pages(path.join(process.cwd(), "src/app"))]) {
      expect(readFileSync(file, "utf8"), file).not.toContain("leaddrive-agent-sources")
    }
  })

  it("lets every line the agent says to a prospect through the product's commitment guard unchanged", () => {
    for (const line of [P.greeting, ...P.sampleReplies.map((reply) => reply.agent)]) {
      expect(guardOmnichannelCommitments(line, { locale: "az", facts: "" }).violations, line).toEqual([])
    }
  })

  it("names no price anywhere, and the lines a prospect hears name no trial and no «ready in a day»", () => {
    // The prompt and the knowledge base may say «AZN» — invoices are issued in
    // it, and the rules forbid quoting an amount in it — but never an amount.
    for (const text of everything) {
      expect(text, text.slice(0, 80)).not.toMatch(/\d[\d\s.,]*\s*(₼|AZN|manat)|(₼|AZN)\s*\d/i)
    }
    // A prospect may hear that there is no trial — never that there is one.
    for (const line of [P.greeting, ...P.sampleReplies.map((reply) => reply.agent)]) {
      for (const clause of line.split(/[.!?,;:]\s*/)) {
        if (!/₼|\bAZN\b|\bmanat\b|pulsuz|sınaq|gündə hazır/i.test(clause)) continue
        expect(clause).toMatch(/(yoxdur|olunmur|edilmir|deyil)$/)
      }
    }
  })

  it("does not claim what does not work today: Instagram Direct waits for Meta, the field app is not in Google Play", () => {
    for (const text of everything) {
      expect(text, text.slice(0, 80)).not.toMatch(/Google Play-?d[əa] (var|mövcuddur|yüklə)/i)
      expect(text, text.slice(0, 80)).not.toMatch(/TikTok.{0,40}(cavab ver|yazışma)/i)
    }
    const instagramSays = everything.filter((text) => /Instagram/i.test(text))
    for (const text of instagramSays) expect(text, text.slice(0, 120)).toMatch(/Meta|yoxlama|təsdiq|asılıdır/i)
  })

  it("does not promise a signature the product cannot make: DocuSign sends nothing, SİMA and ASAN İmza are not integrated", async () => {
    // What the product does today, asked of the product itself: the DocuSign
    // provider refuses to send. The day it stops refusing, this test goes red
    // and the profile is rewritten from what then works — not before.
    const { DocuSignProvider } = await import("@/lib/esign/providers")
    await expect(new DocuSignProvider().send({ id: "e1", subject: "s" }, [], {})).rejects.toThrow(/DocuSign/)

    const named = /DocuSign|SİMA|ASAN İmza/
    const refusal = /mümkün deyil|deməyin|yoxdur/
    const sentences = everything.flatMap((text) => text.split(/(?<=[.!?])\s+|\n/)).filter((sentence) => named.test(sentence))
    // The prompt forbids the claim, the knowledge base and the article deny it.
    expect(sentences.length).toBeGreaterThanOrEqual(3)
    for (const sentence of sentences) expect(sentence, sentence).toMatch(refusal)
    expect(P.systemPrompt).toMatch(/DocuSign, SİMA və ya ASAN İmza ilə imzalandığını deməyin/)
    // The built-in link signature works, and the agent may say so.
    expect(P.knowledgeBase).toMatch(/linklə elektron imza/)
    expect(P.articles.find((article) => article.title === "Müqavilələr")?.body).toMatch(/sadə elektron imza/)
  })

  it("speaks to the prospect with «Siz» and as an AI, never as a person", () => {
    expect(P.systemPrompt).toMatch(/AI/)
    expect(P.style).toMatch(/«Siz»/)
  })
})
