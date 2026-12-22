/**
 * «Помощник настройки» (owner 2026-12-21: «мастер шагов только при желании»): which steps a company's modules call
 * for, when a step is done — by what the settings already hold — and what a person put off in their browser.
 */
import { describe, expect, it } from "vitest"
import {
  NO_PREFERENCE, SETUP_HOME_PATH, nextSetupStep, readSetupPreference, regimeRate, setupHomeFor, setupStepDone, setupStepsFor, shownRegime, typedAccount,
  type SetupFacts,
} from "@/lib/setup-helper"

const has = (...modules: string[]) => (module: string) => modules.includes(module)
const EMPTY: SetupFacts = {
  company: { name: "", voen: "", address: "", director: "" },
  tax: { regime: null, rate: null },
  bank: { bankName: "", account: "", others: 0 },
  channels: { whatsapp: 0, mail: "none", mailDomain: null },
}
const facts = (over: Partial<SetupFacts>): SetupFacts => ({ ...EMPTY, ...over })

describe("the steps a company is offered", () => {
  it("a company with the CRM alone is offered nothing, and is not invited anywhere", () => {
    expect(setupStepsFor(has("crm", "sales", "boards"))).toEqual([])
    expect(setupHomeFor(has("crm", "sales", "boards"))).toBeNull()
  })

  it("follow its modules, in the order they are walked", () => {
    expect(setupStepsFor(has("finance"))).toEqual(["company", "tax", "bank"])
    // contracts print the company and its account, but ask nothing about ƏDV
    expect(setupStepsFor(has("contracts"))).toEqual(["company", "bank"])
    expect(setupStepsFor(has("omnichannel"))).toEqual(["channels"])
    expect(setupStepsFor(has("crm", "finance", "contracts", "omnichannel"))).toEqual(["company", "tax", "bank", "channels"])
  })

  it("is invited on one screen: the module that has the most to set up", () => {
    expect(setupHomeFor(has("finance", "contracts", "omnichannel"))).toBe("finance")
    expect(setupHomeFor(has("contracts", "omnichannel"))).toBe("contracts")
    expect(setupHomeFor(has("omnichannel"))).toBe("channels")
    expect(SETUP_HOME_PATH).toEqual({ finance: "/finance", contracts: "/contracts", channels: "/settings/channels" })
  })
})

describe("a step is done when the thing is there", () => {
  it("the company: its name and a VÖEN of ten digits", () => {
    expect(setupStepDone("company", EMPTY)).toBe(false)
    expect(setupStepDone("company", facts({ company: { name: "«Nümunə Ticarət» MMC", voen: "", address: "", director: "" } }))).toBe(false)
    expect(setupStepDone("company", facts({ company: { name: "«Nümunə Ticarət» MMC", voen: "12345", address: "", director: "" } }))).toBe(false)
    expect(setupStepDone("company", facts({ company: { name: "«Nümunə Ticarət» MMC", voen: "1234567890", address: "", director: "" } }))).toBe(true)
  })

  it("the tax regime: named here, or a rate set on the invoice settings long ago", () => {
    expect(setupStepDone("tax", EMPTY)).toBe(false)
    expect(setupStepDone("tax", facts({ tax: { regime: "simplified", rate: 0 } }))).toBe(true)
    expect(setupStepDone("tax", facts({ tax: { regime: null, rate: 0.18 } }))).toBe(true)
    // a rate of zero is a decision too: «no ƏDV»
    expect(setupStepDone("tax", facts({ tax: { regime: null, rate: 0 } }))).toBe(true)
  })

  it("the bank account: the main one, or any account «Finance» already has", () => {
    expect(setupStepDone("bank", EMPTY)).toBe(false)
    expect(setupStepDone("bank", facts({ bank: { bankName: "", account: "AZ21NABZ00000000137010001944", others: 0 } }))).toBe(true)
    expect(setupStepDone("bank", facts({ bank: { bankName: "", account: "", others: 2 } }))).toBe(true)
  })

  it("the channels: a WhatsApp number, or the company's mail that works — not one still waiting for its records", () => {
    expect(setupStepDone("channels", EMPTY)).toBe(false)
    expect(setupStepDone("channels", facts({ channels: { whatsapp: 0, mail: "pending", mailDomain: "numune.az" } }))).toBe(false)
    expect(setupStepDone("channels", facts({ channels: { whatsapp: 0, mail: "live", mailDomain: "numune.az" } }))).toBe(true)
    expect(setupStepDone("channels", facts({ channels: { whatsapp: 1, mail: "none", mailDomain: null } }))).toBe(true)
  })
})

describe("the tax regime", () => {
  it("changes one thing: the ƏDV rate a new invoice starts with", () => {
    expect([regimeRate("simplified"), regimeRate("vat"), regimeRate("no_vat")]).toEqual([0, 0.18, 0])
  })
  it("is shown back as it was named, else as the rate alone says", () => {
    expect(shownRegime({ regime: "simplified", rate: 0 })).toBe("simplified")
    expect(shownRegime({ regime: null, rate: 0.18 })).toBe("vat")
    expect(shownRegime({ regime: null, rate: 0 })).toBe("no_vat")
    expect(shownRegime({ regime: null, rate: null })).toBeNull()
  })
})

describe("what a person put off", () => {
  it("is read from their browser, and anything else there is «nothing put off»", () => {
    expect(readSetupPreference(null)).toEqual(NO_PREFERENCE)
    expect(readSetupPreference("not json")).toEqual(NO_PREFERENCE)
    expect(readSetupPreference(JSON.stringify({ view: "later", skipped: ["tax", "bank"] }))).toEqual({ view: "later", skipped: ["tax", "bank"] })
    // a step this version does not know, and a view it does not know, are dropped
    expect(readSetupPreference(JSON.stringify({ view: "gone", skipped: ["warehouse", "tax", 7] }))).toEqual({ view: "invite", skipped: ["tax"] })
    expect(readSetupPreference(JSON.stringify({ view: "hidden", skipped: "tax" }))).toEqual({ view: "hidden", skipped: [] })
  })

  it("the step that waits is the first neither done nor put off; when none waits, the round is over", () => {
    const steps = [{ id: "company" as const, done: true }, { id: "tax" as const, done: false }, { id: "bank" as const, done: false }]
    expect(nextSetupStep(steps, [])).toBe("tax")
    expect(nextSetupStep(steps, ["tax"])).toBe("bank")
    expect(nextSetupStep(steps, ["tax", "bank"])).toBeNull()
    expect(nextSetupStep(steps.map((step) => ({ ...step, done: true })), [])).toBeNull()
  })
})

describe("an account as a person types it", () => {
  it("loses its spaces and small letters", () => {
    expect(typedAccount(" az21 nabz 0000 0000 1370 1000 1944 ")).toBe("AZ21NABZ00000000137010001944")
  })
})
