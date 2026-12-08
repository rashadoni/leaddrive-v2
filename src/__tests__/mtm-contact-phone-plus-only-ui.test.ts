// @vitest-environment jsdom
/**
 * A doctor's numbers are typed as «+» and digits only (owner, 2026-12-07: «в карточке набор
 * номера … только номера начиная с +» — «и врача и агенты»). The agent card already worked so;
 * these are the doctor's cards: «Новый врач» and «Изменить врача», all eight number fields.
 *
 * The real dialogs, rendered with the Russian copy; only the network is stubbed.
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { isFullPhone } from "@/components/ui/phone-input"

type Catalog = { [key: string]: string | Catalog }
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8")) as Catalog

function message(namespace: string, key: string, values: Record<string, string | number> = {}): string {
  let node: string | Catalog | undefined = ru[namespace]
  for (const part of key.split(".")) node = typeof node === "object" ? node[part] : undefined
  if (typeof node !== "string") return `${namespace}.${key}`
  return node.replace(/\{(\w+)\}/g, (placeholder, name: string) => (name in values ? String(values[name]) : placeholder))
}

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: (namespace: string) => (key: string, values?: Record<string, string | number>) =>
    message(namespace, key, values),
}))

vi.mock("@/components/ui/dialog", () => {
  const pass = ({ children }: { children?: ReactNode }) => createElement("div", null, children)
  return {
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) => (open ? createElement("div", null, children) : null),
    DialogContent: pass,
    DialogHeader: pass,
    DialogTitle: ({ children }: { children?: ReactNode }) => createElement("h2", null, children),
    DialogDescription: pass,
    DialogFooter: pass,
  }
})

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { MtmContactEditDialog, type EditableMtmContact } from "@/components/mtm/contact-edit-dialog"
import { MtmContactCreateDialog } from "@/components/mtm/contact-create-dialog"
import { MtmContactWorkplaceDialog, type EditableMtmWorkplace } from "@/components/mtm/contact-workplace-dialog"

const PHONE_INPUTS = [
  "contact-phone",
  "contact-mobile-phone",
  "contact-work-phone",
  "contact-home-phone",
  "contact-messenger-phone",
  "contact-viber-phone",
  "contact-whatsapp-phone",
  "contact-telegram-phone",
]

function doctor(overrides: Partial<EditableMtmContact> = {}): EditableMtmContact {
  return {
    id: "doctor-1", updatedAt: "2026-12-01T10:00:00.000Z", externalCode: null,
    firstName: "Aynur", lastName: "Məmmədova", middleName: null, type: "DOCTOR",
    specialtyCode: null, specialtyName: null, qualificationCategory: null, profile: null,
    category: "A", status: "ACTIVE", birthDate: null, gender: null, email: null,
    phone: null, messengerPhone: null, workPhone: null, homePhone: null, mobilePhone: null,
    viberPhone: null, whatsappPhone: null, telegramPhone: null,
    postalCode: null, addressRegion: null, addressLocality: null, addressDistrict: null, addressStreet: null,
    productCategory: null, verificationStatus: "UNVERIFIED", consentStatus: "UNKNOWN",
    contactPreference: null, notes: null,
    ...overrides,
  } as EditableMtmContact
}

let container: HTMLDivElement
let root: Root
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } }))
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const field = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!

/** Types the way a browser does: the input's value changes, then React hears «input». */
function type(id: string, text: string) {
  const input = field(id)
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  for (const char of text) {
    act(() => {
      setValue.call(input, input.value + char)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
}

async function submit() {
  const form = container.querySelector("form")!
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  })
}

function renderEdit(contact: EditableMtmContact) {
  act(() => {
    root.render(createElement(MtmContactEditDialog, {
      open: true, onOpenChange: () => {}, contact, canManage: true, canRequestChanges: false,
      requiredFields: [], onSaved: () => {},
    }))
  })
}

const saves = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/v1/mtm/contacts/doctor-1"))

// Since 2026-12-08 every number field has its country beside it — Azerbaijan
// first — and takes the number's own digits.
describe("a doctor's number is its country and digits", () => {
  it("every number field of «Изменить врача» drops letters, spaces, brackets and dashes as they are typed", () => {
    renderEdit(doctor())
    for (const id of PHONE_INPUTS) {
      expect(field(id), id).toBeTruthy()
      type(id, "abc 50 (12)-3")
      expect(field(id).value, id).toBe("50123")
    }
  })

  it("the country code typed again, a home «0» and «00» are dropped", async () => {
    renderEdit(doctor())
    type("contact-mobile-phone", "994 50 123 45 67")
    expect(field("contact-mobile-phone").value).toBe("501234567")
    type("contact-work-phone", "00994121234567")
    expect(field("contact-work-phone").value).toBe("121234567")
    type("contact-whatsapp-phone", "055 123 45 67")
    expect(field("contact-whatsapp-phone").value).toBe("551234567")
    await submit()
    const body = JSON.parse(String(saves()[0][1]?.body)) as Record<string, unknown>
    expect(body).toMatchObject({ mobilePhone: "+994501234567", workPhone: "+994121234567", whatsappPhone: "+994551234567" })
  })

  it("a number too short to be one is refused by name, and nothing is saved", async () => {
    renderEdit(doctor())
    type("contact-whatsapp-phone", "+994 50")
    await submit()
    expect(container.textContent).toContain(message("mtmContactEdit", "phoneInvalid", { field: "WhatsApp" }))
    expect(saves()).toHaveLength(0)
  })

  it("only the number typed now is saved; an older number nobody touched stays as it was", async () => {
    renderEdit(doctor({ workPhone: "012 345 67 89" }))
    expect(field("contact-work-phone").value).toBe("012 345 67 89")
    type("contact-mobile-phone", "+994 50 123 45 67")
    await submit()
    expect(saves()).toHaveLength(1)
    const body = JSON.parse(String(saves()[0][1]?.body)) as Record<string, unknown>
    expect(body.mobilePhone).toBe("+994501234567")
    expect("workPhone" in body).toBe(false)
  })
})

describe("«Новый врач»", () => {
  it("the number field takes «+» and digits only", async () => {
    act(() => {
      root.render(createElement(MtmContactCreateDialog, { open: true, onOpenChange: () => {}, onCreated: () => {} }))
    })
    await act(async () => {})
    type("contact-create-phone", "abc 050-12 x")
    expect(field("contact-create-phone").value).toBe("5012")
  })
})

describe("a doctor's workplace", () => {
  const workplace = (phone: string | null): EditableMtmWorkplace => ({
    id: "workplace-1", customerId: "clinic-1", jobTitle: null, department: null, room: null, phone,
    isPrimary: true, startedOn: null, endedOn: null, updatedAt: "2026-12-01T10:00:00.000Z",
    customer: { id: "clinic-1", code: null, name: "Klinika", address: null, city: null, district: null },
  })
  const renderWorkplace = (phone: string | null) => act(() => {
    root.render(createElement(MtmContactWorkplaceDialog, {
      open: true, onOpenChange: () => {}, contactId: "doctor-1", contactUpdatedAt: "2026-12-01T10:00:00.000Z",
      workplace: workplace(phone), canManage: true, canRequestChanges: false, onSaved: () => {},
    }))
  })
  const workplaceSaves = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/workplaces"))

  it("takes «+» and digits only, and refuses a number too short before anything is sent", async () => {
    renderWorkplace(null)
    type("workplace-phone", "abc 12-34")
    expect(field("workplace-phone").value).toBe("1234")
    await submit()
    expect(container.textContent).toContain(message("mtmContactWorkplace", "phoneInvalid"))
    expect(workplaceSaves()).toHaveLength(0)
  })

  it("an older number nobody touched does not stop the save", async () => {
    renderWorkplace("012 345 67 89")
    await submit()
    expect(container.textContent).not.toContain(message("mtmContactWorkplace", "phoneInvalid"))
    expect(workplaceSaves()).toHaveLength(1)
  })
})

describe("isFullPhone", () => {
  it("is «+», a country code that is not 0, and as many digits as that country's numbers have", () => {
    expect(isFullPhone("+994501234567")).toBe(true)
    // One digit short or long for Azerbaijan (the owner's card, 2026-12-08).
    expect(isFullPhone("+99477320100")).toBe(false)
    expect(isFullPhone("+9945012345678")).toBe(false)
    expect(isFullPhone("+12025550123")).toBe(true)
    expect(isFullPhone("+1234567")).toBe(false)
    // A code we do not list keeps the general rule: 7–15 digits in all.
    expect(isFullPhone("+3712345678")).toBe(true)
    expect(isFullPhone("+123456")).toBe(false)
    expect(isFullPhone("+0501234567")).toBe(false)
    expect(isFullPhone("994501234567")).toBe(false)
    expect(isFullPhone("+994 50 123 45 67")).toBe(false)
  })
})
