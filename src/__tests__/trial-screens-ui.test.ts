// @vitest-environment jsdom
// A company's trial on the screen (owner 2026-12-22, mockup docs/mockups/trial-and-pos — «Давай»): the sign-up page's
// three steps, the header's «Sınaq · N gün qalıb» and the line from three days before the end, the page where a plan
// is chosen (running and over), and the owner's row per trial. Real components, real words of the three languages;
// the server is a stand-in that answers what the routes answer (trial-signup-postgres holds the routes themselves).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"

const state = vi.hoisted(() => ({ locale: "az" as "az" | "ru" | "en", trialEndsAt: null as string | null, role: "admin" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const all = {
    az: (await import("../../messages/az.json")).default,
    ru: (await import("../../messages/ru.json")).default,
    en: (await import("../../messages/en.json")).default,
  }
  return {
    ...actual,
    useLocale: () => state.locale,
    useTranslations: (namespace: string) => actual.createTranslator({ locale: state.locale, messages: all[state.locale] as never, namespace: namespace as never }),
  }
})
const signedOut = vi.hoisted(() => ({ calls: 0 }))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role, ...(state.trialEndsAt ? { trialEndsAt: state.trialEndsAt } : {}) } }, status: "authenticated" }),
  signOut: vi.fn(async () => { signedOut.calls += 1 }),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...rest }, children),
}))
const router = vi.hoisted(() => ({ refreshed: 0 }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => { router.refreshed += 1 }, push: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
const entry = vi.hoisted(() => ({ signIns: [] as Array<Record<string, unknown>>, signInOk: true, entered: 0 }))
vi.mock("@/lib/auth-signin", () => ({
  signIn: vi.fn(async (_provider: string, options: Record<string, unknown>) => { entry.signIns.push(options); return entry.signInOk ? { ok: true, error: null } : { ok: false, error: "CredentialsSignin" } }),
}))
vi.mock("@/lib/enter-signed-in-app", () => ({ enterSignedInApp: () => { entry.entered += 1 } }))
const CHECK = { salt: "a".repeat(24), issuedAt: 1, challenge: "b".repeat(64), maxNumber: 100000, signature: "c".repeat(64), number: 7 }
vi.mock("@/lib/demo-center/form-challenge-client", () => ({ prepareDemoFormSolution: vi.fn(async () => CHECK) }))

import { StartView } from "@/components/trial/start-view"
import { TrialChip, TrialStrip } from "@/components/trial/trial-chip"
import { TrialPlansView } from "@/components/trial/trial-plans-view"
import { TrialsCard } from "@/app/admin/tenants/trials-card"
import type { OwnerTrialRow } from "@/lib/trial/owner-trials"

const DAY = 24 * 60 * 60_000
/** What the invented person types as their password: long enough, a letter and a digit. */
const CHOSEN = "numune-parol-2027" // gitleaks:allow — a made-up password of a made-up person, used only by this test
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
let sent: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = []
/** What the stand-in server answers next, by path. */
let answers: Record<string, () => Response> = {}

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  state.locale = "az"
  state.trialEndsAt = null
  state.role = "admin"
  sent = []
  answers = {}
  entry.signIns = []
  entry.signInOk = true
  entry.entered = 0
  router.refreshed = 0
  signedOut.calls = 0
  window.localStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null })
    const answer = answers[url.split("?")[0]]
    if (!answer) throw new Error(`unexpected request ${method} ${url}`)
    return answer()
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
async function show(node: ReactNode) {
  await act(async () => { root.render(node) })
  await settle()
}
const by = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const all = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)]
const click = async (target: string | HTMLElement) => { await act(async () => { (typeof target === "string" ? by(target)! : target).click() }); await settle() }
async function type(testId: string, value: string) {
  const element = by(testId) as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const posts = (path: string) => sent.filter((one) => one.method === "POST" && one.url === path).map((one) => one.body!)

/* ─── /start ─────────────────────────────────────────────────────────── */

const CODE = "/api/v1/public/trial/code"
const VERIFY = "/api/v1/public/trial/verify"
const ASK_OWNER = "/api/v1/public/trial/ask"
const FINISH = "/api/v1/public/trial/finish"
const COMPANY = "/api/v1/public/company-check"
const VOEN = "9900000001"
const found = (state: string, name: string | null) => () => json({ success: true, state, name })
async function fillCompany() {
  answers[COMPANY] ??= found("active", "«Nümunə Ticarət» MMC")
  await type("start-voen", VOEN)
  await settle()
  await type("start-name", "Aysel Məmmədova")
  await type("start-phone", "050 000 00 01")
  if (!(by("start-no-copy") as HTMLInputElement).checked) await click("start-no-copy")
}
const sentCode = () => json({ success: true, sentTo: "+994 50 ••• •• 01", expiresInSeconds: 600, resendInSeconds: 60 })

describe("the sign-up page", () => {
  it("says what is promised, in the person's language, and that every request is looked at", async () => {
    await show(createElement(StartView))
    expect(container.querySelector("h1")!.textContent).toBe("14 gün pulsuz. Kart lazım deyil.")
    expect(container.textContent).toContain("VÖEN-i və WhatsApp nömrənizi yazın. Sorğuya baxıb girişi açırıq, cavab e-poçtunuza gəlir.")
    expect(container.textContent).toContain("14 gündən sonra heç nə silinmir")
    expect(container.textContent).toContain("Məlumatlar daha 30 gün saxlanılır")
    expect([...container.querySelectorAll(".tr-steps li b")].map((step) => step.textContent)).toEqual(["Şirkət", "Kod", "E-poçt"])
    expect(container.querySelector('.tr-steps [aria-current="step"]')!.textContent).toBe("1Şirkət")
    expect(by("start-send")!.textContent).toBe("Kodu göndər")
    // The switch is a link per language, the current one marked.
    expect([...container.querySelectorAll(".tr-lang a")].map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
      ["AZ", "/start?lang=az", "true"], ["RU", "/start?lang=ru", null], ["EN", "/start?lang=en", null],
    ])
  })

  it("starts with selling; everything is ticked by the person and sent as ticked, and the last one stays", async () => {
    answers[CODE] = sentCode
    await show(createElement(StartView))
    expect(by("start-want-sales")!.getAttribute("aria-pressed")).toBe("true")
    expect((by("start-want-sales") as HTMLButtonElement).disabled).toBe(true)
    expect(all("start-want-chat")[0].getAttribute("aria-pressed")).toBe("false")
    await click("start-want-chat")
    await click("start-want-docs")
    await click("start-want-docs")
    expect((by("start-want-sales") as HTMLButtonElement).disabled).toBe(false)
    await fillCompany()
    await click("start-send")
    expect(posts(CODE)).toEqual([{ voen: VOEN, noCopy: true, company: "«Nümunə Ticarət» MMC", name: "Aysel Məmmədova", phone: "050 000 00 01", wants: ["sales", "chat"], locale: "az", challenge: CHECK, website: "" }])
  })

  it("a company that came for Personnel alone is offered Personnel, not a CRM", async () => {
    answers[CODE] = sentCode
    await show(createElement(StartView, { initialWants: ["hr"], from: "staffdrive" }))
    expect(all("start-want-hr")[0].getAttribute("aria-pressed")).toBe("true")
    expect(container.textContent).toContain("Sorğuya baxıb kadr uçotunu açırıq")
    expect(container.textContent).not.toContain("CRM")
    // …in StaffDrive's own look and name, with what that site sells and nothing of the CRM's list.
    expect(container.querySelector('[data-site="staffdrive"] .tr-brand')!.textContent).toBe("StaffDrive")
    expect([...container.querySelectorAll('[data-testid^="start-want-"]')].map((chip) => chip.getAttribute("data-testid"))).toEqual(["start-want-docs", "start-want-hr"])
    expect(container.textContent).toContain("Kod LeadDrive nömrəsindən gələcək")
    // Changing the language keeps what the person came for.
    expect(container.querySelector(".tr-lang a")!.getAttribute("href")).toBe("/start?lang=az&for=hr&from=staffdrive")
    await click("start-want-docs")
    expect(container.textContent).not.toContain("CRM")
    await click("start-want-docs")
    await fillCompany()
    await click("start-send")
    expect(posts(CODE)[0].wants).toEqual(["hr"])
  })

  it("finds the company by its ten digits, without a button, and lets a closed or a made-up one no further", async () => {
    answers[COMPANY] = found("active", "«Nümunə Ticarət» MMC")
    await show(createElement(StartView))
    await type("start-voen", "99 0000 00")
    await settle()
    expect(sent).toEqual([])
    await type("start-voen", "99 0000 0001")
    await settle()
    expect((by("start-voen") as HTMLInputElement).value).toBe(VOEN)
    expect(posts(COMPANY)).toEqual([{ voen: VOEN }])
    expect(by("start-company-found")!.textContent).toBe("«Nümunə Ticarət» MMCŞirkət tapıldı, fəaliyyətdədir")
    // The name is the registry's: there is no field to type another one into.
    expect(by("start-company")).toBeNull()

    answers[COMPANY] = found("missing", null)
    await type("start-voen", "9955555555")
    await settle()
    expect(by("start-company-found")).toBeNull()
    expect(by("start-company-refused")!.textContent).toContain("Bu VÖEN ilə şirkət tapılmadı.")
    expect(by("start-company-refused")!.querySelector("a")!.getAttribute("href")).toBe("mailto:info@leaddrivecrm.org")
    answers[COMPANY] = found("closed", "«Bağlı» MMC")
    await type("start-voen", "9900000002")
    await settle()
    expect(by("start-company-refused")!.textContent).toContain("fəaliyyətini dayandırıb")
    await type("start-name", "Aysel Məmmədova")
    await type("start-phone", "050 000 00 01")
    await click("start-no-copy")
    await click("start-send")
    expect(posts(CODE)).toEqual([])
  })

  it("while the registry is silent the name is typed by hand and the request may go", async () => {
    answers[COMPANY] = found("unchecked", null)
    answers[CODE] = sentCode
    await show(createElement(StartView))
    await fillCompany()
    expect(container.textContent).toContain("Vergi orqanı indi cavab vermir.")
    await click("start-send")
    expect(by("start-error-company")!.textContent).toBe("Şirkətin adını yazın.")
    await type("start-company", "Nümunə Yoxlanmamış")
    expect(by("start-error-company")).toBeNull()
    await click("start-send")
    expect(posts(CODE)[0]).toMatchObject({ voen: VOEN, company: "Nümunə Yoxlanmamış" })
  })

  it("asks a visitor from abroad for the company's name instead of a VÖEN, and lets one of Azerbaijan say so", async () => {
    answers[CODE] = sentCode
    state.locale = "en"
    await show(createElement(StartView, { abroad: true }))
    expect(by("start-voen")).toBeNull()
    expect(container.textContent).not.toContain("VÖEN")
    await click("start-send")
    expect(by("start-error-company")!.textContent).toBe("Enter the company's name.")
    await type("start-company", "Example Trading Ltd")
    await type("start-name", "Emma Example")
    await type("start-phone", "+44 7700 900022")
    await click("start-no-copy")
    await click("start-send")
    expect(posts(CODE)).toHaveLength(1)
    expect(posts(CODE)[0]).toMatchObject({ voen: "", company: "Example Trading Ltd", phone: "+44 7700 900022" })
    expect(posts(COMPANY)).toHaveLength(0)
  })

  it("the way back to the VÖEN is one press, and a visitor at home is never offered it", async () => {
    await show(createElement(StartView, { abroad: true }))
    await click("start-abroad")
    expect(by("start-voen")).not.toBeNull()
    expect(by("start-company")).toBeNull()
    await click("start-abroad")
    expect(by("start-voen")).toBeNull()
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(StartView))
    expect(by("start-abroad")).toBeNull()
  })

  it("names what is missing at its own field, and sends nothing until it is there", async () => {
    answers[COMPANY] = found("active", "«Nümunə Ticarət» MMC")
    await show(createElement(StartView))
    await click("start-send")
    expect(by("start-error-voen")!.textContent).toBe("VÖEN-i yazın: 10 rəqəm.")
    // Correcting the field takes its message away at the first keystroke, before any second press.
    await type("start-voen", VOEN)
    expect(by("start-error-voen")).toBeNull()
    await settle()
    await click("start-send")
    expect(by("start-error-name")!.textContent).toBe("Adınızı yazın.")
    await type("start-name", "Aysel Məmmədova")
    await type("start-phone", "050")
    await click("start-send")
    expect(by("start-error-phone")!.textContent).toBe("Nömrəni tam yazın: +994 50 000 00 00.")
    expect((by("start-phone") as HTMLInputElement).getAttribute("aria-invalid")).toBe("true")
    await type("start-phone", "050 000 00 01")
    await click("start-send")
    expect(by("start-error-noCopy")!.textContent).toBe("Davam etmək üçün bunu təsdiqləyin.")
    expect(posts(CODE)).toEqual([])
  })

  it("the three steps end at «we have your request»: the code, the e-mail — and no way in", async () => {
    answers[CODE] = sentCode
    answers[VERIFY] = () => json({ success: true, ticket: "row.123.mac" })
    answers[ASK_OWNER] = () => json({ success: true, email: "aysel@numune.test" })
    await show(createElement(StartView, { from: "staffdrive" }))
    await fillCompany()
    await click("start-send")

    expect(container.querySelector('.tr-steps [aria-current="step"]')!.textContent).toBe("2Kod")
    expect(container.textContent).toContain("+994 50 ••• •• 01 nömrəsinə WhatsApp-da 6 rəqəmli kod göndərdik.")
    // Another code only after the wait the server named.
    expect((by("start-resend") as HTMLButtonElement).disabled).toBe(true)
    expect(by("start-resend")!.textContent).toMatch(/^Kodu yenidən göndərmək olar: \d+ san\.$/)
    await type("start-code", "12a34 56789")
    expect((by("start-code") as HTMLInputElement).value).toBe("123456")
    await click("start-confirm")
    expect(posts(VERIFY)).toEqual([{ phone: "050 000 00 01", code: "123456" }])

    expect(container.querySelector('.tr-steps [aria-current="step"]')!.textContent).toBe("3E-poçt")
    await type("start-email", "aysel@")
    await click("start-ask")
    expect(by("start-error-email")!.textContent).toBe("E-poçtu tam yazın: ad@sirket.az.")
    expect(posts(ASK_OWNER)).toEqual([])
    await type("start-email", "aysel@numune.test")
    await click("start-ask")
    expect(posts(ASK_OWNER)).toEqual([{ ticket: "row.123.mac", email: "aysel@numune.test", from: "staffdrive" }])
    expect(by("start-waiting")!.textContent).toContain("Sorğunuz bizdədir")
    expect(by("start-waiting")!.textContent).toContain("aysel@numune.test")
    expect(by("start-password")).toBeNull()
    expect(entry.signIns).toEqual([])

    // The address may still be corrected while it waits.
    await click("start-fix-email")
    await type("start-email", "aysel2@numune.test")
    answers[ASK_OWNER] = () => json({ success: true, email: "aysel2@numune.test" })
    await click("start-ask")
    expect(posts(ASK_OWNER).at(-1)).toMatchObject({ email: "aysel2@numune.test" })
    expect(by("start-waiting")!.textContent).toContain("aysel2@numune.test")
  })

  it("a number that is known already is told how its request stands", async () => {
    answers[CODE] = sentCode
    answers[VERIFY] = () => json({ success: true, ticket: "t", waiting: true, email: "aysel@numune.test" })
    await show(createElement(StartView))
    await fillCompany()
    await click("start-send")
    await type("start-code", "123456")
    await click("start-confirm")
    expect(by("start-waiting")!.textContent).toContain("aysel@numune.test")

    for (const [answer, testId, text] of [
      [() => json({ success: true, allowed: true, email: "aysel@numune.test" }), "start-allowed", "Məktubu aysel@numune.test ünvanına yenidən göndərdik."],
      [() => json({ success: false, code: "REFUSED" }, 409), "start-said-refused", "info@leaddrivecrm.org"],
    ] as const) {
      await act(async () => { root.unmount() })
      root = createRoot(container)
      answers[VERIFY] = answer
      await show(createElement(StartView))
      await fillCompany()
      await click("start-send")
      await type("start-code", "123456")
      await click("start-confirm")
      expect(by(testId)!.textContent, testId).toContain(text)
    }
  })

  const invite = { token: "row.9.mac", state: "good" as const, company: "«Nümunə Ticarət» MMC", email: "aysel@numune.test" }

  it("the letter's link opens on the password, and the password opens the CRM", async () => {
    answers[FINISH] = () => json({ success: true, email: "aysel@numune.test" })
    await show(createElement(StartView, { invite }))
    expect(container.textContent).toContain("«Nümunə Ticarət» MMC üçün hər şey hazırdır.")
    // The registration's steps are behind; the sign-in is the address the letter came to.
    expect(container.querySelector(".tr-steps")).toBeNull()
    expect((by("start-login") as HTMLInputElement).value).toBe("aysel@numune.test")
    expect((by("start-login") as HTMLInputElement).readOnly).toBe(true)
    expect(container.querySelector(".tr-lang a")!.getAttribute("href")).toBe("/start?lang=az&go=row.9.mac")
    await type("start-password", "qisa1")
    await click("start-finish")
    expect(by("start-error-password")!.textContent).toBe("Parol qısadır: ən azı 10 işarə.")
    expect(posts(FINISH)).toEqual([])
    await type("start-password", CHOSEN)
    await click("start-finish")
    expect(posts(FINISH)).toEqual([{ invite: "row.9.mac", password: CHOSEN, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }])

    // Nobody is sent a temporary password: the page signs in with the one just set, and enters.
    expect(entry.signIns).toHaveLength(1)
    expect(entry.signIns[0]).toMatchObject({ email: "aysel@numune.test", password: CHOSEN, redirect: false })
    expect(entry.entered).toBe(1)
    expect(by("start-ready")!.textContent).toContain("Şirkət yaradıldı")
    expect(document.cookie).toContain("NEXT_LOCALE=az")
  })

  it("a link that is over sends the person back to their number, a used one to the sign-in page", async () => {
    await show(createElement(StartView, { invite: { ...invite, token: "", state: "over" as const } }))
    expect(by("start-said-inviteOver")!.textContent).toContain("Link artıq işləmir")
    expect(by("start-voen")).not.toBeNull()
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(StartView, { invite: { ...invite, state: "used" as const } }))
    expect(by("start-said-inviteUsed")!.querySelector("a")!.getAttribute("href")).toBe("/login")
    expect(by("start-voen")).toBeNull()
  })

  it("a wrong code says how many tries are left and keeps the person on the step", async () => {
    answers[CODE] = sentCode
    answers[VERIFY] = () => json({ success: false, code: "CODE_WRONG", field: "code", attemptsLeft: 3 }, 400)
    await show(createElement(StartView))
    await fillCompany()
    await click("start-send")
    await type("start-code", "000000")
    await click("start-confirm")
    expect(by("start-error-code")!.textContent).toBe("Kod düz deyil. Qalan cəhd: 3.")
    expect(container.querySelector('.tr-steps [aria-current="step"]')!.textContent).toBe("2Kod")
    // «Change the number» goes back with what was typed still there.
    await click("start-change")
    expect((by("start-phone") as HTMLInputElement).value).toBe("050 000 00 01")
    expect(by("start-company-found")!.textContent).toContain("«Nümunə Ticarət» MMC")
  })

  it.each([
    ["FULL", 503, "start-said-full", "Bu gün yeni sınaqlar üçün yer qalmayıb", "Sorğu göndər", "/demo"],
    ["CODE_UNAVAILABLE", 503, "start-said-unavailable", "Kodu indi göndərə bilmirik", "Sorğu göndər", "/demo"],
  ])("%s is said in words, with the way out", async (code, status, testId, title, button, href) => {
    answers[CODE] = () => json({ success: false, code }, status)
    await show(createElement(StartView))
    await fillCompany()
    await click("start-send")
    const said = by(testId)!
    expect(said.textContent).toContain(title)
    const way = said.querySelector("a")!
    expect([way.textContent, way.getAttribute("href")]).toEqual([button, href])
  })

  it("a number without WhatsApp and a number that has registered already are said at the number", async () => {
    answers[CODE] = () => json({ success: false, code: "CODE_NOT_SENT", noWhatsApp: true }, 502)
    await show(createElement(StartView))
    await fillCompany()
    await click("start-send")
    expect(by("start-error-phone")!.textContent).toBe("Bu nömrədə WhatsApp yoxdur. WhatsApp olan nömrəni yazın.")

    answers[CODE] = sentCode
    answers[VERIFY] = () => json({ success: false, code: "NUMBER_USED" }, 409)
    await click("start-send")
    await type("start-code", "123456")
    await click("start-confirm")
    const used = by("start-said-used")!
    expect(used.textContent).toContain("Bu nömrə ilə artıq sınaq açılıb")
    expect(used.querySelector("a")!.getAttribute("href")).toBe("/login")
  })

  it("an e-mail that already has an account is said at the e-mail; a company made without a sign-in is not lost", async () => {
    answers[CODE] = sentCode
    answers[VERIFY] = () => json({ success: true, ticket: "t" })
    answers[ASK_OWNER] = () => json({ success: false, code: "EMAIL_TAKEN", field: "email" }, 409)
    await show(createElement(StartView))
    await fillCompany()
    await click("start-send")
    await type("start-code", "123456")
    await click("start-confirm")
    await type("start-email", "aysel@numune.test")
    await click("start-ask")
    expect(by("start-error-email")!.textContent).toBe("Bu e-poçtla artıq hesab var. Başqa e-poçt yazın və ya daxil olun.")

    await act(async () => { root.unmount() })
    root = createRoot(container)
    answers[FINISH] = () => json({ success: true, email: "aysel@numune.test" })
    entry.signInOk = false
    await show(createElement(StartView, { invite }))
    await type("start-password", CHOSEN)
    await click("start-finish")
    expect(by("start-said-signIn")!.textContent).toContain("Hesabınız hazırdır")
    expect(by("start-said-signIn")!.querySelector("a")!.getAttribute("href")).toBe("/login")
    expect(entry.entered).toBe(0)
  })

  it("speaks Russian and English as fully as Azerbaijani", async () => {
    state.locale = "ru"
    await show(createElement(StartView))
    expect(container.querySelector("h1")!.textContent).toBe("14 дней бесплатно. Карта не нужна.")
    expect(by("start-send")!.textContent).toBe("Отправить код")
    expect(container.textContent).not.toMatch(/trial\.start\./)
    await act(async () => { root.unmount() })
    root = createRoot(container)
    state.locale = "en"
    await show(createElement(StartView))
    expect(container.querySelector("h1")!.textContent).toBe("14 days free. No card needed.")
    expect(container.textContent).not.toMatch(/trial\.start\./)
  })
})

