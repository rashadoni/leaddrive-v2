/**
 * The rules of a trial a company registers for itself (src/lib/trial): how the days are counted,
 * what the person's ticks switch on, the company's address word, the password, the ticket a right
 * code gives, what an ended trial may still reach, and what a trial's row says to the owner.
 *
 * The whole path on a real database — the code, the company, the closed CRM — is trial-signup-postgres.
 */
import { describe, expect, it } from "vitest"
import {
  TRIAL_AI_MONTHLY_USD, TRIAL_DAYS, TRIAL_KEPT_DAYS, readTrialName, readTrialState, readTrialWants, settingsWithTrial, trialAiLimit, trialDay,
  trialDaysLeft, trialEndFrom, trialEnded, trialKeptUntil, trialModules, trialPasswordProblem, trialSlug,
} from "@/lib/trial/trial"
import { TRIAL_ENDED_PATH, trialRequestDenial } from "@/lib/trial/trial-gate"
import { trialRowState } from "@/lib/trial/owner-row-state"
import { TENANT_PLANS } from "@/lib/tenant-plans"

const DAY = 24 * 60 * 60_000
const START = Date.parse("2026-12-01T09:00:00.000Z")
const END = trialEndFrom(new Date(START))

describe("how a trial's days are counted", () => {
  it("lasts fourteen days from the moment of registering", () => {
    expect(TRIAL_DAYS).toBe(14)
    expect(END.toISOString()).toBe("2026-12-15T09:00:00.000Z")
  })

  it("counts the day that has started: thirteen days and an hour left is «14»", () => {
    expect(trialDaysLeft(END, START)).toBe(14)
    expect(trialDaysLeft(END, START + DAY - 60_000)).toBe(14)
    expect(trialDaysLeft(END, START + DAY + 60_000)).toBe(13)
    expect(trialDaysLeft(END, END.getTime() - 60_000)).toBe(1)
  })

  it("is over at its last moment, and never counts below zero", () => {
    expect(trialEnded(END, END.getTime() - 1)).toBe(false)
    expect(trialEnded(END, END.getTime())).toBe(true)
    expect(trialDaysLeft(END, END.getTime() + 5 * DAY)).toBe(0)
  })

  it("reads the date the session carries — a string — the same way", () => {
    expect(trialDaysLeft(END.toISOString(), START + 3 * DAY + 1)).toBe(11)
    expect(trialEnded(END.toISOString(), END.getTime() + 1)).toBe(true)
  })

  it("says nothing about a company that is on no trial", () => {
    for (const none of [null, undefined, "", "not a date"]) {
      expect(trialEnded(none, START)).toBe(false)
      expect(trialDaysLeft(none, START)).toBeNull()
    }
  })

  it("names the day of the trial: day 1 on the first, day 14 on the last, and no further", () => {
    expect(trialDay(new Date(START), END, START)).toEqual({ day: 1, of: 14 })
    expect(trialDay(new Date(START), END, START + 5 * DAY + 1)).toEqual({ day: 6, of: 14 })
    expect(trialDay(new Date(START), END, END.getTime() - 1)).toEqual({ day: 14, of: 14 })
    expect(trialDay(new Date(START), END, END.getTime() + 9 * DAY)).toEqual({ day: 14, of: 14 })
  })

  it("an extended trial is longer: «day 12 of 21»", () => {
    const longer = new Date(END.getTime() + 7 * DAY)
    expect(trialDay(new Date(START), longer, START + 11 * DAY + 1)).toEqual({ day: 12, of: 21 })
  })

  it("keeps the data thirty days after the end", () => {
    expect(TRIAL_KEPT_DAYS).toBe(30)
    expect(trialKeptUntil(END).toISOString()).toBe("2027-01-14T09:00:00.000Z")
  })
})

