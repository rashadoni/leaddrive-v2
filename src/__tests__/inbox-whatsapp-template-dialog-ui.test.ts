// @vitest-environment jsdom
/**
 * The «Şablon» dialog of the inbox, on real React in Azerbaijani, with the network stubbed.
 *
 * It exists for one case: Meta's 24 hours have run out and free words are refused, so the operator
 * has nothing to answer with (Nərmin, Zeytun Pharmastore). What matters is that the screen says why
 * it is open, shows the sentence the customer will read — built by the same reader that stores the
 * sent message — and refuses to send a template with a gap still empty.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({
    locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: () => {},
  })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "az",
  }
})

import { WhatsAppTemplateDialog } from "@/components/inbox/whatsapp-template-dialog"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TEMPLATES = [
  {
    name: "order_update", language: "az", category: "UTILITY",
    headerType: "TEXT", headerText: "Zeytun Pharmaceuticals",
    bodyText: "Salam, {{1}}! Sifarişiniz {{2}} hazırdır.",
    footerText: null, variables: ["1", "2"], valueCount: 2,
  },
  {
    name: "shop_open", language: "az", category: "UTILITY",
    headerType: null, headerText: null,
    bodyText: "Aptekimiz açıqdır.", footerText: null, variables: [], valueCount: 0,
  },
]

let loaded: {
  templates: unknown[]
  windowOpen: boolean | null
  hoursSince: number | null
  channelConfigId?: string | null
  mayCreate?: boolean
}
let posts: Record<string, unknown>[] = []
let sentOk = true
let container: HTMLDivElement
let root: Root

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  loaded = { templates: TEMPLATES, windowOpen: false, hoursSince: 45, channelConfigId: "cfg-wa", mayCreate: true }
  posts = []
  sentOk = true
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST" && url === "/api/v1/inbox") {
      posts.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return sentOk
        ? json({ id: "sent-1" })
        : new Response(JSON.stringify({ error: "Re-engagement message" }), { status: 400, headers: { "content-type": "application/json" } })
    }
    if (url.endsWith("/whatsapp-templates")) return json(loaded)
    return json([])
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve() })
}
const onSent = vi.fn()
const onOpenChange = vi.fn()
async function open() {
  onSent.mockClear()
  onOpenChange.mockClear()
  await act(async () => {
    root.render(createElement(WhatsAppTemplateDialog, {
      open: true,
      onOpenChange,
      conversationId: "sc-narmin",
      to: "994501234567",
      headers: {},
      onSent,
    }))
  })
  await flush()
}
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const all = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)]
async function click(el: HTMLElement) {
  await act(async () => { el.click() })
  await flush()
}
async function type(el: HTMLInputElement, text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setValue.call(el, text)
    el.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush()
}

describe("the «Şablon» dialog", () => {
  it("says why free words are refused and lists this number's templates", async () => {
    await open()

    expect(q("inbox-template-window-note")?.textContent).toContain("45 saat əvvəl")
    expect(all("inbox-template-option").map((el) => el.dataset.templateName)).toEqual(["order_update", "shop_open"])
    // Nothing is picked, so there is nothing to send yet.
    expect((q("inbox-template-send") as HTMLButtonElement).disabled).toBe(true)
  })

  it("shows the sentence the customer will read, and sends it", async () => {
    await open()

    await click(all("inbox-template-option")[0])
    const inputs = all("inbox-template-value") as HTMLInputElement[]
    expect(inputs).toHaveLength(2)
    // A gap still empty: the sentence shows the hole and the button waits.
    expect(q("inbox-template-preview")?.textContent).toContain("{{1}}")
    expect((q("inbox-template-send") as HTMLButtonElement).disabled).toBe(true)

    await type(inputs[0], "Nərmin")
    await type(inputs[1], "10 qutu Ketonal gel")
    expect(q("inbox-template-preview")?.textContent).toContain("Salam, Nərmin! Sifarişiniz 10 qutu Ketonal gel hazırdır.")
    expect(q("inbox-template-preview")?.textContent).toContain("Zeytun Pharmaceuticals")

    await click(q("inbox-template-send")!)
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({
      channel: "whatsapp",
      conversationId: "sc-narmin",
      to: "994501234567",
      template: { name: "order_update", language: "az", values: ["Nərmin", "10 qutu Ketonal gel"] },
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onSent).toHaveBeenCalledOnce()
  })

  it("sends a template that has no gaps straight away", async () => {
    await open()

    await click(all("inbox-template-option")[1])
    expect(all("inbox-template-value")).toHaveLength(0)
    expect((q("inbox-template-send") as HTMLButtonElement).disabled).toBe(false)

    await click(q("inbox-template-send")!)
    expect(posts[0]).toMatchObject({ template: { name: "shop_open", values: [] } })
  })

  it("stays open and says what Meta answered when the send is refused", async () => {
    sentOk = false
    await open()

    await click(all("inbox-template-option")[1])
    await click(q("inbox-template-send")!)

    expect(q("inbox-template-error")?.textContent).toContain("Re-engagement message")
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onSent).not.toHaveBeenCalled()
  })

  it("says plainly when the number has no approved template, and offers to write one", async () => {
    loaded = { templates: [], windowOpen: false, hoursSince: 30, channelConfigId: "cfg-wa", mayCreate: true }
    await open()

    expect(q("inbox-template-none")?.textContent).toContain("təsdiqlənmiş şablonu yoxdur")
    expect(all("inbox-template-option")).toHaveLength(0)

    // The one way out of an empty list is writing a template — one press away, not in settings.
    await click(q("inbox-template-create-open")!)
    expect(q("inbox-template-create-send")).not.toBeNull()
    expect(all("inbox-template-ready").length).toBeGreaterThan(0)
  })

  it("does not offer writing one to a person who may not", async () => {
    loaded = { templates: [], windowOpen: false, hoursSince: 30, channelConfigId: "cfg-wa", mayCreate: false }
    await open()

    // The server would refuse: the channel-settings permission is what submits to Meta.
    expect(q("inbox-template-create-open")).toBeNull()
    expect(q("inbox-template-none")?.textContent).toContain("Şablonlar")
  })
})
