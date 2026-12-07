// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

import { ContractLetterDialog, type LetterSeed } from "@/components/contracts/contract-letter-dialog"
import { ContractNextStep } from "@/components/contracts/contract-simple-view"
import { nextStepOf } from "@/lib/clm/simple-card"

/**
 * «Письмо клиенту» on the screen (owner 2026-12-02, mock «Договор после подписи», screen «Письмо контрагенту»,
 * «Давай»): the kinds with the days the contract gives them, the text as it will go, how it goes, and what the
 * server is sent; «Напомнить клиенту» in «Что сделать сейчас» for a deadline the other side missed. Real React in
 * jsdom; the server is `fetch`. Parties and days invented.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let responses: Record<string, { status?: number; body: unknown }> = {}

const suggestion = (over: Record<string, unknown> = {}) => ({
  inForce: true,
  status: "active",
  contract: {
    contractNumber: "XS/2026-0042",
    title: "Xidmət müqaviləsi",
    contractDate: "2026-10-03T00:00:00.000Z",
    endDate: "2029-10-02T00:00:00.000Z",
    autoRenew: true,
    autoRenewNoticeDays: 30,
    noticeDeadline: "2029-09-02T00:00:00.000Z",
  },
  parties: { our: { name: "Nümunə MMC", director: "A. Məmmədov" }, counterparty: { name: "Kaspi Logistika MMC", director: "R. Quliyev" } },
  lang: "az",
  recipient: "office@kaspi.test",
  nextNumber: 3,
  ...over,
})

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  toast.success.mockReset()
  toast.error.mockReset()
  responses = { "GET /api/v1/contracts/ctr-1/letters": { body: { success: true, data: { suggestion: suggestion(), letters: [] } } } }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, method, body })
      const reply = responses[`${method} ${url.split("?")[0]}`]
      if (reply === undefined) return { ok: false, status: 404, json: async () => ({}) } as Response
      const status = reply.status ?? 200
      return { ok: status < 400, status, json: async () => reply.body } as Response
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null) => { await act(async () => (el as HTMLElement).click()); await flush() }
const setValue = async (input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
}

async function open(seed: LetterSeed | null) {
  const onOpenChange = vi.fn()
  const onSent = vi.fn()
  await act(async () => root.render(createElement(ContractLetterDialog, { open: true, onOpenChange, contractId: "ctr-1", seed, onSent })))
  await flush()
  return { onOpenChange, onSent }
}

describe("«Письмо клиенту»", () => {
  it("starts from the refusal to renew: the last day to object in the kind, the text as it will go, the address filled in", async () => {
    const { onOpenChange, onSent } = await open({ kind: "non_renewal" })
    expect(q("letter-kind-non_renewal")!.getAttribute("aria-pressed")).toBe("true")
    expect(q("letter-kind-non_renewal")!.textContent).toContain('hintNonRenewalAuto{"deadline":"02.09.2029","end":"02.10.2029"}')
    const preview = q("letter-preview")!.textContent!
    expect(preview).toContain("Kimə: «Kaspi Logistika MMC»")
    expect(preview).toContain("№ XS/2026-0042-B3")
    expect(preview).toContain("Müqavilənin uzadılmaması barədə bildiriş")
    expect(preview).toContain("02.10.2029 tarixində başa çatdıqdan sonra uzadılmayacaq")
    expect((document.getElementById("letter-to") as HTMLInputElement).value).toBe("office@kaspi.test")
    // what happens after: it stops renewing, and the history and the files get it
    expect(q("letter-after")!.textContent).toContain("afterStops")

    responses["POST /api/v1/contracts/ctr-1/letters"] = { body: { success: true, data: { letterId: "l-3", number: 3, email: "sent", autoRenewalStopped: true } } }
    await click(q("letter-send"))
    const post = sent.find((s) => s.method === "POST")!
    expect(post.body).toMatchObject({ kind: "non_renewal", lang: "az", via: "email", to: "office@kaspi.test", effectiveDate: null, claimText: null, days: null })
    expect(toast.success).toHaveBeenCalledWith('sentToast{"to":"office@kaspi.test"}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onSent).toHaveBeenCalled()
  })

  it("«Напомнить клиенту»: a claim about the missed deadline, in the letter's language; on paper nothing is mailed", async () => {
    await open({ kind: "claim", deadline: { label: "ERP-yə giriş", dueAt: "2026-11-28T00:00:00.000Z" } })
    const claim = document.getElementById("letter-claim") as HTMLTextAreaElement
    expect(claim.value).toBe("28.11.2026 tarixinədək icra edilməli olan «ERP-yə giriş» öhdəliyi icra olunmayıb.")
    await setValue(document.getElementById("letter-lang") as HTMLSelectElement, "ru")
    expect(claim.value).toBe("Не выполнено обязательство «ERP-yə giriş» со сроком 28.11.2026.")
    expect(q("letter-preview")!.textContent).toContain("Претензия")

    await click(q("letter-via-paper"))
    expect(q("letter-send")!.textContent).toBe("recordPaper")
    expect(document.getElementById("letter-to")).toBeNull()
    responses["POST /api/v1/contracts/ctr-1/letters"] = { body: { success: true, data: { letterId: "l-3", number: 3, email: null, autoRenewalStopped: false } } }
    await click(q("letter-send"))
    expect(sent.find((s) => s.method === "POST")!.body).toMatchObject({ kind: "claim", lang: "ru", via: "paper", to: null, claimText: "Не выполнено обязательство «ERP-yə giriş» со сроком 28.11.2026." })
    expect(toast.success).toHaveBeenCalledWith("paperToast")
  })

  it("«Напомнить клиенту» from an unpaid invoice on the deadlines page: the claim names the invoice and its day", async () => {
    await open({ kind: "claim", invoice: { number: "2026-031", dueAt: "2026-11-28" } })
    const claim = document.getElementById("letter-claim") as HTMLTextAreaElement
    expect(claim.value).toBe("28.11.2026 tarixinədək ödənilməli olan № 2026-031 hesab ödənilməyib.")
    // the letter's language changes the sentence while nobody has edited it
    await setValue(document.getElementById("letter-lang") as HTMLSelectElement, "ru")
    expect(claim.value).toBe("Не оплачен счёт № 2026-031 со сроком оплаты 28.11.2026.")
  })

  // Owner 2026-12-07, «пофикси»: a letter about termination ends the contract — the dialog says how before it goes.
  it("a notice says the contract ends on its day and how to take it back; a proposal says the card will ask", async () => {
    await open({ kind: "termination_notice" })
    // ten working days after today
    expect(q("letter-after")!.textContent).toMatch(/afterTerminates\{"date":"\d{2}\.\d{2}\.\d{4}"\}/)
    expect(q("letter-after")!.textContent).not.toContain("afterAgreement")
    responses["POST /api/v1/contracts/ctr-1/letters"] = { body: { success: true, data: { letterId: "l-3", number: 3, email: null, autoRenewalStopped: false, termination: { date: "2026-12-21", immediate: false } } } }
    await click(q("letter-via-paper"))
    await click(q("letter-send"))
    expect(toast.success).toHaveBeenCalledWith('terminationScheduledToast{"date":"21.12.2026"}')

    await act(async () => root.unmount())
    root = createRoot(container)
    await open({ kind: "termination_agreement" })
    expect(q("letter-after")!.textContent).toContain("afterAgreement")
    expect(q("letter-after")!.textContent).not.toContain("afterTerminates")
  })

  it("a notice to a contract whose termination is already on record says nothing of ending it", async () => {
    responses["GET /api/v1/contracts/ctr-1/letters"] = { body: { success: true, data: { suggestion: suggestion({ contract: { ...suggestion().contract, terminationDate: "2027-01-01T00:00:00.000Z" } }), letters: [] } } }
    await open({ kind: "termination_notice" })
    expect(q("letter-after")!.textContent).not.toContain("afterTerminates")
  })

  it("says what is wrong before sending, and the server's refusal in words", async () => {
    await open({ kind: "claim" })
    await click(q("letter-send"))
    expect(q("letter-error")!.textContent).toBe("err_CLAIM_REQUIRED")
    expect(sent.some((s) => s.method === "POST")).toBe(false)

    await setValue(document.getElementById("letter-claim") as HTMLTextAreaElement, "Gecikmə")
    responses["POST /api/v1/contracts/ctr-1/letters"] = { status: 400, body: { error: "RECIPIENT_INVALID", code: "RECIPIENT_INVALID" } }
    await click(q("letter-send"))
    expect(q("letter-error")!.textContent).toBe("err_RECIPIENT_INVALID")
  })

  it("a contract not in force: says so and offers nothing to send", async () => {
    responses["GET /api/v1/contracts/ctr-1/letters"] = { body: { success: true, data: { suggestion: suggestion({ inForce: false, status: "draft" }), letters: [] } } }
    await open({ kind: "non_renewal" })
    expect(q("letter-not-in-force")!.textContent).toBe("err_CONTRACT_NOT_IN_FORCE")
    expect(q("letter-send")).toBeNull()
    expect(q("letter-pdf")).toBeNull()
  })

  it("says what a letter by e-mail carries: both — nothing to do; on paper — no word of pictures; the PDF asked for as it goes", async () => {
    responses["GET /api/v1/contracts/ctr-1/letters"] = {
      body: { success: true, data: { suggestion: suggestion({ marks: { signature: true, stamp: true, canChange: true } }), letters: [] } },
    }
    await open({ kind: "non_renewal" })
    expect(q("letter-marks")!.textContent).toBe("marksBoth")
    expect(q("letter-marks-settings")).toBeNull()
    await click(q("letter-pdf"))
    expect(sent.filter((s) => s.url.endsWith("/letters/preview")).at(-1)!.body).toMatchObject({ kind: "non_renewal", via: "email" })

    await click(q("letter-via-paper"))
    expect(q("letter-marks")).toBeNull()
    await click(q("letter-pdf"))
    expect(sent.filter((s) => s.url.endsWith("/letters/preview")).at(-1)!.body).toMatchObject({ kind: "non_renewal", via: "paper" })
  })

  it("no stamp: an administrator is sent to the settings, anyone else is told to ask one", async () => {
    responses["GET /api/v1/contracts/ctr-1/letters"] = {
      body: { success: true, data: { suggestion: suggestion({ marks: { signature: true, stamp: false, canChange: true } }), letters: [] } },
    }
    await open({ kind: "non_renewal" })
    expect(q("letter-marks")!.textContent).toBe("marksSignatureOnly marksUpload")
    expect(q("letter-marks-settings")!.getAttribute("href")).toBe("/contracts/requisites")
    await act(async () => root.unmount())
    root = createRoot(container)

    responses["GET /api/v1/contracts/ctr-1/letters"] = {
      body: { success: true, data: { suggestion: suggestion({ marks: { signature: false, stamp: false, canChange: false } }), letters: [] } },
    }
    await open({ kind: "non_renewal" })
    expect(q("letter-marks")!.textContent).toBe("marksNone marksAskAdmin")
    expect(q("letter-marks-settings")).toBeNull()
  })

  it("a contract with no end date has nothing to refuse to renew", async () => {
    responses["GET /api/v1/contracts/ctr-1/letters"] = {
      body: { success: true, data: { suggestion: suggestion({ contract: { ...suggestion().contract, endDate: null, autoRenew: false, noticeDeadline: null } }), letters: [] } },
    }
    await open(null)
    expect((q("letter-kind-non_renewal") as HTMLButtonElement).disabled).toBe(true)
    expect(q("letter-kind-claim")!.getAttribute("aria-pressed")).toBe("true")
  })
})

describe("«Что сделать сейчас» names the deadline the other side missed", () => {
  it("offers «Напомнить клиенту» first, and says the deadline", async () => {
    const onAction = vi.fn()
    const step = nextStepOf({ stage: "active", isAdmin: false, canWrite: true, canInvoice: true, deadline: { party: "counterparty", state: "overdue" } })
    await act(async () => root.render(createElement(ContractNextStep, {
      step,
      values: { name: "ERP-yə giriş", date: "28.11", days: 4 },
      busy: null,
      onAction,
      onReturn: vi.fn(),
    })))
    expect(q("contract-next-text")!.textContent).toBe('nextTheirOverdue{"name":"ERP-yə giriş","date":"28.11","days":4,"until":""}')
    expect(q("next-create_invoice")).toBeNull()
    await click(q("next-remind_client"))
    expect(onAction).toHaveBeenCalledWith("remind_client")
    await click(q("next-show_deadlines"))
    expect(onAction).toHaveBeenLastCalledWith("show_deadlines")
  })
})
