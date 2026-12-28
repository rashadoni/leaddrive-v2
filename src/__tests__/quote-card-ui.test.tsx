// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "./helpers/dom"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, describe, expect, it, vi } from "vitest"
import { bandActs, quoteDaysLeft, quoteGroup, type StandingQuote } from "@/components/cpq/card/model"
import { QuoteHero, type HeroQuote, type QuoteEnd } from "@/components/cpq/card/quote-hero"
import type { QuoteHistoryRow } from "@/components/cpq/quote-delivery"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

const ALL = { az, en, ru } as unknown as Record<string, Record<string, unknown>>
const TODAY = "2026-12-10"
const has = { contract: true, write: true }
const STANDING: StandingQuote = { status: "draft", validUntil: "2026-12-20T00:00:00.000Z", lineCount: 2, hasClient: true, questions: 0 }
/** A day from the reader's today, as the date field keeps it. */
const ahead = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return `${date.toLocaleDateString("en-CA")}T00:00:00.000Z` }
const row = (over: Partial<QuoteHistoryRow>): QuoteHistoryRow => ({ id: Math.random().toString(36), kind: "sent", at: "2026-12-06T10:00:00.000Z", channel: null, recipient: null, userName: null, personName: null, personTitle: null, body: null, ...over })
const QUOTE: HeroQuote = { status: "sent", currency: "AZN", validUntil: ahead(9), createdAt: "2026-12-05T10:00:00.000Z", sentAt: "2026-12-06T10:00:00.000Z", viewedAt: null, acceptedAt: null, rejectedAt: null, rejectedReason: null, viewCount: 0 }
const SENT = row({ channel: "email", recipient: "elchin@example.com" })

function show(quote: Partial<HeroQuote> = {}, over: { history?: QuoteHistoryRow[]; lineCount?: number; hasClient?: boolean; canWrite?: boolean; asking?: QuoteEnd | null; locale?: string } = {}) {
  const on = { onAsk: vi.fn(), onEnd: vi.fn(), onAct: vi.fn() }
  const locale = over.locale ?? "en"
  render(
    <NextIntlClientProvider locale={locale} messages={ALL[locale]} timeZone="Asia/Baku" onError={(error) => { throw error }}>
      <QuoteHero
        quote={{ ...QUOTE, ...quote }} history={over.history ?? [SENT]} buyer="Example LLC" about={null} total={12840.5} totalLabel="Sum" lineCount={over.lineCount ?? 2}
        hasClient={over.hasClient ?? true} canWrite={over.canWrite ?? true} sending={false} busy={false} asking={over.asking ?? null} {...on}
      />
    </NextIntlClientProvider>,
  )
  return on
}
const buttons = () => screen.queryAllByRole("button").map((button) => button.dataset.testid)
const text = (id: string) => screen.getByTestId(id).textContent
afterEach(cleanup)

describe("how a quote stands", () => {
  it("says what a draft lacks before it offers to send it", () => {
    expect(quoteGroup({ ...STANDING, lineCount: 0, hasClient: false }, TODAY)).toBe("empty")
    expect(quoteGroup({ ...STANDING, hasClient: false }, TODAY)).toBe("client")
    expect(quoteGroup(STANDING, TODAY)).toBe("ready")
  })

  it("puts the customer's question first, then a passed day; the last day itself is still open", () => {
    const viewed = { ...STANDING, status: "viewed" as const }
    expect(quoteGroup({ ...viewed, questions: 1 }, "2026-12-25")).toBe("question")
    expect(quoteGroup(viewed, "2026-12-21")).toBe("over")
    expect(quoteGroup(viewed, "2026-12-20")).toBe("opened")
    expect(quoteDaysLeft(viewed.validUntil, "2026-12-20")).toBe(0)
    expect(quoteGroup({ ...viewed, status: "sent", validUntil: null }, TODAY)).toBe("sent")
    // An ended quote stays what it became, however late it is.
    expect(quoteGroup({ ...viewed, status: "accepted", questions: 1 }, "2027-02-01")).toBe("accepted")
  })

  it("does not offer what the reader may not do or what is not there", () => {
    expect(bandActs("sent", { contract: false, write: false })).toEqual([])
    expect(bandActs("accepted", { contract: true, write: false })).toEqual(["contract"])
    expect(bandActs("accepted", { contract: false, write: true })).toEqual([])
    expect(bandActs("rejected", { contract: false, write: true })).toEqual(["version"])
    expect(bandActs("ready", has)[0]).toBe("send")
  })
})