/* ─── the header's chip and the line over the page ─────────────────────── */

describe("the days left, in the header", () => {
  it("is not there for a company that is on no trial", async () => {
    await show(createElement("div", null, createElement(TrialChip), createElement(TrialStrip)))
    expect(by("trial-chip")).toBeNull()
    expect(by("trial-strip")).toBeNull()
  })

  it("counts the days and opens the page where a plan is chosen; the line waits for the last three days", async () => {
    state.trialEndsAt = new Date(Date.now() + 10 * DAY - 60_000).toISOString()
    await show(createElement("div", null, createElement(TrialChip), createElement(TrialStrip)))
    const chip = by("trial-chip")!
    expect(chip.getAttribute("href")).toBe("/trial")
    expect(chip.textContent).toContain("Sınaq · 10 gün qalıb")
    expect(chip.getAttribute("data-warn")).toBeNull()
    expect(by("trial-strip")).toBeNull()
  })

  it("from three days before the end says so over the page — until tomorrow, once «Sonra» is pressed", async () => {
    state.trialEndsAt = new Date(Date.now() + 3 * DAY - 60_000).toISOString()
    await show(createElement("div", null, createElement(TrialChip), createElement(TrialStrip)))
    expect(by("trial-chip")!.getAttribute("data-warn")).toBe("true")
    const strip = by("trial-strip")!
    expect(strip.textContent).toContain("Sınağın bitməsinə 3 gün qalıb.")
    expect(strip.textContent).toContain("Tarif seçsəniz, heç nə dəyişməyəcək — bütün məlumatlar yerində qalır.")
    expect(by("trial-strip-choose")!.getAttribute("href")).toBe("/trial")
    await click("trial-strip-later")
    expect(by("trial-strip")).toBeNull()
    // The chip stays: the count is not something to put away.
    expect(by("trial-chip")).not.toBeNull()
    // Yesterday's «later» is over today.
    window.localStorage.setItem("ld-trial-later", new Date(Date.now() - DAY).toISOString().slice(0, 10))
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await show(createElement(TrialStrip))
    expect(by("trial-strip")).not.toBeNull()
  })

  it("says the days in Russian with the right ending", async () => {
    state.locale = "ru"
    for (const [days, words] of [[1, "Проба · остался 1 день"], [2, "Проба · осталось 2 дня"], [5, "Проба · осталось 5 дней"]] as const) {
      state.trialEndsAt = new Date(Date.now() + days * DAY - 60_000).toISOString()
      await show(createElement(TrialChip))
      expect(by("trial-chip")!.textContent).toContain(words)
      await act(async () => { root.unmount() })
      root = createRoot(container)
    }
  })
})

