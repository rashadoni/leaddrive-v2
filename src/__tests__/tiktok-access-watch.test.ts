/**
 * The watch that is supposed to notice the day TikTok starts issuing Business Messaging access.
 *
 * It exists because TikTok said it will not tell us (support, 2026-11-22), and it is only useful if
 * it stays readable: the changelog it watches changes every single week, so a watch that reports
 * every change would be muted by the third Monday and would then miss the one line that matters.
 * These are the rules that keep it quiet, checked against the page text it actually reads.
 */
import { describe, expect, it } from "vitest"

// The watcher is a standalone script: the timer runs it with node, so it has no imports from src.
import { decide, decidePage, digest, linkLine, normalise, WATCHED_PAGES } from "../../scripts/tiktok/watch-business-messaging.mjs"

const page = (key: string) => WATCHED_PAGES.find((candidate: { key: string }) => candidate.key === key)!
const product = page("business-messaging")
const changelog = page("whats-new")
const access = page("access")
const intake = page("intake-form")

/** A page as the watch remembers it: the stored hash is always the real one. */
const seen = (lines: string[], failures = 0) => ({ hash: digest(lines.join("\n")), lines, failures })

describe("the first look", () => {
  it("says nothing, because it has nothing to compare with", () => {
    const verdict = decidePage({ page: product, previous: undefined, current: ["TikTok Business Messaging API is a suite of interfaces"], failure: undefined })
    expect(verdict.alerts).toEqual([])
    expect(verdict.state.hash).toBeTruthy()
  })
})

describe("the product's own page", () => {
  const before = ["TikTok Business Messaging API is a suite of interfaces", "Contact your TikTok representative."]

  it("stays silent while the words stay the same", () => {
    const verdict = decidePage({ page: product, previous: seen(before), current: [...before], failure: undefined })
    expect(verdict.alerts).toEqual([])
  })

  it("shouts when a new line is about access or applications", () => {
    const verdict = decidePage({
      page: product,
      previous: seen(before),
      current: [...before, "You can now submit an application for Business Messaging access."],
      failure: undefined,
    })
    expect(verdict.alerts).toHaveLength(1)
    expect(verdict.alerts[0].level).toBe("open")
    // The sentence itself travels, so the owner decides without opening anything.
    expect(verdict.alerts[0].text).toContain("submit an application")
  })

  it("mentions an ordinary edit once, quietly", () => {
    const verdict = decidePage({ page: product, previous: seen(before), current: [...before, "The API supports text and media."], failure: undefined })
    expect(verdict.alerts.map((a: { level: string }) => a.level)).toEqual(["info"])
  })
})

describe("the weekly changelog", () => {
  const before = ["2026-11-20 Campaign management: a new field", "2026-11-13 Reporting: a new metric"]

  it("ignores a week that says nothing about messaging — otherwise it speaks every Monday", () => {
    const verdict = decidePage({
      page: changelog,
      previous: seen(before),
      current: ["2026-11-27 Audience management: a new endpoint", ...before],
      failure: undefined,
    })
    expect(verdict.alerts).toEqual([])
    // The new week is remembered even though it was not worth saying, so it is not weighed twice.
    expect(verdict.state.lines).toContain("2026-11-27 Audience management: a new endpoint")
  })

  it("speaks when a week names Business Messaging", () => {
    const verdict = decidePage({
      page: changelog,
      previous: seen(before),
      current: ["2026-11-27 Business Messaging API: the onboarding application form is open again", ...before],
      failure: undefined,
    })
    expect(verdict.alerts).toHaveLength(1)
    expect(verdict.alerts[0].level).toBe("open")
  })
})

describe("the page that says whether applications are taken", () => {
  // The overview could not answer the owner's question on 2026-12-22 and this page did, so it is
  // watched by its own entry — and it is reached the way a reader reaches it, because a cold hit on
  // a `?id=…` docs URL serves the portal's generic shell.
  it("is primed from the product page and waited for by a phrase of its own", () => {
    expect(access.primeWith).toBe(product.url)
    expect(access.expect).toBe("intake form")
    expect(access.watch).toBe("all")
  })

  it("remembers which form it sends applicants to", () => {
    expect(access.linkNamed).toBe("this form")
    expect(linkLine("this form", "https://example.test/form/abc")).toContain("https://example.test/form/abc")
  })

  it("shouts when the form moves, because a revised onboarding is a new address first", () => {
    const before = [
      "Please start your application by submitting your information through this form.",
      linkLine("this form", "https://bytedance.sg.larkoffice.com/share/base/form/shrlg7vFArGhg9V20neYCEwIKrb"),
    ]
    const verdict = decidePage({
      page: access,
      previous: seen(before),
      current: [before[0], linkLine("this form", "https://bytedance.sg.larkoffice.com/share/base/form/shrNEWFORMID00000000")],
      failure: undefined,
    })
    expect(verdict.alerts).toHaveLength(1)
    expect(verdict.alerts[0].level).toBe("open")
    // The address itself travels, so the owner can open it without reading the page.
    expect(verdict.alerts[0].text).toContain("shrNEWFORMID00000000")
  })

  it("stays silent on a day the page says the same thing", () => {
    const words = ["Please start your application by submitting your information through this form."]
    expect(decidePage({ page: access, previous: seen(words), current: [...words], failure: undefined }).alerts).toEqual([])
  })
})

