import { describe, expect, it } from "vitest"
import {
  SIGNING_CODE_MAX_ATTEMPTS,
  SIGNING_CODE_MAX_PER_WINDOW,
  checkSigningCode,
  codeSendDecision,
  newSigningCode,
  readSigningCode,
  signingCodeHash,
  type CodeState,
} from "@/lib/esign/signing-code"
import { formatSignerPhone, maskSignerPhone, readSignerContact, signerCountryCode, signerPhone } from "@/lib/esign/signer-contact"
import { MANUAL_REMINDER_GAP_MS, signerView, type SignerRow } from "@/lib/esign/signer-view"

/**
 * The rules of «Подпись с кодом в WhatsApp» (owner 2026-12-01), as functions:
 * what a signer's number is, what a confirmation code is, when another may be
 * sent and whether a typed one signs. The routes that hold the row lock are
 * proven on a real Postgres in contract-signing-code-postgres.test.ts.
 */

const SECRET = "unit-secret-that-is-long-enough-for-a-test"
const NOW = new Date("2026-12-01T10:00:00Z")
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const state = (over: Partial<CodeState> = {}): CodeState => ({
  codeHash: null,
  codeExpiresAt: null,
  codeSentAt: null,
  codeAttempts: 0,
  codeSendCount: 0,
  codeWindowStartedAt: null,
  ...over,
})

describe("a signer's number", () => {
  it("is taken as written with a country code, and a local Azerbaijani mobile becomes +994", () => {
    expect(signerPhone("+994 50 555 01 47")).toBe("+994505550147")
    expect(signerPhone("00994 (50) 555-01-47")).toBe("+994505550147")
    expect(signerPhone("050 555 01 47")).toBe("+994505550147")
    expect(signerPhone("994505550147")).toBe("+994505550147")
    expect(signerPhone("+44 7700 900123")).toBe("+447700900123")
  })

  it("is not guessed: a landline, a short number, letters, or a local number outside Azerbaijan is no number", () => {
    expect(signerPhone("012 555 01 47")).toBeNull() // a Baku landline has no WhatsApp to send to
    expect(signerPhone("05O 555 01 47")).toBeNull() // the letter O
    expect(signerPhone("555 01 47")).toBeNull()
    expect(signerPhone("050 555 01 47", null)).toBeNull() // an organization elsewhere writes the country code
    expect(signerPhone("")).toBeNull()
    expect(signerPhone(undefined)).toBeNull()
  })

  it("belongs to Azerbaijan for an organization on Baku time or with no zone set, and to nobody elsewhere", () => {
    expect(signerCountryCode("Asia/Baku")).toBe("994")
    expect(signerCountryCode(null)).toBe("994")
    expect(signerCountryCode("Europe/Istanbul")).toBeNull()
  })

  it("is shown whole to the sender and masked on anything the other party reads", () => {
    expect(formatSignerPhone("+994505550147")).toBe("+994 50 555 01 47")
    expect(maskSignerPhone("+994505550147")).toBe("+994 50 ••• •• 47")
    expect(maskSignerPhone("+447700900123")).toBe("+447 ••••• 23")
    expect(maskSignerPhone(null)).toBe("")
    expect(maskSignerPhone("+994505550147")).not.toContain("555")
  })

  it("a signer needs a number or an address, and a field that is filled in wrong is an error, not an empty field", () => {
    expect(readSignerContact({ phone: "050 555 01 47", email: "" })).toEqual({ ok: true, phone: "+994505550147", email: null })
    expect(readSignerContact({ phone: null, email: " a@b.az " })).toEqual({ ok: true, phone: null, email: "a@b.az" })
    expect(readSignerContact({ phone: "", email: "" })).toEqual({ ok: false, problem: "no_contact" })
    // dropped silently, this contract would go by e-mail alone — without the code the sender expects
    expect(readSignerContact({ phone: "05O 555", email: "a@b.az" })).toEqual({ ok: false, problem: "bad_phone" })
    expect(readSignerContact({ phone: "050 555 01 47", email: "not-an-address" })).toEqual({ ok: false, problem: "bad_email" })
  })
})

