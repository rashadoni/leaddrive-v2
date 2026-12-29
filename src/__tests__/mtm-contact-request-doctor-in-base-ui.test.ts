// @vitest-environment jsdom
/**
 * A new-doctor request for a doctor the base already has.
 *
 * Owner, 2026-12-24, from a picture: «Təsdiq et» on «Aysel Misal» answered a
 * red English «A matching contact already exists: Aysel Misal» — and the
 * card said nothing else, so the request could only be refused. She was
 * another agent's doctor, whom the asking agent cannot see in his app.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toastError = vi.fn()
const toastSuccess = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (...args: unknown[]) => toastError(...args), success: (...args: unknown[]) => toastSuccess(...args) } }))
vi.mock("next-intl", () => ({ useLocale: () => "az", useTranslations: () => Object.assign((key: string) => key, { has: () => false }) }))

import { ContactCreateRequestQueue } from "@/components/mtm/contact-create-request-queue"

let root: Root
let container: HTMLDivElement
const fetchMock = vi.fn()

const doctor = {
  id: "doctor-1",
  displayName: "Aysel Misal",
  specialtyName: "Oftalmoloq",
  exact: true,
  reasons: ["NAME"],
  clinics: ["Universal Hospital"],
  agents: ["Güllü Misal"],
}
const request = (matches: unknown[]) => ({
  id: "r-1",
  displayName: "Aysel Misal",
  specialtyName: "Oftalmoloq",
  clinicName: "Nümunə Klinikası",
  requestedByAgent: { id: "a-1", name: "Elnur Misal" },
  matches,
})
const answer = (status: number, body: unknown) => ({ status, ok: status < 400, json: async () => body })

async function open(matches: unknown[]) {
  fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { requests: [request(matches)] } }))
  await act(async () => { root.render(createElement(ContactCreateRequestQueue, { openOnArrival: true })) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  return document.querySelector<HTMLElement>('[data-testid="mtm-contact-create-requests"]')!
}
const button = (queue: HTMLElement, text: string) =>
  [...queue.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.includes(text))
const sentBody = () => JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  toastError.mockReset()
  toastSuccess.mockReset()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("a request for a doctor the base already has", () => {
  it("names the doctor, where she works and whose she is, and attaches the agent to her", async () => {
    const queue = await open([doctor])
    const box = queue.querySelector('[data-testid="mtm-contact-request-matches"]')
    expect(box?.textContent).toContain("Bu həkim bazada artıq var")
    expect(box?.textContent).toContain("İşləyir: Universal Hospital")
    expect(box?.textContent).toContain("Agentlər: Güllü Misal")
    // No plain «Təsdiq et» that the server would refuse.
    expect(button(queue, "Təsdiq et")).toBeUndefined()

    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { status: "APPROVED" } }))
    await act(async () => { button(queue, "Bu odur — agentə bağla")?.click() })
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/v1/mtm/contact-create-requests/r-1/decision")
    expect(sentBody()).toMatchObject({ decision: "APPROVED", existingContactId: "doctor-1" })
    expect(toastSuccess).toHaveBeenCalledWith("Agent bazadakı həkimə bağlandı")
  })

  // Owner 2026-12-24: «если есть 2 врача с одним и тем же именем и фамилией,
  // мы будем туда добавлять отчество».
  it("asks the new doctor's patronymic when the manager says she is someone else", async () => {
    const queue = await open([doctor])
    await act(async () => { button(queue, "Başqa həkimdir — yenisini yarat")?.click() })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(queue.querySelector('[data-testid="mtm-contact-request-patronymic"]')?.textContent).toContain("Ata adı")
    const create = queue.querySelector<HTMLButtonElement>('[data-testid="mtm-contact-request-create"]')!
    expect(create.disabled).toBe(true)

    const input = queue.querySelector<HTMLInputElement>('[data-testid="mtm-contact-request-patronymic-input"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Vüqar qızı")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { status: "APPROVED" } }))
    await act(async () => { create.click() })
    expect(sentBody()).toMatchObject({ decision: "APPROVED", newDoctor: true, middleName: "Vüqar qızı" })
    expect(toastSuccess).toHaveBeenCalledWith("Həkim əlavə edildi")
  })

  it("says the refusal in Azerbaijani and shows the doctor when the base got her after the card was loaded", async () => {
    const queue = await open([])
    fetchMock.mockResolvedValueOnce(answer(409, {
      error: "A matching contact already exists",
      code: "MTM_CONTACT_CREATE_DUPLICATE",
      duplicateCandidates: [doctor],
    }))
    await act(async () => { button(queue, "Təsdiq et")?.click() })
    expect(toastError).toHaveBeenCalledWith("Bu həkim bazada artıq var — aşağıda onun olub-olmadığını seçin.")
    expect(toastError.mock.calls.flat().join(" ")).not.toContain("matching contact")
    expect(queue.querySelector('[data-testid="mtm-contact-request-matches"]')?.textContent).toContain("Universal Hospital")
    expect(button(queue, "Bu odur — agentə bağla")).toBeDefined()
  })

  it("keeps «Təsdiq et» beside a namesake of another specialty", async () => {
    const queue = await open([{ ...doctor, specialtyName: "Qastroenteroloq", exact: false }])
    expect(queue.textContent).toContain("Bazada oxşar həkim")
    expect(button(queue, "Təsdiq et")).toBeDefined()
    expect(button(queue, "Bu odur — agentə bağla")).toBeDefined()
  })
})

// Zeytun via the owner, 2026-12-29: the manager corrects the agent's words before deciding.
describe("correcting a new-doctor request before the decision", () => {
  it("writes the corrected name into the request and reads the card again, sending only what changed", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { requests: [{ ...request([]), updatedAt: "2026-12-29T08:00:00.000Z" }] } }))
    await act(async () => { root.render(createElement(ContactCreateRequestQueue, { openOnArrival: true })) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    const queue = document.querySelector<HTMLElement>('[data-testid="mtm-contact-create-requests"]')!
    await act(async () => { queue.querySelector<HTMLButtonElement>('[data-testid="mtm-contact-request-edit-open"]')!.click() })
    const name = queue.querySelector<HTMLInputElement>('[data-testid="mtm-contact-request-edit-displayName"]')!
    expect(name.value).toBe("Aysel Misal")
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      setter.call(name, "Aysel Misalova")
      name.dispatchEvent(new Event("input", { bubbles: true }))
    })
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: {}, changes: [] }))
    fetchMock.mockResolvedValueOnce(answer(200, { success: true, data: { requests: [{ ...request([]), displayName: "Aysel Misalova", updatedAt: "2026-12-29T08:05:00.000Z" }] } }))
    await act(async () => { queue.querySelector<HTMLButtonElement>('[data-testid="mtm-contact-request-edit-save"]')!.click() })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    const saved = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/review-edit"))!
    expect(saved[1].method).toBe("PATCH")
    expect(JSON.parse(String(saved[1].body))).toEqual({ expectedUpdatedAt: "2026-12-29T08:00:00.000Z", displayName: "Aysel Misalova" })
    expect(queue.textContent).toContain("Aysel Misalova")
    expect(queue.querySelector('[data-testid="mtm-contact-request-edit"]')).toBeNull()
  })
})