describe("the intake form itself", () => {
  // A Lark app: its network never goes quiet, so waiting for `networkidle` would time out on a form
  // that is already on screen, and the words are in the body rather than in a docs article.
  it("is read from the body, without waiting for the network to go quiet", () => {
    expect(intake.selector).toBe("body")
    expect(intake.settles).toBe(false)
    expect(intake.expect).toBe("Intake Form")
  })

  it("shouts the day it stops taking applications", () => {
    const before = ["Data Security and Privacy Review Intake Form", "Developer Company"]
    const verdict = decidePage({
      page: intake,
      previous: seen(before),
      current: ["Data Security and Privacy Review Intake Form", "This form is no longer accepting responses."],
      failure: undefined,
    })
    expect(verdict.alerts).toHaveLength(1)
    expect(verdict.alerts[0].level).toBe("open")
    expect(verdict.alerts[0].text).toContain("no longer accepting responses")
  })

  it("keeps quiet about the line that tells waiting developers not to apply twice", () => {
    // It was already there when the watch first read the form (2026-12-22); a sentence that does not
    // change is not news, however much it matters.
    const words = [
      "Data Security and Privacy Review Intake Form",
      "If you have already submitted an application but have not yet received a response, it may be because TikTok needs more time to process your application. Please do not submit multiple applications and kindly wait patiently. Thank you.",
    ]
    expect(decidePage({ page: intake, previous: seen(words), current: [...words], failure: undefined }).alerts).toEqual([])
  })
})

describe("when the watch cannot see", () => {
  it("reports after the second failure in a row, not the first", () => {
    const first = decidePage({ page: product, previous: seen(["a"]), current: undefined, failure: "timeout" })
    expect(first.alerts).toEqual([])
    expect(first.state.failures).toBe(1)

    const second = decidePage({ page: product, previous: first.state, current: undefined, failure: "timeout" })
    expect(second.alerts).toHaveLength(1)
    expect(second.alerts[0].text).toContain("не следит")
    // The last good text is kept, so recovery compares against what was there before the outage.
    expect(second.state.lines).toEqual(["a"])
  })

  it("says it can see again", () => {
    const broken = seen(["a"], 2)
    const back = decidePage({ page: product, previous: broken, current: ["a"], failure: undefined })
    expect(back.alerts).toHaveLength(1)
    expect(back.alerts[0].text).toContain("снова читается")
    expect(back.state.failures).toBe(0)
  })
})

describe("reading a page", () => {
  it("keeps the words and drops the layout", () => {
    expect(normalise("  Business   Messaging \n\n  \n Contact   us  ")).toEqual(["Business Messaging", "Contact us"])
  })

  it("walks every page in one pass and keeps each one's state apart", () => {
    // The script is plain JS, so `decide` hands back a bag of pages: name the shape the test reads.
    const { state, alerts } = decide({
      previous: { "business-messaging": seen(["old"]) },
      pages: {
        "business-messaging": { lines: ["old", "Applications are open"] },
        "whats-new": { lines: ["2026-11-27 Reporting: a metric"] },
        // The two pages that are missing from this pass stand for a renderer that failed on them.
      },
    }) as unknown as { state: Record<string, { hash?: string; lines?: string[]; failures: number }>; alerts: { level: string }[] }
    expect(alerts.map((a) => a.level)).toEqual(["open"])
    expect(Object.keys(state).sort()).toEqual(["access", "business-messaging", "intake-form", "whats-new"])
    // A page seen for the first time is only remembered.
    expect(state["whats-new"].hash).toBeTruthy()
    // One bad minute on a page is not news either, and the others are still read.
    expect(state.access.failures).toBe(1)
    expect(state["intake-form"].failures).toBe(1)
  })
})
