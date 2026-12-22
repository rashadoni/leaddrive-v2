/**
 * The rules of the WhatsApp key watch (src/lib/whatsapp-key-watch) and its words
 * (src/lib/whatsapp-number-notice) — the parts that need no database.
 *
 * 2026-12-21: the key of the number every sign-in and signing code goes from expired, every send failed with
 * Meta's «the token has expired», and for 28 hours nothing said so. What is held here:
 *  - only Meta's own «this token is not valid» is a dead key; a timeout, a rate limit, a server error or a
 *    permission refusal is «not known», and what is not known changes nothing and tells nobody;
 *  - a dead key is told about at once, once for each whole day it stays dead, and once when it works again;
 *  - a key that runs out within a week is warned about once for that end, a key that never ends never is;
 *  - the reader of the platform's number is told what stops with it; the words exist in az, ru and en.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import {
  KEY_EXPIRY_WARN_DAYS,
  askMetaAboutKey,
  askMetaWhenKeyExpires,
  expiryCheckDue,
  keyExpiryStep,
  keyWatchStep,
  type KeyWatchState,
} from "@/lib/whatsapp-key-watch"
import { signingTemplateNotices } from "@/lib/esign/signing-template-upkeep"
import { signingTemplateNotificationText, whatsAppKeyNotificationText } from "@/lib/whatsapp-number-notice"

const T = new Date("2027-01-12T06:43:00.000Z")
const hours = (n: number) => new Date(T.getTime() + n * 60 * 60_000)
const KEY = { accessToken: "number-key", phoneNumberId: "100200300" }

const answering = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe("what Meta says of a key", () => {
  it("a key Meta answers to works", async () => {
    let asked = ""
    let authorization = ""
    const meta = (async (input: RequestInfo | URL, init?: RequestInit) => {
      asked = String(input)
      authorization = new Headers(init?.headers).get("authorization") ?? ""
      return new Response(JSON.stringify({ id: "100200300" }), { status: 200 })
    }) as typeof fetch
    expect(await askMetaAboutKey(KEY, meta)).toEqual({ state: "ok" })
    // The number is asked about with its own key, and the key is not in the address.
    expect(new URL(asked).pathname).toMatch(/\/100200300$/)
    expect(asked).not.toContain("number-key")
    expect(authorization).toBe("Bearer number-key")
  })

  it("Meta's «this token is not valid» is a dead key — expired, revoked or the password changed", async () => {
    // What production got on 2026-12-21.
    const expired = { error: { message: "Error validating access token: Session has expired on Monday, 21-Dec-26 04:12:00 PST.", type: "OAuthException", code: 190, error_subcode: 463 } }
    expect(await askMetaAboutKey(KEY, answering(401, expired))).toEqual({ state: "dead", subcode: 463 })
    expect(await askMetaAboutKey(KEY, answering(400, { error: { type: "OAuthException", code: 190 } }))).toEqual({ state: "dead", subcode: null })
  })

  it("anything else is not known: a limit, a server error, a refusal of permission, an answer that is not JSON", async () => {
    expect(await askMetaAboutKey(KEY, answering(400, { error: { code: 4, message: "Application request limit reached" } }))).toEqual({ state: "unknown", reason: "meta_4" })
    expect(await askMetaAboutKey(KEY, answering(403, { error: { code: 10, message: "Application does not have permission" } }))).toEqual({ state: "unknown", reason: "meta_10" })
    expect(await askMetaAboutKey(KEY, answering(400, { error: { code: 100, message: "Unsupported get request" } }))).toEqual({ state: "unknown", reason: "meta_100" })
    const broken = (async () => new Response("<html>bad gateway</html>", { status: 502 })) as unknown as typeof fetch
    expect(await askMetaAboutKey(KEY, broken)).toEqual({ state: "unknown", reason: "http_502" })
  })

  it("no answer at all is not known either", async () => {
    const offline = (async () => { throw new TypeError("fetch failed") }) as unknown as typeof fetch
    expect(await askMetaAboutKey(KEY, offline)).toEqual({ state: "unknown", reason: "network" })
    const slow = (async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }) }) as unknown as typeof fetch
    expect(await askMetaAboutKey(KEY, slow)).toEqual({ state: "unknown", reason: "timeout" })
  })
})

describe("when a key runs out", () => {
  const ends = Math.floor(hours(24 * 5).getTime() / 1000)

  it("is asked as the app the key belongs to, when the number's row holds the app secret", async () => {
    const asked: string[] = []
    const meta = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      asked.push(`${url.pathname.replace(/^\/v\d+\.\d+/, "")}?${url.searchParams.get("access_token") ?? ""}`)
      if (url.pathname.endsWith("/app")) return new Response(JSON.stringify({ id: "555000111" }), { status: 200 })
      expect(url.searchParams.get("input_token")).toBe("number-key")
      return new Response(JSON.stringify({ data: { is_valid: true, expires_at: ends } }), { status: 200 })
    }) as typeof fetch
    expect(await askMetaWhenKeyExpires({ accessToken: "number-key", appSecret: "app-secret" }, meta)).toEqual(new Date(ends * 1000))
    expect(asked[1]).toBe("/debug_token?555000111|app-secret")
  })

  it("is asked with the key itself when there is no app secret", async () => {
    let asker = ""
    const meta = (async (input: RequestInfo | URL) => {
      asker = new URL(String(input)).searchParams.get("access_token") ?? ""
      return new Response(JSON.stringify({ data: { is_valid: true, expires_at: ends } }), { status: 200 })
    }) as typeof fetch
    expect(await askMetaWhenKeyExpires({ accessToken: "number-key", appSecret: null }, meta)).toEqual(new Date(ends * 1000))
    expect(asker).toBe("number-key")
  })

  it("a key that never ends is null — Meta writes it as 0", async () => {
    expect(await askMetaWhenKeyExpires({ accessToken: "number-key", appSecret: null }, answering(200, { data: { is_valid: true, expires_at: 0 } }))).toBeNull()
  })

  it("no answer, a refusal or an answer without the date says nothing", async () => {
    expect(await askMetaWhenKeyExpires({ accessToken: "k", appSecret: null }, answering(400, { error: { code: 100 } }))).toBeUndefined()
    expect(await askMetaWhenKeyExpires({ accessToken: "k", appSecret: null }, answering(200, { data: { is_valid: true } }))).toBeUndefined()
    expect(await askMetaWhenKeyExpires({ accessToken: "k", appSecret: null }, answering(200, { data: { is_valid: false, expires_at: ends } }))).toBeUndefined()
    const offline = (async () => { throw new TypeError("fetch failed") }) as unknown as typeof fetch
    expect(await askMetaWhenKeyExpires({ accessToken: "k", appSecret: null }, offline)).toBeUndefined()
  })
})

describe("what a run concludes about a key", () => {
  const ok = (since: Date, extra: Partial<KeyWatchState> = {}): KeyWatchState => ({ state: "ok", since: since.toISOString(), checkedAt: since.toISOString(), ...extra })
  const dead = (since: Date, extra: Partial<KeyWatchState> = {}): KeyWatchState => ({ state: "dead", since: since.toISOString(), checkedAt: since.toISOString(), ...extra })

  it("a key seen working for the first time is remembered and tells nobody", () => {
    const step = keyWatchStep(null, { state: "ok" }, T)
    expect(step.tell).toBeNull()
    expect(step.next).toEqual({ state: "ok", since: T.toISOString(), checkedAt: T.toISOString() })
  })

  it("a working key that still works keeps its «since» and moves only «checked»", () => {
    const step = keyWatchStep(ok(T), { state: "ok" }, hours(1))
    expect(step.tell).toBeNull()
    expect(step.next).toMatchObject({ state: "ok", since: T.toISOString(), checkedAt: hours(1).toISOString() })
  })

  it("a key that died is told about at once — also one that was dead the first time it was looked at", () => {
    for (const previous of [ok(T), null]) {
      const step = keyWatchStep(previous, { state: "dead", subcode: 463 }, hours(1))
      expect(step.tell).toEqual({ event: "dead", key: `dead:${hours(1).toISOString()}` })
      expect(step.next).toEqual({ state: "dead", since: hours(1).toISOString(), checkedAt: hours(1).toISOString() })
    }
  })

  it("a key that stays dead is reminded of once for each whole day, however often the run repeats", () => {
    let state = dead(T)
    const told: string[] = []
    // Three days of hourly runs.
    for (let hour = 1; hour <= 72; hour += 1) {
      const step = keyWatchStep(state, { state: "dead", subcode: 463 }, hours(hour))
      if (step.tell) told.push(`${hour}:${step.tell.event}`)
      state = step.next!
    }
    expect(told).toEqual(["24:still_dead", "48:still_dead", "72:still_dead"])
    expect(state.since).toBe(T.toISOString())
    expect(state.checkedAt).toBe(hours(72).toISOString())
  })

  it("a dead key that works again is told about once, and what was known of the old key's end is forgotten", () => {
    const step = keyWatchStep(dead(T, { reminded: 2, expiresAt: hours(-1).toISOString(), expiryCheckedAt: hours(-30).toISOString() }), { state: "ok" }, hours(50))
    expect(step.tell).toEqual({ event: "works", key: `works:${T.toISOString()}` })
    expect(step.next).toEqual({ state: "ok", since: hours(50).toISOString(), checkedAt: hours(50).toISOString() })
    expect(keyWatchStep(step.next, { state: "ok" }, hours(51)).tell).toBeNull()
  })

  it("what is not known changes nothing and tells nobody — a dead key is not revived by a timeout", () => {
    for (const previous of [ok(T), dead(T), null]) {
      expect(keyWatchStep(previous, { state: "unknown", reason: "timeout" }, hours(30))).toEqual({ next: null, tell: null })
    }
  })
})

describe("the warning before a key runs out", () => {
  const working = (extra: Partial<KeyWatchState>): KeyWatchState => ({ state: "ok", since: T.toISOString(), checkedAt: T.toISOString(), ...extra })

  it("is said once for an end within the week, with the whole days left", () => {
    const ends = hours(24 * 5 - 2).toISOString()
    const first = keyExpiryStep(working({ expiresAt: ends }), T)
    expect(first.tell).toEqual({ event: "expires_soon", key: `expires:${ends}`, days: 5 })
    expect(keyExpiryStep(first.next, hours(1)).tell).toBeNull()
  })

  it("is said again for a new key with a new end", () => {
    const told = working({ expiresAt: hours(48).toISOString(), expiryToldFor: hours(48).toISOString() })
    expect(keyExpiryStep(told, T).tell).toBeNull()
    expect(keyExpiryStep({ ...told, expiresAt: hours(72).toISOString() }, T).tell).toMatchObject({ event: "expires_soon", days: 3 })
  })

  it("is not said for an end further than a week, for a key that never ends, for an end already past, or of a dead key", () => {
    expect(keyExpiryStep(working({ expiresAt: hours(24 * KEY_EXPIRY_WARN_DAYS + 1).toISOString() }), T).tell).toBeNull()
    expect(keyExpiryStep(working({ expiresAt: null }), T).tell).toBeNull()
    expect(keyExpiryStep(working({}), T).tell).toBeNull()
    expect(keyExpiryStep(working({ expiresAt: hours(-1).toISOString() }), T).tell).toBeNull()
    expect(keyExpiryStep({ ...working({ expiresAt: hours(24).toISOString() }), state: "dead" }, T).tell).toBeNull()
  })

  it("Meta is asked for the end once a day, and only of a key that works", () => {
    expect(expiryCheckDue(working({}), T)).toBe(true)
    expect(expiryCheckDue(working({ expiryCheckedAt: hours(-23).toISOString() }), T)).toBe(false)
    expect(expiryCheckDue(working({ expiryCheckedAt: hours(-24).toISOString() }), T)).toBe(true)
    expect(expiryCheckDue({ ...working({}), state: "dead" }, T)).toBe(false)
  })
})

describe("the words an administrator reads", () => {
  it("say which number, what stopped and where the key is replaced — in az, ru and en", () => {
    const ru = whatsAppKeyNotificationText("ru", "dead", { number: "Sample number", platform: false })
    expect(ru.title).toBe("Ключ WhatsApp перестал работать")
    expect(ru.message).toContain("«Sample number»")
    expect(ru.message).toContain("«Настройки → Каналы»")
    const az = whatsAppKeyNotificationText("az", "dead", { number: "Sample number", platform: false })
    expect(az.title).toBe("WhatsApp açarı işləmir")
    expect(az.message).toContain("«Ayarlar → Kanallar»")
    const en = whatsAppKeyNotificationText("en", "dead", { number: "Sample number", platform: false })
    expect(en.message).toContain("“Settings → Channels”")
    // Every event has its own title in every language.
    for (const language of ["az", "ru", "en"]) {
      const titles = (["dead", "still_dead", "works", "expires_soon"] as const).map((event) => whatsAppKeyNotificationText(language, event, { number: "N", platform: false, days: 3 }).title)
      expect(new Set(titles).size).toBe(4)
    }
  })

  it("tell the reader of the platform's number that every customer's codes go from it — but not when it works again", () => {
    const own = whatsAppKeyNotificationText("ru", "dead", { number: "N", platform: false }).message
    const platform = whatsAppKeyNotificationText("ru", "dead", { number: "N", platform: true }).message
    expect(platform).toBe(`${own} С этого номера уходят коды входа и подписи всем клиентам.`)
    expect(whatsAppKeyNotificationText("ru", "expires_soon", { number: "N", platform: true, days: 4 }).message).toContain("всем клиентам")
    expect(whatsAppKeyNotificationText("ru", "works", { number: "N", platform: true }).message).not.toContain("всем клиентам")
  })

  it("name the days left, and fall back to the default language for one the CRM does not speak", () => {
    expect(whatsAppKeyNotificationText("ru", "expires_soon", { number: "N", platform: false, days: 4 }).message).toContain("через 4 дн.")
    expect(whatsAppKeyNotificationText("az", "expires_soon", { number: "N", platform: false, days: 4 }).message).toContain("4 gün sonra")
    expect(whatsAppKeyNotificationText("fr", "works", { number: "N", platform: false })).toEqual(whatsAppKeyNotificationText(null, "works", { number: "N", platform: false }))
  })
})

describe("what Meta decided about the signing templates", () => {
  const held = (kind: "invitation" | "copy", language: string, status: string) => ({ kind, name: kind, language, status, category: "UTILITY" })

  it("one approved language is the news — the link now goes in WhatsApp — and it is said once per template", () => {
    const notices = signingTemplateNotices([held("invitation", "az", "APPROVED"), held("invitation", "ru", "APPROVED"), held("copy", "az", "PENDING")])
    expect(notices).toEqual([{ event: "approved", kind: "invitation", language: "az", key: "invitation:approved" }])
  })

  it("each language Meta refused is said on its own", () => {
    const notices = signingTemplateNotices([held("invitation", "ru", "REJECTED"), held("copy", "en", "REJECTED"), held("copy", "az", "APPROVED")])
    expect(notices.map((notice) => notice.key)).toEqual(["invitation:ru:rejected", "copy:approved", "copy:en:rejected"])
  })

  it("templates that only wait say nothing", () => {
    expect(signingTemplateNotices([held("invitation", "az", "PENDING"), held("copy", "az", "IN_APPEAL")])).toEqual([])
    expect(signingTemplateNotices([])).toEqual([])
  })

  it("the words say what changed for a signer, in every language", () => {
    for (const language of ["az", "ru", "en"]) {
      for (const kind of ["invitation", "copy"] as const) {
        const approved = signingTemplateNotificationText(language, "approved", { kind, language: "az" })
        const rejected = signingTemplateNotificationText(language, "rejected", { kind, language: "ru" })
        expect(approved.title).not.toBe(rejected.title)
        expect(approved.message).toContain("WhatsApp")
        expect(rejected.message).toContain("ru")
      }
    }
    expect(signingTemplateNotificationText("ru", "approved", { kind: "invitation", language: "az" }).title).toBe("Ссылки на подпись теперь уходят в WhatsApp")
  })
})