/* ─── /trial ─────────────────────────────────────────────────────────── */

const TRIAL = "/api/v1/trial"
const ASK = "/api/v1/trial/plan-request"
const trialOf = (over: Record<string, unknown> = {}) => ({
  company: "«Nümunə Ticarət» MMC", startedAt: new Date(Date.now() - 5 * DAY).toISOString(), endsAt: new Date(Date.now() + 9 * DAY).toISOString(),
  ended: false, daysLeft: 9, day: 6, of: 14, keptUntil: "2027-01-21T09:00:00.000Z", asked: null,
  counts: { contacts: 12, companies: 4, leads: 7, deals: 5, people: 3, employees: 0 }, ...over,
})
const loaded = (trial: unknown, extra: Record<string, unknown> = {}) => () =>
  json({ success: true, data: { trial, mayAsk: true, contact: { whatsapp: "994500000099", email: "info@leaddrive.test" }, ...extra } })

describe("the page where a plan is chosen", () => {
  it("while the trial runs: the days, three plans with what the company used marked, and the way back", async () => {
    answers[TRIAL] = loaded(trialOf())
    await show(createElement(TrialPlansView))
    expect(container.querySelector("h1")!.textContent).toBe("«Nümunə Ticarət» MMCTarif seçimi")
    expect(by("trial-count")!.textContent).toContain("Sınaq · 9 gün qalıb")
    expect(by("trial-back")!.getAttribute("href")).toBe("/")
    expect(by("trial-ended")).toBeNull()
    // The site has no price table: terms are agreed per company. Until 2026-12-22 this line sent the reader
    // to «the table on the site», which does not exist.
    expect(container.textContent).toContain("Şərtləri menecer sizinlə razılaşdırır — kart burada soruşulmur.")
    expect(container.textContent).not.toMatch(/saytdakı|cədvəl/)
    expect(["starter", "professional", "enterprise"].map((plan) => by(`trial-plan-${plan}`)!.querySelector("h3")!.textContent)).toEqual(["Starter", "Professional", "Enterprise"])
    expect(by("trial-plan-starter")!.textContent).toContain("3 istifadəçi · 500 kontakt")
    // The thousands are kept together by a no-break space: the number never wraps in two.
    expect(by("trial-plan-professional")!.textContent).toContain("25 istifadəçi · 10\u00a0000 kontakt")
    expect(by("trial-plan-professional")!.textContent).toContain("sınaqda işlətdikləriniz")
    expect(by("trial-plan-enterprise")!.textContent).toContain("Limitsiz")
    expect(all("trial-ask-professional")[0].textContent).toBe("Bu tarifi istəyirəm")
    expect(by("trial-export")!.getAttribute("href")).toBe("/api/v1/trial/export?lang=az")
  })

  it("«I want this plan» is a request, said as sent — and that the CRM stays open", async () => {
    let asked: null | { plan: string; at: string } = null
    answers[TRIAL] = () => loaded(trialOf({ asked }))()
    answers[ASK] = () => { asked = { plan: "professional", at: new Date().toISOString() }; return json({ success: true, data: { plan: "professional", endsAt: "x", extended: false } }) }
    await show(createElement(TrialPlansView))
    await click("trial-ask-professional")
    expect(posts(ASK)).toEqual([{ plan: "professional" }])
    expect(by("trial-asked")!.textContent).toContain("Sorğu göndərildi: Professional")
    expect(by("trial-asked")!.textContent).toContain("Cavab gələnə qədər CRM açıqdır.")
    expect(by("trial-ask-professional")!.textContent).toBe("Sorğu göndərilib")
    expect(by("trial-ask-starter")!.textContent).toBe("Bu tarifi istəyirəm")
  })

  it("when the asking added days, it says how many", async () => {
    let asked: null | { plan: string; at: string } = null
    answers[TRIAL] = () => loaded(trialOf({ asked, daysLeft: 1 }))()
    answers[ASK] = () => { asked = { plan: "starter", at: new Date().toISOString() }; return json({ success: true, data: { plan: "starter", endsAt: "x", extended: true } }) }
    await show(createElement(TrialPlansView))
    await click("trial-ask-starter")
    expect(by("trial-asked")!.textContent).toContain("CRM daha 3 gün açıqdır")
  })

  it("a request that did not go is said, and nothing pretends it went", async () => {
    answers[TRIAL] = loaded(trialOf())
    answers[ASK] = () => json({ error: "x" }, 500)
    await show(createElement(TrialPlansView))
    await click("trial-ask-enterprise")
    expect(by("trial-problem")!.textContent).toBe("Sorğu göndərilmədi. Yenidən cəhd edin.")
    expect(by("trial-asked")).toBeNull()
  })

  it("somebody who is not the administrator sees the plans, and that the administrator chooses", async () => {
    answers[TRIAL] = loaded(trialOf(), { mayAsk: false })
    await show(createElement(TrialPlansView))
    expect(by("trial-ask-professional")).toBeNull()
    expect(by("trial-export")).toBeNull()
    expect(by("trial-plan-professional")!.textContent).toContain("Tarifi şirkətin administratoru seçir.")
  })

  it("once the trial is over: what was kept and until when, the plan, a word to LeadDrive, the data — and the way out", async () => {
    answers[TRIAL] = loaded(trialOf({ ended: true, daysLeft: 0, day: 14 }))
    await show(createElement(TrialPlansView))
    const over = by("trial-ended")!
    expect(over.querySelector("h2")!.textContent).toBe("Sınaq müddəti bitdi")
    expect(over.textContent).toContain("CRM bağlıdır, amma heç nə silinməyib.")
    expect([...over.querySelectorAll(".tr-kept li")].map((line) => line.textContent)).toEqual(["Müştərilər12", "Sövdələşmələr5", "Lidlər7", "Saxlanılır21.01.2027-dək"])
    expect(by("trial-count")!.textContent).toBe("Sınaq bitib")
    expect(by("trial-choose")!.textContent).toContain("Tarif seç")
    const contact = by("trial-contact")!
    expect(contact.textContent).toBe("WhatsApp-da yazın")
    expect(contact.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/994500000099\?text=/)
    expect(decodeURIComponent(contact.getAttribute("href")!)).toContain("«Nümunə Ticarət» MMC")
    expect(by("trial-export")!.textContent).toBe("Məlumatları Excel-ə yüklə")
    // There is no CRM to go back to: the header offers the way out instead.
    expect(by("trial-back")).toBeNull()
    await click("trial-sign-out")
    expect(signedOut.calls).toBe(1)
  })

  it("with no WhatsApp number to write to, the second button writes a letter", async () => {
    answers[TRIAL] = loaded(trialOf({ ended: true, daysLeft: 0 }), { contact: { whatsapp: null, email: "info@leaddrive.test" } })
    await show(createElement(TrialPlansView))
    expect([by("trial-contact")!.textContent, by("trial-contact")!.getAttribute("href")]).toEqual(["Bizə yazın", "mailto:info@leaddrive.test"])
  })

  it("a company that is on no trial is told so, and data that did not load is asked for again", async () => {
    answers[TRIAL] = loaded(null)
    await show(createElement(TrialPlansView))
    expect(by("trial-none")!.textContent).toContain("Şirkətiniz sınaq müddətində deyil")
    await act(async () => { root.unmount() })
    root = createRoot(container)
    answers[TRIAL] = () => json({ error: "x" }, 500)
    await show(createElement(TrialPlansView))
    expect(by("trial-failed")!.textContent).toContain("Məlumat oxunmadı.")
    expect(by("trial-plans")).toBeNull()
  })
})