describe("where a company's trial is kept: its settings", () => {
  const state = { startedAt: new Date(START).toISOString(), endsAt: END.toISOString() }

  it("is read back as it was written, with the rest of the settings untouched", () => {
    const settings = settingsWithTrial({ language: "az", invoice: { defaultCurrency: "AZN" } }, state)
    expect(settings).toEqual({ language: "az", invoice: { defaultCurrency: "AZN" }, trial: state })
    expect(readTrialState(settings)).toEqual(state)
    expect(readTrialState(settingsWithTrial(settings, { ...state, graceAt: state.startedAt }))).toEqual({ ...state, graceAt: state.startedAt })
  })

  it("a company moved to a plan has none, and its other settings stay", () => {
    const settings = settingsWithTrial({ language: "az", trial: state }, null)
    expect(settings).toEqual({ language: "az" })
    expect(readTrialState(settings)).toBeNull()
  })

  it("settings that hold no trial, or a broken one, say «on no trial»", () => {
    for (const settings of [null, undefined, "x", [], {}, { trial: null }, { trial: "yes" }, { trial: [] }, { trial: {} }, { trial: { endsAt: "soon" } }, { trial: { endsAt: 5 } }]) {
      expect(readTrialState(settings), JSON.stringify(settings)).toBeNull()
    }
  })

  it("a trial with an end but no start is still a trial: the gate reads the end", () => {
    expect(readTrialState({ trial: { endsAt: END.toISOString() } })).toEqual({ startedAt: END.toISOString(), endsAt: END.toISOString() })
  })

  it("does not change the settings it was given", () => {
    const before = { language: "az", trial: state }
    settingsWithTrial(before, null)
    expect(before).toEqual({ language: "az", trial: state })
  })

  it("while the trial is there, the platform's AI key gives the trial's month — whatever the company set", () => {
    const onTrial = { trial: state }
    expect(trialAiLimit(onTrial, null)).toBe(TRIAL_AI_MONTHLY_USD)
    expect(trialAiLimit(onTrial, 500)).toBe(TRIAL_AI_MONTHLY_USD)
    // A company may still give itself less.
    expect(trialAiLimit(onTrial, 0.5)).toBe(0.5)
    // On no trial, its own limit — or none — is all there is.
    expect(trialAiLimit({}, null)).toBeNull()
    expect(trialAiLimit({ language: "az" }, 40)).toBe(40)
  })
})

describe("what the person's ticks switch on", () => {
  it("always includes selling, in the page's own order, and drops what it does not know", () => {
    expect(readTrialWants(undefined)).toEqual(["sales"])
    expect(readTrialWants(["tasks", "chat", "payroll", 7])).toEqual(["chat", "tasks"])
    // Personnel is sold without sales (owner, 2026-12-26): what was named, and nothing beside it.
    expect(readTrialWants(["hr"])).toEqual(["hr"])
    expect(trialModules(["hr"])).toEqual({ features: ["personnel", "settings"], addons: [], channels: [] })
    expect(trialModules(["sales", "hr"]).features).toEqual(["crm", "sales", "personnel", "settings"])
    expect(readTrialWants(["payroll"])).toEqual(["sales"])
  })

  it("selling alone opens the CRM and sales — no channels, no Social Monitoring", () => {
    const modules = trialModules(["sales"])
    expect(modules.features.sort()).toEqual(["crm", "sales", "settings"])
    // Named outright as «none»: left out, creation reads «all channels» and switches two modules on.
    expect(modules.channels).toEqual([])
    expect(modules.addons).toEqual(["ai"])
  })

  it("messages bring the inbox, WhatsApp and the channels add-on", () => {
    const modules = trialModules(["sales", "chat"])
    expect(modules.features).toEqual(expect.arrayContaining(["omnichannel", "whatsapp"]))
    expect(modules.addons).toEqual(["ai", "channels"])
    expect(modules.channels.length).toBeGreaterThan(0)
  })

  it("everything ticked stays inside what the Professional plan sells, plus meetings", () => {
    const all = trialModules(readTrialWants(["chat", "docs", "fin", "meet", "tasks"])).features
    const professional = new Set<string>([...TENANT_PLANS.professional.features, "booking"])
    expect(all.filter((feature) => !professional.has(feature))).toEqual([])
    expect(new Set(all).size).toBe(all.length)
  })
})

