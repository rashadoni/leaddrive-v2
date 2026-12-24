/**
 * «Карточка клиента в CRM» for the inbox AI (src/lib/inbox/ai-memory-card): what was read, turned
 * into the block the model is given. Pure — the reading itself, on a real Postgres and through the
 * real reply engine, is held by inbox-ai-memory-postgres.test.ts.
 */
import { describe, expect, it } from "vitest"
import { CARD_CHANNELS_MAX, CARD_HEADING, CARD_SAID_CHARS, cardDay, crmCardBlock, type CrmCard } from "@/lib/inbox/ai-memory-card"
import { AI_MEMORY_RULE } from "@/lib/inbox/ai-memory"
import { offerFactsFrom } from "@/lib/ai/offer-grounding"

const NOW = new Date("2027-01-12T06:00:00.000Z") // a Tuesday, 10:00 in Baku
const BAKU = { now: NOW, timeZone: "Asia/Baku" }
const at = (iso: string) => new Date(iso)
const nothing: CrmCard = { lead: null, deal: null, quote: null, meeting: null, task: null, channels: [] }

describe("the customer's card for the AI", () => {
  it("is nothing when the CRM knows nothing", () => {
    expect(crmCardBlock(null, BAKU)).toBe("")
    expect(crmCardBlock(nothing, BAKU)).toBe("")
  })

  it("says the lead, the open deal, the last quote, the next meeting, a planned task and the other channels", () => {
    const block = crmCardBlock({
      lead: { status: "contacted", owner: "Aynur Həsənova" },
      deal: { stage: "Təklif", expectedClose: at("2027-02-14T20:30:00.000Z"), owner: "Elçin Quliyev", more: 1 },
      quote: { number: "KP-2027-003", at: at("2027-01-08T09:00:00.000Z"), state: "viewed" },
      meeting: { at: at("2027-01-14T07:00:00.000Z"), title: "Baxış turu" },
      task: { due: at("2027-01-13T05:00:00.000Z") },
      channels: [{ channel: "instagram", at: at("2027-01-09T10:00:00.000Z"), from: "customer", said: "2 otaqlı  mənzil\nvar?" }],
    }, BAKU)
    expect(block).toBe(`

${CARD_HEADING} (данные компании об этом клиенте):
- Лид: в работе, с ним связывались; ответственный — Aynur Həsənova.
- Открытая сделка: этап «Təklif», ожидаемое закрытие — 15.02.2027; ответственный — Elçin Quliyev. Открытых сделок у клиента ещё: 1.
- Последнее коммерческое предложение: KP-2027-003 от 08.01.2027 — клиент открыл его, ответа нет.
- Ближайшая встреча клиента: 14.01.2027 в 11:00 — «Baxış turu».
- У сотрудника запланирована задача по этому клиенту на 13.01.2027.
- Этот же клиент писал в Instagram: 3 дн. назад. Последнее там написал клиент: «2 otaqlı mənzil var?».`)
  })

  it("reads a day on the company's calendar, not on the server's", () => {
    // 20:30 UTC on the 14th is already the 15th in Baku.
    expect(cardDay(at("2027-02-14T20:30:00.000Z"), "Asia/Baku")).toBe("15.02.2027")
    expect(cardDay(at("2027-02-14T20:30:00.000Z"), "UTC")).toBe("14.02.2027")
  })

  it("words every state of a lead and of a quote, and an unknown status says no more than «in work»", () => {
    const lead = (status: string) => crmCardBlock({ ...nothing, lead: { status, owner: null } }, BAKU)
    expect(lead("new")).toContain("- Лид: новый, с ним ещё не связывались; ответственный — не назначен.")
    expect(lead("qualified")).toContain("квалифицирован")
    expect(lead("converted")).toContain("стал сделкой")
    expect(lead("lost")).toContain("закрыт без сделки")
    expect(lead("something_else")).toContain("- Лид: в работе; ответственный — не назначен.")
    const quote = (state: "sent" | "accepted" | "rejected" | "expired") =>
      crmCardBlock({ ...nothing, quote: { number: "KP-1", at: NOW, state } }, BAKU)
    expect(quote("sent")).toContain("отправлено клиенту, он его ещё не открывал")
    expect(quote("accepted")).toContain("клиент согласился")
    expect(quote("rejected")).toContain("клиент отказался")
    expect(quote("expired")).toContain("срок предложения истёк")
  })

  it("names the other channels by when the person wrote there — today, yesterday, days ago — and no more than three", () => {
    const channel = (channelName: string, iso: string, said: string | null = null, from: "customer" | "company" = "company") =>
      ({ channel: channelName, at: at(iso), from, said })
    const block = crmCardBlock({ ...nothing, channels: [
      channel("whatsapp", "2027-01-12T01:00:00.000Z"),
      // 21:30 UTC on the 10th is 01:30 on the 11th in Baku: yesterday, not two days ago.
      channel("facebook", "2027-01-10T21:30:00.000Z", "Sabah zəng edəcəyik."),
      channel("some_new_channel", "2027-01-02T09:00:00.000Z"),
      channel("telegram", "2026-12-01T09:00:00.000Z"),
    ] }, BAKU)
    expect(block).toContain("- Этот же клиент писал в WhatsApp: сегодня.")
    expect(block).toContain("- Этот же клиент писал в Messenger: вчера. Последнее там написала компания: «Sabah zəng edəcəyik.».")
    expect(block).toContain("- Этот же клиент писал в some_new_channel: 10 дн. назад.")
    expect(block).not.toContain("Telegram")
    expect(block.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(CARD_CHANNELS_MAX)
  })

  it("cuts long words of another channel and keeps the block to one line per fact", () => {
    const long = "a".repeat(CARD_SAID_CHARS + 80)
    const block = crmCardBlock({ ...nothing, channels: [{ channel: "whatsapp", at: NOW, from: "customer", said: `${long}\nвторая строка` }] }, BAKU)
    const line = block.split("\n").find((row) => row.startsWith("- "))!
    expect(line).toContain(`«${"a".repeat(CARD_SAID_CHARS)}».`)
    expect(line).not.toContain("вторая строка")
  })

  it("is announced by the rule of memory, which still names no figure and backs no price", () => {
    expect(AI_MEMORY_RULE).toContain(`«${CARD_HEADING}»`)
    expect(AI_MEMORY_RULE).not.toMatch(/\d/)
    const facts = offerFactsFrom(AI_MEMORY_RULE)
    expect([...facts.numbers]).toEqual([])
    expect(facts.hasOfferWords).toBe(false)
  })
})
