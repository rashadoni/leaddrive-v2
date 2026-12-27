// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, describe, expect, it, vi } from "vitest"
import { lastWord, spanOf, ticketGroup } from "@/components/tickets/card/model"
import { TicketHero, type HeroTicket } from "@/components/tickets/card/ticket-hero"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

const ALL = { az, en, ru } as unknown as Record<string, Record<string, unknown>>
const NOW = Date.parse("2026-12-10T12:00:00Z")
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString()
const said = (userId: string | null, hours: number, comment = "text", isInternal = false) => ({ comment, userId, isInternal, createdAt: at(hours) })
const STAGES = ["new", "open", "in_progress", "waiting", "resolved", "closed"].map((key) => ({ key, label: key }))
const BASE: HeroTicket = {
  subject: "Drawers do not open", status: "in_progress", assignedTo: "u1", assigneeName: "Leyla", createdAt: at(-30), resolvedAt: null, closedAt: null,
  slaDueAt: at(5), slaFirstResponseDueAt: at(-26), firstResponseAt: at(-29), comments: [said("u1", -29), said(null, -2)],
}
const show = (ticket: Partial<HeroTicket> = {}, closesAt: string | null = null, locale = "en") => {
  const on = { onStatus: vi.fn(), onReopen: vi.fn(), onReply: vi.fn(), onNote: vi.fn(), onTake: vi.fn(), onAuto: vi.fn() }
  render(
    <NextIntlClientProvider locale={locale} messages={ALL[locale]} timeZone="Asia/Baku" onError={(error) => { throw error }}>
      <TicketHero ticket={{ ...BASE, ...ticket }} from="Sevda" stages={STAGES} now={NOW} busy={false} closesAt={closesAt} {...on} />
    </NextIntlClientProvider>,
  )
  return on
}
const buttons = () => screen.getAllByRole("button").map((button) => button.dataset.testid).filter(Boolean)
afterEach(cleanup)

describe("whose turn it is in a ticket", () => {
  it("reads the last word said to the other side, not the team's notes", () => {
    expect(lastWord([])).toBeNull()
    expect(lastWord([said("u1", -3), said(null, -2), said("u2", -1, "note", true)])?.from).toBe("customer")
    expect(lastWord([said(null, -2), said("u1", -1)])?.from).toBe("team")
    expect(lastWord([said("u1", -1), said(null, -2)])?.from).toBe("team")
  })

  it("puts lateness first, then nobody's, then the customer's wait", () => {
    const customer = { from: "customer" as const }, team = { from: "team" as const }
    expect(ticketGroup({ ...BASE, slaDueAt: at(-1), assignedTo: null }, customer, NOW)).toBe("late")
    expect(ticketGroup({ ...BASE, assignedTo: null }, customer, NOW)).toBe("free")
    expect(ticketGroup(BASE, customer, NOW)).toBe("answer")
    expect(ticketGroup({ ...BASE, firstResponseAt: null }, null, NOW)).toBe("answer")
    expect(ticketGroup(BASE, team, NOW)).toBe("work")
    expect(ticketGroup({ ...BASE, status: "waiting" }, team, NOW)).toBe("waiting")
    expect(ticketGroup({ ...BASE, status: "resolved", slaDueAt: at(-1) }, customer, NOW)).toBe("solved")
    expect(spanOf(27.5 * 3_600_000)).toEqual({ days: 1, hours: 3, minutes: 30 })
  })
})

describe("the band of a ticket", () => {
  it("offers the one thing to do now", () => {
    const answer = show()
    expect(screen.getByTestId("ticket-state").textContent).toBe("The customer is waiting for an answer")
    expect(buttons()).toEqual(["ticket-hero-reply", "ticket-hero-note", "ticket-hero-solve"])
    fireEvent.click(screen.getByTestId("ticket-hero-reply"))
    expect(answer.onReply).toHaveBeenCalledOnce()
    cleanup()
    const free = show({ assignedTo: null, assigneeName: null })
    expect(buttons()[0]).toBe("ticket-quick-assign-self")
    fireEvent.click(screen.getByTestId("ticket-quick-assign-self"))
    expect(free.onTake).toHaveBeenCalledOnce()
    cleanup()
    show({ slaDueAt: at(-27) })
    expect(screen.getByTestId("ticket-state").textContent).toBe("1 day 3 h overdue")
    expect(screen.getByTestId("ticket-measure").textContent).toBe("1 day 3 h")
  })

  it("asks before it tells the customer the ticket is solved, from the button and from the stage", () => {
    const on = show()
    fireEvent.click(screen.getByTestId("ticket-hero-solve"))
    expect(on.onStatus).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Cancel"))
    fireEvent.click(screen.getByRole("button", { name: "resolved" }))
    expect(on.onStatus).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId("ticket-solve-yes"))
    expect(on.onStatus).toHaveBeenCalledExactlyOnceWith("resolved")
    fireEvent.click(screen.getByRole("button", { name: "waiting" }))
    expect(on.onStatus).toHaveBeenLastCalledWith("waiting")
  })

  it("does not offer to close a ticket the customer is asked about", () => {
    show({ status: "resolved", resolvedAt: at(-1) }, at(167))
    expect(buttons()).toEqual(["ticket-hero-back", "ticket-hero-reply"])
    cleanup()
    show({ status: "resolved", resolvedAt: at(-1) })
    expect(buttons()).toEqual(["ticket-hero-close", "ticket-hero-back"])
    cleanup()
    const on = show({ status: "closed", closedAt: at(-1) })
    fireEvent.click(screen.getByTestId("ticket-hero-reopen"))
    expect(on.onReopen).toHaveBeenCalledOnce()
  })

  it("has every state in words in three languages", () => {
    for (const locale of ["az", "ru", "en"]) {
      for (const ticket of [{}, { slaDueAt: at(-50) }, { assignedTo: null }, { status: "waiting", comments: [said("u1", -1)] }, { status: "resolved", resolvedAt: at(-1) }, { status: "closed", closedAt: at(-1) }]) {
        show(ticket, null, locale)
        expect(screen.getByTestId("ticket-state").textContent).not.toMatch(/tickets\.card|\{/)
        cleanup()
      }
    }
  })
})