describe("the company's address word", () => {
  const SLUG = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/

  it.each([
    ["«Nümunə Ticarət» MMC", "a1b2c3d4", "numune-ticaret-mmc-a1b2c3"],
    ["ООО «Пример Торг»", "ffffffff", "ooo-primer-torg-ffffff"],
    ["Şəki Çörəyi & Qənnadı", "00000000", "seki-coreyi-qennadi-000000"],
  ])("%s → %s", (name, tail, slug) => {
    expect(trialSlug(name, tail)).toBe(slug)
    expect(slug).toMatch(SLUG)
  })

  it("is always a valid word: a name of signs alone, a very long one, a reserved one", () => {
    for (const name of ["«»", "!!!", "a".repeat(200), "billing", "register", "Ə"]) {
      const slug = trialSlug(name, "9f8e7d6c")
      expect(slug, name).toMatch(SLUG)
      // The random tail keeps it off the reserved words and off another company of the same name.
      expect(slug.endsWith("-9f8e7d")).toBe(true)
    }
  })
})

describe("what a person may type", () => {
  it("a name is 2–120 characters with a letter in it, spaces collapsed", () => {
    expect(readTrialName("  «Nümunə   Ticarət»  MMC ")).toBe("«Nümunə Ticarət» MMC")
    expect(readTrialName("A")).toBeNull()
    expect(readTrialName("12345")).toBeNull()
    expect(readTrialName("x".repeat(121))).toBeNull()
    expect(readTrialName("Aysel Məmmədova", 80)).toBe("Aysel Məmmədova")
  })

  it("markup and links are refused, not cleaned: the name is shown to the owner", () => {
    expect(readTrialName("<b>Firma</b>")).toBeNull()
    expect(readTrialName("Firma https://evil.example")).toBeNull()
    expect(readTrialName(42)).toBeNull()
  })

  it("a password is 10–72 characters with a letter and a digit", () => {
    expect(trialPasswordProblem("qisa1")).toBe("short")
    expect(trialPasswordProblem("yalnizherfler")).toBe("weak")
    expect(trialPasswordProblem("1234567890123")).toBe("weak")
    expect(trialPasswordProblem(`a1${"x".repeat(71)}`)).toBe("long")
    expect(trialPasswordProblem("numune-parol-2027")).toBeNull()
    expect(trialPasswordProblem(undefined)).toBe("short")
  })
})

describe("the ticket a right code gives", () => {
  it("is good for half an hour, for the row it was signed for, and not after a letter of it changes", async () => {
    const { TRIAL_TICKET_MS, readTrialTicket, trialTicket } = await import("@/lib/trial/signup-store")
    const secret = "trial-test-secret-0123456789" // gitleaks:allow — synthetic test key
    const now = new Date(START)
    const ticket = trialTicket(secret, "row-1", now)
    expect(readTrialTicket(secret, ticket, now)).toBe("row-1")
    expect(readTrialTicket(secret, ticket, new Date(START + TRIAL_TICKET_MS - 1))).toBe("row-1")
    expect(readTrialTicket(secret, ticket, new Date(START + TRIAL_TICKET_MS))).toBeNull()
    expect(readTrialTicket("another-secret-0123456789", ticket, now)).toBeNull()
    const [row, expires, mac] = ticket.split(".")
    expect(readTrialTicket(secret, `row-2.${expires}.${mac}`, now)).toBeNull()
    expect(readTrialTicket(secret, `${row}.${Number(expires) + 60_000}.${mac}`, now)).toBeNull()
    for (const junk of [undefined, "", "a.b", "a.b.c.d", "x".repeat(500)]) expect(readTrialTicket(secret, junk, now)).toBeNull()
  })
})

