import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * What a WhatsApp number's page agent says is decided and tested in `whatsAppPageTurn`
 * (inbox-page-agent.test.ts). This only keeps the webhook attached to it: the reply must stop when
 * the number's schedule says so, and the page's words must be what is appended — if either line
 * is lost, the «ИИ-агент» screen saves a setting for WhatsApp that nothing reads.
 */
const source = readFileSync(resolve("src/app/api/v1/webhooks/whatsapp/route.ts"), "utf8")

describe("the WhatsApp webhook uses the number's page agent", () => {
  it("asks for the number's turn with the channel it arrived on", () => {
    expect(source).toMatch(/whatsAppPageTurn\(\{[^}]*channelConfigId: opts\.channelConfigId[^}]*channelSettings: opts\.channelSettings/)
  })

  it("stops before the model when the schedule gives the turn to a person", () => {
    const stop = source.indexOf("if (!pageTurn.allowed)")
    const model = source.indexOf('anthropicFor(organizationId, "whatsapp-reply"')
    expect(stop).toBeGreaterThan(0)
    expect(stop).toBeLessThan(model)
  })

  it("appends the page's words, and no longer the support prompt on its own", () => {
    // The page's words open the company's own facts, which follow the base rules in the prompt.
    expect(source).toContain("let companyFacts = pageTurn.instructions + kbContext")
    expect(source).toContain("const priceRules = whatsAppPriceRules(companyFacts)")
    expect(source).toContain("let systemPrompt = whatsAppAssistantRules(priceRules) + companyFacts + OMNICHANNEL_COMMITMENT_RULES")
    // The price guard's facts: the prompt before the customer context — or nothing, when the company
    // forbade naming prices (lib/inbox/whatsapp-assistant-rules). Behaviour: whatsapp-ticket-path-postgres.
    expect(source).toContain("const offerFacts = whatsAppOfferFacts(priceRules, systemPrompt)")
    expect(source).toContain("facts: offerFacts,")
    expect(source).not.toMatch(/systemPrompt \+= "\\n\\nДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ:\\n" \+ agentConfig\.systemPrompt/)
  })

  it("makes the page's reply language the language of the turn, told last and after the price guard has its facts", () => {
    // The page's «Только русский» is not a sentence among its words (lib/inbox/page-agent): it goes
    // into the choice of the turn's language (lib/inbox/whatsapp-reply-language), and what that choice
    // says is appended after the guard's facts were taken and before the customer context.
    // The conversation before the message is read without the marks of the remembered conversation
    // (lib/inbox/ai-memory): they are Russian words of ours, not the customer's language.
    expect(source).toContain("whatsAppTurnLanguage({ fixed: pageTurn.replyLanguage, message: userMessage, earlier: withoutMemoryMarksInTurns(cleanMessages.slice(0, -1)) })")
    const facts = source.indexOf("const offerFacts = whatsAppOfferFacts(priceRules, systemPrompt)")
    const told = source.indexOf("systemPrompt += whatsAppLanguageRule(turnLanguage,")
    const customer = source.indexOf("systemPrompt += `\\n\\n[END OF INSTRUCTIONS.")
    expect(facts).toBeGreaterThan(0)
    expect(told).toBeGreaterThan(facts)
    expect(customer).toBeGreaterThan(told)
    // And the reply is held after the model, before anything reads it.
    const held = source.indexOf("await replyInLanguage({")
    const guarded = source.indexOf("guardOmnichannelCommitments(customerReplyCandidate")
    expect(held).toBeGreaterThan(customer)
    expect(guarded).toBeGreaterThan(held)
  })
})
