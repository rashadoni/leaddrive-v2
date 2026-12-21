// @vitest-environment jsdom
/**
 * «Письма о задачах» on Settings → Notification preferences, rendered for real.
 *
 * Zeytun, 2026-12-07. Nazrin: «можно сделать так, чтобы я эти уведомления не
 * получала? у меня и так много мейлов… где отключить». Owner: «Да, делай».
 * The page had only push switches; mail about tasks went out whatever she set.
 *
 *  - the switch shows what the server keeps, on for a person who never touched it;
 *  - switching it off asks the server with `{ taskEmails: false }` and nothing else;
 *  - a refused save puts the switch back and says so.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))

import NotificationsSettingsPage from "@/app/(dashboard)/settings/notifications/page"

const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const t = (key: string) => az.settingsNotifications[key] as string

let stored: Record<string, unknown> = {}
let putStatus = 200
const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
  if (init?.method === "PUT") {
    return new Response(JSON.stringify(putStatus < 400 ? { success: true, data: JSON.parse(String(init.body)) } : { error: "x" }), { status: putStatus })
  }
  return new Response(JSON.stringify({ success: true, data: { sections: [], ...stored } }), { status: 200 })
})

let container: HTMLDivElement
let root: Root
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function render() {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az }, createElement(NotificationsSettingsPage))))
  await flush()
}
const taskSwitch = () => container.querySelector<HTMLButtonElement>('[data-testid="task-emails-card"] [role="switch"]')
const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url, init]) => [String(url), JSON.parse(String(init?.body))])

beforeEach(() => {
  stored = {}
  putStatus = 200
  fetchMock.mockClear()
  toastError.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the switch for mail about tasks", () => {
  it("is on for a person who never touched it, and says what it covers", async () => {
    await render()
    const card = container.querySelector('[data-testid="task-emails-card"]')!
    expect(card.textContent).toContain(t("emailTitle"))
    expect(card.textContent).toContain(t("taskEmails"))
    expect(card.textContent).toContain(t("taskEmailsHint"))
    expect(taskSwitch()!.getAttribute("aria-checked")).toBe("true")
  })

  it("shows off when the server keeps it off", async () => {
    stored = { taskEmails: false }
    await render()
    expect(taskSwitch()!.getAttribute("aria-checked")).toBe("false")
  })

  it("switched off, it asks the server with this one setting and stays off", async () => {
    await render()
    await act(async () => taskSwitch()!.click())
    await flush()
    expect(puts()).toEqual([["/api/v1/users/me/notification-preferences", { taskEmails: false }]])
    expect(taskSwitch()!.getAttribute("aria-checked")).toBe("false")
    expect(toastError).not.toHaveBeenCalled()
  })

  it("a refused save puts the switch back and says so", async () => {
    putStatus = 500
    await render()
    await act(async () => taskSwitch()!.click())
    await flush()
    expect(taskSwitch()!.getAttribute("aria-checked")).toBe("true")
    expect(toastError).toHaveBeenCalledWith(t("saveError"))
  })
})