describe("the band of a quote", () => {
  it("offers the one thing to do now", () => {
    const sent = show()
    expect(text("quote-state")).toBe("Sent, not opened by the customer yet")
    expect(text("quote-sub")).toContain("By e-mail to elchin@example.com")
    expect(text("quote-total")).toContain("12,840.50")
    expect(buttons()).toEqual(["quote-send-again", "quote-step-accepted", "quote-step-rejected"])
    fireEvent.click(screen.getByTestId("quote-send-again"))
    expect(sent.onAct).toHaveBeenCalledExactlyOnceWith("again")
    cleanup()
    show({ status: "viewed", viewedAt: "2026-12-07T10:00:00.000Z", viewCount: 3, lastViewedAt: "2026-12-08T10:00:00.000Z" })
    expect(buttons()[0]).toBe("quote-step-accepted")
    expect(text("quote-sub")).toContain("Opened 3 times")
    cleanup()
    const asked = show({ status: "viewed" }, { history: [SENT, row({ kind: "question", personName: "Elchin", body: "Is delivery included?" })] })
    expect(text("quote-sub")).toBe("«Is delivery included?» — Elchin")
    fireEvent.click(screen.getByTestId("quote-hero-answer"))
    expect(asked.onAct).toHaveBeenCalledWith("answer")
    cleanup()
    const over = show({ validUntil: ahead(-3) })
    expect(text("quote-valid")).toContain("3 days ago")
    fireEvent.click(screen.getByTestId("quote-hero-extend"))
    expect(over.onAct).toHaveBeenCalledWith("extend")
  })

  it("asks before it ends a quote, and a refusal needs its reason", () => {
    const on = show()
    fireEvent.click(screen.getByTestId("quote-step-accepted"))
    fireEvent.click(screen.getByTestId("quote-step-rejected"))
    expect(on.onAsk.mock.calls).toEqual([["accepted"], ["rejected"]])
    expect(on.onEnd).not.toHaveBeenCalled()
    cleanup()
    const refusing = show({}, { asking: "rejected" })
    const yes = screen.getByTestId("quote-ask-yes") as HTMLButtonElement
    expect(yes.disabled).toBe(true)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "  Too expensive " } })
    fireEvent.click(yes)
    expect(refusing.onEnd).toHaveBeenCalledExactlyOnceWith("rejected", "Too expensive")
    fireEvent.keyDown(screen.getByTestId("quote-ask"), { key: "Escape" })
    expect(refusing.onAsk).toHaveBeenCalledWith(null)
  })

  it("tells the way of the quote and lets nobody press «sent» or «opened»", () => {
    show({ status: "viewed", viewedAt: "2026-12-07T10:00:00.000Z" })
    const stages = [...document.querySelectorAll("[data-stage]")]
    expect(stages.map((stage) => stage.getAttribute("data-stage"))).toEqual(["draft", "sent", "viewed", "end"])
    expect(document.querySelector("[aria-current]")?.getAttribute("data-stage")).toBe("viewed")
    expect(document.querySelectorAll("[data-stage] button, button[data-stage]")).toHaveLength(0)
  })

  it("leads an agreed quote to its contract and names who agreed; a refused one says why", () => {
    show({ status: "accepted", acceptedAt: "2026-12-09T10:00:00.000Z", spawnedContract: { id: "c1", contractNumber: "MQ-7" } }, { history: [SENT, row({ kind: "accepted", personName: "Elchin", personTitle: "Director" })] })
    expect(screen.getByTestId("quote-hero-contract").getAttribute("href")).toBe("/contracts/c1")
    expect(text("quote-sub")).toMatch(/^Elchin, Director · .*MQ-7/)
    cleanup()
    const on = show({ status: "rejected", rejectedAt: "2026-12-09T10:00:00.000Z", rejectedReason: "Too expensive" }, { history: [SENT, row({ kind: "rejected", userName: "Aynur" })] })
    expect(text("quote-sub")).toContain("Marked by Aynur")
    expect(text("quote-sub")).toContain("Too expensive")
    fireEvent.click(screen.getByTestId("quote-hero-version"))
    expect(on.onAct).toHaveBeenCalledWith("version")
  })

  it("has every state in words in three languages", () => {
    for (const locale of ["az", "ru", "en"]) {
      const states: [Partial<HeroQuote>, Parameters<typeof show>[1]][] = [
        [{ status: "draft", sentAt: null }, { lineCount: 0 }], [{ status: "draft", sentAt: null }, { hasClient: false }], [{ status: "draft", sentAt: null }, {}], [{}, {}], [{ status: "viewed", viewCount: 2, lastViewedAt: QUOTE.sentAt }, {}],
        [{ status: "viewed" }, { history: [row({ kind: "question", body: "?" })] }], [{ validUntil: ahead(-1) }, {}], [{ validUntil: ahead(0) }, {}], [{ status: "accepted" }, {}], [{ status: "rejected", rejectedReason: "x" }, {}], [{ status: "expired" }, {}],
        [{}, { asking: "accepted" }], [{}, { asking: "rejected" }], [{}, { asking: "expired" }],
      ]
      for (const [quote, over] of states) {
        show(quote, { ...over, locale })
        expect(screen.getByTestId("quote-hero").textContent).not.toMatch(/quotesDetail|\{|undefined|null/)
        cleanup()
      }
    }
  })
})