/* ─── the owner's rows ─────────────────────────────────────────────────── */

const NOW = Date.parse("2026-12-22T10:00:00.000Z")
const row = (over: Partial<OwnerTrialRow>): OwnerTrialRow => ({
  id: "org-1", name: "«Nümunə Ticarət» MMC", day: 6, of: 14, endsAt: new Date(NOW + 8 * DAY).toISOString(), daysLeft: 9, ended: false, extended: false,
  line: "leaddrive" as const, leaving: false, leads: 9, deals: 3, contacts: 12, employees: 0, lastSeenAt: new Date(NOW - 60 * 60_000).toISOString(), asked: null, phone: "+994500000001", person: "Aysel Məmmədova", ...over,
})

describe("the owner's row per trial", () => {
  it("is not there when nobody is on a trial", async () => {
    await show(createElement(TrialsCard, { rows: [], now: NOW }))
    expect(by("trials-card")).toBeNull()
  })

  it("says which day it is, what the company did and what it asks for", async () => {
    state.locale = "ru"
    const rows = [
      row({ id: "new", name: "«Nümunə Yeni» MMC", day: 1, leads: 0, deals: 0, contacts: 0 }),
      row({ id: "active" }),
      row({ id: "quiet", day: 12, of: 21, extended: true, lastSeenAt: new Date(NOW - 8 * DAY - 60_000).toISOString() }),
      row({ id: "asked", day: 14, asked: "professional" }),
      row({ id: "over", ended: true, day: 14 }),
      row({ id: "leaving", ended: true, day: 14, leaving: true }),
    ]
    await show(createElement(TrialsCard, { rows, now: NOW }))
    expect(by("trials-card")!.querySelector("h2")!.textContent).toBe("Пробы: 6")
    const lines = all("trial-row")
    expect(lines.map((line) => line.getAttribute("data-state"))).toEqual(["new", "active", "quiet", "asked", "over", "over"])
    expect(lines[0].textContent).toContain("день 1 из 14")
    expect(lines[0].textContent).toContain("только что зарегистрировалась")
    expect(lines[1].textContent).toContain("лидов: 9 · сделок: 3")
    expect(lines[1].textContent).toContain("Aysel Məmmədova · +994500000001")
    expect(lines[2].textContent).toContain("день 12 из 21")
    expect(lines[2].textContent).toContain("последний вход 8 дней назад")
    expect(lines[2].textContent).toContain("продлена")
    expect(lines[3].textContent).toContain("просит тариф: Professional")
    expect(lines[4].textContent).toContain("проба закончилась, CRM закрыта")
    expect(lines[5].textContent).toContain("стоит в очереди на удаление")
    expect(lines[1].querySelector("a")!.getAttribute("href")).toBe("/admin/tenants/active")
  })

  it("«+7 days» is one press; «move to a plan» asks which, with the asked one offered first", async () => {
    answers["/api/v1/admin/trials/org-1"] = () => json({ success: true, data: {} })
    await show(createElement(TrialsCard, { rows: [row({ asked: "starter" })], now: NOW }))
    await click("trial-extend")
    expect(posts("/api/v1/admin/trials/org-1")).toEqual([{ action: "extend" }])
    expect(router.refreshed).toBe(1)

    await click("trial-to-plan")
    // Nothing is sent by opening the choice.
    expect(posts("/api/v1/admin/trials/org-1")).toHaveLength(1)
    expect(["starter", "professional", "enterprise"].map((plan) => by(`trial-plan-${plan}`)!.textContent)).toEqual(["Starter", "Professional", "Enterprise"])
    await click("trial-plan-starter")
    expect(posts("/api/v1/admin/trials/org-1").at(-1)).toEqual({ action: "plan", plan: "starter" })
    expect(router.refreshed).toBe(2)
  })

  it("a press that did not work says so on its own row", async () => {
    answers["/api/v1/admin/trials/org-1"] = () => json({ error: "x" }, 409)
    await show(createElement(TrialsCard, { rows: [row({})], now: NOW }))
    await click("trial-extend")
    expect(by("trial-row")!.querySelector('[role="alert"]')!.textContent).toBe("Alınmadı. Yenidən cəhd edin.")
    expect(router.refreshed).toBe(0)
  })
})
