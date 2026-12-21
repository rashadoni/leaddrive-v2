// @vitest-environment jsdom
/**
 * Writing a WhatsApp template, on real React in Azerbaijani, with the network stubbed.
 *
 * The owner could not find the old form at all (2026-12-20) — it asked for a lowercase-latin name, a
 * category and «sample values» and sat folded at the bottom of the settings page. What is asserted
 * here is what the new dialog asks of a person: press a ready-made text and it is already complete;
 * write your own and it says what is still missing instead of a dead button; and what leaves for
 * Meta is exactly the words on the screen.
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

import { WhatsAppTemplateCreateDialog } from "@/components/channels/whatsapp-template-create-dialog"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let posts: Record<string, unknown>[] = []
let refusal: string | null = null
let container: HTMLDivElement
let root: Root
const onSubmitted = vi.fn()
const onOpenChange = vi.fn()

beforeEach(() => {
  posts = []
  refusal = null
  onSubmitted.mockClear()
  onOpenChange.mockClear()
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    posts.push({ url: String(input), ...JSON.parse(String(init?.body ?? "{}")) })
    const body = refusal
      ? { success: false, error: refusal }
      : { success: true, template: { id: "1", name: "operator_reply", language: "az", category: "UTILITY", status: "PENDING", metaTemplateId: "9" } }
    return new Response(JSON.stringify(body), { status: refusal ? 422 : 201, headers: { "content-type": "application/json" } })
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
async function open() {
  await act(async () => {
    root.render(createElement(WhatsAppTemplateCreateDialog, {
      open: true,
      onOpenChange,
      channelConfigId: "cfg-wa",
      headers: {},
      onSubmitted,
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
async function type(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setValue = Object.getOwnPropertyDescriptor(proto, "value")!.set!
  await act(async () => {
    setValue.call(el, text)
    el.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush()
}

describe("writing a template", () => {
  it("sends a ready-made text with one press of «send»", async () => {
    await open()

    // Nothing is picked yet: the words are empty, so there is nothing to send.
    expect((q("inbox-template-create-send") as HTMLButtonElement).disabled).toBe(true)
    expect(all("inbox-template-ready").map((el) => el.dataset.readyKey))
      .toEqual(["operator_reply", "order_ready", "question_answer"])

    await click(all("inbox-template-ready")[0])
    expect(q("inbox-template-create-preview")?.textContent).toContain("Salam, Nərmin! Sorğunuzla bağlı")
    expect((q("inbox-template-create-send") as HTMLButtonElement).disabled).toBe(false)

    await click(q("inbox-template-create-send")!)
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({
      action: "create",
      name: "operator_reply",
      language: "az",
      category: "UTILITY",
      sampleValues: ["Nərmin"],
    })
    expect(String(posts[0].url)).toContain("channelConfigId=cfg-wa")
    expect(String(posts[0].bodyText)).toContain("Salam, {{1}}!")
    // Meta holds it: the dialog says so instead of pretending it can already be sent.
    expect(q("inbox-template-created")?.textContent).toContain("Meta yoxlayır")
    expect(onSubmitted).toHaveBeenCalledOnce()
  })

  it("says what is still missing in a text of your own", async () => {
    await open()

    await click(q("inbox-template-own")!)
    await type(q("inbox-template-body") as HTMLTextAreaElement, "Salam, {{1}}! Sifarişiniz hazırdır.")

    // A gap with no example: named, not a dead button.
    expect(q("inbox-template-problems")?.textContent).toContain("Hər boşluq üçün nümunə yazın")
    expect((q("inbox-template-create-send") as HTMLButtonElement).disabled).toBe(true)

    await type(all("inbox-template-sample")[0] as HTMLInputElement, "Nərmin")
    expect(q("inbox-template-problems")).toBeNull()
    expect((q("inbox-template-create-send") as HTMLButtonElement).disabled).toBe(false)

    await click(q("inbox-template-create-send")!)
    // The name Meta accepts, made from the first words — the person never typed one.
    expect(posts[0]).toMatchObject({ name: "salam_1", bodyText: "Salam, {{1}}! Sifarişiniz hazırdır." })
  })

  it("adds a gap and asks for its example", async () => {
    await open()

    await click(q("inbox-template-own")!)
    await type(q("inbox-template-body") as HTMLTextAreaElement, "Sifarişiniz hazırdır: ")
    expect(all("inbox-template-sample")).toHaveLength(0)

    await click(q("inbox-template-add-gap")!)
    expect((q("inbox-template-body") as HTMLTextAreaElement).value).toBe("Sifarişiniz hazırdır: {{1}}")
    expect(all("inbox-template-sample")).toHaveLength(1)
  })

  it("says in Meta's own words when it refuses, and stays open", async () => {
    refusal = "Template name already exists in the same language"
    await open()

    await click(all("inbox-template-ready")[0])
    await click(q("inbox-template-create-send")!)

    expect(q("inbox-template-create-error")?.textContent).toContain("already exists")
    expect(q("inbox-template-created")).toBeNull()
    expect(onSubmitted).not.toHaveBeenCalled()
  })

  it("keeps the Meta fields out of the way until they are asked for", async () => {
    await open()

    expect(q("inbox-template-name")).toBeNull()
    await click(q("inbox-template-details")!)
    expect(q("inbox-template-name")).not.toBeNull()
    expect(q("inbox-template-language")).not.toBeNull()
    expect(q("inbox-template-footer")).not.toBeNull()
  })
})