describe("the confirmation code", () => {
  it("is six digits, and what a person types is read as digits only", () => {
    for (let i = 0; i < 50; i++) expect(newSigningCode()).toMatch(/^\d{6}$/)
    expect(readSigningCode("482 916")).toBe("482916")
    expect(readSigningCode(482916)).toBe("482916")
    expect(readSigningCode("48291")).toBeNull()
    expect(readSigningCode("4829167")).toBeNull()
    expect(readSigningCode(null)).toBeNull()
  })

  it("is stored as a hash bound to its signer: the same digits for another signer are another hash", () => {
    const hash = signingCodeHash(SECRET, "signer-1", "482916")
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain("482916")
    expect(signingCodeHash(SECRET, "signer-1", "482916")).toBe(hash)
    expect(signingCodeHash(SECRET, "signer-2", "482916")).not.toBe(hash)
    expect(signingCodeHash("another-secret", "signer-1", "482916")).not.toBe(hash)
  })

  it("signs only while it is live: not when none was sent, not after ten minutes, not after five wrong tries", () => {
    const hash = signingCodeHash(SECRET, "s", "482916")
    const wrong = signingCodeHash(SECRET, "s", "000000")
    const live = state({ codeHash: hash, codeExpiresAt: new Date(NOW.getTime() + 60_000) })
    expect(checkSigningCode(live, hash, NOW)).toEqual({ ok: true })
    expect(checkSigningCode(live, wrong, NOW)).toEqual({ ok: false, reason: "wrong", attemptsLeft: SIGNING_CODE_MAX_ATTEMPTS - 1 })
    expect(checkSigningCode({ ...live, codeAttempts: 4 }, wrong, NOW)).toEqual({ ok: false, reason: "wrong", attemptsLeft: 0 })
    // the fifth wrong try spent it: the right digits no longer sign
    expect(checkSigningCode({ ...live, codeAttempts: 5 }, hash, NOW)).toEqual({ ok: false, reason: "locked" })
    expect(checkSigningCode({ ...live, codeExpiresAt: NOW }, hash, NOW)).toEqual({ ok: false, reason: "expired" })
    expect(checkSigningCode(state(), hash, NOW)).toEqual({ ok: false, reason: "none" })
  })

  it("is sent once a minute and five times an hour — each one is a paid message to somebody's phone", () => {
    expect(codeSendDecision(state(), NOW)).toEqual({ ok: true, windowStartedAt: NOW, sendCount: 1 })
    expect(codeSendDecision(state({ codeSentAt: ago(20_000), codeWindowStartedAt: ago(20_000), codeSendCount: 1 }), NOW)).toEqual({
      ok: false, reason: "too_soon", retryAfterSeconds: 40,
    })
    const started = ago(30 * 60_000)
    expect(codeSendDecision(state({ codeSentAt: ago(61_000), codeWindowStartedAt: started, codeSendCount: 2 }), NOW)).toEqual({
      ok: true, windowStartedAt: started, sendCount: 3,
    })
    expect(codeSendDecision(state({ codeSentAt: ago(61_000), codeWindowStartedAt: started, codeSendCount: SIGNING_CODE_MAX_PER_WINDOW }), NOW)).toEqual({
      ok: false, reason: "too_many", retryAfterSeconds: 30 * 60,
    })
    // an hour on, the count starts again
    expect(codeSendDecision(state({ codeSentAt: ago(61 * 60_000), codeWindowStartedAt: ago(61 * 60_000), codeSendCount: 5 }), NOW)).toEqual({
      ok: true, windowStartedAt: NOW, sendCount: 1,
    })
  })
})

describe("a signer as the card reads one", () => {
  const row = (over: Partial<SignerRow> = {}): SignerRow => ({
    id: "s1", fullName: "Elçin Məmmədov", email: null, phone: "+994505550147", order: 1, role: "signer", status: "sent",
    viewedAt: null, signedAt: null, declinedAt: null, createdAt: NOW, signatureMethod: null, signedIpAddress: null,
    codeRequired: true, codeVerifiedAt: null, codeChannel: null, codePhone: null,
    whatsappStatus: "delivered", whatsappStatusAt: NOW, whatsappError: null, emailSentAt: null, lastRemindedAt: null, manualRemindedAt: null,
    ...over,
  })

  it("says how the invitation went and that no code has confirmed anything yet", () => {
    expect(signerView(row(), NOW)).toMatchObject({ code: null, whatsapp: { status: "delivered", error: null }, nextReminderAt: null, remindedAt: null })
  })

  it("prints the confirming number masked, the one the code was actually sent to", () => {
    const view = signerView(row({ status: "signed", signedAt: NOW, codeVerifiedAt: NOW, codeChannel: "whatsapp", codePhone: "+994555550219" }), NOW)
    expect(view.code).toEqual({ verifiedAt: NOW, channel: "whatsapp", phoneMasked: "+994 55 ••• •• 19" })
  })

  it("holds «Напомнить» for three hours after the last one", () => {
    const reminded = ago(60 * 60_000)
    expect(signerView(row({ manualRemindedAt: reminded }), NOW).nextReminderAt).toEqual(new Date(reminded.getTime() + MANUAL_REMINDER_GAP_MS))
    expect(signerView(row({ manualRemindedAt: ago(MANUAL_REMINDER_GAP_MS + 1) }), NOW).nextReminderAt).toBeNull()
    // the later of the card's and the scheduled reminder is the one shown
    expect(signerView(row({ manualRemindedAt: reminded, lastRemindedAt: ago(10 * 60_000) }), NOW).remindedAt).toEqual(ago(10 * 60_000))
  })
})
