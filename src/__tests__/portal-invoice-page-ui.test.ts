// @vitest-environment jsdom
/**
 * The invoice a customer opens from its link (owner 2026-12-28, docs/mockups/invoice-page — «Давай, строй»): the details of a
 * transfer copied one by one, «we have paid», «we will pay on this day» and a question — each kept, shown back and changed —
 * and the PDF. On the real page with the real words.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

const returned = vi.hoisted(() => ({ payment: "" }))
vi.mock("next/navigation", () => ({ useParams: () => ({ token: "t-1" }), useSearchParams: () => new URLSearchParams(returned.payment ? { payment: returned.payment } : {}) }))
import Page from "@/app/portal/invoice/[token]/page"
import { customerInvoicePage, type PageCase } from "./fixtures/customer-invoice-page"

const WORDS = { az, ru, en }
let host: HTMLElement, root: Root, world: ReturnType<typeof customerInvoicePage>, clip: string[]
const text = () => (host.textContent ?? "").replace(/\u00a0/g, " ")
const T = (id: string) => host.querySelector<HTMLElement>(`[data-testid='${id}']`)
const button = (label: string) => [...host.querySelectorAll<HTMLElement>("button, a")].find((one) => one.textContent?.trim() === label)
const press = async (one: HTMLElement | null | undefined) => { expect(one).toBeTruthy(); await act(async () => { one!.click() }) }
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value)
  field.dispatchEvent(new Event("input", { bubbles: true }))
})
const open = async (kind: PageCase = "wait", language: keyof typeof WORDS = "az", over: Parameters<typeof customerInvoicePage>[1] = {}) => {
  world = customerInvoicePage(kind, over)
  await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: language, messages: WORDS[language], timeZone: "Asia/Baku" } as never, createElement(Page))) })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  returned.payment = ""
  clip = []
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { clip.push(value) } } })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { status, body } = world.answer(init?.method ?? "GET", new URL(String(input), "http://localhost").pathname, init?.body instanceof FormData ? init.body : null)
    return Response.json(body, { status })
  }))
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() })

describe("what is owed and how to pay it", () => {
  it("says the sum, the last day and what is left; the sheet stands beside", async () => {
    await open()
    expect(T("invoice-due")!.textContent!.replace(/\u00a0/g, " ")).toBe("Ödəniləcək2 360,00 ₼Son gün 12 yanvar, 15 gün qalıb")
    expect(text()).toContain("«Sahil Kafe» MMC üçün hesab")
    expect(T("invoice-sheet")!.textContent).toContain("Proqramın quraşdırılması")
    expect(T("pay-by-card")).toBeNull()
  })

  it.each([
    ["late", "6 gün gecikir"], ["part", "Ödənilib 1 000,00 ₼Hesab 2 360,00 ₼"], ["bare", "Son gün yazılmayıb"], ["cancelled", "Bu hesabı ödəmək lazım deyil."], ["paid", "2 360,00 ₼, 28 dekabr. Təşəkkür edirik!"],
  ] as const)("%s: %s", async (kind, said) => {
    await open(kind)
    expect(T("invoice-due")!.textContent!.replace(/\u00a0/g, " ")).toContain(said)
    // Nothing is asked for on an invoice that is over.
    expect(!!T("invoice-ways")).toBe(kind !== "paid" && kind !== "cancelled")
    expect(!!T("invoice-tell")).toBe(kind !== "paid" && kind !== "cancelled")
  })

  it("a press copies a detail the way a bank's form takes it, and all of them at once", async () => {
    await open()
    expect(T("copy-account")!.textContent).toContain("AZ00 NMBK 0000 0000 0019 4400 0123")
    await press(T("copy-account"))
    expect(T("copy-account")!.textContent).toContain("Köçürüldü")
    await press(T("copy-amount"))
    await press(T("copy-purpose"))
    expect(clip).toEqual(["AZ00NMBK00000000001944000123", "2360.00", "INV-2026-00141 nömrəli hesab üzrə ödəniş"])
    await press(T("copy-all"))
    expect(clip[3].split("\n")).toEqual(["«Nümunə Servis» MMC", "VÖEN: 1701234561", "IBAN: AZ00NMBK00000000001944000123", "Bank: Nümunə Bank ASC", "Bankın kodu: 505999", "Məbləğ: 2360.00 AZN", "Təyinat: INV-2026-00141 nömrəli hesab üzrə ödəniş"])
  })

  it("a browser that gives no clipboard shows the text to take by hand", async () => {
    await open()
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined })
    await press(T("copy-voen"))
    expect(host.querySelector("[role='alert']")!.textContent).toBe("Özünüz köçürün: 1701234561")
  })

  it("a company without bank details is named with its phone, not with an empty list", async () => {
    await open("bare")
    expect(T("copy-all")).toBeNull()
    expect(text()).toContain("Onları «Nümunə Servis» MMC şirkətindən soruşun: +994 12 555 01 10.")
  })

  it("by card: the bank that does not answer is said in words", async () => {
    await open("wait", "az", { card: true })
    expect(T("pay-by-card")!.textContent!.replace(/\u00a0/g, " ")).toBe("Kartla ödə, 2 360,00 ₼")
    await press(T("pay-by-card"))
    expect(text()).toContain(az.onlinePayment.bankError)
  })

  it("back from the bank unpaid, the page says so; a paid invoice says it by itself", async () => {
    returned.payment = "failed"
    await open("wait", "az", { card: true })
    expect(text()).toContain(az.onlinePayment.paymentFailed)
    await open("paid")
    act(() => root.unmount())
    root = createRoot(host)
    await open("paid")
    expect(text()).not.toContain(az.onlinePayment.paymentFailed)
  })

  it.each(["wait", "paid", "cancelled"] as const)("%s: the PDF is one press, in the language of the page", async (kind) => {
    await open(kind, "ru")
    expect(host.querySelectorAll("[data-testid='invoice-pdf']")).toHaveLength(1)
    expect(T("invoice-pdf")!.textContent).toBe("Скачать PDF")
    expect(T("invoice-pdf")!.getAttribute("href")).toBe("/api/v1/public/invoices/t-1/pdf?lang=ru")
  })

  it("the page has its three languages, and the one it is read in is marked", async () => {
    await open("wait", "en")
    const links = [...host.querySelectorAll("nav a")]
    expect(links.map((one) => [one.textContent, one.getAttribute("href"), one.getAttribute("aria-current")])).toEqual([["az", "/portal/invoice/t-1?lang=az", null], ["ru", "/portal/invoice/t-1?lang=ru", null], ["en", "/portal/invoice/t-1?lang=en", "true"]])
    expect(text()).toContain("Due 12 January, 15 days left")
  })
})

describe("what the customer says", () => {
  it("«we have paid»: the day and the payment order go; the details of payment leave the page; it can be taken back", async () => {
    await open()
    await press(T("say-paid"))
    await press(button("Dünən"))
    const picker = T("invoice-answer-file") as HTMLInputElement
    Object.defineProperty(picker, "files", { configurable: true, value: [new File(["%PDF-1.4"], "tapsiriq-28-12.pdf", { type: "application/pdf" })] })
    await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })) })
    expect(text()).toContain("tapsiriq-28-12.pdf")
    await press(T("invoice-tell-send"))
    expect(world.sent).toEqual([{ method: "POST", path: "/api/v1/public/invoices/t-1/answers", body: { kind: "paid", day: "2026-12-27", file: "tapsiriq-28-12.pdf" } }])
    expect(T("invoice-said")!.textContent).toContain("Ödədiyinizi yazmısınız: 27 dekabr.")
    expect(T("invoice-said")!.textContent).toContain("Əlavə edilib: tapsiriq-28-12.pdf")
    expect(T("invoice-ways")).toBeNull()
    expect(T("invoice-tell")).toBeNull()

    await press(T("invoice-said-change"))
    expect(world.sent[1].method).toBe("DELETE")
    expect(T("say-paid")!.getAttribute("aria-pressed")).toBe("true")
    expect(T("invoice-ways")).not.toBeNull()
  })

  it("«the money has not come» is answered on the page, and one may write again", async () => {
    await open()
    await press(T("say-paid"))
    await press(T("invoice-tell-send"))
    world.reply("Pul hələ görünmür.")
    act(() => root.unmount())
    root = createRoot(host)
    await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" } as never, createElement(Page))) })
    expect(T("invoice-said")!.textContent).toContain("Pul hələ görünmür.")
    expect(T("invoice-ways")).not.toBeNull()
    await press(button("Yenidən yaz"))
    await press(T("invoice-tell-send"))
    expect(world.sent.at(-1)!.body).toEqual({ kind: "paid", day: "2026-12-28" })
    expect(T("invoice-said")!.textContent).toContain("Təşəkkür edirik, yazdıq")
  })

  it("«we will pay later»: a day of three or another one; the page expects it and still says how to pay", async () => {
    await open()
    await press(T("say-later"))
    expect(["31 dekabr", "4 yanvar", "11 yanvar"].every((label) => !!button(label))).toBe(true)
    await press(button("Başqa gün"))
    await type(host.querySelector<HTMLInputElement>("input[type='date']")!, "2027-01-20")
    await press(T("invoice-tell-send"))
    expect(world.sent[0].body).toEqual({ kind: "later", day: "2027-01-20" })
    expect(T("invoice-said")!.textContent).toContain("Ödənişi gözləyirik: 20 yanvar")
    expect(T("invoice-ways")).not.toBeNull()
  })

  it("a question: an empty one is not sent; it stands on the page and then has its answer", async () => {
    await open("wait", "ru")
    await press(T("say-question"))
    await press(T("invoice-tell-send"))
    expect(world.sent).toHaveLength(0)
    expect(host.querySelector("[role='alert']")!.textContent).toBe("Напишите вопрос.")
    await type(host.querySelector("textarea")!, "Сумма не сходится с актом.")
    await press(T("invoice-tell-send"))
    expect(T("invoice-questions")!.textContent).toContain("Сумма не сходится с актом.")
    expect(T("invoice-questions")!.textContent).toContain("Ответ придёт и на эту страницу, и на вашу почту.")
    // The money may still be told of.
    expect(T("say-paid")).not.toBeNull()
  })

  it("a paid invoice keeps its questions and may be asked about once more", async () => {
    world = customerInvoicePage("paid")
    await open("paid")
    expect(T("invoice-questions")).toBeNull()
    world.answer("POST", "/x", (() => { const form = new FormData(); form.set("kind", "question"); form.set("text", "Akt lazımdır"); return form })())
    world.reply("Göndərdik.")
    act(() => root.unmount())
    root = createRoot(host)
    await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" } as never, createElement(Page))) })
    expect(T("invoice-questions")!.textContent).toContain("Göndərdik.")
    await press(button("Yenə yaz"))
    expect(host.querySelector("textarea")).not.toBeNull()
    expect(T("say-paid")).toBeNull()
  })

  it.each([["TOO_MANY", 429], ["NOT_OPEN", 409], ["FILE_TYPE", 400], ["SOMETHING", 500]] as const)("a refusal %s is said in words, and what was typed stays", async (code, status) => {
    await open()
    world.refuse = { status, code }
    await press(T("say-question"))
    await type(host.querySelector("textarea")!, "Sual")
    await press(T("invoice-tell-send"))
    const refused = az.invoicePage.refused as Record<string, string>
    expect(host.querySelector("[role='alert']")!.textContent).toBe(refused[code] ?? refused.other)
    expect(host.querySelector("textarea")!.value).toBe("Sual")
  })

  it("a file larger than 8 MB is refused before it is sent", async () => {
    await open()
    await press(T("say-paid"))
    const picker = T("invoice-answer-file") as HTMLInputElement
    const heavy = new File(["x"], "foto.jpg", { type: "image/jpeg" })
    Object.defineProperty(heavy, "size", { value: 9 * 1024 * 1024 })
    Object.defineProperty(picker, "files", { configurable: true, value: [heavy] })
    await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })) })
    expect(host.querySelector("[role='alert']")!.textContent).toBe(az.invoicePage.refused.FILE_SIZE)
    expect(text()).not.toContain("foto.jpg")
  })
})

it("a link of no invoice says so and offers nothing", async () => {
  world = customerInvoicePage()
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Not found" }, { status: 404 })))
  await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" } as never, createElement(Page))) })
  expect(text()).toContain("Hesab tapılmadı")
  expect(host.querySelectorAll("button")).toHaveLength(0)
})
