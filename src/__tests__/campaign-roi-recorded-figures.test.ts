// @vitest-environment jsdom
/**
 * Campaigns ROI prints only open and click figures a campaign's record holds.
 *
 * Until 2026-09-21 an SMS campaign's card read «Open Rate 0.0%» and «Click
 * Rate 0.0%», its funnel «Opened 0 (0.0%)», and its sends were counted into
 * the «average open rate» as unopened email. SMS, WhatsApp and Telegram write
 * no opens or clicks onto the campaign — only email does (tracking pixel,
 * link redirect) — so each of those zeros stood for «not measured».
 *
 * The page is rendered for real; only its data source and help button are
 * replaced.
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}))
// One object for the whole run: the page refetches whenever `session` changes identity.
const SESSION = { data: { user: { organizationId: "org-1" } } }
vi.mock("next-auth/react", () => ({ useSession: () => SESSION }))
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/info-hint", () => ({
  InfoHint: ({ text }: { text: string }) => createElement("span", { "data-hint": text }),
}))

import CampaignROIPage from "@/app/(dashboard)/campaign-roi/page"

type Row = Record<string, unknown>

const base = {
  status: "sent",
  budget: 0,
  sentAt: "2026-09-12T08:00:00.000Z",
  createdAt: "2026-09-11T08:00:00.000Z",
  launched: true,
  revenue: [],
  attributedRevenue: [],
  cost: { currency: "AZN", value: 0 },
  attributedRoi: { kind: "no-revenue" },
  totalDeals: 0,
  wonDeals: 0,
  roi: { kind: "no-revenue" },
  deals: [],
}

// A real SMS campaign as GET /api/v1/campaign-roi returns it: nothing writes
// opens or clicks for SMS, so they come back as 0.
const SMS: Row = {
  ...base,
  id: "sms-1",
  name: "SMS: həftəsonu endirimi",
  type: "sms",
  totalRecipients: 2000,
  totalSent: 2000,
  totalOpened: 0,
  totalClicked: 0,
}

const EMAIL: Row = {
  ...base,
  id: "email-1",
  name: "Payız kolleksiyası",
  type: "email",
  totalRecipients: 1000,
  totalSent: 1000,
  totalOpened: 250,
  totalClicked: 50,
}

let container: HTMLDivElement
let root: Root

async function renderPage(campaigns: Row[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            campaigns,
            summary: {
              revenue: [],
              cost: { currency: "AZN", value: 0 },
              roi: { kind: "no-revenue" },
              attributedRevenue: [],
              attributedRoi: { kind: "no-revenue" },
              campaignCount: campaigns.length,
              launchedCount: campaigns.length,
              attributionModel: null,
            },
          },
        }),
        { status: 200 },
      ),
    ),
  )
  await act(async () => {
    root.render(createElement(CampaignROIPage))
  })
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

const byTestId = (testId: string, within: ParentNode = container) => {
  const el = within.querySelector(`[data-testid="${testId}"]`)
  expect(el, testId).not.toBeNull()
  return el!
}
const text = (testId: string, within?: ParentNode) => byTestId(testId, within).textContent ?? ""

/** Opens the card of the campaign named `name` (found by what the user sees) and returns it. */
async function expand(name: string) {
  const heading = Array.from(container.querySelectorAll("h3")).find((h) => h.textContent === name)
  expect(heading, name).toBeDefined()
  const button = heading!.closest("button")!
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  return button.parentElement!
}

/** Page text with whitespace dropped, so labels and values read as they sit next to each other. */
const flat = (el: Element) => (el.textContent ?? "").replace(/\s+/g, "")

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("campaign ROI — opens and clicks the channel does not record", () => {
  it("prints «—», not 0.0%, for an SMS campaign's opens and clicks", async () => {
    await renderPage([SMS])
    const card = await expand(SMS.name as string)

    // What the old page printed: «openRate 0.0%», «opened 0 (0.0%)».
    expect(flat(card)).not.toMatch(/openRate0\.0%|clickRate0\.0%|opened0\(0\.0%\)|clicked0\(0\.0%\)/)
    expect(flat(container)).not.toMatch(/openRate:0\.0%|clickRate:0\.0%/)

    expect(text("rate-open-value", card)).toBe("—")
    expect(text("rate-click-value", card)).toBe("—")
    expect(text("funnel-opened", card)).toContain("—")
    expect(text("funnel-clicked", card)).toContain("—")
    for (const id of ["rate-open", "rate-click", "funnel-opened", "funnel-clicked"]) {
      expect(text(id, card), id).not.toContain("%")
    }
    // Deals are recorded for every channel, so their zero stays a zero.
    expect(text("funnel-deals", card)).toContain("0 (0.0%)")
    expect(card.textContent).toContain("detailEngagementEmailOnly")
    // The sent step is recorded for every channel.
    expect(text("funnel-sent", card)).toContain("100.0%")

    // With no email sent there is no average to print either.
    expect(text("summary-open-rate")).toBe("—")
    expect(text("summary-click-rate")).toBe("—")
    expect(text("rate-open-avg", card)).toBe("—")
  })

  it("averages opens and clicks over email sends only", async () => {
    await renderPage([SMS, EMAIL])
    // The old average divided email opens by SMS sends too: 250 / 3000.
    expect(flat(container)).not.toContain("8.3%")
    expect(flat(container)).toContain("openRate:25.0%")

    // 250 / 1000 and 50 / 1000 — the SMS campaign's 2000 sends are not unopened emails
    // (counted in, they read 8.3% and 1.7%).
    expect(text("summary-open-rate")).toBe("25.0%")
    expect(text("summary-click-rate")).toBe("5.0%")

    const email = await expand(EMAIL.name as string)
    expect(text("rate-open-value", email)).toBe("25.0%")
    expect(text("rate-open-avg", email)).toBe("25.0%")
    expect(text("rate-click-value", email)).toBe("5.0%")
    expect(text("funnel-opened", email)).toContain("250 (25.0%)")
    expect(email.textContent).not.toContain("detailEngagementEmailOnly")

    const sms = await expand(SMS.name as string)
    expect(text("rate-open-value", sms)).toBe("—")
    expect(text("rate-open-avg", sms)).toBe("25.0%")
  })

  it("shows the clicks an SMS record does carry, and still no open rate", async () => {
    await renderPage([{ ...SMS, totalClicked: 100 }])
    const card = await expand(SMS.name as string)
    expect(text("rate-click-value", card)).toBe("5.0%")
    expect(text("funnel-clicked", card)).toContain("100 (5.0%)")
    expect(text("rate-open-value", card)).toBe("—")
    expect(text("summary-open-rate")).toBe("—")
  })

  it("prints no rate for a campaign that has not been sent", async () => {
    await renderPage([{ ...EMAIL, status: "draft", totalSent: 0, totalOpened: 0, totalClicked: 0, sentAt: null }])
    const card = await expand(EMAIL.name as string)
    expect(text("rate-open-value", card)).toBe("—")
    expect(text("rate-click-value", card)).toBe("—")
    expect(text("summary-open-rate")).toBe("—")
  })
})
