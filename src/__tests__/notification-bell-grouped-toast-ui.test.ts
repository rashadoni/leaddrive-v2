// @vitest-environment jsdom
/**
 * The bell, when several tasks are closed by other people at once.
 *
 * Zeytun, 2026-12-03, on an Azerbaijani screen: three «Задача выполнена»
 * pop-ups piled down the right edge over the header and the table — one per
 * row, and in Russian, the language of the screen the tasks were closed in.
 * Owner: «перекрывает всё тут». So the real component is drawn over what the
 * two APIs really answer, and the test reads what was raised on the screen.
 */
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl"

const toast = vi.hoisted(() => Object.assign(vi.fn(), { warning: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1" } }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast }))

import { NotificationBell, NOTIFICATION_TOAST_MS } from "@/components/notification-bell"
import { taskNotificationText } from "@/lib/tasks/task-notification-text"

const IntlProvider = NextIntlClientProvider as FunctionComponent<
  Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }
>
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })

/** A row exactly as update-task.ts writes it when the task was closed on a Russian screen. */
function closedInRussian(id: string, taskTitle: string) {
  const text = taskNotificationText("completed", "ru", { title: taskTitle })
  return {
    id, type: "success", title: text.title, message: text.message, entityType: "task", entityId: `t-${id}`,
    url: null, targetMissing: false, isRead: false, createdAt: "2026-12-03T13:04:00.000Z",
  }
}
const FLYER = closedInRussian("n-1", "GHEMAXAN flayer")
const ICAN = closedInRussian("n-2", "ICAN 03.12.26 - Qlükoza göstəricisinin yanındakı ox nə deməkdir? — iCan i6")
const OBJECT = closedInRussian("n-3", "Icarəyə Obyekt")
const FOURTH = closedInRussian("n-4", "Aptek Metro flayer")

const prefs = { success: true, data: { sections: [{ key: "Tasks", accessible: true, push: true, types: [] }, { key: "CRM", accessible: true, push: true, types: [] }] } }

let container: HTMLElement
let root: Root | null = null
let inbox: unknown[] = []

function serve() {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes("notification-preferences")) return json(prefs)
    return json({ success: true, data: { notifications: inbox, unreadCount: inbox.length } })
  }))
}

async function settle() {
  for (let turn = 0; turn < 6; turn += 1) await act(async () => { await vi.advanceTimersByTimeAsync(0) })
}

async function render(locale: "az" | "ru" | "en") {
  const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as AbstractIntlMessages
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(IntlProvider, { locale, messages, timeZone: "Asia/Baku" }, createElement(NotificationBell)))
  })
  await settle()
}

async function nextPoll(ms = 10_000) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  await settle()
}

type ToastOptions = { id: string; description?: string; duration: number }
const raised = () => toast.mock.calls as Array<[string, ToastOptions]>

beforeEach(() => {
  vi.useFakeTimers()
  inbox = []
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  document.body.innerHTML = ""
})

describe("three tasks closed by other people arriving in an open CRM", () => {
  it("raise one pop-up, in the viewer's Azerbaijani, that goes away by itself", async () => {
    serve()
    await render("az")
    inbox = [FLYER, ICAN, OBJECT]
    await nextPoll()

    expect(raised()).toHaveLength(1)
    const [title, options] = raised()[0]
    expect(title).toBe("3 tapşırıq tamamlandı")
    expect(options.description).toContain("«GHEMAXAN flayer»")
    expect(options.description).toContain("və daha 1")
    expect(options.description).not.toMatch(/[А-Яа-яЁё]/)
    expect(options.duration).toBe(NOTIFICATION_TOAST_MS)
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it("a fourth arriving while that pop-up is up updates it instead of stacking a second", async () => {
    serve()
    await render("az")
    inbox = [FLYER, ICAN, OBJECT]
    await nextPoll()
    inbox = [FOURTH, FLYER, ICAN, OBJECT]
    // Two seconds later the bell reads again (here: it is opened; live, the
    // event stream wakes it) — well inside the pop-up's life.
    await nextPoll(2_000)
    const bell = container.querySelector("button[aria-label]") as HTMLButtonElement
    await act(async () => { bell.click() })
    await settle()

    const ids = new Set(raised().map(([, options]) => options.id))
    expect(ids.size).toBe(1)
    expect(raised().at(-1)?.[0]).toBe("4 tapşırıq tamamlandı")
    expect(raised().at(-1)?.[1].description).toContain("«Aptek Metro flayer»")
  })

  it("one arriving after that pop-up is gone stands alone, not as «4»", async () => {
    serve()
    await render("az")
    inbox = [FLYER, ICAN, OBJECT]
    await nextPoll()
    inbox = [FOURTH, FLYER, ICAN, OBJECT]
    await nextPoll()
    expect(raised().at(-1)).toEqual(["Tapşırıq tamamlandı", expect.objectContaining({ description: "Tamamlandı: «Aptek Metro flayer»" })])
  })

  it("one closed task is said as it is, in the viewer's language", async () => {
    serve()
    await render("az")
    inbox = [OBJECT]
    await nextPoll()
    expect(raised()).toEqual([["Tapşırıq tamamlandı", expect.objectContaining({ description: "Tamamlandı: «Icarəyə Obyekt»" })]])
  })

  it("a Russian screen counts them with Russian plurals", async () => {
    serve()
    await render("ru")
    inbox = [FLYER, ICAN, OBJECT]
    await nextPoll()
    expect(raised()).toHaveLength(1)
    expect(raised()[0][0]).toBe("Выполнено 3 задачи")
  })

  it("the bell's own list says them in the viewer's language too", async () => {
    inbox = [FLYER]
    serve()
    await render("az")
    const bell = container.querySelector("button[aria-label]") as HTMLButtonElement
    await act(async () => { bell.click() })
    await settle()
    expect(document.body.textContent).toContain("Tamamlandı: «GHEMAXAN flayer»")
    expect(document.body.textContent).not.toContain("Задача выполнена")
  })
})
