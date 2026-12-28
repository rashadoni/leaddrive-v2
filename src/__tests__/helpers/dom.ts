import { act, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"

/** The few moves a screen test needs — draw, find, press, type — on the real React in jsdom, without a library for them. */
const drawn: { root: Root; box: HTMLElement }[] = []

export function render(tree: ReactElement) {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const box = document.body.appendChild(document.createElement("div"))
  const root = createRoot(box)
  drawn.push({ root, box })
  act(() => root.render(tree))
}

export function cleanup() {
  for (const { root, box } of drawn.splice(0)) {
    act(() => root.unmount())
    box.remove()
  }
}

const TAGS: Record<string, string> = { button: "button, [role=button]", textbox: "textarea, input:not([type]), input[type=text], [role=textbox]" }
const nameOf = (element: HTMLElement) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim()
const all = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)]
/** One element, or the test says how many there were: a missing one must not read as «nothing happened». */
function one<T extends HTMLElement>(found: HTMLElement[], what: string): T {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`)
  return found[0] as T
}
const byRole = (role: string, name?: string) => all(TAGS[role] ?? `[role=${role}]`).filter((element) => name === undefined || nameOf(element) === name)

export const screen = {
  queryByTestId: <T extends HTMLElement = HTMLElement>(id: string) => document.body.querySelector<T>(`[data-testid="${id}"]`),
  getByTestId: <T extends HTMLElement = HTMLElement>(id: string) => one<T>(all(`[data-testid="${id}"]`), id),
  queryAllByRole: (role: string) => byRole(role),
  getAllByRole: (role: string) => {
    const found = byRole(role)
    if (!found.length) throw new Error(`expected a ${role}, found none`)
    return found
  },
  getByRole: <T extends HTMLElement = HTMLElement>(role: string, options?: { name?: string }) => one<T>(byRole(role, options?.name), `${role} ${options?.name ?? ""}`),
  getByText: (text: string) => one(all("*").filter((element) => [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join("").trim() === text), `«${text}»`),
}

export const fireEvent = {
  click: (element: HTMLElement) => act(() => element.click()),
  change: (element: HTMLElement, { target }: { target: { value: string } }) => act(() => {
    // React listens to the native setter, so the value goes through it.
    const kind = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(element, target.value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  }),
  keyDown: (element: HTMLElement, { key }: { key: string }) => act(() => { element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })) }),
}

/** Lets what a press started finish, until the check holds. */
export async function waitFor(check: () => void) {
  for (let left = 50; ; left--) {
    try { return check() } catch (error) {
      if (!left) throw error
      await act(async () => { await new Promise((done) => setTimeout(done, 10)) })
    }
  }
}