describe("what a company whose trial is over may still reach", () => {
  const over = { trialEndsAt: END.toISOString(), now: END.getTime() + DAY, role: "admin" }

  it("the page where a plan is chosen, its own calls, the session and the way out", () => {
    for (const pathname of [TRIAL_ENDED_PATH, "/api/v1/trial", "/api/v1/trial/plan-request", "/api/v1/trial/export", "/api/auth/session", "/api/auth/signout", "/login"]) {
      expect(trialRequestDenial({ ...over, pathname }), pathname).toBeNull()
    }
  })

  it("nothing else: no page of the CRM, no API of it, no file", () => {
    for (const pathname of ["/", "/dashboard", "/deals", "/settings/users", "/api/v1/deals", "/api/v1/contacts/export", "/api/v1/trials", "/trial-and-more", "/uploads/x.png", "/api/v1/public-ish"]) {
      expect(trialRequestDenial({ ...over, pathname }), pathname).toBe("ended")
    }
  })

  it("a running trial and a company on no trial are closed to nothing", () => {
    expect(trialRequestDenial({ pathname: "/deals", role: "admin", trialEndsAt: END.toISOString(), now: END.getTime() - 1 })).toBeNull()
    expect(trialRequestDenial({ pathname: "/deals", role: "admin", trialEndsAt: null, now: START })).toBeNull()
    expect(trialRequestDenial({ pathname: "/deals", role: "admin", now: START })).toBeNull()
  })

  it("everybody of the company is closed out, whatever the role — except the platform's administrator", () => {
    for (const role of ["admin", "manager", "sales", "viewer", undefined]) {
      expect(trialRequestDenial({ ...over, role, pathname: "/deals" }), String(role)).toBe("ended")
    }
    expect(trialRequestDenial({ ...over, role: "superadmin", pathname: "/deals" })).toBeNull()
  })
})

describe("what a trial's row tells the owner", () => {
  const row = { asked: null as string | null, ended: false, day: 6, leads: 9, deals: 3, contacts: 12, employees: 0, lastSeenAt: new Date(START).toISOString() }

  it("working, when people come in", () => {
    expect(trialRowState(row, START + 2 * 60 * 60_000)).toEqual({ state: "active", quietDays: 0 })
  })

  it("new, on its first day with nothing in it yet", () => {
    expect(trialRowState({ ...row, day: 1, leads: 0, deals: 0, contacts: 0 }, START).state).toBe("new")
    // Somebody who put a lead in on the first day is already working.
    expect(trialRowState({ ...row, day: 1, leads: 0, deals: 0, contacts: 0, employees: 4 }, START).state).toBe("active")
    expect(trialRowState({ ...row, day: 1, leads: 1, deals: 0, contacts: 0 }, START).state).toBe("active")
  })

  it("quiet, after three days without a sign-in — and how many", () => {
    expect(trialRowState(row, START + 2 * DAY + 1).state).toBe("active")
    expect(trialRowState(row, START + 8 * DAY + 1)).toEqual({ state: "quiet", quietDays: 8 })
  })

  it("over, once the trial ended", () => {
    expect(trialRowState({ ...row, ended: true }, START + 20 * DAY).state).toBe("over")
  })

  it("a request for a plan comes before everything else: it is the one to answer", () => {
    expect(trialRowState({ ...row, asked: "professional", ended: true }, START + 20 * DAY).state).toBe("asked")
    expect(trialRowState({ ...row, asked: "starter", day: 1, leads: 0, deals: 0, contacts: 0 }, START).state).toBe("asked")
  })

  it("a company nobody has signed in to yet has no «days quiet»", () => {
    expect(trialRowState({ ...row, lastSeenAt: null }, START + 9 * DAY)).toEqual({ state: "active", quietDays: null })
  })
})
