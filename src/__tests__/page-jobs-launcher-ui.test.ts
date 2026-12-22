// @vitest-environment jsdom
// «Da Vinci» in the header (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci`): one button with the number of
// things Da Vinci can do on the page. It offers a job only to someone the job's own screen lets in, opening a job is
// going to that screen, and the question goes to the Da Vinci conversation. Nothing here asks the server.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"

const state = vi.hoisted(() => ({
  locale: "az" as "az" | "ru",
  path: "/finance", search: "", pushed: [] as string[],
  user: { id: "u-1", role: "admin", plan: "enterprise", addons: [] as string[], modules: {} as Record<string, boolean> },
}))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const all = { az: (await import("../../messages/az.json")).default, ru: (await import("../../messages/ru.json")).default }
  return {
    ...actual,
    useLocale: () => state.locale,
    useTranslations: (namespace: string) => actual.createTranslator({ locale: state.locale, messages: all[state.locale] as never, namespace: namespace as never }),
  }
})
vi.mock("next/navigation", () => ({
  usePathname: () => state.path,
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ push: (href: string) => state.pushed.push(href) }),
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: state.user }, status: "authenticated" }) }))

import { PageJobsLauncher } from "@/components/ai/page-jobs-launcher"

const ALL = { finance: true, contracts: true, omnichannel: true, sales: true, crm: true, ai: true }
let container: HTMLDivElement
let root: Root
let asked: string[] = []
const heard = (event: Event) => { asked.push((event as CustomEvent).detail?.query) }

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(state, { locale: "az", path: "/finance", search: "", pushed: [] })
  state.user = { id: "u-1", role: "admin", plan: "enterprise", addons: [], modules: { ...ALL } }
  asked = []
  window.localStorage.clear()
  window.addEventListener("davinci:open", heard)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("the button asks the server nothing") }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  window.removeEventListener("davinci:open", heard)
  vi.unstubAllGlobals()
})

async function show() {
  await act(async () => { root.render(createElement(PageJobsLauncher)) })
}
const opener = () => document.querySelector<HTMLButtonElement>('[data-testid="page-jobs-open"]')
async function open() {
  await show()
  await act(async () => { opener()!.click() })
}
const jobs = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="page-job"]')].map((job) => job.getAttribute("data-job"))
const panel = () => document.querySelector<HTMLElement>('[data-testid="page-jobs"]')

describe("Da Vinci's button in the header", () => {
  it("counts what Da Vinci can do on the page: the section's jobs and the question", async () => {
    await open()
    expect(opener()!.getAttribute("data-count")).toBe("3")
    expect(opener()!.textContent).toContain("3 iş")
    expect(panel()!.textContent).toContain("Da Vinci bu səhifədə")
    expect(jobs()).toEqual(["bill-file", "bank-statement"])
    expect(panel()!.textContent).toContain("Təchizatçı hesabını fayldan oxu")
    expect(panel()!.textContent).toContain("PDF və ya şəkil → yoxlamağınız üçün qaralama.")
    // it says that it changes nothing by itself
    expect(panel()!.textContent).toContain("Da Vinci özü heç nə dəyişmir")
    expect(panel()!.textContent).toContain("«Hansı hesab-fakturaların ödəniş vaxtı keçib?»")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("opening a job is going to the screen that does it", async () => {
    await open()
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-job="bill-file"]')!.click() })
    expect(state.pushed).toEqual(["/finance?tab=payables&job=bill-file"])
    // the window closes: the screen is what the person looks at now
    expect(panel()).toBeNull()
  })

  it("puts the page's own job first", async () => {
    state.search = "tab=bank"
    await open()
    expect(jobs()).toEqual(["bank-statement", "bill-file"])
  })

  it("the question goes to the Da Vinci conversation — the example or the person's own", async () => {
    state.path = "/deals"
    await open()
    expect(jobs()).toEqual([])
    expect(panel()!.textContent).toContain("Bu səhifədə faylla iş yoxdur")
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="page-jobs-example"]')!.click() })
    expect(asked).toEqual(["Hansı sövdələşmələr ilişib?"])

    await act(async () => { opener()!.click() })
    const field = document.getElementById("page-jobs-ask") as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "  Ən böyük sövdələşmə hansıdır?  ")
      field.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="page-jobs-ask"]')!.click() })
    expect(asked).toEqual(["Hansı sövdələşmələr ilişib?", "Ən böyük sövdələşmə hansıdır?"])
    // an empty question is not sent
    await act(async () => { opener()!.click() })
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="page-jobs-ask"]')!.click() })
    expect(asked).toHaveLength(2)
  })

  it("offers a job only to someone its own screen lets in", async () => {
    // a salesperson does not enter bills: on «Finance» there is only the question
    state.user.role = "sales"
    await open()
    expect(jobs()).toEqual([])
    expect(opener()!.getAttribute("data-count")).toBe("1")
    await act(async () => { root.unmount() })
    root = createRoot(container)

    // a manager makes templates, but «Our requisites» are the administrator's
    state.user.role = "manager"
    state.path = "/contracts"
    await open()
    expect(jobs()).toEqual(["template-word"])
    await act(async () => { root.unmount() })
    root = createRoot(container)

    // the price list is pasted by an administrator, on an organization that has the AI agent
    state.path = "/inbox/ai-agent"
    await open()
    expect(jobs()).toEqual([])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    state.user.role = "admin"
    await open()
    expect(jobs()).toEqual(["price-list"])
  })

  it("an organization without the module is not offered its jobs, and without Da Vinci — no question", async () => {
    state.user.modules = { ...ALL, finance: false }
    await open()
    expect(jobs()).toEqual([])
    await act(async () => { root.unmount() })
    root = createRoot(container)

    state.user.modules = { ...ALL, ai: false }
    await open()
    expect(jobs()).toEqual(["bill-file", "bank-statement"])
    expect(opener()!.getAttribute("data-count")).toBe("2")
    expect(document.getElementById("page-jobs-ask")).toBeNull()
  })

  it("is not there at all when it has nothing to offer", async () => {
    state.user.modules = { ...ALL, ai: false }
    state.path = "/deals"
    await show()
    expect(opener()).toBeNull()
    expect(container.innerHTML).toBe("")
  })

  it("speaks the reader's language", async () => {
    state.locale = "ru"
    await open()
    expect(opener()!.textContent).toContain("дел: 3")
    expect(panel()!.textContent).toContain("Прочитать счёт поставщика из файла")
    expect(panel()!.textContent).toContain("«У каких счетов прошёл срок оплаты?»")
  })
})
